const path = require("path");
const crypto = require("crypto");
const https = require("https");
const multer = require("multer");

const MAX_DOC_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_EXCEL_FILE_SIZE = 2 * 1024 * 1024; // 2MB
const BUNNY_UPLOAD_TIMEOUT_MS = 20000;

const ALLOWED_DOC_TYPES = {
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".webp": ["image/webp"],
  ".pdf": ["application/pdf"],
};

const ALLOWED_SCREENSHOT_TYPES = {
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".webp": ["image/webp"],
};

const SCREENSHOT_ERROR_MSG =
  "Only PNG, JPG, or WEBP screenshots up to 5MB are allowed.";

const MIME_BY_EXT = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

const ALLOWED_EXCEL_TYPES = {
  ".xlsx": [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
  ".xls": ["application/vnd.ms-excel"],
  ".csv": [
    "text/csv",
    "application/csv",
    "text/plain",
    "application/vnd.ms-excel",
  ],
};

const SAFE_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$/i;
// Supports storage.bunnycdn.com and all regional endpoints (e.g. ny.storage.bunnycdn.com, de.storage.bunnycdn.com)
const BUNNY_HOST_REGEX = /^(?:[a-z0-9-]+\.)*bunnycdn\.com$/i;
const BUNNY_ZONE_REGEX = /^[a-zA-Z0-9_-]+$/;

function getValidatedExtension(file, allowedMap) {
  const originalName =
    typeof file?.originalname === "string" ? file.originalname : "";
  const ext = path.extname(originalName).toLowerCase();
  const mime =
    typeof file?.mimetype === "string" ? file.mimetype.toLowerCase() : "";
  const allowedMimes = allowedMap[ext];

  if (!allowedMimes || !allowedMimes.includes(mime)) {
    return null;
  }

  return ext;
}

function normalizeBunnyHost(rawHost) {
  return String(rawHost || "storage.bunnycdn.com")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
}

function getBunnyStorageConfig() {
  const host = normalizeBunnyHost(process.env.BUNNY_STORAGE_HOST);
  const zone = String(process.env.BUNNY_STORAGE_ZONE || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  const password = String(process.env.BUNNY_STORAGE_PASSWORD || "").trim();

  if (!BUNNY_HOST_REGEX.test(host)) {
    throw new Error("BUNNY_STORAGE_HOST must be a valid bunnycdn.com hostname.");
  }

  if (!zone || !BUNNY_ZONE_REGEX.test(zone)) {
    throw new Error(
      "BUNNY_STORAGE_ZONE is missing or contains invalid characters."
    );
  }

  if (!password) {
    throw new Error("BUNNY_STORAGE_PASSWORD is required for private storage.");
  }

  return { host, zone, password };
}

function buildBunnyFileUrl(safeFilename) {
  if (
    typeof safeFilename !== "string" ||
    path.basename(safeFilename) !== safeFilename ||
    !SAFE_FILENAME_REGEX.test(safeFilename)
  ) {
    throw new Error("Invalid private filename.");
  }

  const { host, zone, password } = getBunnyStorageConfig();
  const urlPath = `/${encodeURIComponent(zone)}/${encodeURIComponent(safeFilename)}`;
  return {
    url: `https://${host}${urlPath}`,
    host,
    zone,
    urlPath,
    password,
  };
}

function putBufferToBunny({ host, urlPath, password, contentType, buffer }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        port: 443,
        path: urlPath,
        method: "PUT",
        timeout: BUNNY_UPLOAD_TIMEOUT_MS,
        headers: {
          AccessKey: password,
          "Content-Type": contentType,
          "Content-Length": buffer.length,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => {
          chunks.push(chunk);
          if (chunks.reduce((sum, c) => sum + c.length, 0) > 8192) {
            chunks.length = 1;
          }
        });
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            bodyText: Buffer.concat(chunks).toString("utf8").slice(0, 500),
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Bunny Storage PUT timed out after ${BUNNY_UPLOAD_TIMEOUT_MS}ms`));
    });
    req.on("error", (netErr) => reject(netErr));

    req.write(buffer);
    req.end();
  });
}

/**
 * Validates and uploads a multer memoryStorage file buffer to a private Bunny Storage Zone.
 * Returns the safe UUID + extension filename saved in the database.
 */
async function uploadToBunnyStorage(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    const err = new Error("Uploaded file is empty or invalid.");
    err.status = 400;
    throw err;
  }

  const ext = getValidatedExtension(file, ALLOWED_DOC_TYPES);
  if (!ext) {
    const err = new Error(
      "Invalid file type. Only JPG, JPEG, PNG, WEBP, and PDF files are allowed."
    );
    err.status = 400;
    throw err;
  }

  const safeFilename = `${crypto.randomUUID()}${ext}`;
  const { host, zone, urlPath, password } = buildBunnyFileUrl(safeFilename);
  const bodyBuffer = Buffer.from(file.buffer);
  const contentType = MIME_BY_EXT[ext] || "application/octet-stream";

  let result;
  try {
    result = await putBufferToBunny({
      host,
      urlPath,
      password,
      contentType,
      buffer: bodyBuffer,
    });
  } catch (netErr) {
    console.error("[BunnyStorage] Upload network error:", {
      host,
      zone,
      filename: safeFilename,
      message: netErr?.message || String(netErr),
    });
    const err = new Error("Failed to store uploaded document securely.");
    err.status = 502;
    throw err;
  }

  if (result.statusCode !== 200 && result.statusCode !== 201) {
    console.error("[BunnyStorage] Upload failed:", {
      status: result.statusCode,
      host,
      zone,
      filename: safeFilename,
      response: result.bodyText,
    });
    const err = new Error("Failed to store uploaded document securely.");
    err.status = 502;
    throw err;
  }

  return safeFilename;
}

/**
 * Best-effort cleanup helper for orphaned uploads if a subsequent upload or DB save fails.
 */
async function deleteFromBunnyStorage(safeFilename) {
  try {
    const { url, password } = buildBunnyFileUrl(safeFilename);
    await fetch(url, {
      method: "DELETE",
      headers: { AccessKey: password },
    });
  } catch {
    // Best-effort cleanup only
  }
}

function detectScreenshotMagicType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: ".png", mime: "image/png" };
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  // WEBP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { ext: ".webp", mime: "image/webp" };
  }
  return null;
}

async function uploadScreenshotToBunnyStorage(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    const err = new Error(SCREENSHOT_ERROR_MSG);
    err.status = 400;
    throw err;
  }
  if (file.buffer.length > MAX_DOC_FILE_SIZE) {
    const err = new Error(SCREENSHOT_ERROR_MSG);
    err.status = 400;
    throw err;
  }
  const declaredExt = getValidatedExtension(file, ALLOWED_SCREENSHOT_TYPES);
  const magic = detectScreenshotMagicType(file.buffer);
  if (!declaredExt || !magic) {
    const err = new Error(SCREENSHOT_ERROR_MSG);
    err.status = 400;
    throw err;
  }
  const expectedMime = MIME_BY_EXT[declaredExt];
  if (expectedMime !== magic.mime) {
    const err = new Error(SCREENSHOT_ERROR_MSG);
    err.status = 400;
    throw err;
  }

  const safeFilename = `${crypto.randomUUID()}${magic.ext}`;
  const { host, zone, urlPath, password } = buildBunnyFileUrl(safeFilename);
  const bodyBuffer = Buffer.from(file.buffer);

  let result;
  try {
    result = await putBufferToBunny({
      host,
      urlPath,
      password,
      contentType: magic.mime,
      buffer: bodyBuffer,
    });
  } catch (netErr) {
    console.error("[BunnyStorage] Screenshot upload network error:", {
      host,
      zone,
      filename: safeFilename,
      message: netErr?.message || String(netErr),
    });
    const err = new Error("Failed to store screenshot securely.");
    err.status = 502;
    throw err;
  }

  if (result.statusCode !== 200 && result.statusCode !== 201) {
    console.error("[BunnyStorage] Screenshot upload failed:", {
      status: result.statusCode,
      host,
      zone,
      filename: safeFilename,
      response: result.bodyText,
    });
    const err = new Error("Failed to store screenshot securely.");
    err.status = 502;
    throw err;
  }

  return safeFilename;
}

function docFileFilter(_req, file, cb) {
  if (!getValidatedExtension(file, ALLOWED_DOC_TYPES)) {
    const err = new Error(
      "Invalid file type. Only JPG, JPEG, PNG, WEBP, and PDF files are allowed."
    );
    err.status = 400;
    return cb(err, false);
  }
  return cb(null, true);
}

function screenshotFileFilter(_req, file, cb) {
  if (!getValidatedExtension(file, ALLOWED_SCREENSHOT_TYPES)) {
    const err = new Error(SCREENSHOT_ERROR_MSG);
    err.status = 400;
    return cb(err, false);
  }
  return cb(null, true);
}

function excelFileFilter(_req, file, cb) {
  if (!getValidatedExtension(file, ALLOWED_EXCEL_TYPES)) {
    const err = new Error(
      "Invalid spreadsheet type. Only .xlsx, .xls, and .csv files are allowed."
    );
    err.status = 400;
    return cb(err, false);
  }
  return cb(null, true);
}

const privateUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: docFileFilter,
  limits: {
    fileSize: MAX_DOC_FILE_SIZE,
    files: 5,
  },
});

const screenshotUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: screenshotFileFilter,
  limits: {
    fileSize: MAX_DOC_FILE_SIZE,
    files: 1,
  },
});

const excelUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: excelFileFilter,
  limits: {
    fileSize: MAX_EXCEL_FILE_SIZE,
    files: 1,
  },
});

module.exports = {
  privateUpload,
  screenshotUpload,
  excelUpload,
  uploadToBunnyStorage,
  uploadScreenshotToBunnyStorage,
  detectScreenshotMagicType,
  deleteFromBunnyStorage,
  buildBunnyFileUrl,
  getBunnyStorageConfig,
  SAFE_FILENAME_REGEX,
  MIME_BY_EXT,
  ALLOWED_DOC_TYPES,
  ALLOWED_SCREENSHOT_TYPES,
  ALLOWED_EXCEL_TYPES,
  SCREENSHOT_ERROR_MSG,
};
