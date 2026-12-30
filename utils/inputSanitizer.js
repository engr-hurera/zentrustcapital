"use strict";

const net = require("net");
const mongoose = require("mongoose");

// ============================================================
// CONSTANTS & LINEAR-TIME ANCHOR-STRICT REGEXES (ZERO ReDoS)
// ============================================================

const INVISIBLE_AND_CONTROL_WITH_NEWLINES_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const INVISIBLE_AND_CONTROL_SINGLE_LINE_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const DANGEROUS_MARKUP_PATTERNS = [
  "<script",
  "</script",
  "javascript:",
  "vbscript:",
  "data:text/html",
  "onerror=",
  "onload=",
  "onclick=",
  "onmouseover=",
  "onfocus=",
  "onblur=",
  "onchange=",
  "onsubmit=",
  "expression(",
];

const PERSON_NAME_RE = /^[\p{L}\p{M} .'-]{2,80}$/u;
const PHONE_STRICT_RE = /^\+?[0-9][0-9\s()-]{6,21}$/;
const COUNTRY_STRICT_RE = /^[\p{L}\p{M} .'-]{2,64}$/u;
const SLUG_STRICT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OBJECT_ID_STRICT_RE = /^[a-fA-F0-9]{24}$/;
const MT5_LOGIN_STRICT_RE = /^[A-Za-z0-9_-]{3,32}$/;
const TX_ID_STRICT_RE = /^[A-Za-z0-9._:/-]{4,120}$/;
const OTP_STRICT_RE = /^\d{6}$/;
const RESET_TOKEN_STRICT_RE = /^[a-fA-F0-9]{64}$/;
const SUB_ID_PARAM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_LOCAL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_RE = /^[A-Za-z0-9-]+$/;
const DOMAIN_TLD_RE = /^[A-Za-z]{2,63}$/;
const SIGNAL_SYMBOL_RE = /^[A-Za-z0-9/_.-]{2,20}$/;
const SIGNAL_LEVEL_RE = /^[0-9]+(?:\.[0-9]{1,8})?$/;
const MONEY_STRING_RE = /^\d+(?:\.\d{1,2})?$/;
const DECIMAL_LOT_RE = /^\d+(?:\.\d{1,2})?$/;
const CLIENT_IP_CHAR_RE = /^[0-9a-fA-F:.]{3,64}$/;

const TRC20_ADDRESS_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const WIRE_DETAILS_RE = /^[A-Za-z0-9\s.,:/()#-]{8,240}$/;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_SANITIZE_DEPTH = 8;
const MAX_KEYS_PER_OBJECT = 200;
const MAX_USER_KNOWN_IPS = 25;

// ============================================================
// CORE STRING HELPERS
// ============================================================

const ZERO_WIDTH_AND_BIDI_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

function stripInvisibleChars(str, allowNewlines = false) {
  return String(str)
    .replace(ZERO_WIDTH_AND_BIDI_RE, "")
    .replace(
      allowNewlines
        ? INVISIBLE_AND_CONTROL_WITH_NEWLINES_RE
        : INVISIBLE_AND_CONTROL_SINGLE_LINE_RE,
      allowNewlines ? "" : " "
    );
}

function hasDangerousMarkup(str) {
  if (typeof str !== "string" || !str) return false;
  const lower = str.toLowerCase();
  for (let i = 0; i < DANGEROUS_MARKUP_PATTERNS.length; i += 1) {
    if (lower.includes(DANGEROUS_MARKUP_PATTERNS[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Rejects non-strings, enforces hard max scan length BEFORE NFKC/regex,
 * normalizes NFKC, and removes invisible/zero-width/control characters.
 */
function prepareRawString(val, { maxScan = 4096, allowNewlines = false, trim = true } = {}) {
  if (typeof val !== "string") {
    return null;
  }
  if (val.length > maxScan) {
    return null;
  }
  let cleaned = val.normalize("NFKC");
  cleaned = stripInvisibleChars(cleaned, allowNewlines);
  if (allowNewlines) {
    cleaned = cleaned.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }
  if (trim) {
    cleaned = cleaned.trim();
  }
  return cleaned;
}

function escapeRegexLiteral(value) {
  return String(value ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ============================================================
// DOMAIN VALIDATORS (LINEAR TIME)
// ============================================================

function sanitizeStrictText(
  val,
  { min = 0, max = 500, allowNewlines = false, rejectMarkup = true } = {}
) {
  if (typeof val !== "string") {
    return { valid: false, value: "", reason: "Invalid text input." };
  }
  // Allow slight headroom for invisible chars removed during normalization, still bounded
  const maxScan = Math.min(Math.max(max * 2, max + 128), 65536);
  const cleaned = prepareRawString(val, { maxScan, allowNewlines, trim: true });
  if (cleaned === null) {
    return {
      valid: false,
      value: "",
      reason: `Text exceeds maximum allowed length (${max} characters).`,
    };
  }
  if (rejectMarkup && hasDangerousMarkup(cleaned)) {
    return {
      valid: false,
      value: "",
      reason: "Input contains disallowed script or markup sequences.",
    };
  }
  if (cleaned.length < min) {
    return {
      valid: false,
      value: cleaned,
      reason:
        min === 1
          ? "This field is required."
          : `Must be at least ${min} characters.`,
    };
  }
  if (cleaned.length > max) {
    return {
      valid: false,
      value: cleaned.slice(0, max),
      reason: `Must be ${max} characters or fewer.`,
    };
  }
  return { valid: true, value: cleaned };
}

function cleanOptionalText(val, max = 300, allowNewlines = false) {
  if (typeof val !== "string") return "";
  const maxScan = Math.min(Math.max(max * 2, max + 64), 32768);
  const raw = val.length > maxScan ? val.slice(0, maxScan) : val;
  const cleaned = stripInvisibleChars(raw.normalize("NFKC"), allowNewlines).trim();
  if (hasDangerousMarkup(cleaned)) {
    return "";
  }
  return cleaned.slice(0, max);
}

function validateEmailStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 320, allowNewlines: false, trim: true });
  if (cleaned === null || !cleaned || cleaned.length > 254) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  if (hasDangerousMarkup(cleaned)) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  const atIndex = cleaned.indexOf("@");
  if (atIndex <= 0 || atIndex !== cleaned.lastIndexOf("@")) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  const local = cleaned.slice(0, atIndex);
  const domain = cleaned.slice(atIndex + 1).toLowerCase();
  if (local.length > 64 || domain.length < 3 || domain.length > 253) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  if (
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !EMAIL_LOCAL_RE.test(local)
  ) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  const labels = domain.split(".");
  if (labels.length < 2) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i];
    if (
      label.length < 1 ||
      label.length > 63 ||
      label.startsWith("-") ||
      label.endsWith("-") ||
      !DOMAIN_LABEL_RE.test(label)
    ) {
      return { valid: false, value: "", reason: "Please enter a valid email address." };
    }
  }
  const tld = labels[labels.length - 1];
  if (!DOMAIN_TLD_RE.test(tld)) {
    return { valid: false, value: "", reason: "Please enter a valid email address." };
  }
  return { valid: true, value: `${local}@${domain}` };
}

function validatePersonName(val) {
  const cleaned = prepareRawString(val, { maxScan: 160, allowNewlines: false, trim: true });
  if (cleaned === null || !PERSON_NAME_RE.test(cleaned) || hasDangerousMarkup(cleaned)) {
    return {
      valid: false,
      value: "",
      reason: "Name must be 2–80 characters using letters, spaces, periods, apostrophes, or hyphens.",
    };
  }
  return { valid: true, value: cleaned.replace(/ {2,}/g, " ") };
}

function validatePhoneStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 64, allowNewlines: false, trim: true });
  if (cleaned === null || !PHONE_STRICT_RE.test(cleaned)) {
    return {
      valid: false,
      value: "",
      reason: "Please enter a valid phone number (7–22 characters).",
    };
  }
  const digitsOnly = cleaned.replace(/[^0-9]/g, "");
  if (digitsOnly.length < 7 || digitsOnly.length > 16) {
    return {
      valid: false,
      value: "",
      reason: "Phone number must contain between 7 and 16 digits.",
    };
  }
  return { valid: true, value: cleaned };
}

function validateCountryStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 128, allowNewlines: false, trim: true });
  if (cleaned === null || !COUNTRY_STRICT_RE.test(cleaned) || hasDangerousMarkup(cleaned)) {
    return {
      valid: false,
      value: "",
      reason: "Please select a valid country name.",
    };
  }
  return { valid: true, value: cleaned.replace(/ {2,}/g, " ") };
}

function validateSlugStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 180, allowNewlines: false, trim: true });
  if (cleaned === null) {
    return { valid: false, value: "", reason: "Invalid slug." };
  }
  const lowered = cleaned.toLowerCase();
  if (lowered.length < 1 || lowered.length > 120 || !SLUG_STRICT_RE.test(lowered)) {
    return { valid: false, value: "", reason: "Invalid slug format." };
  }
  return { valid: true, value: lowered };
}

function validateObjectIdStrict(val) {
  if (typeof val !== "string") {
    return { valid: false, value: "" };
  }
  const trimmed = val.trim();
  if (!OBJECT_ID_STRICT_RE.test(trimmed) || !mongoose.Types.ObjectId.isValid(trimmed)) {
    return { valid: false, value: "" };
  }
  return { valid: true, value: trimmed };
}

function validateMt5LoginStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 64, allowNewlines: false, trim: true });
  if (cleaned === null || !MT5_LOGIN_STRICT_RE.test(cleaned)) {
    return { valid: false, value: "", reason: "Invalid MT5 account login." };
  }
  return { valid: true, value: cleaned };
}

function validateTxIdStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 180, allowNewlines: false, trim: true });
  if (cleaned === null || !TX_ID_STRICT_RE.test(cleaned)) {
    return {
      valid: false,
      value: "",
      reason: "Transaction ID must be 4–120 valid characters (letters, numbers, ., _, :, /, -).",
    };
  }
  return { valid: true, value: cleaned };
}

function validateOtpStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 24, allowNewlines: false, trim: true });
  if (cleaned === null || !OTP_STRICT_RE.test(cleaned)) {
    return { valid: false, value: "", reason: "Please enter a valid 6-digit code." };
  }
  return { valid: true, value: cleaned };
}

function validateResetTokenStrict(val) {
  if (typeof val !== "string") {
    return { valid: false, value: "" };
  }
  const trimmed = val.trim();
  if (!RESET_TOKEN_STRICT_RE.test(trimmed)) {
    return { valid: false, value: "" };
  }
  return { valid: true, value: trimmed };
}

function validateSubIdParamStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 96, allowNewlines: false, trim: true });
  if (cleaned === null || !SUB_ID_PARAM_RE.test(cleaned)) {
    return { valid: false, value: "", reason: "Sub-ID parameter may only contain letters, numbers, underscores, and hyphens (max 64)." };
  }
  return { valid: true, value: cleaned };
}

function validateSignalSymbolStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 40, allowNewlines: false, trim: true });
  if (cleaned === null || !SIGNAL_SYMBOL_RE.test(cleaned)) {
    return { valid: false, value: "", reason: "Signal symbol must be 2–20 valid characters." };
  }
  return { valid: true, value: cleaned.toUpperCase() };
}

function validateSignalLevelStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 40, allowNewlines: false, trim: true });
  if (cleaned === null || !SIGNAL_LEVEL_RE.test(cleaned)) {
    return { valid: false, value: "", reason: "Signal price level must be a valid positive number." };
  }
  return { valid: true, value: cleaned };
}

function computeAddressFingerprint(val) {
  if (typeof val !== "string") return "";
  const cleaned = val
    .normalize("NFKC")
    .replace(INVISIBLE_AND_CONTROL_SINGLE_LINE_RE, "")
    .replace(/[\s-]+/g, "")
    .toLowerCase();
  return cleaned.length >= 6 ? cleaned.slice(0, 240) : "";
}

