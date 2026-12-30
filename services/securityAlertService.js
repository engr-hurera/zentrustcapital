const mongoose = require("mongoose");
const SecurityAlert = require("../models/SecurityAlert");

const ALLOWED_SEVERITIES = new Set(["critical", "high", "warning"]);
const ALLOWED_CATEGORIES = new Set([
  "withdrawal_fraud",
  "otp_lockout",
  "mt5_password_reset",
  "injection_blocked",
  "kyc_revoked",
]);

function sanitizeInternalActionUrl(rawUrl) {
  const raw = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!raw || !/^\/(?!\/|\\)/.test(raw)) {
    return "/admin/security-alerts";
  }
  return raw.slice(0, 240);
}

/**
 * Non-blocking helper to persist a validated SecurityAlert record.
 */
async function createSafeSecurityAlert({
  severity = "high",
  category,
  title,
  summary,
  user = null,
  referenceCode = "",
  clientIp = "",
  actionUrl = "/admin/security-alerts",
  dedupeOpenByRef = false,
} = {}) {
  try {
    const safeCategory = String(category || "").trim();
    if (!ALLOWED_CATEGORIES.has(safeCategory)) {
      return null;
    }

    const safeSeverity = ALLOWED_SEVERITIES.has(severity) ? severity : "high";
    const safeTitle = String(title || "Security Alert").trim().slice(0, 140);
    const safeSummary = String(summary || "A security event requires admin review.")
      .trim()
      .slice(0, 500);
    const safeRef = String(referenceCode || "").trim().slice(0, 120);
    const safeIp = String(clientIp || "").trim().slice(0, 64);
    const safeActionUrl = sanitizeInternalActionUrl(actionUrl);
    const safeUser = user && mongoose.isValidObjectId(user) ? user : null;

    if (dedupeOpenByRef && safeRef) {
      const existing = await SecurityAlert.findOne({
        category: safeCategory,
        referenceCode: safeRef,
        status: "open",
      })
        .select("_id")
        .lean();
      if (existing) {
        return existing;
      }
    }

    return await SecurityAlert.create({
      severity: safeSeverity,
      category: safeCategory,
      title: safeTitle,
      summary: safeSummary,
      user: safeUser,
      referenceCode: safeRef,
      clientIp: safeIp,
      actionUrl: safeActionUrl,
      status: "open",
    });
  } catch (err) {
    console.error("[SecurityAlert write failed]", err && err.message ? err.message : err);
    return null;
  }
}

/**
 * Non-blocking helper to auto-resolve open alerts matching category + referenceCode.
 */
async function resolveSecurityAlertsByRef({
  category,
  referenceCode,
  resolvedBy = null,
  resolutionNote = "",
} = {}) {
  try {
    const safeCategory = String(category || "").trim();
    const safeRef = String(referenceCode || "").trim().slice(0, 120);
    if (!ALLOWED_CATEGORIES.has(safeCategory) || !safeRef) {
      return 0;
    }

    const safeAdmin = resolvedBy && mongoose.isValidObjectId(resolvedBy) ? resolvedBy : null;
    const safeNote = String(resolutionNote || "").trim().slice(0, 300);

    const res = await SecurityAlert.updateMany(
      {
        category: safeCategory,
        referenceCode: safeRef,
        status: "open",
      },
      {
        $set: {
          status: "resolved",
          resolvedBy: safeAdmin,
          resolvedAt: new Date(),
          resolutionNote: safeNote,
        },
      }
    );
    return Number(res?.modifiedCount || 0);
  } catch (err) {
    console.error("[SecurityAlert auto-resolve failed]", err && err.message ? err.message : err);
    return 0;
  }
}

module.exports = {
  sanitizeInternalActionUrl,
  createSafeSecurityAlert,
  resolveSecurityAlertsByRef,
};
