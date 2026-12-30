const crypto = require("crypto");

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;
const HEX_DATA_REGEX = /^(?:[0-9a-fA-F]{2})+$/;

function getEncryptionKey() {
  const keyHex = process.env.MT5_ENCRYPTION_KEY;

  if (typeof keyHex !== "string" || !HEX_KEY_REGEX.test(keyHex)) {
    throw new Error(
      "MT5_ENCRYPTION_KEY must be set to a valid 64-character hex string (32 bytes)."
    );
  }

  return Buffer.from(keyHex, "hex");
}

/**
 * Encrypts a plaintext MT5 password with AES-256-GCM and a fresh 12-byte IV.
 * @param {string} plainText
 * @returns {{ iv: string, authTag: string, encryptedData: string }}
 */
function encryptPassword(plainText) {
  if (typeof plainText !== "string" || plainText.length === 0) {
    throw new Error("Password to encrypt must be a non-empty string.");
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  let encryptedData = cipher.update(plainText, "utf8", "hex");
  encryptedData += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");

  return {
    iv: iv.toString("hex"),
    authTag,
    encryptedData,
  };
}

/**
 * Decrypts an AES-256-GCM encrypted password payload.
 * @param {{ iv: string, authTag: string, encryptedData: string }} payload
 * @returns {string}
 */
function decryptPassword(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Encrypted password payload must be an object.");
  }

  const { iv, authTag, encryptedData } = payload;

  if (
    typeof iv !== "string" ||
    iv.length !== IV_BYTES * 2 ||
    !HEX_DATA_REGEX.test(iv)
  ) {
    throw new Error("Invalid IV format in encrypted password payload.");
  }

  if (
    typeof authTag !== "string" ||
    authTag.length !== AUTH_TAG_BYTES * 2 ||
    !HEX_DATA_REGEX.test(authTag)
  ) {
    throw new Error("Invalid authTag format in encrypted password payload.");
  }

  if (typeof encryptedData !== "string" || !HEX_DATA_REGEX.test(encryptedData)) {
    throw new Error("Invalid encryptedData format in encrypted password payload.");
  }

  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(iv, "hex"),
    { authTagLength: AUTH_TAG_BYTES }
  );
  decipher.setAuthTag(Buffer.from(authTag, "hex"));

  let plainText = decipher.update(encryptedData, "hex", "utf8");
  plainText += decipher.final("utf8");
  return plainText;
}

module.exports = {
  encryptPassword,
  decryptPassword,
};