function validateWithdrawalDestination(method, val) {
  const safeMethod = typeof method === "string" ? method.trim() : "";
  const allowNewlines = safeMethod === "WIRE";
  const cleaned = prepareRawString(val, { maxScan: 512, allowNewlines, trim: true });
  if (cleaned === null || !cleaned || hasDangerousMarkup(cleaned)) {
    return {
      valid: false,
      value: "",
      addressFingerprint: "",
      reason: "Please provide valid destination wallet or bank wire details.",
    };
  }

  if (safeMethod === "USDT_TRC20") {
    if (!TRC20_ADDRESS_RE.test(cleaned)) {
      return {
        valid: false,
        value: "",
        addressFingerprint: "",
        reason: "Invalid USDT (TRC20) wallet address. It must start with 'T' and be 34 Base58 characters.",
      };
    }
  } else if (safeMethod === "USDT_BEP20" || safeMethod === "USDT_ERC20") {
    if (!EVM_ADDRESS_RE.test(cleaned)) {
      return {
        valid: false,
        value: "",
        addressFingerprint: "",
        reason: `Invalid ${safeMethod === "USDT_BEP20" ? "BEP20" : "ERC20"} wallet address. It must start with '0x' followed by 40 hexadecimal characters.`,
      };
    }
  } else if (safeMethod === "WIRE") {
    if (!WIRE_DETAILS_RE.test(cleaned)) {
      return {
        valid: false,
        value: "",
        addressFingerprint: "",
        reason: "Bank wire details must be 8–240 characters using letters, numbers, spaces, and basic punctuation (.,:/()#-).",
      };
    }
  } else {
    return {
      valid: false,
      value: "",
      addressFingerprint: "",
      reason: "Please select a valid withdrawal method.",
    };
  }

  return {
    valid: true,
    value: cleaned,
    addressFingerprint: computeAddressFingerprint(cleaned),
  };
}

function isPrivateOrBlockedHost(hostname) {
  const raw = String(hostname || "").trim().toLowerCase();
  if (!raw) return true;
  // Strip IPv6 brackets if present from URL.hostname
  const host = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;

  if (
    host === "localhost" ||
    host === "metadata.google.internal" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  const ipFamily = net.isIP(host);
  if (ipFamily === 4 || ipFamily === 6) {
    // Reject all literal IP hosts for external URLs (prevents private/loopback/metadata/rebinding)
    return true;
  }

  // Reject decimal/hex integer IP tricks like 2130706433 or 0x7f000001
  if (/^(?:\d+|0x[a-f0-9]+)$/i.test(host)) {
    return true;
  }

  return false;
}

function validateHttpsUrlStrict(val) {
  const cleaned = prepareRawString(val, { maxScan: 2048, allowNewlines: false, trim: true });
  if (cleaned === null || !cleaned || cleaned.length > 2048 || hasDangerousMarkup(cleaned)) {
    return { valid: false, value: "", reason: "Please enter a valid https:// URL." };
  }
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch (_err) {
    return { valid: false, value: "", reason: "Please enter a valid https:// URL." };
  }
  if (parsed.protocol !== "https:") {
    return { valid: false, value: "", reason: "URL must begin with https://." };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, value: "", reason: "URL must not include embedded credentials." };
  }
  if (!parsed.hostname || isPrivateOrBlockedHost(parsed.hostname)) {
    return {
      valid: false,
      value: "",
      reason: "URL cannot target localhost, private networks, or raw IP addresses.",
    };
  }
  if (!parsed.hostname.includes(".")) {
    return { valid: false, value: "", reason: "URL must use a fully qualified domain name." };
  }
  return { valid: true, value: parsed.toString() };
}

function validateSafeMediaUrl(val) {
  const cleaned = prepareRawString(val, { maxScan: 2048, allowNewlines: false, trim: true });
  if (cleaned === null || !cleaned) {
    return { valid: false, value: "", reason: "Invalid media URL." };
  }
  if (cleaned.startsWith("/") && !cleaned.startsWith("//") && !cleaned.startsWith("/\\")) {
    if (hasDangerousMarkup(cleaned) || cleaned.includes("..")) {
      return { valid: false, value: "", reason: "Invalid local media path." };
    }
    return { valid: true, value: cleaned };
  }
  return validateHttpsUrlStrict(cleaned);
}

