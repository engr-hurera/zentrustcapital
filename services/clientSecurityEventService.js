const mongoose = require("mongoose");
const ClientSecurityEvent = require("../models/ClientSecurityEvent");

const ALLOWED_SEVERITIES = new Set(["info", "warning", "critical"]);

function clampText(value, maxLen) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLen);
}

/**
 * Non-blocking helper that records a plain-English client security event
 * with an optional safety/learning tip. Never throws into calling flows.
 */
async function createSafeClientSecurityEvent({
  user,
  severity = "info",
  title,
  message,
  learningTip = "",
  ipAddress = "",
}) {
  try {
    if (!user || !mongoose.isValidObjectId(user)) return null;
    const safeTitle = clampText(title, 140);
    const safeMessage = clampText(message, 500);
    if (!safeTitle || !safeMessage) return null;

    const safeSeverity = ALLOWED_SEVERITIES.has(String(severity))
      ? String(severity)
      : "info";

    return await ClientSecurityEvent.create({
      user,
      severity: safeSeverity,
      title: safeTitle,
      message: safeMessage,
      learningTip: clampText(learningTip, 400),
      ipAddress: clampText(ipAddress, 80),
      isRead: false,
      createdAt: new Date(),
    });
  } catch (err) {
    console.error("[ClientSecurityEvent] Failed to persist:", err.message);
    return null;
  }
}

module.exports = {
  createSafeClientSecurityEvent,
};
