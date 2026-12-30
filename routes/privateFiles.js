const path = require("path");
const { Readable } = require("stream");
const express = require("express");
const { isAuthenticated, isRole } = require("../middleware/authMiddleware");
const {
  buildBunnyFileUrl,
  SAFE_FILENAME_REGEX,
  MIME_BY_EXT,
} = require("../middleware/privateUpload");

const privateFilesRouter = express.Router();

privateFilesRouter.get(
  "/admin/private-file/:filename",
  isAuthenticated,
  isRole("admin"),
  async (req, res, next) => {
    try {
      const { filename } = req.params;

      if (
        typeof filename !== "string" ||
        filename.length === 0 ||
        filename.includes("\0") ||
        filename.includes("/") ||
        filename.includes("\\") ||
        path.basename(filename) !== filename ||
        !SAFE_FILENAME_REGEX.test(filename)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid filename.",
        });
      }

      let target;
      try {
        target = buildBunnyFileUrl(filename);
      } catch (configError) {
        console.error("Bunny Storage config error:", configError.message);
        return res.status(503).json({
          success: false,
          message: "Private file storage is not configured.",
        });
      }

      const bunnyResponse = await fetch(target.url, {
        method: "GET",
        headers: {
          AccessKey: target.password,
        },
      });

      if (bunnyResponse.status === 404) {
        return res.status(404).json({
          success: false,
          message: "File not found.",
        });
      }

      if (!bunnyResponse.ok || !bunnyResponse.body) {
        return res.status(502).json({
          success: false,
          message: "Unable to retrieve private file.",
        });
      }

      const ext = path.extname(filename).toLowerCase();
      const contentType = MIME_BY_EXT[ext] || "application/octet-stream";

      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox");
      res.setHeader(
        "Cache-Control",
        "private, no-store, no-cache, must-revalidate"
      );
      res.setHeader("Pragma", "no-cache");

      const contentLength = bunnyResponse.headers.get("content-length");
      if (contentLength && /^\d+$/.test(contentLength)) {
        res.setHeader("Content-Length", contentLength);
      }

      const nodeStream = Readable.fromWeb(bunnyResponse.body);
      nodeStream.on("error", (streamError) => {
        if (!res.headersSent) {
          return next(streamError);
        }
        res.destroy(streamError);
      });

      return nodeStream.pipe(res);
    } catch (error) {
      return next(error);
    }
  }
);

module.exports = privateFilesRouter;