function validateMoneyCents(val, { minCents = 100, maxCents = 100000000 } = {}) {
  let str = "";
  if (typeof val === "string") {
    const cleaned = prepareRawString(val, { maxScan: 32, allowNewlines: false, trim: true });
    if (cleaned === null) {
      return { valid: false, cents: 0, dollars: 0, reason: "Invalid monetary amount." };
    }
    str = cleaned;
  } else if (typeof val === "number") {
    if (!Number.isFinite(val) || val < 0) {
      return { valid: false, cents: 0, dollars: 0, reason: "Invalid monetary amount." };
    }
    str = String(val);
    if (str.includes("e") || str.includes("E")) {
      return { valid: false, cents: 0, dollars: 0, reason: "Scientific notation is not allowed." };
    }
  } else {
    return { valid: false, cents: 0, dollars: 0, reason: "Invalid monetary amount." };
  }

  if (!MONEY_STRING_RE.test(str)) {
    return {
      valid: false,
      cents: 0,
      dollars: 0,
      reason: "Enter a positive amount with at most 2 decimal places.",
    };
  }

  const [wholePart, fracPart = ""] = str.split(".");
  const wholeNum = Number(wholePart);
  const fracNum = Number(fracPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(wholeNum) || !Number.isSafeInteger(fracNum)) {
    return { valid: false, cents: 0, dollars: 0, reason: "Amount is out of range." };
  }
  const cents = wholeNum * 100 + fracNum;
  if (!Number.isSafeInteger(cents) || cents < minCents || cents > maxCents) {
    return {
      valid: false,
      cents: 0,
      dollars: 0,
      reason: `Amount must be between $${(minCents / 100).toFixed(2)} and $${(maxCents / 100).toFixed(2)}.`,
    };
  }
  return { valid: true, cents, dollars: cents / 100 };
}

function validateLotSize(val, { min = 0.01, max = 100 } = {}) {
  if (typeof val !== "string" && typeof val !== "number") {
    return { valid: false, value: 0, reason: "Invalid lot size." };
  }
  const str = typeof val === "string"
    ? prepareRawString(val, { maxScan: 16, allowNewlines: false, trim: true })
    : (Number.isFinite(val) ? String(val) : null);
  if (str === null || !DECIMAL_LOT_RE.test(str)) {
    return { valid: false, value: 0, reason: "Lot size must be a valid number with up to 2 decimals." };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < min || num > max) {
    return { valid: false, value: 0, reason: `Lot size must be between ${min} and ${max}.` };
  }
  return { valid: true, value: Math.round(num * 100) / 100 };
}

// ============================================================
// CANONICAL CLIENT IP HELPERS & USER IP HISTORY RECORDER
// ============================================================

function normalizeClientIp(rawIp) {
  if (typeof rawIp !== "string") return "";
  let candidate = rawIp.trim();
  if (!candidate) return "";
  if (candidate.toLowerCase().startsWith("::ffff:")) {
    candidate = candidate.slice(7);
  }
  if (!CLIENT_IP_CHAR_RE.test(candidate)) return "";
  if (!net.isIP(candidate)) return "";
  return candidate.slice(0, 64);
}

function extractClientIp(req) {
  const xff = req?.headers?.["x-forwarded-for"];
  const rawXff = Array.isArray(xff) ? xff[0] : xff;
  if (typeof rawXff === "string" && rawXff.trim()) {
    const first = rawXff.split(",")[0];
    const normalized = normalizeClientIp(first);
    if (normalized) return normalized;
  }
  return normalizeClientIp(req?.ip || req?.socket?.remoteAddress || "");
}

function isPublicIp(ip) {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b, c] = parts;
    if (a === 0) return false;
    if (a === 10) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 192 && b === 168) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false;
    return true;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return false;
    if (lower.startsWith("::ffff:")) return false;
    if (/^(fc|fd)/i.test(lower)) return false;
    if (/^fe[89ab]/i.test(lower)) return false;
    if (lower.startsWith("ff")) return false;
    if (/^2001:0?db8:/i.test(lower)) return false;
    if (/^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(lower)) return false;
    return true;
  }
  return false;
}

/**
 * Non-blocking helper that persists validated registrationIp, lastLoginIp,
 * and deduplicated knownIps (capped at 25 newest entries) on User.
 */
async function recordUserIp(UserModel, userId, rawIp, { isRegistration = false, isLogin = false } = {}) {
  try {
    if (!UserModel || !userId) return;
    const safeIp = normalizeClientIp(rawIp);
    if (!safeIp) return;
    const idCheck = validateObjectIdStrict(String(userId));
    if (!idCheck.valid) return;

    const existing = await UserModel.findById(idCheck.value)
      .select("+registrationIp +lastLoginIp +knownIps")
      .lean();
    if (!existing) return;

    const updates = {};
    if (isRegistration || !existing.registrationIp) {
      updates.registrationIp = safeIp;
    }
    if (isLogin) {
      updates.lastLoginIp = safeIp;
    }

    const currentKnown = Array.isArray(existing.knownIps)
      ? existing.knownIps.filter((ip) => Boolean(normalizeClientIp(ip)))
      : [];
    const deduped = currentKnown.filter((ip) => ip !== safeIp);
    deduped.push(safeIp);
    updates.knownIps = deduped.slice(-MAX_USER_KNOWN_IPS);

    await UserModel.updateOne({ _id: idCheck.value }, { $set: updates });
  } catch (err) {
    console.error("User IP history update skipped:", err.message);
  }
}

// ============================================================
// GLOBAL EXPRESS NOSQL & PROTOTYPE POLLUTION GUARD MIDDLEWARE
// ============================================================

function isForbiddenKey(key) {
  if (typeof key !== "string") return true;
  if (FORBIDDEN_KEYS.has(key)) return true;
  if (key.startsWith("$") || key.includes(".") || key.includes("\0")) return true;
  return false;
}

function inspectAndSanitizeContainer(value, depth = 0) {
  if (depth > MAX_SANITIZE_DEPTH) {
    return { rejected: true, reason: "Request nesting depth exceeded." };
  }
  if (value === null || value === undefined) {
    return { rejected: false, value };
  }
  if (typeof value === "string") {
    return {
      rejected: false,
      value: value.replace(INVISIBLE_AND_CONTROL_WITH_NEWLINES_RE, ""),
    };
  }
  if (typeof value !== "object") {
    return { rejected: false, value };
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_KEYS_PER_OBJECT) {
      return { rejected: true, reason: "Request array exceeded maximum size." };
    }
    const cleanArr = [];
    for (let i = 0; i < value.length; i += 1) {
      const res = inspectAndSanitizeContainer(value[i], depth + 1);
      if (res.rejected) return res;
      cleanArr.push(res.value);
    }
    return { rejected: false, value: cleanArr };
  }

  const keys = Object.keys(value);
  if (keys.length > MAX_KEYS_PER_OBJECT) {
    return { rejected: true, reason: "Request object exceeded maximum keys." };
  }

  const cleanObj = {};
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (isForbiddenKey(k)) {
      return { rejected: true, reason: "Disallowed request key detected." };
    }
    const res = inspectAndSanitizeContainer(value[k], depth + 1);
    if (res.rejected) return res;
    cleanObj[k] = res.value;
  }
  return { rejected: false, value: cleanObj };
}

function createRequestSanitizer() {
  return function sanitizeRequestInputs(req, res, next) {
    const targets = ["body", "query", "params"];
    for (let i = 0; i < targets.length; i += 1) {
      const name = targets[i];
      const container = req[name];
      if (!container || typeof container !== "object") continue;

      const result = inspectAndSanitizeContainer(container, 0);
      if (result.rejected) {
        return res.status(400).json({
          success: false,
          message: "Invalid request payload.",
        });
      }

      try {
        Object.defineProperty(req, name, {
          value: result.value,
          configurable: true,
          enumerable: true,
          writable: true,
        });
      } catch (_err) {
        // Fallback: ignore if host object forbids redefining property
      }
    }
    return next();
  };
}

module.exports = {
  // Constants
  MAX_USER_KNOWN_IPS,
  // Helpers
  stripInvisibleChars,
  hasDangerousMarkup,
  prepareRawString,
  escapeRegexLiteral,
  // Validators
  sanitizeStrictText,
  cleanOptionalText,
  validateEmailStrict,
  validatePersonName,
  validatePhoneStrict,
  validateCountryStrict,
  validateSlugStrict,
  validateObjectIdStrict,
  validateMt5LoginStrict,
  validateTxIdStrict,
  validateOtpStrict,
  validateResetTokenStrict,
  validateSubIdParamStrict,
  validateSignalSymbolStrict,
  validateSignalLevelStrict,
  computeAddressFingerprint,
  validateWithdrawalDestination,
  isPrivateOrBlockedHost,
  validateHttpsUrlStrict,
  validateSafeMediaUrl,
  validateMoneyCents,
  validateLotSize,
  // IP helpers
  normalizeClientIp,
  extractClientIp,
  isPublicIp,
  recordUserIp,
  // Middleware
  isForbiddenKey,
  createRequestSanitizer,
};
