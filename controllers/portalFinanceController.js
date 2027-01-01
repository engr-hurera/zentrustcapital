const crypto = require("crypto");
const mongoose = require("mongoose");
const QRCode = require("qrcode");
const User = require("../models/user");
const KycSubmission = require("../models/KycSubmission");
const Mt5Account = require("../models/Mt5Account");
const AppSetting = require("../models/AppSetting");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const ProfileChangeRequest = require("../models/ProfileChangeRequest");
const Deposit = require("../models/Deposit");
const Withdrawal = require("../models/Withdrawal");
const InternalTransfer = require("../models/InternalTransfer");
const Signal = require("../models/Signal");
const MasterTrader = require("../models/MasterTrader");
const CopySubscription = require("../models/CopySubscription");
const SecurityAlert = require("../models/SecurityAlert");
const SupportTicket = require("../models/SupportTicket");
const ContactMessage = require("../models/ContactMessage");
const ClientSecurityEvent = require("../models/ClientSecurityEvent");
const EducationLesson = require("../models/EducationLesson");
const Broker = require("../models/Admin/broker");
const Article = require("../models/Admin/Article");
const {
  createSafeSecurityAlert,
  sanitizeInternalActionUrl,
} = require("../services/securityAlertService");
const {
  createSafeClientSecurityEvent,
} = require("../services/clientSecurityEventService");
const {
  getSiteName,
  buildInstitutionalEmail,
  buildWithdrawalSubmittedEmail,
  sendEmail,
  sendAdminAlertEmail,
} = require("../services/emailServices");
const { attachMt5DepositLedgers } = require("./portalKycMt5Controller");
const {
  uploadToBunnyStorage,
  deleteFromBunnyStorage,
} = require("../middleware/privateUpload");
const {
  resolveNotificationHref,
  invalidatePublicSiteSettingsCache,
  formatPortalDateTime,
  getAdminPendingBadges,
  getClientPendingBadges,
  buildActiveSignalQuery,
} = require("../middleware/portalContext");
const { getLiveQuotes } = require("../services/marketApiService");
const countries = require("../helpers/countries");
const { normalizeEmail } = require("../helpers/emailNormalizer");
const {
  getAccountAvailableBalance,
  summarizeAccountFunds,
} = require("../services/mt5Service");
const {
  sanitizeStrictText,
  cleanOptionalText,
  escapeRegexLiteral,
  validateEmailStrict,
  validatePersonName,
  validatePhoneStrict,
  validateCountryStrict,
  validateObjectIdStrict,
  validateMt5LoginStrict,
  validateTxIdStrict,
  validateOtpStrict,
  computeAddressFingerprint,
  validateWithdrawalDestination,
  validateMoneyCents,
  validateLotSize,
  validateHttpsUrlStrict,
  validateSignalSymbolStrict,
  validateSignalLevelStrict,
  normalizeClientIp,
  extractClientIp,
  isPublicIp,
  recordUserIp,
} = require("../utils/inputSanitizer");

const ALLOWED_COUNTRY_NAMES = new Set(countries.map((c) => c.name));
const ALLOWED_USER_STATUSES = ["active", "suspended"];
const ALLOWED_ACCOUNT_TYPES = ["Standard", "Pro", "ECN", "Raw Spread", "Cent", "Islamic"];
const ALLOWED_LEVERAGES = ["1:50", "1:100", "1:200", "1:500", "1:1000", "1:2000"];
const ALLOWED_CURRENCIES = ["USD", "EUR", "GBP"];

const ALLOWED_METHODS = ["USDT_TRC20", "USDT_BEP20", "USDT_ERC20", "WIRE"];
const ALLOWED_DIRECTIONS = ["BUY", "SELL"];
const ALLOWED_SIGNAL_STATUSES = ["active", "hit_tp", "hit_sl", "closed", "expired"];
const SIGNAL_EXPIRY_OPTIONS = [
  { value: "12h", label: "12 Hours", hours: 12 },
  { value: "24h", label: "24 Hours", hours: 24 },
  { value: "48h", label: "48 Hours", hours: 48 },
  { value: "none", label: "No Auto-Expiry", hours: null },
];
const SIGNAL_EXPIRY_MAP = new Map(SIGNAL_EXPIRY_OPTIONS.map((opt) => [opt.value, opt]));
const ALLOWED_TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"];
const ALLOWED_HISTORY_FILTERS = ["all", "deposits", "withdrawals", "transfers"];

function getEffectiveSignalStatus(signal, nowMs = Date.now()) {
  const rawStatus = String(signal?.status || "active").trim().toLowerCase();
  if (!ALLOWED_SIGNAL_STATUSES.includes(rawStatus)) {
    return "expired";
  }
  if (rawStatus === "active" && signal?.expiresAt) {
    const expMs = new Date(signal.expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return "expired";
    }
  }
  return rawStatus;
}

function enrichSignalForView(signal, nowMs = Date.now()) {
  const rawStatus = String(signal?.status || "active").trim().toLowerCase();
  const effectiveStatus = getEffectiveSignalStatus(signal, nowMs);
  const expiresDate = signal?.expiresAt ? new Date(signal.expiresAt) : null;
  const hasValidExpiry = Boolean(expiresDate && Number.isFinite(expiresDate.getTime()));
  return {
    ...signal,
    rawStatus,
    status: effectiveStatus,
    effectiveStatus,
    isActive: effectiveStatus === "active",
    isExpired: effectiveStatus === "expired",
    createdAtFormatted: signal?.createdAt ? formatPortalDateTime(signal.createdAt) : "—",
    expiresAt: hasValidExpiry ? expiresDate : null,
    expiresAtFormatted: hasValidExpiry ? formatPortalDateTime(expiresDate) : "",
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizePlainString(raw, maxLen = 300) {
  return cleanOptionalText(raw, maxLen, false);
}

const IP_INTEL_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const IP_INTEL_MAX_CACHE = 500;
const ipIntelCache = new Map();

function setIpIntelCache(ip, entry) {
  if (ipIntelCache.size >= IP_INTEL_MAX_CACHE) {
    const oldestKey = ipIntelCache.keys().next().value;
    if (oldestKey !== undefined) {
      ipIntelCache.delete(oldestKey);
    }
  }
  ipIntelCache.set(ip, { ...entry, expiresAt: Date.now() + IP_INTEL_TTL_MS });
}

const HOSTING_VPN_ISP_KEYWORDS = [
  "gthost",
  "globaltelehost",
  "m247",
  "datacamp",
  "digitalocean",
  "amazon",
  "aws",
  "google",
  "cloudflare",
  "hetzner",
  "ovh",
  "vultr",
  "linode",
  "leaseweb",
  "choopa",
  "proton",
  "nord",
  "surfshark",
  "mullvad",
  "windscribe",
  "zenlayer",
  "contabo",
  "scaleway",
];

function isHostingOrVpnIsp(ispText) {
  const lower = String(ispText || "").trim().toLowerCase();
  if (!lower) return false;
  return HOSTING_VPN_ISP_KEYWORDS.some((kw) => lower.includes(kw));
}

async function lookupIpIntelligence(rawIp) {
  const safeIp = normalizeClientIp(rawIp);
  if (!safeIp || !isPublicIp(safeIp)) {
    return { ipIsVpn: false, ipIsp: "" };
  }

  const cached = ipIntelCache.get(safeIp);
  if (cached && cached.expiresAt > Date.now()) {
    const cachedIsp = cached.ipIsp || "";
    return {
      ipIsVpn: Boolean(cached.ipIsVpn || isHostingOrVpnIsp(cachedIsp)),
      ipIsp: cachedIsp,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3500);
  try {
    const endpoint = `https://ipwho.is/${encodeURIComponent(safeIp)}`;
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ipIsVpn: false, ipIsp: "" };
    }
    const data = await response.json();
    if (!data || data.success === false) {
      return { ipIsVpn: false, ipIsp: "" };
    }
    const sec = data.security || {};
    const conn = data.connection || {};
    const rawIsp = String(conn.isp || conn.org || data.isp || "");
    const rawCombined = `${conn.isp || ""} ${conn.org || ""} ${data.isp || ""} ${data.org || ""}`;
    const connTypeIsHosting =
      String(conn.type || data.type || "").trim().toLowerCase() === "hosting";
    const ipIsp = sanitizePlainString(rawIsp, 120);
    const ipIsVpn = Boolean(
      sec.vpn ||
        sec.proxy ||
        sec.tor ||
        sec.hosting ||
        connTypeIsHosting ||
        isHostingOrVpnIsp(rawCombined)
    );
    const result = { ipIsVpn, ipIsp };
    setIpIntelCache(safeIp, result);
    return result;
  } catch (_err) {
    return { ipIsVpn: false, ipIsp: "" };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function enrichWithdrawalIpIntel(withdrawalId, rawIp) {
  try {
    const safeIp = normalizeClientIp(rawIp);
    if (!withdrawalId || !safeIp || !isPublicIp(safeIp)) return;
    const intel = await lookupIpIntelligence(safeIp);
    if (intel.ipIsVpn || intel.ipIsp) {
      await Withdrawal.findByIdAndUpdate(withdrawalId, {
        $set: {
          ipIsVpn: Boolean(intel.ipIsVpn),
          ipIsp: sanitizePlainString(intel.ipIsp, 120),
        },
      });
    }
  } catch (err) {
    console.error("Withdrawal IP intel enrichment skipped:", err.message);
  }
}

function sanitizeLoginNumber(raw) {
  const check = validateMt5LoginStrict(raw);
  return check.valid ? check.value : "";
}

function sanitizeMethod(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim();
  return ALLOWED_METHODS.includes(cleaned) ? cleaned : "";
}

function parseAmountCents(raw) {
  const check = validateMoneyCents(raw, { minCents: 100, maxCents: 100000000 });
  return check.valid ? check.cents : null;
}

function parsePositiveAmount(raw) {
  const cents = parseAmountCents(raw);
  return cents === null ? null : cents / 100;
}

function isTransactionUnsupportedError(err) {
  const msg = String(err?.message || "");
  return (
    err?.code === 20 ||
    err?.codeName === "IllegalOperation" ||
    msg.includes("Transaction numbers are only allowed") ||
    msg.includes("does not support transactions") ||
    msg.includes("replica set")
  );
}

async function runWithOptionalTransaction(work) {
  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      if (session) {
        try {
          await session.endSession();
        } catch (_endErr) {
          // ignore cleanup error
        }
        session = null;
      }
      return work(null);
    }
    throw err;
  } finally {
    if (session) {
      try {
        await session.endSession();
      } catch (_endErr) {
        // ignore cleanup error
      }
    }
  }
}

async function releaseReservedBalance({ loginNumber, ownerId, amount, session = null }) {
  const safeLogin = sanitizeLoginNumber(loginNumber);
  const safeAmount = Math.round(Number(amount || 0) * 100) / 100;
  if (!safeLogin || !Number.isFinite(safeAmount) || safeAmount <= 0) return null;

  const filter = { loginNumber: safeLogin, status: "assigned" };
  if (ownerId && mongoose.isValidObjectId(ownerId)) {
    filter.assignedTo = ownerId;
  }
  const options = session ? { session, new: true } : { new: true };

  return Mt5Account.findOneAndUpdate(
    filter,
    [
      {
        $set: {
          reservedBalance: {
            $max: [
              0,
              {
                $round: [
                  {
                    $subtract: [{ $ifNull: ["$reservedBalance", 0] }, safeAmount],
                  },
                  2,
                ],
              },
            ],
          },
        },
      },
    ],
    options
  );
}

async function reserveAvailableBalance({ loginNumber, ownerId, amount }) {
  const safeLogin = sanitizeLoginNumber(loginNumber);
  const safeAmount = Math.round(Number(amount || 0) * 100) / 100;
  if (!safeLogin || !ownerId || !mongoose.isValidObjectId(ownerId) || safeAmount < 1) {
    return null;
  }

  return Mt5Account.findOneAndUpdate(
    {
      loginNumber: safeLogin,
      assignedTo: ownerId,
      status: "assigned",
      $expr: {
        $gte: [
          {
            $round: [
              {
                $subtract: [
                  { $ifNull: ["$balance", 0] },
                  { $ifNull: ["$reservedBalance", 0] },
                ],
              },
              2,
            ],
          },
          safeAmount,
        ],
      },
    },
    { $inc: { reservedBalance: safeAmount } },
    { new: true }
  );
}

function safeQueryMsg(val, maxLen = 220) {
  const cleaned = cleanOptionalText(val, maxLen, false);
  return cleaned || null;
}

async function createSafeAuditLog({ actor, action, targetType, targetId, details }) {
  try {
    await AuditLog.create({
      actor,
      action,
      targetType,
      targetId: String(targetId || ""),
      details: String(details || "").slice(0, 2000),
    });
  } catch (err) {
    console.error("AuditLog write failed:", err.message);
  }
}

function sanitizeNotifLink(link) {
  const raw = typeof link === "string" ? link.trim() : "";
  if (!raw || !/^\/(?!\/)/.test(raw)) return "";
  return raw.slice(0, 240);
}

async function createSafeNotification({ user, title, message, type, link }) {
  try {
    await Notification.create({
      user,
      title,
      message,
      type,
      link: sanitizeNotifLink(link),
    });
  } catch (err) {
    console.error("Notification write failed:", err.message);
  }
}

async function broadcastClientNotifications({ title, message, type, link }) {
  try {
    const clients = await User.find({ role: "user", status: "active" })
      .select("_id")
      .lean();
    if (!clients.length) return;
    const safeLink = sanitizeNotifLink(link);
    await Notification.insertMany(
      clients.map((c) => ({ user: c._id, title, message, type, link: safeLink })),
      { ordered: false }
    );
  } catch (err) {
    console.error("Client broadcast notification failed:", err.message);
  }
}

async function notifyAdmins({ title, message, type, link }) {
  try {
    const admins = await User.find({ role: "admin", status: "active" })
      .select("_id")
      .lean();
    if (!admins.length) return;
    const safeLink = sanitizeNotifLink(link);
    await Notification.insertMany(
      admins.map((a) => ({ user: a._id, title, message, type, link: safeLink })),
      { ordered: false }
    );
  } catch (err) {
    console.error("Admin notification failed:", err.message);
  }
}

async function getAppSettings() {
  const doc = await AppSetting.findOne({ key: "singleton" }).lean();
  return (
    doc || {
      usdtTrc20Address: "",
      usdtBep20Address: "",
      usdtErc20Address: "",
      bankWireDetails: "",
    }
  );
}

async function getOwnedMt5Accounts(userId) {
  const rows = await Mt5Account.find({ assignedTo: userId, status: "assigned" })
    .select("loginNumber serverName accountType leverage currency balance reservedBalance equity")
    .sort({ assignedAt: 1, createdAt: 1 })
    .lean();

  return rows.map((acc) => {
    const balance = Math.round(Number(acc.balance || 0) * 100) / 100;
    const reservedBalance = Math.max(0, Math.round(Number(acc.reservedBalance || 0) * 100) / 100);
    const equity = Math.round(Number(acc.equity || 0) * 100) / 100;
    return {
      ...acc,
      balance,
      reservedBalance,
      availableBalance: getAccountAvailableBalance({ balance, reservedBalance }),
      equity,
    };
  });
}

async function trySendEmail({ to, subject, html }) {
  if (!to) return false;
  try {
    await sendEmail({ to, subject, html });
    return true;
  } catch (err) {
    console.error("Portal email send failed:", err.message);
    return false;
  }
}

// ============================================================
// CLIENT: UNIFIED DASHBOARD & NOTIFICATIONS
// ============================================================

exports.getClientDashboard = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const [
      user,
      accounts,
      deposits,
      withdrawals,
      transfers,
    ] = await Promise.all([
      User.findById(userId)
        .select(
          "fullName email emailVerified clientUid country kycStatus kycRejectionReason tradingPreferences"
        )
        .lean(),
      getOwnedMt5Accounts(userId),
      Deposit.find({ user: userId }).sort({ createdAt: -1 }).limit(5).lean(),
      Withdrawal.find({ user: userId }).select("-clientIp -ipIsVpn -ipIsp -addressFingerprint").sort({ createdAt: -1 }).limit(5).lean(),
      InternalTransfer.find({ user: userId }).sort({ createdAt: -1 }).limit(5).lean(),
    ]);

    const fundsSummary = summarizeAccountFunds(accounts);

    return res.render("client/dashboard", {
      currentPage: "portal-dashboard",
      title: "Client Portal Dashboard",
      isLoggedIn: req.isLoggedIn,
      user,
      accounts,
      fundsSummary,
      deposits,
      withdrawals,
      transfers,
      successMessage:
        req.query.readAll === "1" ? "All notifications marked as read." : null,
    });
  } catch (error) {
    return next(error);
  }
};

exports.getOpenNotification = async (req, res, next) => {
  try {
    const isAdmin = req.user?.role === "admin";
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect(302, isAdmin ? "/admin/deposits" : "/portal/history");
    }
    const id = idCheck.value;

    const note = await Notification.findOneAndUpdate(
      { _id: id, user: req.user._id },
      { $set: { isRead: true } },
      { new: true }
    )
      .select("type link")
      .lean();

    const dest = resolveNotificationHref(note || {}, isAdmin);
    return res.redirect(302, dest);
  } catch (error) {
    return next(error);
  }
};

exports.postMarkNotificationsRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      { user: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );
    return res.redirect("/portal/dashboard?readAll=1");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// CLIENT: DEPOSITS
// ============================================================

function buildDepositMethods(settings = {}) {
  const clean = (v) => (typeof v === "string" ? v.trim() : "");
  return [
    {
      code: "USDT_TRC20",
      label: "USDT (TRC20)",
      network: "TRON (TRC20)",
      processingTime: "5–30 mins",
      limits: "$10 – $100,000",
      fee: "0%",
      isCrypto: true,
      address: clean(settings.usdtTrc20Address),
      warning:
        "Send only USDT on the TRON (TRC20) network to this address. Transfers on any other network may be permanently lost.",
    },
    {
      code: "USDT_BEP20",
      label: "USDT (BEP20)",
      network: "BNB Smart Chain (BEP20)",
      processingTime: "5–30 mins",
      limits: "$10 – $100,000",
      fee: "0%",
      isCrypto: true,
      address: clean(settings.usdtBep20Address),
      warning:
        "Send only USDT on BNB Smart Chain (BEP20) to this address. Transfers on any other network may be permanently lost.",
    },
    {
      code: "USDT_ERC20",
      label: "USDT (ERC20)",
      network: "Ethereum (ERC20)",
      processingTime: "10–45 mins",
      limits: "$50 – $250,000",
      fee: "0%",
      isCrypto: true,
      address: clean(settings.usdtErc20Address),
      warning:
        "Send only USDT on the Ethereum (ERC20) network to this address. Transfers on any other network may be permanently lost.",
    },
    {
      code: "WIRE",
      label: "Bank Wire",
      network: "SWIFT / International Wire",
      processingTime: "1–3 business days",
      limits: "$500 – $1,000,000",
      fee: "0%",
      isCrypto: false,
      address: clean(settings.bankWireDetails),
      warning:
        "Include your Client UID or MT5 login in the wire reference. Deposits from third-party accounts are rejected.",
    },
  ];
}

async function generateMethodQrDataUrl(selectedMethod) {
  if (!selectedMethod || !selectedMethod.isCrypto || !selectedMethod.address) {
    return "";
  }
  try {
    return await QRCode.toDataURL(selectedMethod.address, {
      width: 196,
      margin: 2,
      color: {
        dark: "#0A0D12",
        light: "#FFFFFF",
      },
    });
  } catch (err) {
    console.error("QR generation failed:", err.message);
    return "";
  }
}

async function renderDepositView(req, res, options = {}) {
  const [settings, accounts, deposits] = await Promise.all([
    getAppSettings(),
    getOwnedMt5Accounts(req.user._id),
    Deposit.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(20).lean(),
  ]);

  const allDepositMethods = buildDepositMethods(settings);
  const depositMethods = allDepositMethods.filter((m) => Boolean(m.address));
  const selectedCode = sanitizeMethod(options.selectedMethodCode);
  const matchedMethod = selectedCode
    ? depositMethods.find((m) => m.code === selectedCode) || null
    : null;
  const selectedMethod = matchedMethod || depositMethods[0] || null;
  const qrCodeDataUrl = await generateMethodQrDataUrl(selectedMethod);

  return res.status(options.statusCode || 200).render("client/deposit", {
    currentPage: "portal-deposit",
    title: "Deposit Funds",
    isLoggedIn: req.isLoggedIn,
    settings,
    depositMethods,
    selectedMethod,
    qrCodeDataUrl,
    accounts,
    deposits,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || options.formData || {},
    formData: options.formData || {},
  });
}

exports.getDepositPage = async (req, res, next) => {
  try {
    const selectedMethodCode = sanitizeMethod(req.query.method);
    return await renderDepositView(req, res, {
      selectedMethodCode,
      formData: selectedMethodCode ? { method: selectedMethodCode } : {},
      successMessage:
        req.query.submitted === "1"
          ? "Deposit request submitted for manual verification."
          : null,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postDepositRequest = async (req, res, next) => {
  let uploadedScreenshot = "";
  const formData = {
    targetMt5Login: sanitizeLoginNumber(req.body?.targetMt5Login),
    method: sanitizeMethod(req.body?.method),
    amount: sanitizePlainString(
      typeof req.body?.amount === "number" ? String(req.body.amount) : req.body?.amount,
      20
    ),
    txId: sanitizePlainString(req.body?.txId, 128),
  };

  try {
    const accounts = await getOwnedMt5Accounts(req.user._id);
    if (accounts.length === 0) {
      return renderDepositView(req, res, {
        statusCode: 400,
        errorMessage: "You need an assigned MT5 account before submitting a deposit.",
        selectedMethodCode: formData.method,
        formData,
      });
    }

    const fieldErrors = {};

    if (!formData.targetMt5Login) {
      fieldErrors.targetMt5Login = "Please select one of your assigned MT5 accounts.";
    } else {
      const ownedAccount = await Mt5Account.findOne({
        loginNumber: formData.targetMt5Login,
        assignedTo: req.user._id,
        status: "assigned",
      })
        .select("_id loginNumber")
        .lean();
      if (!ownedAccount) {
        fieldErrors.targetMt5Login = "Please select one of your assigned MT5 accounts.";
      }
    }

    if (!formData.method) {
      fieldErrors.method = "Please select a valid deposit method.";
    }

    const amountCents = parseAmountCents(req.body?.amount);
    if (amountCents === null) {
      fieldErrors.amount =
        "Deposit amount must be between $1.00 and $1,000,000.00 (max 2 decimals).";
    }
    const amount = amountCents !== null ? amountCents / 100 : 0;

    if (!req.file) {
      fieldErrors.screenshot = "Payment screenshot or receipt is required.";
    }

    if (formData.txId) {
      const txCheck = validateTxIdStrict(req.body?.txId);
      if (!txCheck.valid) {
        fieldErrors.txId = txCheck.reason || "Transaction ID contains invalid characters.";
      } else {
        formData.txId = txCheck.value;
        const duplicateTx = await Deposit.exists({ txId: formData.txId });
        if (duplicateTx) {
          fieldErrors.txId =
            "This Transaction ID has already been submitted. Duplicate deposits are not allowed.";
        }
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      const statusCode =
        fieldErrors.txId &&
        Object.keys(fieldErrors).length === 1 &&
        fieldErrors.txId.includes("already been submitted")
          ? 409
          : 422;
      return renderDepositView(req, res, {
        statusCode,
        errorMessage: null,
        fieldErrors,
        oldInput: formData,
        selectedMethodCode: formData.method,
        formData,
      });
    }

    uploadedScreenshot = await uploadToBunnyStorage(req.file);

    const depositPayload = {
      user: req.user._id,
      targetMt5Login: formData.targetMt5Login,
      method: formData.method,
      amount,
      txId: formData.txId || "",
      screenshotFile: uploadedScreenshot,
      status: "pending",
    };

    const deposit = await Deposit.create(depositPayload);

    void recordUserIp(User, req.user._id, extractClientIp(req));

    const clientLabel = req.user.clientUid || req.user.fullName || req.user.email || "Client";
    await Promise.all([
      createSafeNotification({
        user: req.user._id,
        title: "Deposit Request Submitted",
        message: `Deposit ${deposit.referenceId} ($${amount.toFixed(2)} via ${formData.method}) to MT5 ${deposit.targetMt5Login} is pending admin review.`,
        type: "deposit",
        link: `/portal/history#item-${deposit.referenceId}`,
      }),
      notifyAdmins({
        title: "New Deposit Request",
        message: `${clientLabel} submitted deposit ${deposit.referenceId} ($${amount.toFixed(2)} via ${formData.method}) to MT5 ${deposit.targetMt5Login}.`,
        type: "deposit",
        link: `/admin/deposits#item-${deposit.referenceId}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "DEPOSIT_SUBMITTED",
        targetType: "Deposit",
        targetId: deposit._id,
        details: `${deposit.referenceId}: $${amount.toFixed(2)} via ${formData.method} to ${deposit.targetMt5Login}`,
      }),
    ]);

    const appOrigin = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
    void sendAdminAlertEmail({
      subject: `New Deposit Request — ${deposit.referenceId} ($${amount.toFixed(2)})`,
      heading: "New Client Deposit Submitted",
      rows: [
        { label: "Reference ID", value: deposit.referenceId },
        { label: "Client Name", value: req.user.fullName || "—" },
        { label: "Client UID", value: req.user.clientUid || "—" },
        { label: "MT5 Login", value: deposit.targetMt5Login },
        { label: "Method", value: formData.method },
        { label: "Amount (USD)", value: `$${amount.toFixed(2)}` },
        { label: "TxID / Reference", value: formData.txId || "—" },
      ],
      actionPath: `/admin/deposits#item-${deposit.referenceId}`,
      baseUrl: appOrigin,
    });

    return res.redirect("/portal/deposit?submitted=1");
  } catch (error) {
    if (uploadedScreenshot) {
      await deleteFromBunnyStorage(uploadedScreenshot);
    }
    if (error && error.code === 11000) {
      return renderDepositView(req, res, {
        statusCode: 409,
        errorMessage: "This Transaction ID has already been submitted.",
        selectedMethodCode: formData.method,
        formData,
      });
    }
    if (error && (error.status === 400 || error.status === 502)) {
      return renderDepositView(req, res, {
        statusCode: error.status,
        errorMessage: error.message,
        selectedMethodCode: formData.method,
        formData,
      });
    }
    return next(error);
  }
};

// ============================================================
// CLIENT: WITHDRAWALS
// ============================================================

async function renderWithdrawView(req, res, options = {}) {
  const [accounts, withdrawals] = await Promise.all([
    getOwnedMt5Accounts(req.user._id),
    Withdrawal.find({ user: req.user._id }).select("-clientIp -ipIsVpn -ipIsp -addressFingerprint").sort({ createdAt: -1 }).limit(20).lean(),
  ]);

  const lockRemainingMs = getWithdrawalOtpLockRemainingMs(req);
  const otpLockRemainingSec = lockRemainingMs > 0 ? Math.ceil(lockRemainingMs / 1000) : 0;

  return res.status(options.statusCode || 200).render("client/withdraw", {
    currentPage: "portal-withdraw",
    title: "Withdraw Funds",
    isLoggedIn: req.isLoggedIn,
    accounts,
    withdrawals,
    otpLockRemainingSec,
    otpLockMessage: otpLockRemainingSec > 0 ? WITHDRAWAL_OTP_LOCKOUT_MSG : null,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || options.formData || {},
    formData: options.formData || {},
  });
}

exports.getWithdrawPage = async (req, res, next) => {
  try {
    return await renderWithdrawView(req, res, {
      successMessage:
        req.query.submitted === "1"
          ? "Withdrawal request submitted for admin verification."
          : null,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

const WITHDRAWAL_OTP_TTL_MS = 10 * 60 * 1000;
const WITHDRAWAL_OTP_COOLDOWN_MS = 60 * 1000;
const WITHDRAWAL_OTP_MAX_ATTEMPTS = 5;
const WITHDRAWAL_OTP_LOCKOUT_MS = 15 * 60 * 1000;
const WITHDRAWAL_OTP_LOCKOUT_MSG =
  "Too many failed OTP attempts. Withdrawal verification is locked for 15 minutes to protect your funds.";

function getWithdrawalOtpLockRemainingMs(req) {
  const lockedUntil = Number(req.session?.withdrawalOtpLockedUntil || 0);
  if (!lockedUntil) return 0;
  const remaining = lockedUntil - Date.now();
  if (remaining <= 0) {
    delete req.session.withdrawalOtpLockedUntil;
    return 0;
  }
  return remaining;
}

async function lockWithdrawalOtp(req) {
  delete req.session.withdrawalOtp;
  req.session.withdrawalOtpLockedUntil = Date.now() + WITHDRAWAL_OTP_LOCKOUT_MS;
  await new Promise((resolve) => req.session.save(() => resolve()));

  const clientIp = extractClientIp(req);
  const clientLabel =
    req.user?.fullName || req.user?.email || String(req.user?._id || "Client");

  try {
    await AuditLog.create({
      actor: req.user._id,
      action: "WITHDRAWAL_OTP_LOCKED",
      targetType: "User",
      targetId: String(req.user._id),
      details: JSON.stringify({
        userId: String(req.user._id),
        ip: clientIp,
        lockedMinutes: 15,
        reason: "Exceeded 5 invalid withdrawal OTP attempts",
      }),
    });
  } catch (auditErr) {
    console.error("WITHDRAWAL_OTP_LOCKED audit log error:", auditErr.message);
  }

  void createSafeSecurityAlert({
    severity: "high",
    category: "otp_lockout",
    title: `Withdrawal OTP Lockout — ${clientLabel}`,
    summary: `${clientLabel} triggered the 15-minute withdrawal OTP lockout after 5 failed verification attempts.`,
    user: req.user._id,
    referenceCode: String(req.user._id),
    clientIp,
    actionUrl: `/admin/clients/${encodeURIComponent(String(req.user._id))}`,
  });

  void createSafeClientSecurityEvent({
    user: req.user._id,
    severity: "critical",
    title: "Withdrawal OTP Temporarily Locked",
    message:
      "5 incorrect withdrawal verification codes were entered, triggering a 15-minute safety cooldown.",
    learningTip:
      "This automatic lockout protects your funds if someone tries to guess your code. Always wait for the newest 6-digit email OTP, check your Spam/Promotions folder if delayed, and contact Support if you did not request a withdrawal.",
    ipAddress: clientIp,
  });
}

function hashWithdrawalOtp(otp) {
  return crypto.createHash("sha256").update(String(otp)).digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch (_err) {
    return false;
  }
}

function maskDestination(raw) {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "—";
  if (clean.length <= 10) return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

exports.postSendWithdrawalOtp = async (req, res, next) => {
  try {
    const lockRemainingMs = getWithdrawalOtpLockRemainingMs(req);
    if (lockRemainingMs > 0) {
      return res.status(429).json({
        success: false,
        locked: true,
        message: WITHDRAWAL_OTP_LOCKOUT_MSG,
        retryAfter: Math.ceil(lockRemainingMs / 1000),
      });
    }

    const loginNumber = sanitizeLoginNumber(req.body?.sourceMt5Login);
    const method = sanitizeMethod(req.body?.method);

    if (!loginNumber) {
      const msg = "Please select one of your assigned MT5 accounts first.";
      return res.status(422).json({
        success: false,
        message: msg,
        fieldErrors: { sourceMt5Login: msg },
      });
    }

    if (!method) {
      const msg = "Please select a valid withdrawal method.";
      return res.status(422).json({
        success: false,
        message: msg,
        fieldErrors: { method: msg },
      });
    }

    const moneyCheck = validateMoneyCents(req.body?.amount, {
      minCents: 100,
      maxCents: 100000000,
    });
    if (!moneyCheck.valid) {
      const msg =
        moneyCheck.reason ||
        "Withdrawal amount must be between $1.00 and $1,000,000.00 (max 2 decimals).";
      return res.status(422).json({
        success: false,
        message: msg,
        fieldErrors: { amount: msg },
      });
    }

    const destCheck = validateWithdrawalDestination(method, req.body?.walletOrBankDetails);
    if (!destCheck.valid) {
      const msg =
        destCheck.reason ||
        "Please enter valid destination wallet or bank wire details before requesting an OTP.";
      return res.status(422).json({
        success: false,
        message: msg,
        fieldErrors: { walletOrBankDetails: msg },
      });
    }

    const ownedAccount = await Mt5Account.findOne({
      loginNumber,
      assignedTo: req.user._id,
      status: "assigned",
    })
      .select("_id loginNumber balance reservedBalance")
      .lean();

    if (!ownedAccount) {
      const msg = "Selected MT5 account was not found on your profile.";
      return res.status(422).json({
        success: false,
        message: msg,
        fieldErrors: { sourceMt5Login: msg },
      });
    }

    const available = getAccountAvailableBalance(ownedAccount);
    if (moneyCheck.dollars > available) {
      const msg = `Insufficient available balance ($${available.toFixed(2)} available).`;
      return res.status(400).json({
        success: false,
        message: msg,
        fieldErrors: { amount: msg },
      });
    }

    const prev = req.session?.withdrawalOtp;
    if (
      prev &&
      prev.userId === String(req.user._id) &&
      prev.lastSentAt &&
      Date.now() - Number(prev.lastSentAt) < WITHDRAWAL_OTP_COOLDOWN_MS
    ) {
      const waitSec = Math.ceil(
        (WITHDRAWAL_OTP_COOLDOWN_MS - (Date.now() - Number(prev.lastSentAt))) / 1000
      );
      return res.status(429).json({
        success: false,
        message: `Please wait ${waitSec} seconds before requesting another OTP.`,
        retryAfter: waitSec,
      });
    }

    const recipientEmail = String(req.user?.email || "").trim().toLowerCase();
    if (!recipientEmail) {
      return res.status(400).json({
        success: false,
        message: "Your account does not have a verified email address on file.",
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hashWithdrawalOtp(otp);

    const html = buildInstitutionalEmail({
      eyebrow: "Withdrawal Authorization",
      heading: "Confirm Your Withdrawal Request",
      greeting: `Hello ${req.user.fullName || "Trader"},`,
      intro:
        "Use the 6-digit one-time verification code below to authorize this withdrawal request. This code is strictly bound to the exact account, method, amount, and destination shown below.",
      highlightLabel: "Withdrawal OTP Code",
      highlightValue: otp,
      highlightSubtext: "Expires in 10 minutes · Single use only",
      rows: [
        { label: "Source MT5 Account", value: loginNumber, mono: true },
        { label: "Method", value: method.replace(/_/g, " ") },
        { label: "Amount (USD)", value: `$${moneyCheck.dollars.toFixed(2)}`, mono: true },
        { label: "Destination (Masked)", value: maskDestination(destCheck.value), mono: true },
      ],
      note: "If you did not initiate this withdrawal, do NOT share this code and change your account password immediately.",
    });

    await sendEmail({
      to: recipientEmail,
      subject: `Withdrawal Verification Code ($${moneyCheck.dollars.toFixed(2)}) — ${getSiteName()}`,
      html,
    });

    req.session.withdrawalOtp = {
      otpHash,
      expiresAt: Date.now() + WITHDRAWAL_OTP_TTL_MS,
      lastSentAt: Date.now(),
      userId: String(req.user._id),
      loginNumber,
      method,
      amountCents: moneyCheck.cents,
      addressFingerprint: destCheck.addressFingerprint,
      attempts: 0,
    };

    await new Promise((resolve) => req.session.save(() => resolve()));

    return res.json({
      success: true,
      message: "A 6-digit verification code has been sent to your registered email.",
      cooldownSeconds: 60,
      expiresInSeconds: 600,
    });
  } catch (error) {
    console.error("sendWithdrawalOtp error:", error.message);
    return res.status(502).json({
      success: false,
      message: "Could not send verification email right now. Please try again in a moment.",
    });
  }
};

exports.postWithdrawRequest = async (req, res, next) => {
  const formData = {
    sourceMt5Login: sanitizeLoginNumber(req.body?.sourceMt5Login),
    method: sanitizeMethod(req.body?.method),
    walletOrBankDetails: sanitizePlainString(req.body?.walletOrBankDetails, 300),
    amount: sanitizePlainString(
      typeof req.body?.amount === "number" ? String(req.body.amount) : req.body?.amount,
      20
    ),
  };

  let reservedAccount = null;
  let reservedAmount = 0;

  try {
    const freshUser = await User.findById(req.user._id).select("kycStatus").lean();
    if (!freshUser || freshUser.kycStatus !== "approved") {
      return renderWithdrawView(req, res, {
        statusCode: 403,
        errorMessage:
          "Withdrawals and new MT5 accounts are paused while your KYC verification is pending or rejected. Please complete KYC verification first.",
        formData,
      });
    }

    const accounts = await getOwnedMt5Accounts(req.user._id);
    if (accounts.length === 0) {
      return renderWithdrawView(req, res, {
        statusCode: 400,
        errorMessage: "You need an assigned MT5 account before requesting a withdrawal.",
        formData,
      });
    }

    const lockRemainingMs = getWithdrawalOtpLockRemainingMs(req);
    if (lockRemainingMs > 0) {
      return renderWithdrawView(req, res, {
        statusCode: 429,
        errorMessage: null,
        fieldErrors: {
          withdrawalOtp: WITHDRAWAL_OTP_LOCKOUT_MSG,
        },
        oldInput: formData,
        formData,
      });
    }

    const fieldErrors = {};

    if (!formData.sourceMt5Login) {
      fieldErrors.sourceMt5Login = "Please select one of your assigned MT5 accounts.";
    } else {
      const ownedAccount = await Mt5Account.findOne({
        loginNumber: formData.sourceMt5Login,
        assignedTo: req.user._id,
        status: "assigned",
      })
        .select("_id loginNumber balance reservedBalance")
        .lean();
      if (!ownedAccount) {
        fieldErrors.sourceMt5Login = "Please select one of your assigned MT5 accounts.";
      }
    }

    if (!formData.method) {
      fieldErrors.method = "Please select a valid withdrawal method.";
    }

    const moneyCheck = validateMoneyCents(req.body?.amount, {
      minCents: 100,
      maxCents: 100000000,
    });
    if (!moneyCheck.valid) {
      fieldErrors.amount =
        moneyCheck.reason ||
        "Withdrawal amount must be between $1.00 and $1,000,000.00 (max 2 decimals).";
    }
    const amountCents = moneyCheck.valid ? moneyCheck.cents : 0;
    const amount = moneyCheck.valid ? moneyCheck.dollars : 0;

    const destCheck = formData.method
      ? validateWithdrawalDestination(formData.method, req.body?.walletOrBankDetails)
      : { valid: false, reason: "Select a valid withdrawal method before entering destination details." };
    if (!destCheck.valid) {
      fieldErrors.walletOrBankDetails =
        destCheck.reason ||
        "Please provide valid destination wallet or bank wire details.";
    } else {
      formData.walletOrBankDetails = destCheck.value;
    }

    // Mandatory 6-digit Email OTP verification (parameter-bound & single-use)
    const otpCheck = validateOtpStrict(req.body?.withdrawalOtp);
    if (!otpCheck.valid) {
      fieldErrors.withdrawalOtp =
        "Please enter the 6-digit email OTP code before submitting.";
    }

    const otpRecord = req.session?.withdrawalOtp;
    if (!fieldErrors.withdrawalOtp) {
      if (!otpRecord || typeof otpRecord !== "object") {
        fieldErrors.withdrawalOtp =
          "No active withdrawal OTP found. Please click 'Send OTP to Email' first.";
      } else if (Date.now() > Number(otpRecord.expiresAt || 0)) {
        delete req.session.withdrawalOtp;
        await new Promise((resolve) => req.session.save(() => resolve()));
        fieldErrors.withdrawalOtp =
          "Your withdrawal OTP has expired. Please request a new code.";
      } else {
        const currentAttempts = Number(otpRecord.attempts || 0);
        if (currentAttempts >= WITHDRAWAL_OTP_MAX_ATTEMPTS) {
          await lockWithdrawalOtp(req);
          return renderWithdrawView(req, res, {
            statusCode: 429,
            errorMessage: null,
            fieldErrors: {
              ...fieldErrors,
              withdrawalOtp: WITHDRAWAL_OTP_LOCKOUT_MSG,
            },
            oldInput: formData,
            formData,
          });
        }

        const submittedHash = hashWithdrawalOtp(otpCheck.value);
        if (!safeEqualHex(submittedHash, otpRecord.otpHash)) {
          const nextAttempts = currentAttempts + 1;
          if (nextAttempts >= WITHDRAWAL_OTP_MAX_ATTEMPTS) {
            await lockWithdrawalOtp(req);
            return renderWithdrawView(req, res, {
              statusCode: 429,
              errorMessage: null,
              fieldErrors: {
                ...fieldErrors,
                withdrawalOtp: WITHDRAWAL_OTP_LOCKOUT_MSG,
              },
              oldInput: formData,
              formData,
            });
          } else {
            otpRecord.attempts = nextAttempts;
          }
          await new Promise((resolve) => req.session.save(() => resolve()));
          fieldErrors.withdrawalOtp = `Incorrect OTP code. ${WITHDRAWAL_OTP_MAX_ATTEMPTS - nextAttempts} attempt(s) remaining.`;
        } else if (
          !fieldErrors.sourceMt5Login &&
          !fieldErrors.method &&
          !fieldErrors.amount &&
          !fieldErrors.walletOrBankDetails
        ) {
          const paramsMatch =
            otpRecord.userId === String(req.user._id) &&
            otpRecord.loginNumber === formData.sourceMt5Login &&
            otpRecord.method === formData.method &&
            Number(otpRecord.amountCents) === amountCents &&
            otpRecord.addressFingerprint === destCheck.addressFingerprint;

          if (!paramsMatch) {
            fieldErrors.withdrawalOtp =
              "Withdrawal details changed after the OTP was sent. Please request a new OTP for the updated details.";
          }
        }
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderWithdrawView(req, res, {
        statusCode: 422,
        errorMessage: null,
        fieldErrors,
        oldInput: formData,
        formData,
      });
    }

    // Consume OTP immediately (single-use) before locking balance
    delete req.session.withdrawalOtp;
    await new Promise((resolve) => req.session.save(() => resolve()));

    // Atomic conditional hold prevents over-withdrawal & concurrent race conditions
    reservedAccount = await reserveAvailableBalance({
      loginNumber: formData.sourceMt5Login,
      ownerId: req.user._id,
      amount,
    });

    if (!reservedAccount) {
      return renderWithdrawView(req, res, {
        statusCode: 400,
        errorMessage:
          "Insufficient available balance for this withdrawal (funds may be held by pending requests).",
        formData,
      });
    }
    reservedAmount = amount;

    const clientIp = extractClientIp(req);

    const withdrawal = await Withdrawal.create({
      user: req.user._id,
      sourceMt5Login: formData.sourceMt5Login,
      method: formData.method,
      walletOrBankDetails: destCheck.value,
      addressFingerprint: destCheck.addressFingerprint,
      amount,
      status: "pending",
      clientIp,
      ipIsVpn: false,
      ipIsp: "",
    });

    // Non-blocking IP history, VPN/proxy/hosting enrichment, and fraud alert detection
    void recordUserIp(User, req.user._id, clientIp);
    void enrichWithdrawalIpIntel(withdrawal._id, clientIp);
    void checkAndAlertWithdrawalFraud(withdrawal._id);

    const appOrigin =
      String(process.env.APP_URL || "").trim().replace(/\/+$/, "") ||
      `${req.protocol}://${req.get("host")}`;
    const submittedAtPkt = formatPortalDateTime(withdrawal.createdAt || new Date());
    const clientEmail = String(req.user.email || "").trim().toLowerCase();
    if (clientEmail) {
      Promise.resolve()
        .then(() => {
          const siteNameLabel = getSiteName() || "Portal";
          const pendingHtml = buildWithdrawalSubmittedEmail({
            fullName: String(req.user.fullName || "").trim() || "Trader",
            referenceId: withdrawal.referenceId,
            loginNumber: withdrawal.sourceMt5Login,
            method: formData.method,
            amount,
            maskedDestination: maskDestination(destCheck.value),
            submittedAtPkt,
            baseUrl: appOrigin,
          });
          return sendEmail({
            to: clientEmail,
            subject: `Withdrawal Request Received — ${withdrawal.referenceId} (${siteNameLabel})`,
            html: pendingHtml,
          });
        })
        .catch((emailErr) => {
          console.error(
            "[Withdrawal Pending Email Failed]",
            emailErr && emailErr.message ? emailErr.message : emailErr
          );
        });
    }

    const clientLabel = req.user.clientUid || req.user.fullName || req.user.email || "Client";
    await Promise.all([
      createSafeNotification({
        user: req.user._id,
        title: "Withdrawal Request Submitted",
        message: `Withdrawal ${withdrawal.referenceId} ($${amount.toFixed(2)} via ${formData.method}) from MT5 ${withdrawal.sourceMt5Login} is pending review. Funds are held until processed.`,
        type: "withdrawal",
        link: `/portal/history#item-${withdrawal.referenceId}`,
      }),
      notifyAdmins({
        title: "New Withdrawal Request",
        message: `${clientLabel} requested withdrawal ${withdrawal.referenceId} ($${amount.toFixed(2)} via ${formData.method}) from MT5 ${withdrawal.sourceMt5Login}.`,
        type: "withdrawal",
        link: `/admin/withdrawals#item-${withdrawal.referenceId}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "WITHDRAWAL_SUBMITTED",
        targetType: "Withdrawal",
        targetId: withdrawal._id,
        details: `${withdrawal.referenceId}: $${amount.toFixed(2)} via ${formData.method} from ${withdrawal.sourceMt5Login} (reserved)`,
      }),
    ]);

    void sendAdminAlertEmail({
      subject: `New Withdrawal Request — ${withdrawal.referenceId} ($${amount.toFixed(2)})`,
      heading: "New Client Withdrawal Requested",
      rows: [
        { label: "Reference ID", value: withdrawal.referenceId },
        { label: "Client Name", value: req.user.fullName || "—" },
        { label: "Client UID", value: req.user.clientUid || "—" },
        { label: "MT5 Login", value: withdrawal.sourceMt5Login },
        { label: "Method", value: formData.method },
        { label: "Amount (USD)", value: `$${amount.toFixed(2)}` },
        { label: "Destination Address", value: formData.walletOrBankDetails },
      ],
      actionPath: `/admin/withdrawals#item-${withdrawal.referenceId}`,
      baseUrl: appOrigin,
    });

    return res.redirect("/portal/withdraw?submitted=1");
  } catch (error) {
    if (reservedAccount && reservedAmount > 0) {
      try {
        await releaseReservedBalance({
          loginNumber: formData.sourceMt5Login,
          ownerId: req.user._id,
          amount: reservedAmount,
        });
      } catch (rollbackErr) {
        console.error("Failed to roll back withdrawal reservation:", rollbackErr.message);
      }
    }
    return next(error);
  }
};

// ============================================================
// CLIENT: INTERNAL MT5-TO-MT5 TRANSFERS
// ============================================================

async function renderTransferView(req, res, options = {}) {
  const [accounts, transfers] = await Promise.all([
    getOwnedMt5Accounts(req.user._id),
    InternalTransfer.find({ user: req.user._id })
      .select("-clientIp")
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
  ]);

  return res.status(options.statusCode || 200).render("client/transfer", {
    currentPage: "portal-transfer",
    title: "Internal MT5 Transfer",
    isLoggedIn: req.isLoggedIn,
    accounts,
    transfers,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || options.formData || {},
    formData: options.formData || {},
  });
}

exports.getTransferPage = async (req, res, next) => {
  try {
    return await renderTransferView(req, res, {
      successMessage:
        req.query.submitted === "1"
          ? "Internal transfer request submitted for review."
          : null,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postTransferRequest = async (req, res, next) => {
  const formData = {
    fromMt5Login: sanitizeLoginNumber(req.body?.fromMt5Login),
    toMt5Login: sanitizeLoginNumber(req.body?.toMt5Login),
    amount: sanitizePlainString(
      typeof req.body?.amount === "number" ? String(req.body.amount) : req.body?.amount,
      20
    ),
  };

  let reservedAccount = null;
  let reservedAmount = 0;

  try {
    const accounts = await getOwnedMt5Accounts(req.user._id);
    if (accounts.length < 2) {
      return renderTransferView(req, res, {
        statusCode: 422,
        errorMessage: null,
        fieldErrors: {
          fromMt5Login:
            "You need at least 2 assigned MT5 accounts to transfer funds between accounts.",
        },
        oldInput: formData,
        formData,
      });
    }

    const fieldErrors = {};
    let sourceAccount = null;

    if (!formData.fromMt5Login) {
      fieldErrors.fromMt5Login = "Please select a valid source MT5 account.";
    }
    if (!formData.toMt5Login) {
      fieldErrors.toMt5Login = "Please select a valid destination MT5 account.";
    }
    if (
      formData.fromMt5Login &&
      formData.toMt5Login &&
      formData.fromMt5Login === formData.toMt5Login
    ) {
      fieldErrors.toMt5Login = "Source and destination MT5 accounts must be different.";
    }

    if (!fieldErrors.fromMt5Login && !fieldErrors.toMt5Login) {
      const [foundSource, foundDest] = await Promise.all([
        Mt5Account.findOne({
          loginNumber: formData.fromMt5Login,
          assignedTo: req.user._id,
          status: "assigned",
        })
          .select("_id loginNumber balance reservedBalance")
          .lean(),
        Mt5Account.findOne({
          loginNumber: formData.toMt5Login,
          assignedTo: req.user._id,
          status: "assigned",
        })
          .select("_id loginNumber")
          .lean(),
      ]);

      sourceAccount = foundSource;
      if (!foundSource) {
        fieldErrors.fromMt5Login = "Please select one of your assigned MT5 accounts.";
      }
      if (!foundDest) {
        fieldErrors.toMt5Login = "Please select one of your assigned MT5 accounts.";
      }
    }

    const amountCents = parseAmountCents(req.body?.amount);
    if (amountCents === null) {
      fieldErrors.amount =
        "Transfer amount must be between $1.00 and $1,000,000.00 (max 2 decimals).";
    } else if (sourceAccount) {
      const avail = Math.max(
        0,
        Math.round(
          (Number(sourceAccount.balance || 0) - Number(sourceAccount.reservedBalance || 0)) * 100
        ) / 100
      );
      if (amountCents / 100 > avail) {
        fieldErrors.amount = `Amount exceeds your Available Balance ($${avail.toFixed(2)}).`;
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderTransferView(req, res, {
        statusCode: 422,
        errorMessage: null,
        fieldErrors,
        oldInput: formData,
        formData,
      });
    }
    const amount = amountCents / 100;

    // Atomic conditional hold on source MT5 account
    reservedAccount = await reserveAvailableBalance({
      loginNumber: formData.fromMt5Login,
      ownerId: req.user._id,
      amount,
    });

    if (!reservedAccount) {
      const latestSrc = accounts.find((a) => String(a.loginNumber) === String(formData.fromMt5Login));
      const availNow = latestSrc
        ? Math.max(
            0,
            Math.round(
              (Number(latestSrc.balance || 0) - Number(latestSrc.reservedBalance || 0)) * 100
            ) / 100
          )
        : 0;
      return renderTransferView(req, res, {
        statusCode: 422,
        errorMessage: null,
        fieldErrors: {
          amount: `Amount exceeds your Available Balance ($${availNow.toFixed(2)}).`,
        },
        oldInput: formData,
        formData,
      });
    }
    reservedAmount = amount;

    const clientIp = extractClientIp(req) || "";
    const transfer = await InternalTransfer.create({
      user: req.user._id,
      fromMt5Login: formData.fromMt5Login,
      toMt5Login: formData.toMt5Login,
      amount,
      status: "pending",
      clientIp,
    });

    const clientLabel = req.user.clientUid || req.user.fullName || req.user.email || "Client";
    await Promise.all([
      createSafeNotification({
        user: req.user._id,
        title: "Internal Transfer Requested",
        message: `Transfer ${transfer.referenceId} ($${amount.toFixed(2)}) from ${transfer.fromMt5Login} to ${transfer.toMt5Login} is pending approval. Funds are held until processed.`,
        type: "transfer",
        link: `/portal/history#item-${transfer.referenceId}`,
      }),
      notifyAdmins({
        title: "New Internal Transfer",
        message: `${clientLabel} requested transfer ${transfer.referenceId} ($${amount.toFixed(2)}) from ${transfer.fromMt5Login} to ${transfer.toMt5Login}.`,
        type: "transfer",
        link: `/admin/transfers#item-${transfer.referenceId}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "TRANSFER_SUBMITTED",
        targetType: "InternalTransfer",
        targetId: transfer._id,
        details: `${transfer.referenceId}: $${amount.toFixed(2)} ${transfer.fromMt5Login} -> ${transfer.toMt5Login} (reserved)`,
      }),
    ]);

    return res.redirect("/portal/transfer?submitted=1");
  } catch (error) {
    if (reservedAccount && reservedAmount > 0) {
      try {
        await releaseReservedBalance({
          loginNumber: formData.fromMt5Login,
          ownerId: req.user._id,
          amount: reservedAmount,
        });
      } catch (rollbackErr) {
        console.error("Failed to roll back transfer reservation:", rollbackErr.message);
      }
    }
    return next(error);
  }
};

// ============================================================
// CLIENT: UNIFIED TRANSACTION HISTORY
// ============================================================

exports.getClientHistory = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const rawType = typeof req.query?.type === "string" ? req.query.type.trim().toLowerCase() : "all";
    const activeFilter = ALLOWED_HISTORY_FILTERS.includes(rawType) ? rawType : "all";

    const [deposits, withdrawals, transfers] = await Promise.all([
      Deposit.find({ user: userId }).sort({ createdAt: -1 }).limit(200).lean(),
      Withdrawal.find({ user: userId }).select("-clientIp -ipIsVpn -ipIsp -addressFingerprint").sort({ createdAt: -1 }).limit(200).lean(),
      InternalTransfer.find({ user: userId }).sort({ createdAt: -1 }).limit(200).lean(),
    ]);

    const normalizedDeposits = deposits.map((d) => ({
      referenceId: d.referenceId || "—",
      type: "deposit",
      typeLabel: "Deposit",
      mt5Display: d.targetMt5Login || "—",
      method: (d.method || "—").replace(/_/g, " "),
      amount: Math.round(Number(d.amount || 0) * 100) / 100,
      status: d.status || "pending",
      adminNote: d.adminNote || "",
      createdAt: d.createdAt,
    }));

    const normalizedWithdrawals = withdrawals.map((w) => ({
      referenceId: w.referenceId || "—",
      type: "withdrawal",
      typeLabel: "Withdrawal",
      mt5Display: w.sourceMt5Login || "—",
      method: (w.method || "—").replace(/_/g, " "),
      amount: Math.round(Number(w.amount || 0) * 100) / 100,
      status: w.status || "pending",
      adminNote: w.adminNote || "",
      createdAt: w.createdAt,
    }));

    const normalizedTransfers = transfers.map((t) => ({
      referenceId: t.referenceId || "—",
      type: "transfer",
      typeLabel: "Internal Transfer",
      mt5Display: `${t.fromMt5Login || "—"} → ${t.toMt5Login || "—"}`,
      method: "MT5 Internal",
      amount: Math.round(Number(t.amount || 0) * 100) / 100,
      status: t.status || "pending",
      adminNote: t.adminNote || "",
      createdAt: t.createdAt,
    }));

    let transactions = [];
    if (activeFilter === "deposits") {
      transactions = normalizedDeposits;
    } else if (activeFilter === "withdrawals") {
      transactions = normalizedWithdrawals;
    } else if (activeFilter === "transfers") {
      transactions = normalizedTransfers;
    } else {
      transactions = [
        ...normalizedDeposits,
        ...normalizedWithdrawals,
        ...normalizedTransfers,
      ];
    }

    transactions.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return res.render("client/history", {
      currentPage: "portal-history",
      title: "Transaction History",
      isLoggedIn: req.isLoggedIn,
      activeFilter,
      counts: {
        all: normalizedDeposits.length + normalizedWithdrawals.length + normalizedTransfers.length,
        deposits: normalizedDeposits.length,
        withdrawals: normalizedWithdrawals.length,
        transfers: normalizedTransfers.length,
      },
      transactions,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// CLIENT: SIGNALS BOARD
// ============================================================

exports.getClientSignals = async (req, res, next) => {
  try {
    const isAuthed = Boolean(req.session?.isLoggedIn && req.session?.user?.id);
    const sessionUserId = req.user?._id || req.session?.user?.id;
    if (sessionUserId) {
      await User.updateOne(
        { _id: sessionUserId },
        { $set: { lastSeenSignalsAt: new Date() } }
      );
      if (res.locals.portalClientBadges) {
        res.locals.portalClientBadges.hasNewSignals = false;
      }
    }
    const rawSignals = await Signal.find()
      .sort({ createdAt: -1 })
      .limit(40)
      .lean();

    const nowMs = Date.now();
    const enrichedSignals = rawSignals.map((s) => enrichSignalForView(s, nowMs));

    const signals = isAuthed
      ? enrichedSignals
      : enrichedSignals.map((s) => ({
          _id: s._id,
          symbol: s.symbol,
          direction: s.direction,
          timeframe: s.timeframe,
          status: s.effectiveStatus,
          effectiveStatus: s.effectiveStatus,
          isActive: s.isActive,
          isExpired: s.isExpired,
          createdAt: s.createdAt,
          createdAtFormatted: s.createdAtFormatted,
          expiresAt: s.expiresAt,
          expiresAtFormatted: s.expiresAtFormatted,
        }));

    const activeSignals = signals.filter((s) => s.effectiveStatus === "active");
    const pastSignals = signals.filter((s) => s.effectiveStatus !== "active");

    return res.render("client/signals", {
      currentPage: "portal-signals",
      title: "Live Trading Signals",
      isLoggedIn: isAuthed,
      signals,
      activeSignals,
      pastSignals,
    });
  } catch (error) {
    return next(error);
  }
};

exports.getLiveSignalsApi = async (req, res, next) => {
  try {
    const rawSignals = await Signal.find()
      .sort({ createdAt: -1 })
      .limit(40)
      .select("symbol direction entryPrice stopLoss takeProfit timeframe status expiresAt notes createdAt updatedAt")
      .lean();

    const nowMs = Date.now();
    const enrichedSignals = rawSignals.map((s) => enrichSignalForView(s, nowMs));
    const symbols = [
      ...new Set(
        enrichedSignals
          .filter((s) => s.isActive)
          .map((s) => s.symbol)
          .filter(Boolean)
      ),
    ];
    const marketData = symbols.length > 0
      ? await getLiveQuotes(symbols)
      : { provider: null, configured: false, quotes: {} };

    return res.json({
      success: true,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtFormatted: formatPortalDateTime(nowMs),
      provider: marketData.provider,
      marketConfigured: Boolean(marketData.configured),
      marketQuotes: marketData.quotes || {},
      signals: enrichedSignals.map((s) => ({
        id: String(s._id),
        symbol: String(s.symbol || ""),
        direction: s.direction === "SELL" ? "SELL" : "BUY",
        entryPrice: String(s.entryPrice || ""),
        stopLoss: String(s.stopLoss || ""),
        takeProfit: String(s.takeProfit || ""),
        timeframe: String(s.timeframe || ""),
        status: s.effectiveStatus,
        effectiveStatus: s.effectiveStatus,
        rawStatus: s.rawStatus,
        isActive: s.isActive,
        isExpired: s.isExpired,
        notes: String(s.notes || ""),
        createdAt: s.createdAt,
        createdAtFormatted: s.createdAtFormatted,
        expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
        expiresAtFormatted: s.expiresAtFormatted,
        updatedAt: s.updatedAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
};

exports.getLiveStateApi = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");

    const userId = req.user && req.user._id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }

    // Keep live online/last-seen presence fresh without bumping updatedAt
    void User.updateOne(
      { _id: userId },
      { $set: { lastActiveAt: new Date() } },
      { timestamps: false }
    ).catch(() => {});

    const toTs = (doc) => {
      const val = doc && (doc.updatedAt || doc.createdAt || doc.assignedAt);
      if (!val) return 0;
      const t = new Date(val).getTime();
      return Number.isFinite(t) ? t : 0;
    };

    const isAdmin = req.user.role === "admin";
    const [unreadNotificationsCount, rawNotifications] = await Promise.all([
      Notification.countDocuments({ user: userId, isRead: false }),
      Notification.find({ user: userId })
        .sort({ createdAt: -1 })
        .limit(8)
        .select("title message type link isRead createdAt")
        .lean(),
    ]);

    const latestNotifications = rawNotifications.map((n) => {
      const id = String(n._id);
      return {
        id,
        title: String(n.title || ""),
        message: String(n.message || ""),
        type: String(n.type || ""),
        isRead: Boolean(n.isRead),
        href: resolveNotificationHref(n, isAdmin),
        openHref: `/portal/notifications/${encodeURIComponent(id)}/open`,
        createdAt: n.createdAt,
        createdAtFormatted: formatPortalDateTime(n.createdAt),
      };
    });

    if (isAdmin) {
      const [
        adminBadges,
        latestAssignedDoc,
        mt5AssignedCount,
        mt5AvailableCount,
        totalUsersCount,
        latestDep,
        latestWd,
        latestTr,
        latestKyc,
        latestMt5,
        latestUser,
        latestCr,
        latestSecAlert,
        latestContactMsg,
        latestSignal,
        latestCopyMaster,
        latestBroker,
        latestArticle,
        latestLesson,
      ] = await Promise.all([
        getAdminPendingBadges(),
        Mt5Account.findOne({ status: "assigned" })
          .sort({ assignedAt: -1, updatedAt: -1 })
          .select("loginNumber assignedAt")
          .lean(),
        Mt5Account.countDocuments({ status: "assigned" }),
        Mt5Account.countDocuments({ status: "available" }),
        User.countDocuments({}),
        Deposit.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        Withdrawal.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        InternalTransfer.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        KycSubmission.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        Mt5Account.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        User.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        ProfileChangeRequest.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        SecurityAlert.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        ContactMessage.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        Signal.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        MasterTrader.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        Broker.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        Article.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
        EducationLesson.findOne().sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
      ]);

      const latestAssignedLogin = latestAssignedDoc
        ? String(latestAssignedDoc.loginNumber || "")
        : "";
      // Note: SupportTicket / openTickets intentionally excluded so chat activity updates badges via AJAX without page reload
      const stateSignature = [
        // Queue counts
        adminBadges.deposits,
        adminBadges.withdrawals,
        adminBadges.transfers,
        adminBadges.kyc,
        adminBadges.mt5Syncs,
        adminBadges.changeRequests,
        adminBadges.securityAlerts,
        adminBadges.contactMessages,
        // Collection counts & latest timestamps
        mt5AssignedCount,
        mt5AvailableCount,
        latestAssignedLogin,
        totalUsersCount,
        toTs(latestDep),
        toTs(latestWd),
        toTs(latestTr),
        toTs(latestKyc),
        toTs(latestMt5),
        toTs(latestUser),
        toTs(latestCr),
        toTs(latestSecAlert),
        toTs(latestContactMsg),
        toTs(latestSignal),
        toTs(latestCopyMaster),
        toTs(latestBroker),
        toTs(latestArticle),
        toTs(latestLesson),
      ].join("|");

      return res.json({
        success: true,
        role: "admin",
        unreadNotificationsCount: Number(unreadNotificationsCount || 0),
        openTickets: Number(adminBadges.openTickets || 0),
        latestNotifications,
        adminBadges,
        latestAssignedLogin,
        stateSignature,
        serverTime: new Date().toISOString(),
      });
    }

    const activeSignalQuery = buildActiveSignalQuery(new Date());

    const [
      freshUser,
      depCount,
      pendingDeposits,
      latestDep,
      wdCount,
      pendingWithdrawals,
      latestWd,
      trCount,
      pendingTransfers,
      latestTr,
      accounts,
      latestSignalDoc,
      latestCopySub,
      latestKyc,
    ] = await Promise.all([
      User.findById(userId)
        .select("kycStatus status fullName email phone country tradingPreferences lastSeenSignalsAt")
        .lean(),
      Deposit.countDocuments({ user: userId }),
      Deposit.countDocuments({ user: userId, status: "pending" }),
      Deposit.findOne({ user: userId }).sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
      Withdrawal.countDocuments({ user: userId }),
      Withdrawal.countDocuments({ user: userId, status: "pending" }),
      Withdrawal.findOne({ user: userId }).sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
      InternalTransfer.countDocuments({ user: userId }),
      InternalTransfer.countDocuments({ user: userId, status: "pending" }),
      InternalTransfer.findOne({ user: userId }).sort({ updatedAt: -1 }).select("updatedAt createdAt").lean(),
      Mt5Account.find({ assignedTo: userId, status: "assigned" })
        .select(
          "loginNumber status balance reservedBalance equity masterSyncPending investorSyncPending passwordResetRequested"
        )
        .sort({ loginNumber: 1 })
        .lean(),
      Signal.findOne(activeSignalQuery)
        .sort({ createdAt: -1 })
        .select("_id updatedAt createdAt")
        .lean(),
      CopySubscription.findOne({ user: userId })
        .sort({ updatedAt: -1 })
        .select("status updatedAt createdAt")
        .lean(),
      KycSubmission.findOne({ user: userId })
        .sort({ createdAt: -1 })
        .select("status updatedAt createdAt additionalDocsRequested requestedDocs rejectedDocs")
        .lean(),
    ]);

    const clientBadges = await getClientPendingBadges(
      userId,
      freshUser || req.user,
      unreadNotificationsCount
    );

    const totalAvailableBalance = Math.round(
      accounts.reduce((sum, acc) => sum + getAccountAvailableBalance(acc), 0) * 100
    ) / 100;

    const assignedLogins = accounts
      .map((a) => String(a.loginNumber || "").trim())
      .filter(Boolean)
      .sort();
    const accountStatuses = {};
    const mt5Parts = [];
    const syncParts = [];
    for (const a of accounts) {
      const loginKey = String(a.loginNumber || "").trim();
      if (loginKey) {
        accountStatuses[loginKey] = String(a.status || "assigned");
        const mSync = a.masterSyncPending ? 1 : 0;
        const iSync = a.investorSyncPending ? 1 : 0;
        const balStr = Number(a.balance || 0).toFixed(2);
        const eqStr = Number(a.equity || 0).toFixed(2);
        const resStr = Number(a.reservedBalance || 0).toFixed(2);
        mt5Parts.push(`${loginKey}:${balStr}:${eqStr}:${resStr}:${mSync}:${iSync}`);
        syncParts.push(`${loginKey}:${mSync}${iSync}${a.passwordResetRequested ? 1 : 0}`);
      }
    }
    mt5Parts.sort();
    syncParts.sort();
    const mt5State = mt5Parts.join(",");
    const mt5SyncSignature = syncParts.join(",");

    const kycStatus = String(freshUser?.kycStatus || req.user.kycStatus || "unverified");
    const accountStatus = String(freshUser?.status || req.user.status || "active");
    const prefs = freshUser?.tradingPreferences || {};
    const userState = [
      kycStatus,
      accountStatus,
      String(freshUser?.fullName || ""),
      String(freshUser?.email || ""),
      String(freshUser?.phone || ""),
      String(freshUser?.country || ""),
      String(prefs.accountType || ""),
      String(prefs.leverage || ""),
    ].join(":");

    const financeState = [
      depCount,
      pendingDeposits,
      toTs(latestDep),
      wdCount,
      pendingWithdrawals,
      toTs(latestWd),
      trCount,
      pendingTransfers,
      toTs(latestTr),
    ].join(":");

    const latestSignalId = latestSignalDoc ? String(latestSignalDoc._id) : "";
    const copySubState = latestCopySub
      ? `${String(latestCopySub.status || "")}:${toTs(latestCopySub)}`
      : "none";

    const kycSubmissionSignature = latestKyc
      ? `${String(latestKyc.status || "")}:${toTs(latestKyc)}:${latestKyc.additionalDocsRequested ? 1 : 0}:${(
          Array.isArray(latestKyc.requestedDocs) ? latestKyc.requestedDocs : []
        )
          .filter(Boolean)
          .sort()
          .join(",")}:${(
          Array.isArray(latestKyc.rejectedDocs) ? latestKyc.rejectedDocs : []
        )
          .filter(Boolean)
          .sort()
          .join(",")}`
      : "none";

    // Note: unreadTickets & unreadNotificationsCount intentionally excluded so chat messages update badges/bell via AJAX without reloading
    const alertsAndSocialState = [
      clientBadges.unreadSecurityEvents,
      clientBadges.mt5SyncPendingCount,
      clientBadges.kycPendingCount,
      clientBadges.activeSignalsCount,
      latestSignalId,
      copySubState,
      kycSubmissionSignature,
    ].join(":");

    const stateSignature = [
      userState,
      mt5State,
      financeState,
      alertsAndSocialState,
    ].join("|");

    return res.json({
      success: true,
      role: "user",
      unreadNotificationsCount: Number(unreadNotificationsCount || 0),
      unreadTickets: Number(clientBadges.unreadTickets || 0),
      latestNotifications,
      clientBadges,
      kycStatus,
      accountStatus,
      pendingDeposits: Number(pendingDeposits || 0),
      pendingWithdrawals: Number(pendingWithdrawals || 0),
      pendingTransfers: Number(pendingTransfers || 0),
      totalAvailableBalance,
      assignedLogins,
      accountStatuses,
      mt5SyncSignature,
      latestSignalId,
      kycSubmissionSignature,
      stateSignature,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// CLIENT: COPY TRADING
// ============================================================

async function renderCopyTradingView(req, res, options = {}) {
  const [masters, accounts, subscriptions] = await Promise.all([
    MasterTrader.find({ isActive: true }).sort({ createdAt: -1 }).lean(),
    getOwnedMt5Accounts(req.user._id),
    CopySubscription.find({ user: req.user._id })
      .populate("masterTrader", "name strategy winRate monthlyReturn minBalance isActive")
      .sort({ updatedAt: -1 })
      .lean(),
  ]);

  return res.status(options.statusCode || 200).render("client/copy-trading", {
    currentPage: "portal-copy-trading",
    title: "Copy Trading",
    isLoggedIn: req.isLoggedIn,
    masters,
    accounts,
    subscriptions,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || {},
  });
}

exports.getCopyTradingPage = async (req, res, next) => {
  try {
    return await renderCopyTradingView(req, res, {
      successMessage:
        req.query.saved === "1" ? "Copy trading settings saved." : null,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postCopySubscription = async (req, res, next) => {
  try {
    const masterCheck = validateObjectIdStrict(req.body?.masterTrader);
    const mt5Login = sanitizeLoginNumber(req.body?.mt5Login);
    const lotCheck = validateLotSize(req.body?.lotSize, { min: 0.01, max: 100 });
    const isCopying = req.body?.isCopying === "on" || req.body?.isCopying === "true";

    const fieldErrors = {};
    let master = null;

    if (!masterCheck.valid) {
      fieldErrors.masterTrader = "Please select a valid Master Trader.";
    } else {
      master = await MasterTrader.findOne({
        _id: masterCheck.value,
        isActive: true,
      }).lean();
      if (!master) {
        fieldErrors.masterTrader = "Selected Master Trader is not available.";
      }
    }

    const accounts = await getOwnedMt5Accounts(req.user._id);
    if (!mt5Login || !accounts.some((a) => a.loginNumber === mt5Login)) {
      fieldErrors.mt5Login = "Please select one of your assigned MT5 accounts.";
    }

    if (!lotCheck.valid) {
      fieldErrors.lotSize = lotCheck.reason || "Lot size must be between 0.01 and 100.";
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderCopyTradingView(req, res, {
        statusCode: 422,
        errorMessage: null,
        fieldErrors,
        oldInput: {
          masterTrader: typeof req.body?.masterTrader === "string" ? req.body.masterTrader : "",
          mt5Login,
          lotSize: typeof req.body?.lotSize === "string" || typeof req.body?.lotSize === "number" ? String(req.body.lotSize) : "",
          isCopying,
        },
      });
    }

    const lotSize = lotCheck.value;

    const subscription = await CopySubscription.findOneAndUpdate(
      { user: req.user._id, mt5Login },
      {
        $set: {
          masterTrader: master._id,
          lotSize,
          isCopying,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    const clientLabel = req.user.clientUid || req.user.fullName || req.user.email || "Client";
    await Promise.all([
      createSafeNotification({
        user: req.user._id,
        title: "Copy Trading Updated",
        message: `MT5 ${mt5Login} is now ${isCopying ? "copying" : "paused from copying"} ${master.name} at ${lotSize} lots.`,
        type: "copy",
        link: "/portal/copy-trading",
      }),
      notifyAdmins({
        title: "Client Copy Trading Request",
        message: `${clientLabel} (MT5 ${mt5Login}) ${isCopying ? "enabled" : "paused"} copying ${master.name} at ${lotSize} lots.`,
        type: "copy",
        link: "/admin/copy-trading",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "COPY_SUBSCRIPTION_SAVED",
        targetType: "CopySubscription",
        targetId: subscription._id,
        details: `MT5 ${mt5Login} -> ${master.name}, lot=${lotSize}, isCopying=${isCopying}`,
      }),
    ]);

    return res.redirect("/portal/copy-trading?saved=1");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: OVERVIEW DASHBOARD
// ============================================================

exports.getAdminPortalDashboard = async (req, res, next) => {
  try {
    const [
      totalClients,
      pendingKyc,
      availableMt5,
      assignedMt5,
      approvedDepositAgg,
      pendingDeposits,
      pendingWithdrawals,
      pendingTransfers,
      recentLogs,
    ] = await Promise.all([
      User.countDocuments({ role: "user" }),
      KycSubmission.countDocuments({ status: "pending" }),
      Mt5Account.countDocuments({ status: "available" }),
      Mt5Account.countDocuments({ status: "assigned" }),
      Deposit.aggregate([
        { $match: { status: "approved" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      Deposit.countDocuments({ status: "pending" }),
      Withdrawal.countDocuments({ status: "pending" }),
      InternalTransfer.countDocuments({ status: "pending" }),
      AuditLog.find()
        .populate("actor", "fullName email role")
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);

    const totalApprovedDeposits = approvedDepositAgg[0]?.total || 0;

    return res.render("admin/portal-dashboard", {
      currentPage: "admin-portal",
      title: "Admin Portal Overview",
      isLoggedIn: req.isLoggedIn,
      stats: {
        totalClients,
        pendingKyc,
        availableMt5,
        assignedMt5,
        totalApprovedDeposits,
        pendingDeposits,
        pendingWithdrawals,
        pendingTransfers,
      },
      recentLogs,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: DEPOSIT SETTINGS (USDT WALLETS & WIRE)
// ============================================================

exports.getAdminDepositSettings = async (req, res, next) => {
  try {
    const settings = await getAppSettings();
    return res.render("admin/deposit-settings", {
      currentPage: "admin-deposit-settings",
      title: "Deposit Address & Wire Settings",
      isLoggedIn: req.isLoggedIn,
      settings,
      fieldErrors: {},
      oldInput: {},
      successMessage:
        req.query.saved === "1"
          ? "Deposit addresses and bank wire details updated."
          : null,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postAdminDepositSettings = async (req, res, next) => {
  try {
    const rawTrc20 = cleanOptionalText(req.body?.usdtTrc20Address, 160, false);
    const rawBep20 = cleanOptionalText(req.body?.usdtBep20Address, 160, false);
    const rawErc20 = cleanOptionalText(req.body?.usdtErc20Address, 160, false);
    const rawWire = typeof req.body?.bankWireDetails === "string" ? req.body.bankWireDetails : "";
    const rawWhatsapp = cleanOptionalText(req.body?.supportWhatsappNumber, 32, false);
    const rawLabel = typeof req.body?.supportLabel === "string" ? req.body.supportLabel.trim() : "";
    const rawFacebookUrl = typeof req.body?.facebookUrl === "string" ? req.body.facebookUrl.trim() : "";
    const rawTwitterUrl = typeof req.body?.twitterUrl === "string" ? req.body.twitterUrl.trim() : "";
    const rawInstagramUrl = typeof req.body?.instagramUrl === "string" ? req.body.instagramUrl.trim() : "";
    const rawTelegramUrl = typeof req.body?.telegramUrl === "string" ? req.body.telegramUrl.trim() : "";
    const rawYoutubeUrl = typeof req.body?.youtubeUrl === "string" ? req.body.youtubeUrl.trim() : "";
    const rawContactEmail = typeof req.body?.contactEmail === "string" ? req.body.contactEmail.trim() : "";
    const rawContactOffice = typeof req.body?.contactOffice === "string" ? req.body.contactOffice.trim() : "";
    const rawContactHours = typeof req.body?.contactHours === "string" ? req.body.contactHours.trim() : "";

    const fieldErrors = {};
    const oldInput = {
      usdtTrc20Address: rawTrc20,
      usdtBep20Address: rawBep20,
      usdtErc20Address: rawErc20,
      bankWireDetails: rawWire,
      supportWhatsappNumber: rawWhatsapp,
      supportLabel: rawLabel,
      facebookUrl: rawFacebookUrl,
      twitterUrl: rawTwitterUrl,
      instagramUrl: rawInstagramUrl,
      telegramUrl: rawTelegramUrl,
      youtubeUrl: rawYoutubeUrl,
      contactEmail: rawContactEmail,
      contactOffice: rawContactOffice,
      contactHours: rawContactHours,
    };

    let usdtTrc20Address = "";
    if (rawTrc20) {
      if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(rawTrc20)) {
        fieldErrors.usdtTrc20Address =
          "USDT (TRC20) address must be a valid 34-character TRON address starting with T.";
      } else {
        usdtTrc20Address = rawTrc20;
      }
    }

    let usdtBep20Address = "";
    if (rawBep20) {
      if (!/^0x[a-fA-F0-9]{40}$/.test(rawBep20)) {
        fieldErrors.usdtBep20Address =
          "USDT (BEP20) address must be a valid 42-character 0x EVM wallet address.";
      } else {
        usdtBep20Address = rawBep20;
      }
    }

    let usdtErc20Address = "";
    if (rawErc20) {
      if (!/^0x[a-fA-F0-9]{40}$/.test(rawErc20)) {
        fieldErrors.usdtErc20Address =
          "USDT (ERC20) address must be a valid 42-character 0x EVM wallet address.";
      } else {
        usdtErc20Address = rawErc20;
      }
    }

    const wireCheck = sanitizeStrictText(rawWire, {
      min: 0,
      max: 500,
      allowNewlines: true,
      rejectMarkup: true,
    });
    if (!wireCheck.valid) {
      fieldErrors.bankWireDetails =
        "Bank wire details contain invalid characters or exceed 500 characters.";
    }
    const bankWireDetails = wireCheck.valid ? wireCheck.value : "";

    const supportWhatsappNumber = rawWhatsapp.replace(/[\s()-]+/g, "");
    if (supportWhatsappNumber && !/^\+?[1-9]\d{6,14}$/.test(supportWhatsappNumber)) {
      fieldErrors.supportWhatsappNumber =
        "Support WhatsApp Number must be 7–15 digits including country code (optional leading +).";
    }

    let supportLabel = "Live Support";
    if (rawLabel.length > 0) {
      const labelCheck = sanitizeStrictText(rawLabel, {
        min: 2,
        max: 32,
        allowNewlines: false,
        rejectMarkup: true,
      });
      if (!labelCheck.valid) {
        fieldErrors.supportLabel = "Support Label must be 2–32 safe characters.";
      } else {
        supportLabel = labelCheck.value;
      }
    }

    const socialFields = [
      ["facebookUrl", rawFacebookUrl, "Facebook URL"],
      ["twitterUrl", rawTwitterUrl, "X / Twitter URL"],
      ["instagramUrl", rawInstagramUrl, "Instagram URL"],
      ["telegramUrl", rawTelegramUrl, "Telegram URL"],
      ["youtubeUrl", rawYoutubeUrl, "YouTube URL"],
    ];
    const cleanSocial = {};
    for (const [key, rawVal, label] of socialFields) {
      if (!rawVal) {
        cleanSocial[key] = "";
      } else {
        const urlCheck = validateHttpsUrlStrict(rawVal);
        if (!urlCheck.valid || urlCheck.value.length > 500) {
          fieldErrors[key] = urlCheck.reason || `Please enter a valid https:// ${label}.`;
          cleanSocial[key] = "";
        } else {
          cleanSocial[key] = urlCheck.value;
        }
      }
    }

    let contactEmail = "";
    if (rawContactEmail) {
      const emailCheck = validateEmailStrict(rawContactEmail);
      if (!emailCheck.valid) {
        fieldErrors.contactEmail = emailCheck.reason || "Please enter a valid contact email address.";
      } else {
        contactEmail = emailCheck.value;
      }
    }

    let contactOffice = "";
    if (rawContactOffice) {
      const officeCheck = sanitizeStrictText(rawContactOffice, {
        min: 2,
        max: 200,
        allowNewlines: false,
        rejectMarkup: true,
      });
      if (!officeCheck.valid) {
        fieldErrors.contactOffice = officeCheck.reason || "Office location contains invalid characters.";
      } else {
        contactOffice = officeCheck.value;
      }
    }

    let contactHours = "";
    if (rawContactHours) {
      const hoursCheck = sanitizeStrictText(rawContactHours, {
        min: 2,
        max: 120,
        allowNewlines: false,
        rejectMarkup: true,
      });
      if (!hoursCheck.valid) {
        fieldErrors.contactHours = hoursCheck.reason || "Business hours contain invalid characters.";
      } else {
        contactHours = hoursCheck.value;
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      const currentSettings = await getAppSettings();
      return res.status(422).render("admin/deposit-settings", {
        currentPage: "admin-deposit-settings",
        title: "Deposit Address & Wire Settings",
        isLoggedIn: req.isLoggedIn,
        settings: currentSettings,
        fieldErrors,
        oldInput,
        successMessage: null,
        errorMessage: null,
      });
    }

    await AppSetting.findOneAndUpdate(
      { key: "singleton" },
      {
        $set: {
          usdtTrc20Address,
          usdtBep20Address,
          usdtErc20Address,
          bankWireDetails,
          supportWhatsappNumber,
          supportLabel,
          facebookUrl: cleanSocial.facebookUrl,
          twitterUrl: cleanSocial.twitterUrl,
          instagramUrl: cleanSocial.instagramUrl,
          telegramUrl: cleanSocial.telegramUrl,
          youtubeUrl: cleanSocial.youtubeUrl,
          contactEmail,
          contactOffice,
          contactHours,
          updatedBy: req.user._id,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    invalidatePublicSiteSettingsCache();

    await createSafeAuditLog({
      actor: req.user._id,
      action: "DEPOSIT_SETTINGS_UPDATED",
      targetType: "AppSetting",
      targetId: "singleton",
      details: "Updated deposit wallets, bank wire details, WhatsApp support, social links, and contact info.",
    });

    return res.redirect("/admin/deposit-settings?saved=1");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: CONTACT INQUIRIES INBOX
// ============================================================

exports.getAdminContactMessages = async (req, res, next) => {
  try {
    const [newMessages, resolvedMessages] = await Promise.all([
      ContactMessage.find({ status: "new" })
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
      ContactMessage.find({ status: "resolved" })
        .populate("resolvedBy", "fullName email")
        .sort({ resolvedAt: -1, updatedAt: -1 })
        .limit(200)
        .lean(),
    ]);

    return res.render("admin/contact-messages", {
      currentPage: "admin-contact-messages",
      title: "Contact Inquiries",
      isLoggedIn: req.isLoggedIn,
      newMessages,
      resolvedMessages,
      successMessage: safeQueryMsg(req.query.success),
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postResolveContactMessage = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/contact-messages?error=Invalid+inquiry+ID");
    }

    const updated = await ContactMessage.findByIdAndUpdate(
      idCheck.value,
      {
        $set: {
          status: "resolved",
          resolvedBy: req.user._id,
          resolvedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!updated) {
      return res.redirect("/admin/contact-messages?error=Contact+inquiry+not+found");
    }

    await createSafeAuditLog({
      actor: req.user._id,
      action: "ADMIN_CONTACT_RESOLVED",
      targetType: "ContactMessage",
      targetId: String(updated._id),
      details: `Marked contact inquiry ${updated.referenceCode} (${updated.email}) resolved.`,
    });

    return res.redirect(
      `/admin/contact-messages?success=${encodeURIComponent(`Inquiry ${updated.referenceCode} marked resolved.`)}`
    );
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: DEPOSITS
// ============================================================

exports.getAdminDeposits = async (req, res, next) => {
  try {
    const deposits = await Deposit.find()
      .populate("user", "fullName email clientUid")
      .populate("processedBy", "fullName email")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    let successMessage = null;
    if (req.query.approved === "1") successMessage = "Deposit approved and client notified.";
    if (req.query.rejected === "1") successMessage = "Deposit rejected and client notified.";

    return res.render("admin/deposits", {
      currentPage: "admin-deposits",
      title: "Manage Deposits",
      isLoggedIn: req.isLoggedIn,
      deposits,
      successMessage,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

async function processDepositDecision(req, res, next, targetStatus) {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/deposits?error=Invalid+deposit+ID");
    }
    const id = idCheck.value;

    const noteCheck = sanitizeStrictText(req.body?.adminNote, {
      min: 0,
      max: 500,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const adminNote = noteCheck.valid ? noteCheck.value : "";

    const outcome = await runWithOptionalTransaction(async (session) => {
      const opts = session ? { new: true, session } : { new: true };
      const updated = await Deposit.findOneAndUpdate(
        { _id: id, status: "pending" },
        {
          $set: {
            status: targetStatus,
            adminNote,
            processedBy: req.user._id,
            processedAt: new Date(),
          },
        },
        opts
      ).populate("user", "fullName email clientUid");

      if (!updated) {
        return { errorRedirect: "/admin/deposits?error=Deposit+not+found+or+already+processed" };
      }

      if (targetStatus === "approved") {
        const ownerId = updated.user?._id || updated.user;
        const safeAmount = Math.round(Number(updated.amount || 0) * 100) / 100;
        const credited = await Mt5Account.findOneAndUpdate(
          {
            loginNumber: sanitizeLoginNumber(updated.targetMt5Login),
            assignedTo: ownerId,
            status: "assigned",
          },
          {
            $inc: {
              balance: safeAmount,
              equity: safeAmount,
            },
          },
          opts
        );

        if (!credited) {
          if (!session) {
            await Deposit.findOneAndUpdate(
              { _id: updated._id, status: "approved" },
              {
                $set: {
                  status: "pending",
                  adminNote: "",
                  processedBy: null,
                  processedAt: null,
                },
              }
            );
          }
          const abortErr = new Error("TARGET_MT5_NOT_FOUND");
          abortErr.isBusinessAbort = true;
          abortErr.errorRedirect =
            "/admin/deposits?error=Assigned+MT5+account+not+found+for+this+deposit";
          throw abortErr;
        }
      }

      return { updated };
    });

    if (outcome?.errorRedirect) {
      return res.redirect(outcome.errorRedirect);
    }
    const { updated } = outcome;

    const verb = targetStatus === "approved" ? "Approved" : "Rejected";
    await Promise.all([
      createSafeNotification({
        user: updated.user?._id,
        title: `Deposit ${verb}`,
        message: `Deposit ${updated.referenceId} ($${updated.amount.toFixed(2)}) was ${targetStatus}.${adminNote ? ` Note: ${adminNote}` : ""}`,
        type: "deposit",
        link: `/portal/history#item-${updated.referenceId}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: `DEPOSIT_${targetStatus.toUpperCase()}`,
        targetType: "Deposit",
        targetId: updated._id,
        details: `${updated.referenceId} ($${updated.amount.toFixed(2)})${targetStatus === "approved" ? ` credited to ${updated.targetMt5Login}` : ""}${adminNote ? ` — ${adminNote}` : ""}`,
      }),
    ]);

    if (updated.user?.email) {
      await trySendEmail({
        to: updated.user.email,
        subject: `Deposit ${verb} — ${updated.referenceId}`,
        html: buildInstitutionalEmail({
          eyebrow: "Funding Update",
          heading: `Deposit ${verb}`,
          greeting: `Hello ${updated.user.fullName},`,
          intro: `Your deposit request has been ${targetStatus}.${targetStatus === "approved" ? " Funds have been credited to your MT5 trading account." : ""}`,
          highlightLabel: "Deposit Status",
          highlightValue: verb,
          highlightTone: targetStatus === "approved" ? "success" : "danger",
          rows: [
            { label: "Reference ID", value: updated.referenceId, mono: true },
            { label: "MT5 Account", value: updated.targetMt5Login, mono: true },
            { label: "Amount (USD)", value: `$${updated.amount.toFixed(2)}`, mono: true },
            { label: "Method", value: String(updated.method || "").replace(/_/g, " ") },
            { label: "Status", value: verb },
            ...(adminNote ? [{ label: "Desk Note", value: adminNote }] : []),
          ],
          ctaLabel: "View Transaction History →",
          ctaUrl: `/portal/history#item-${encodeURIComponent(updated.referenceId)}`,
        }),
      });
    }

    return res.redirect(`/admin/deposits?${targetStatus}=1`);
  } catch (error) {
    if (error?.isBusinessAbort && error.errorRedirect) {
      return res.redirect(error.errorRedirect);
    }
    return next(error);
  }
}

exports.postApproveDeposit = (req, res, next) =>
  processDepositDecision(req, res, next, "approved");

exports.postRejectDeposit = (req, res, next) =>
  processDepositDecision(req, res, next, "rejected");

// ============================================================
// ADMIN: WITHDRAWALS
// ============================================================

function normalizeFraudAddress(raw, existingFingerprint = "") {
  if (typeof existingFingerprint === "string" && existingFingerprint.trim().length >= 6) {
    return existingFingerprint.trim().toLowerCase();
  }
  return computeAddressFingerprint(raw);
}

function addIpEntry(ipUsersMap, rawIp, userMeta, sourceLabel) {
  const normIp = normalizeClientIp(rawIp).toLowerCase();
  if (!normIp) return;
  if (!ipUsersMap.has(normIp)) ipUsersMap.set(normIp, new Map());
  const bucket = ipUsersMap.get(normIp);
  if (!bucket.has(userMeta.userId)) {
    bucket.set(userMeta.userId, {
      ...userMeta,
      sources: new Set([sourceLabel]),
    });
  } else {
    bucket.get(userMeta.userId).sources.add(sourceLabel);
  }
}

function formatIpSources(sourceSet) {
  if (!sourceSet || sourceSet.size === 0) return "IP";
  const hasWd = sourceSet.has("Withdrawal IP");
  const hasKnown = sourceSet.has("Known User IP");
  if (hasWd && hasKnown) return "Withdrawal IP & Known IP";
  if (hasWd) return "Withdrawal IP";
  if (hasKnown) return "Known User IP";
  return Array.from(sourceSet).join(" & ");
}

function buildWithdrawalFraudMaps(records, usersWithIps = []) {
  const ipUsersMap = new Map();
  const addressUsersMap = new Map();

  (Array.isArray(records) ? records : []).forEach((rec) => {
    const userObj = rec?.user && typeof rec.user === "object" ? rec.user : null;
    const uid = userObj?._id ? String(userObj._id) : "";
    if (!uid) return;
    const userMeta = {
      userId: uid,
      fullName: String(userObj.fullName || "Unknown Client"),
      email: String(userObj.email || ""),
      clientUid: String(userObj.clientUid || ""),
    };

    if (rec.clientIp) {
      addIpEntry(ipUsersMap, rec.clientIp, userMeta, "Withdrawal IP");
    }

    const normAddr = normalizeFraudAddress(
      rec.walletOrBankDetails,
      rec.addressFingerprint
    );
    if (normAddr) {
      if (!addressUsersMap.has(normAddr)) addressUsersMap.set(normAddr, new Map());
      if (!addressUsersMap.get(normAddr).has(uid)) {
        addressUsersMap.get(normAddr).set(uid, userMeta);
      }
    }
  });

  (Array.isArray(usersWithIps) ? usersWithIps : []).forEach((u) => {
    const uid = u?._id ? String(u._id) : "";
    if (!uid) return;
    const userMeta = {
      userId: uid,
      fullName: String(u.fullName || "Unknown Client"),
      email: String(u.email || ""),
      clientUid: String(u.clientUid || ""),
    };
    if (u.registrationIp) {
      addIpEntry(ipUsersMap, u.registrationIp, userMeta, "Known User IP");
    }
    if (u.lastLoginIp) {
      addIpEntry(ipUsersMap, u.lastLoginIp, userMeta, "Known User IP");
    }
    if (Array.isArray(u.knownIps)) {
      u.knownIps.forEach((ip) => {
        if (ip) addIpEntry(ipUsersMap, ip, userMeta, "Known User IP");
      });
    }
  });

  return { ipUsersMap, addressUsersMap };
}

function annotateWithdrawalsWithFraud(withdrawals, correlationRecords, usersWithIps = []) {
  const { ipUsersMap, addressUsersMap } = buildWithdrawalFraudMaps(
    correlationRecords || withdrawals,
    usersWithIps
  );

  return (Array.isArray(withdrawals) ? withdrawals : []).map((w) => {
    const currentUserId = w?.user?._id ? String(w.user._id) : "";
    const normIp = normalizeClientIp(w.clientIp || "").toLowerCase();
    const normAddr = normalizeFraudAddress(
      w.walletOrBankDetails,
      w.addressFingerprint
    );

    const sharedIpUsers = [];
    if (normIp && ipUsersMap.has(normIp)) {
      ipUsersMap.get(normIp).forEach((entry, uid) => {
        if (uid !== currentUserId) {
          sharedIpUsers.push({
            userId: entry.userId,
            fullName: entry.fullName,
            email: entry.email,
            clientUid: entry.clientUid,
            ipSource: formatIpSources(entry.sources),
          });
        }
      });
    }

    const sharedAddressUsers = [];
    if (normAddr && addressUsersMap.has(normAddr)) {
      addressUsersMap.get(normAddr).forEach((meta, uid) => {
        if (uid !== currentUserId) sharedAddressUsers.push(meta);
      });
    }

    const linkedMap = new Map();
    sharedIpUsers.forEach((meta) => {
      linkedMap.set(meta.userId, {
        ...meta,
        matchedIp: true,
        matchedAddress: false,
      });
    });
    sharedAddressUsers.forEach((meta) => {
      if (linkedMap.has(meta.userId)) {
        linkedMap.get(meta.userId).matchedAddress = true;
      } else {
        linkedMap.set(meta.userId, {
          ...meta,
          ipSource: "",
          matchedIp: false,
          matchedAddress: true,
        });
      }
    });

    const rawIpDisplay = String(w.clientIp || "").trim();
    const rawAddrDisplay = String(w.walletOrBankDetails || "").trim();
    const linkedAccounts = Array.from(linkedMap.values()).map((acc) => {
      const matchReason =
        acc.matchedIp && acc.matchedAddress
          ? "IP + Address"
          : acc.matchedIp
          ? "IP"
          : "Address";
      const matchSource =
        acc.matchedIp && acc.matchedAddress
          ? `${acc.ipSource || "IP"} + Wallet`
          : acc.matchedIp
          ? acc.ipSource || "Withdrawal IP"
          : "Wallet";

      return {
        fullName: acc.fullName,
        email: acc.email,
        clientUid: acc.clientUid,
        matchedIp: Boolean(acc.matchedIp),
        matchedAddress: Boolean(acc.matchedAddress),
        sharedIp: acc.matchedIp ? rawIpDisplay : "",
        sharedAddress: acc.matchedAddress ? rawAddrDisplay : "",
        matchReason,
        matchSource,
      };
    });

    let fraudLevel = "clean";
    let fraudLabel = "";
    if (sharedIpUsers.length > 0 && sharedAddressUsers.length > 0) {
      fraudLevel = "high";
      fraudLabel = "High Risk - Cheating";
    } else if (sharedIpUsers.length > 0) {
      fraudLevel = "ip";
      fraudLabel = "Same IP";
    } else if (sharedAddressUsers.length > 0) {
      fraudLevel = "address";
      fraudLabel = "Same Address";
    }

    let matchSummary = "";
    if (linkedAccounts.length > 0) {
      const first = linkedAccounts[0];
      const who = first.clientUid
        ? `${first.fullName} (#${first.clientUid})`
        : first.fullName;
      const extra =
        linkedAccounts.length > 1 ? ` (+${linkedAccounts.length - 1} more)` : "";
      if (fraudLevel === "high" || (first.matchedIp && first.matchedAddress)) {
        matchSummary = `Matched IP & Address with ${who}${extra}`;
      } else if (first.matchedIp) {
        matchSummary = `Matched IP ${rawIpDisplay} with ${who}${extra}`;
      } else {
        matchSummary = `Matched Address ${rawAddrDisplay} with ${who}${extra}`;
      }
    }

    const effectiveIpIsVpn = Boolean(w.ipIsVpn || isHostingOrVpnIsp(w.ipIsp));
    const sharedVpnWarning =
      fraudLevel === "ip" && effectiveIpIsVpn
        ? "Shared VPN Exit IP — verify KYC before rejecting"
        : "";

    return {
      ...w,
      ipIsVpn: effectiveIpIsVpn,
      fraudLevel,
      fraudLabel,
      matchSummary,
      sharedVpnWarning,
      linkedAccounts,
    };
  });
}

exports.annotateWithdrawalsWithFraud = annotateWithdrawalsWithFraud;

async function checkAndAlertWithdrawalFraud(withdrawalId) {
  try {
    if (!withdrawalId || !mongoose.isValidObjectId(withdrawalId)) return;
    const [target, correlationRecords, usersWithIps] = await Promise.all([
      Withdrawal.findById(withdrawalId)
        .select("+clientIp +ipIsVpn +ipIsp +addressFingerprint")
        .populate("user", "fullName email clientUid")
        .lean(),
      Withdrawal.find()
        .select("user +clientIp +addressFingerprint walletOrBankDetails")
        .populate("user", "fullName email clientUid")
        .sort({ createdAt: -1 })
        .limit(2000)
        .lean(),
      User.find({ role: "user" })
        .select("fullName email clientUid +registrationIp +lastLoginIp +knownIps")
        .lean(),
    ]);

    if (!target) return;
    const [annotated] = annotateWithdrawalsWithFraud(
      [target],
      correlationRecords,
      usersWithIps
    );
    if (!annotated || annotated.fraudLevel === "clean") return;

    const severity =
      annotated.fraudLabel === "High Risk - Cheating" ? "critical" : "high";
    const refCode = String(annotated.referenceId || withdrawalId);
    const clientName = annotated.user?.fullName || "Client";
    const clientUid = annotated.user?.clientUid ? ` (#${annotated.user.clientUid})` : "";
    const detail = annotated.matchSummary || `${annotated.fraudLabel} detected on withdrawal.`;

    await createSafeSecurityAlert({
      severity,
      category: "withdrawal_fraud",
      title: `${annotated.fraudLabel} — ${refCode}`,
      summary: `${clientName}${clientUid} submitted $${Number(annotated.amount || 0).toFixed(2)} withdrawal (${annotated.method || "—"}). ${detail}`,
      user: annotated.user?._id || null,
      referenceCode: refCode,
      clientIp: String(annotated.clientIp || ""),
      actionUrl: `/admin/withdrawals#item-${encodeURIComponent(refCode)}`,
      dedupeOpenByRef: true,
    });
  } catch (err) {
    console.error("[Withdrawal Fraud Alert Check Failed]", err && err.message ? err.message : err);
  }
}

exports.getAdminWithdrawals = async (req, res, next) => {
  try {
    const [rawWithdrawals, correlationRecords, usersWithIps] = await Promise.all([
      Withdrawal.find()
        .select("+clientIp +ipIsVpn +ipIsp +addressFingerprint")
        .populate("user", "fullName email clientUid")
        .populate("processedBy", "fullName email")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      Withdrawal.find()
        .select("user +clientIp +addressFingerprint walletOrBankDetails")
        .populate("user", "fullName email clientUid")
        .sort({ createdAt: -1 })
        .limit(2000)
        .lean(),
      User.find({ role: "user" })
        .select("fullName email clientUid +registrationIp +lastLoginIp +knownIps")
        .lean(),
    ]);

    const withdrawals = annotateWithdrawalsWithFraud(
      rawWithdrawals,
      correlationRecords,
      usersWithIps
    );

    let successMessage = null;
    if (req.query.approved === "1") successMessage = "Withdrawal approved and client notified.";
    if (req.query.rejected === "1") successMessage = "Withdrawal rejected and client notified.";

    return res.render("admin/withdrawals", {
      currentPage: "admin-withdrawals",
      title: "Manage Withdrawals",
      isLoggedIn: req.isLoggedIn,
      withdrawals,
      successMessage,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

async function processWithdrawalDecision(req, res, next, targetStatus) {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/withdrawals?error=Invalid+withdrawal+ID");
    }
    const id = idCheck.value;

    const noteCheck = sanitizeStrictText(req.body?.adminNote, {
      min: 0,
      max: 500,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const adminNote = noteCheck.valid ? noteCheck.value : "";

    const outcome = await runWithOptionalTransaction(async (session) => {
      const opts = session ? { new: true, session } : { new: true };
      const updated = await Withdrawal.findOneAndUpdate(
        { _id: id, status: "pending" },
        {
          $set: {
            status: targetStatus,
            adminNote,
            processedBy: req.user._id,
            processedAt: new Date(),
          },
        },
        opts
      ).populate("user", "fullName email clientUid");

      if (!updated) {
        return { errorRedirect: "/admin/withdrawals?error=Withdrawal+not+found+or+already+processed" };
      }

      const ownerId = updated.user?._id || updated.user;
      const safeAmount = Math.round(Number(updated.amount || 0) * 100) / 100;
      const safeLogin = sanitizeLoginNumber(updated.sourceMt5Login);

      if (targetStatus === "approved") {
        // Atomically debit balance, equity, and reservedBalance ONLY if balance >= amount
        const debited = await Mt5Account.findOneAndUpdate(
          {
            loginNumber: safeLogin,
            assignedTo: ownerId,
            status: "assigned",
            $expr: { $gte: [{ $ifNull: ["$balance", 0] }, safeAmount] },
          },
          [
            {
              $set: {
                balance: {
                  $round: [
                    { $subtract: [{ $ifNull: ["$balance", 0] }, safeAmount] },
                    2,
                  ],
                },
                equity: {
                  $max: [
                    0,
                    {
                      $round: [
                        { $subtract: [{ $ifNull: ["$equity", 0] }, safeAmount] },
                        2,
                      ],
                    },
                  ],
                },
                reservedBalance: {
                  $max: [
                    0,
                    {
                      $round: [
                        {
                          $subtract: [
                            { $ifNull: ["$reservedBalance", 0] },
                            safeAmount,
                          ],
                        },
                        2,
                      ],
                    },
                  ],
                },
              },
            },
          ],
          opts
        );

        if (!debited) {
          if (!session) {
            await Withdrawal.findOneAndUpdate(
              { _id: updated._id, status: "approved" },
              {
                $set: {
                  status: "pending",
                  adminNote: "",
                  processedBy: null,
                  processedAt: null,
                },
              }
            );
          }
          const abortErr = new Error("INSUFFICIENT_MT5_BALANCE");
          abortErr.isBusinessAbort = true;
          abortErr.errorRedirect =
            "/admin/withdrawals?error=Insufficient+MT5+balance+to+approve+this+withdrawal";
          throw abortErr;
        }
      } else {
        // Rejecting releases the held reservedBalance atomically
        await releaseReservedBalance({
          loginNumber: safeLogin,
          ownerId,
          amount: safeAmount,
          session,
        });
      }

      return { updated };
    });

    if (outcome?.errorRedirect) {
      return res.redirect(outcome.errorRedirect);
    }
    const { updated } = outcome;

    const shouldDisableAccount =
      targetStatus === "rejected" &&
      req.body?.disableAccount === "1" &&
      updated.user?._id;
    const verb = targetStatus === "approved" ? "Approved" : "Rejected";
    const postDecisionTasks = [
      createSafeNotification({
        user: updated.user?._id,
        title: `Withdrawal ${verb}`,
        message: `Withdrawal ${updated.referenceId} ($${updated.amount.toFixed(2)}) was ${targetStatus}.${targetStatus === "rejected" ? " Held funds have been released back to your available balance." : ""}${adminNote ? ` Note: ${adminNote}` : ""}`,
        type: "withdrawal",
        link: `/portal/history#item-${updated.referenceId}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: `WITHDRAWAL_${targetStatus.toUpperCase()}`,
        targetType: "Withdrawal",
        targetId: updated._id,
        details: `${updated.referenceId} ($${updated.amount.toFixed(2)})${targetStatus === "approved" ? ` debited from ${updated.sourceMt5Login}` : ` hold released on ${updated.sourceMt5Login}`}${adminNote ? ` — ${adminNote}` : ""}`,
      }),
    ];

    if (shouldDisableAccount) {
      postDecisionTasks.push(
        User.findOneAndUpdate(
          { _id: updated.user._id, role: "user" },
          { $set: { status: "suspended" } }
        ),
        createSafeAuditLog({
          actor: req.user._id,
          action: "ADMIN_USER_SUSPENDED",
          targetType: "User",
          targetId: updated.user._id,
          details: `Suspended client ${updated.user.clientUid || updated.user.email || updated.user._id} while rejecting withdrawal ${updated.referenceId}${adminNote ? ` — Reason: ${adminNote}` : ""}.`,
        })
      );
    }

    await Promise.all(postDecisionTasks);

    if (updated.user?.email) {
      await trySendEmail({
        to: updated.user.email,
        subject: `Withdrawal ${verb} — ${updated.referenceId}`,
        html: buildInstitutionalEmail({
          eyebrow: "Funding Update",
          heading: `Withdrawal ${verb}`,
          greeting: `Hello ${updated.user.fullName},`,
          intro: `Your withdrawal request has been ${targetStatus}.${targetStatus === "rejected" ? " Held funds have been released back to your available balance." : ""}`,
          highlightLabel: "Withdrawal Status",
          highlightValue: verb,
          highlightTone: targetStatus === "approved" ? "success" : "danger",
          rows: [
            { label: "Reference ID", value: updated.referenceId, mono: true },
            { label: "MT5 Account", value: updated.sourceMt5Login, mono: true },
            { label: "Amount (USD)", value: `$${updated.amount.toFixed(2)}`, mono: true },
            { label: "Method", value: String(updated.method || "").replace(/_/g, " ") },
            { label: "Status", value: verb },
            ...(adminNote ? [{ label: "Desk Note", value: adminNote }] : []),
          ],
          ctaLabel: "View Transaction History →",
          ctaUrl: `/portal/history#item-${encodeURIComponent(updated.referenceId)}`,
        }),
      });
    }

    return res.redirect(`/admin/withdrawals?${targetStatus}=1`);
  } catch (error) {
    if (error?.isBusinessAbort && error.errorRedirect) {
      return res.redirect(error.errorRedirect);
    }
    return next(error);
  }
}

exports.postApproveWithdrawal = (req, res, next) =>
  processWithdrawalDecision(req, res, next, "approved");

exports.postRejectWithdrawal = (req, res, next) =>
  processWithdrawalDecision(req, res, next, "rejected");

// ============================================================
// ADMIN: INTERNAL TRANSFERS
// ============================================================

exports.getAdminTransfers = async (req, res, next) => {
  try {
    const transfers = await InternalTransfer.find()
      .populate("user", "fullName email clientUid")
      .populate("processedBy", "fullName email")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    let successMessage = null;
    if (req.query.approved === "1") successMessage = "Internal transfer approved.";
    if (req.query.blocked === "1") successMessage = "Internal transfer blocked.";

    return res.render("admin/transfers", {
      currentPage: "admin-transfers",
      title: "Manage Internal Transfers",
      isLoggedIn: req.isLoggedIn,
      transfers,
      successMessage,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

async function processTransferDecision(req, res, next, targetStatus) {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/transfers?error=Invalid+transfer+ID");
    }
    const id = idCheck.value;

    const noteCheck = sanitizeStrictText(req.body?.adminNote, {
      min: 0,
      max: 500,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const adminNote = noteCheck.valid ? noteCheck.value : "";

    const outcome = await runWithOptionalTransaction(async (session) => {
      const opts = session ? { new: true, session } : { new: true };
      const updated = await InternalTransfer.findOneAndUpdate(
        { _id: id, status: "pending" },
        {
          $set: {
            status: targetStatus,
            adminNote,
            processedBy: req.user._id,
            processedAt: new Date(),
          },
        },
        opts
      );

      if (!updated) {
        return { errorRedirect: "/admin/transfers?error=Transfer+not+found+or+already+processed" };
      }

      const safeAmount = Math.round(Number(updated.amount || 0) * 100) / 100;
      const fromLogin = sanitizeLoginNumber(updated.fromMt5Login);
      const toLogin = sanitizeLoginNumber(updated.toMt5Login);

      if (targetStatus === "approved") {
        // Atomically debit source account (balance, equity, reservedBalance)
        const debited = await Mt5Account.findOneAndUpdate(
          {
            loginNumber: fromLogin,
            assignedTo: updated.user,
            status: "assigned",
            $expr: { $gte: [{ $ifNull: ["$balance", 0] }, safeAmount] },
          },
          [
            {
              $set: {
                balance: {
                  $round: [
                    { $subtract: [{ $ifNull: ["$balance", 0] }, safeAmount] },
                    2,
                  ],
                },
                equity: {
                  $max: [
                    0,
                    {
                      $round: [
                        { $subtract: [{ $ifNull: ["$equity", 0] }, safeAmount] },
                        2,
                      ],
                    },
                  ],
                },
                reservedBalance: {
                  $max: [
                    0,
                    {
                      $round: [
                        {
                          $subtract: [
                            { $ifNull: ["$reservedBalance", 0] },
                            safeAmount,
                          ],
                        },
                        2,
                      ],
                    },
                  ],
                },
              },
            },
          ],
          opts
        );

        if (!debited) {
          if (!session) {
            await InternalTransfer.findOneAndUpdate(
              { _id: updated._id, status: "approved" },
              {
                $set: {
                  status: "pending",
                  adminNote: "",
                  processedBy: null,
                  processedAt: null,
                },
              }
            );
          }
          const abortErr = new Error("INSUFFICIENT_SOURCE_BALANCE");
          abortErr.isBusinessAbort = true;
          abortErr.errorRedirect =
            "/admin/transfers?error=Insufficient+source+MT5+balance+to+approve+transfer";
          throw abortErr;
        }

        const credited = await Mt5Account.findOneAndUpdate(
          {
            loginNumber: toLogin,
            assignedTo: updated.user,
            status: "assigned",
          },
          {
            $inc: {
              balance: safeAmount,
              equity: safeAmount,
            },
          },
          opts
        );

        if (!credited) {
          if (!session) {
            // Standalone rollback of source debit + transfer status
            await Mt5Account.findOneAndUpdate(
              { loginNumber: fromLogin, assignedTo: updated.user, status: "assigned" },
              { $inc: { balance: safeAmount, equity: safeAmount, reservedBalance: safeAmount } }
            );
            await InternalTransfer.findOneAndUpdate(
              { _id: updated._id, status: "approved" },
              {
                $set: {
                  status: "pending",
                  adminNote: "",
                  processedBy: null,
                  processedAt: null,
                },
              }
            );
          }
          const abortErr = new Error("DESTINATION_ACCOUNT_NOT_FOUND");
          abortErr.isBusinessAbort = true;
          abortErr.errorRedirect =
            "/admin/transfers?error=Destination+MT5+account+not+found";
          throw abortErr;
        }
      } else {
        // Blocked transfer releases the held reservedBalance atomically
        await releaseReservedBalance({
          loginNumber: fromLogin,
          ownerId: updated.user,
          amount: safeAmount,
          session,
        });
      }

      return { updated };
    });

    if (outcome?.errorRedirect) {
      return res.redirect(outcome.errorRedirect);
    }
    const { updated } = outcome;

    const verb = targetStatus === "approved" ? "Approved" : "Blocked";
    await Promise.all([
      createSafeNotification({
        user: updated.user,
        title: `Internal Transfer ${verb}`,
        message: `Transfer ${updated.referenceId} ($${updated.amount.toFixed(2)}) ${updated.fromMt5Login} -> ${updated.toMt5Login} was ${targetStatus}.${targetStatus === "blocked" ? " Held funds have been released back to your available balance." : ""}${adminNote ? ` Note: ${adminNote}` : ""}`,
        type: "transfer",
        link: `/portal/history#item-${updated.referenceId}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: `TRANSFER_${targetStatus.toUpperCase()}`,
        targetType: "InternalTransfer",
        targetId: updated._id,
        details: `${updated.referenceId} ($${updated.amount.toFixed(2)}) ${updated.fromMt5Login} -> ${updated.toMt5Login}${targetStatus === "blocked" ? " (hold released)" : ""}${adminNote ? ` — ${adminNote}` : ""}`,
      }),
    ]);

    return res.redirect(`/admin/transfers?${targetStatus}=1`);
  } catch (error) {
    if (error?.isBusinessAbort && error.errorRedirect) {
      return res.redirect(error.errorRedirect);
    }
    return next(error);
  }
}

exports.postApproveTransfer = (req, res, next) =>
  processTransferDecision(req, res, next, "approved");

exports.postBlockTransfer = (req, res, next) =>
  processTransferDecision(req, res, next, "blocked");

// ============================================================
// ADMIN: SIGNALS
// ============================================================

exports.getAdminSignals = async (req, res, next) => {
  try {
    const rawSignals = await Signal.find()
      .populate("postedBy", "fullName email")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const nowMs = Date.now();
    const signals = rawSignals.map((s) => enrichSignalForView(s, nowMs));

    let successMessage = null;
    if (req.query.created === "1") successMessage = "Trading signal published.";
    if (req.query.updated === "1") successMessage = "Signal status updated.";
    if (req.query.deleted === "1") successMessage = "Signal deleted.";

    return res.render("admin/signals", {
      currentPage: "admin-signals",
      title: "Manage Trading Signals",
      isLoggedIn: req.isLoggedIn,
      signals,
      timeframes: ALLOWED_TIMEFRAMES,
      statuses: ALLOWED_SIGNAL_STATUSES,
      expiryOptions: SIGNAL_EXPIRY_OPTIONS,
      fieldErrors: {},
      oldInput: {},
      successMessage,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postCreateSignal = async (req, res, next) => {
  try {
    const rawSymbol = typeof req.body?.symbol === "string" ? req.body.symbol.trim() : "";
    const rawDir = typeof req.body?.direction === "string" ? req.body.direction.trim().toUpperCase() : "";
    const rawTf = typeof req.body?.timeframe === "string" ? req.body.timeframe.trim() : "H1";
    const rawValidity =
      typeof req.body?.validity === "string" && req.body.validity.trim()
        ? req.body.validity.trim().toLowerCase()
        : "24h";
    const rawEntry = typeof req.body?.entryPrice === "string" ? req.body.entryPrice.trim() : "";
    const rawSl = typeof req.body?.stopLoss === "string" ? req.body.stopLoss.trim() : "";
    const rawTp = typeof req.body?.takeProfit === "string" ? req.body.takeProfit.trim() : "";
    const rawNotes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";

    const symCheck = validateSignalSymbolStrict(rawSymbol);
    const entryCheck = validateSignalLevelStrict(rawEntry);
    const slCheck = validateSignalLevelStrict(rawSl);
    const tpCheck = validateSignalLevelStrict(rawTp);
    const expiryOption = SIGNAL_EXPIRY_MAP.get(rawValidity) || null;
    const notesCheck = sanitizeStrictText(rawNotes, {
      min: 0,
      max: 500,
      allowNewlines: false,
      rejectMarkup: true,
    });

    const fieldErrors = {};
    if (!symCheck.valid) fieldErrors.symbol = symCheck.reason || "Enter a valid trading symbol (e.g., XAUUSD).";
    if (!ALLOWED_DIRECTIONS.includes(rawDir)) fieldErrors.direction = "Select BUY or SELL.";
    if (!ALLOWED_TIMEFRAMES.includes(rawTf)) fieldErrors.timeframe = "Select a valid timeframe.";
    if (!expiryOption) fieldErrors.validity = "Select a valid signal expiry window.";
    if (!entryCheck.valid) fieldErrors.entryPrice = entryCheck.reason || "Enter a valid numeric entry price.";
    if (!slCheck.valid) fieldErrors.stopLoss = slCheck.reason || "Enter a valid numeric stop loss level.";
    if (!tpCheck.valid) fieldErrors.takeProfit = tpCheck.reason || "Enter a valid numeric take profit level.";
    if (!notesCheck.valid) fieldErrors.notes = notesCheck.reason || "Notes contain invalid characters or exceed 500 characters.";

    if (Object.keys(fieldErrors).length > 0) {
      const rawSignals = await Signal.find()
        .populate("postedBy", "fullName email")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      const nowMs = Date.now();
      const signals = rawSignals.map((s) => enrichSignalForView(s, nowMs));
      return res.status(422).render("admin/signals", {
        currentPage: "admin-signals",
        title: "Manage Trading Signals",
        isLoggedIn: req.isLoggedIn,
        signals,
        timeframes: ALLOWED_TIMEFRAMES,
        statuses: ALLOWED_SIGNAL_STATUSES,
        expiryOptions: SIGNAL_EXPIRY_OPTIONS,
        fieldErrors,
        oldInput: {
          symbol: rawSymbol,
          direction: rawDir,
          timeframe: rawTf,
          validity: rawValidity,
          entryPrice: rawEntry,
          stopLoss: rawSl,
          takeProfit: rawTp,
          notes: rawNotes,
        },
        successMessage: null,
        errorMessage: null,
      });
    }
    const symbol = symCheck.value;
    const direction = rawDir;
    const timeframe = rawTf;
    const entryPrice = entryCheck.value;
    const stopLoss = slCheck.value;
    const takeProfit = tpCheck.value;
    const notes = notesCheck.value;
    const expiresAt =
      expiryOption.hours && Number.isFinite(expiryOption.hours)
        ? new Date(Date.now() + expiryOption.hours * 60 * 60 * 1000)
        : null;

    const signal = await Signal.create({
      symbol,
      direction,
      entryPrice,
      stopLoss,
      takeProfit,
      timeframe,
      notes,
      status: "active",
      expiresAt,
      postedBy: req.user._id,
    });

    await Promise.all([
      broadcastClientNotifications({
        type: "signal",
        title: `LIVE SIGNAL: ${direction} ${symbol}`,
        message: `Entry: ${entryPrice} | SL: ${stopLoss} | TP: ${takeProfit}`,
        link: "/portal/signals",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "SIGNAL_CREATED",
        targetType: "Signal",
        targetId: signal._id,
        details: `${direction} ${symbol} @ ${entryPrice} (SL ${stopLoss}, TP ${takeProfit}, expires=${
          expiresAt ? expiresAt.toISOString() : "none"
        })`,
      }),
    ]);

    return res.redirect("/admin/signals?created=1");
  } catch (error) {
    return next(error);
  }
};

exports.postUpdateSignalStatus = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/signals?error=Invalid+signal+ID");
    }
    const id = idCheck.value;

    const status = typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : "";
    if (!ALLOWED_SIGNAL_STATUSES.includes(status)) {
      return res.redirect("/admin/signals?error=Invalid+signal+status");
    }

    const existing = await Signal.findById(id).select("symbol expiresAt").lean();
    if (!existing) {
      return res.redirect("/admin/signals?error=Signal+not+found");
    }

    const updateDoc = { status };
    if (
      status === "active" &&
      existing.expiresAt &&
      new Date(existing.expiresAt).getTime() <= Date.now()
    ) {
      updateDoc.expiresAt = null;
    }

    const updated = await Signal.findByIdAndUpdate(
      id,
      { $set: updateDoc },
      { new: true }
    );
    if (!updated) {
      return res.redirect("/admin/signals?error=Signal+not+found");
    }

    await createSafeAuditLog({
      actor: req.user._id,
      action: "SIGNAL_STATUS_UPDATED",
      targetType: "Signal",
      targetId: updated._id,
      details: `${updated.symbol} status -> ${status}`,
    });

    return res.redirect("/admin/signals?updated=1");
  } catch (error) {
    return next(error);
  }
};

exports.postDeleteSignal = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/signals?error=Invalid+signal+ID");
    }
    const id = idCheck.value;

    const deleted = await Signal.findByIdAndDelete(id);
    if (!deleted) {
      return res.redirect("/admin/signals?error=Signal+not+found");
    }

    await createSafeAuditLog({
      actor: req.user._id,
      action: "SIGNAL_DELETED",
      targetType: "Signal",
      targetId: deleted._id,
      details: `Deleted signal ${deleted.direction} ${deleted.symbol}`,
    });

    return res.redirect("/admin/signals?deleted=1");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: COPY TRADING (MASTER TRADERS + SUBSCRIPTIONS)
// ============================================================

exports.getAdminCopyTrading = async (req, res, next) => {
  try {
    const [masters, subscriptions] = await Promise.all([
      MasterTrader.find().sort({ createdAt: -1 }).lean(),
      CopySubscription.find()
        .populate("user", "fullName email clientUid")
        .populate("masterTrader", "name")
        .sort({ updatedAt: -1 })
        .limit(100)
        .lean(),
    ]);

    let successMessage = null;
    if (req.query.created === "1") successMessage = "Master Trader added.";
    if (req.query.toggled === "1") successMessage = "Master Trader status updated.";

    return res.render("admin/copy-trading", {
      currentPage: "admin-copy-trading",
      title: "Manage Copy Trading",
      isLoggedIn: req.isLoggedIn,
      masters,
      subscriptions,
      fieldErrors: {},
      oldInput: {},
      successMessage,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postCreateMasterTrader = async (req, res, next) => {
  try {
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const rawStrategy = typeof req.body?.strategy === "string" ? req.body.strategy.trim() : "";
    const rawWinRate = typeof req.body?.winRate === "string" ? req.body.winRate.trim() : "";
    const rawMonthly = typeof req.body?.monthlyReturn === "string" ? req.body.monthlyReturn.trim() : "";
    const rawMinBal = typeof req.body?.minBalance === "string" || typeof req.body?.minBalance === "number" ? String(req.body.minBalance).trim() : "";

    const nameCheck = sanitizeStrictText(rawName, {
      min: 2,
      max: 100,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const strategyCheck = sanitizeStrictText(rawStrategy, {
      min: 0,
      max: 400,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const winRateCheck = sanitizeStrictText(rawWinRate, {
      min: 0,
      max: 40,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const monthlyCheck = sanitizeStrictText(rawMonthly, {
      min: 0,
      max: 40,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const minBalCheck = validateMoneyCents(rawMinBal === "" ? "100" : rawMinBal, {
      minCents: 0,
      maxCents: 100000000,
    });

    const fieldErrors = {};
    if (!nameCheck.valid) fieldErrors.name = nameCheck.reason || "Master Trader name must be 2–100 characters.";
    if (!strategyCheck.valid) fieldErrors.strategy = strategyCheck.reason || "Strategy summary contains invalid characters.";
    if (!winRateCheck.valid) fieldErrors.winRate = winRateCheck.reason || "Enter a valid win rate.";
    if (!monthlyCheck.valid) fieldErrors.monthlyReturn = monthlyCheck.reason || "Enter a valid monthly return.";
    if (!minBalCheck.valid) fieldErrors.minBalance = minBalCheck.reason || "Minimum balance must be between $0 and $1,000,000.";

    if (Object.keys(fieldErrors).length > 0) {
      const [masters, subscriptions] = await Promise.all([
        MasterTrader.find().sort({ createdAt: -1 }).lean(),
        CopySubscription.find()
          .populate("user", "fullName email clientUid")
          .populate("masterTrader", "name")
          .sort({ updatedAt: -1 })
          .limit(100)
          .lean(),
      ]);
      return res.status(422).render("admin/copy-trading", {
        currentPage: "admin-copy-trading",
        title: "Manage Copy Trading",
        isLoggedIn: req.isLoggedIn,
        masters,
        subscriptions,
        fieldErrors,
        oldInput: { name: rawName, strategy: rawStrategy, winRate: rawWinRate, monthlyReturn: rawMonthly, minBalance: rawMinBal },
        successMessage: null,
        errorMessage: null,
      });
    }
    const minBalance = minBalCheck.dollars;
    const name = nameCheck.value;
    const strategy = strategyCheck.value;
    const winRate = winRateCheck.value;
    const monthlyReturn = monthlyCheck.value;

    const master = await MasterTrader.create({
      name,
      strategy,
      winRate,
      monthlyReturn,
      minBalance,
      isActive: true,
    });

    await Promise.all([
      broadcastClientNotifications({
        type: "copy",
        title: `New Master Trader: ${name}`,
        message: `Copy Trading is now available for ${name}${monthlyReturn ? ` (${monthlyReturn} est. monthly return)` : ""}. Min balance: $${minBalance}.`,
        link: "/portal/copy-trading",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "MASTER_TRADER_CREATED",
        targetType: "MasterTrader",
        targetId: master._id,
        details: `Added Master Trader: ${name}`,
      }),
    ]);

    return res.redirect("/admin/copy-trading?created=1");
  } catch (error) {
    return next(error);
  }
};

exports.postToggleMasterTrader = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/copy-trading?error=Invalid+Master+Trader+ID");
    }
    const id = idCheck.value;

    const master = await MasterTrader.findById(id);
    if (!master) {
      return res.redirect("/admin/copy-trading?error=Master+Trader+not+found");
    }

    master.isActive = !master.isActive;
    await master.save();

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "MASTER_TRADER_TOGGLED",
        targetType: "MasterTrader",
        targetId: master._id,
        details: `${master.name} isActive -> ${master.isActive}`,
      }),
    ];
    if (master.isActive) {
      tasks.push(
        broadcastClientNotifications({
          type: "copy",
          title: `Master Trader Activated: ${master.name}`,
          message: `${master.name} is now active and open for Copy Trading subscriptions.`,
          link: "/portal/copy-trading",
        })
      );
    }
    await Promise.all(tasks);

    return res.redirect("/admin/copy-trading?toggled=1");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: CLIENTS DIRECTORY (READ-ONLY OVERSIGHT & SEARCH)
// ============================================================

function escapeRegex(input) {
  return escapeRegexLiteral(input);
}

exports.getAdminClients = async (req, res, next) => {
  try {
    const searchQuery = cleanOptionalText(req.query?.q, 80, false);

    const filter = { role: "user" };
    if (searchQuery) {
      const safePattern = new RegExp(escapeRegex(searchQuery), "i");
      filter.$or = [
        { fullName: safePattern },
        { email: safePattern },
        { clientUid: safePattern },
      ];
    }

    const [clients, pendingChangeRequests] = await Promise.all([
      User.find(filter)
        .select(
          "fullName email clientUid phone country emailVerified status kycStatus authProvider createdAt"
        )
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
      ProfileChangeRequest.find({ status: "pending" })
        .populate("user", "fullName email clientUid")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const userIds = clients.map((c) => c._id);
    const [mt5Counts, pendingChangeCounts] = userIds.length
      ? await Promise.all([
          Mt5Account.aggregate([
            { $match: { assignedTo: { $in: userIds }, status: "assigned" } },
            { $group: { _id: "$assignedTo", count: { $sum: 1 } } },
          ]),
          ProfileChangeRequest.aggregate([
            { $match: { user: { $in: userIds }, status: "pending" } },
            { $group: { _id: "$user", count: { $sum: 1 } } },
          ]),
        ])
      : [[], []];

    const countMap = new Map(
      mt5Counts.map((row) => [String(row._id), Number(row.count || 0)])
    );
    const pendingChangeCountMap = new Map(
      pendingChangeCounts.map((row) => [String(row._id), Number(row.count || 0)])
    );

    const enrichedClients = clients.map((c) => ({
      ...c,
      mt5Count: countMap.get(String(c._id)) || 0,
      pendingChangeCount: pendingChangeCountMap.get(String(c._id)) || 0,
    }));

    return res.render("admin/clients", {
      currentPage: "admin-clients",
      title: "Clients Directory",
      portalRole: "admin",
      isLoggedIn: req.isLoggedIn,
      clients: enrichedClients,
      pendingChangeRequests,
      searchQuery,
      totalMatches: enrichedClients.length,
      successMessage: safeQueryMsg(req.query.success),
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postAdminToggleClientStatus = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/clients?error=Invalid+client+ID");
    }

    const client = await User.findOne({ _id: idCheck.value, role: "user" }).select(
      "fullName email clientUid status"
    );
    if (!client) {
      return res.redirect("/admin/clients?error=Client+not+found");
    }

    const nextStatus = client.status === "suspended" ? "active" : "suspended";
    client.status = nextStatus;
    await client.save();

    const isSuspended = nextStatus === "suspended";
    await createSafeAuditLog({
      actor: req.user._id,
      action: isSuspended ? "ADMIN_USER_SUSPENDED" : "ADMIN_USER_ENABLED",
      targetType: "User",
      targetId: client._id,
      details: `${isSuspended ? "Disabled" : "Re-enabled"} client account ${client.fullName} (${client.clientUid || client.email}).`,
    });

    const msg = isSuspended
      ? `Client ${client.fullName} has been disabled. Any active session will be terminated on next request.`
      : `Client ${client.fullName} has been re-enabled.`;
    return res.redirect(`/admin/clients?success=${encodeURIComponent(msg)}`);
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: FULL CLIENT INSPECTOR & PROFILE EDITOR
// ============================================================

exports.getAdminClientDetail = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).redirect("/admin/clients?error=Invalid+client+ID");
    }
    const id = idCheck.value;

    const client = await User.findOne({ _id: id, role: "user" })
      .select(
        "fullName email phone country emailVerified status authProvider role clientUid kycStatus kycRejectionReason tradingPreferences createdAt updatedAt +registrationIp +lastLoginIp +knownIps"
      )
      .lean();

    if (!client) {
      return res.status(404).redirect("/admin/clients?error=Client+not+found");
    }

    const [
      kycSubmissions,
      mt5Accounts,
      deposits,
      withdrawals,
      transfers,
      copySubscriptions,
      changeRequests,
      auditLogs,
      availableMt5Count,
      availableMt5Accounts,
    ] = await Promise.all([
      KycSubmission.find({ user: client._id })
        .populate("reviewedBy", "fullName email")
        .sort({ createdAt: -1 })
        .lean(),
      Mt5Account.find({ assignedTo: client._id })
        .select(
          "loginNumber serverName accountType leverage currency status balance reservedBalance equity balanceSyncedAt assignedAt passwordResetRequested passwordResetRequestedAt passwordResetType createdAt"
        )
        .sort({ assignedAt: -1, createdAt: -1 })
        .lean(),
      Deposit.find({ user: client._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      Withdrawal.find({ user: client._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      InternalTransfer.find({ user: client._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      CopySubscription.find({ user: client._id })
        .populate("masterTrader", "name strategy winRate monthlyReturn isActive")
        .sort({ createdAt: -1 })
        .lean(),
      ProfileChangeRequest.find({ user: client._id })
        .populate("reviewedBy", "fullName email")
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      AuditLog.find({
        $or: [
          { actor: client._id },
          { targetType: "User", targetId: String(client._id) },
        ],
      })
        .populate("actor", "fullName email role clientUid")
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      Mt5Account.countDocuments({ status: "available" }),
      Mt5Account.find({ status: "available" })
        .select("loginNumber serverName accountType leverage currency")
        .sort({ createdAt: 1 })
        .lean(),
    ]);

    const accountsWithLedgers = await attachMt5DepositLedgers(mt5Accounts);
    const enrichedAccounts = accountsWithLedgers.map((acc) => {
      const bal = Number(acc.balance || 0);
      const resv = Number(acc.reservedBalance || 0);
      const avail = getAccountAvailableBalance(acc);
      return {
        _id: acc._id,
        loginNumber: acc.loginNumber,
        serverName: acc.serverName,
        accountType: acc.accountType,
        leverage: acc.leverage,
        currency: acc.currency,
        status: acc.status,
        balance: bal,
        reservedBalance: resv,
        availableBalance: avail,
        equity: Number(acc.equity || bal),
        balanceSyncedAt: acc.balanceSyncedAt || null,
        passwordResetRequested: Boolean(acc.passwordResetRequested),
        passwordResetRequestedAt: acc.passwordResetRequestedAt || null,
        passwordResetType: acc.passwordResetType || "",
        assignedAt: acc.assignedAt || acc.createdAt,
        totalApprovedDeposits: Number(acc.totalApprovedDeposits || 0),
        totalApprovedWithdrawals: Number(acc.totalApprovedWithdrawals || 0),
        pendingDepositsCount: Number(acc.pendingDepositsCount || 0),
        pendingDepositsTotal: Number(acc.pendingDepositsTotal || 0),
        depositHistory: Array.isArray(acc.depositHistory) ? acc.depositHistory : [],
      };
    });

    const formattedAuditLogs = auditLogs.map((log) => {
      let displayDetails = String(log.details || "");
      if (displayDetails.startsWith("{")) {
        try {
          const parsed = JSON.parse(displayDetails);
          if (parsed && typeof parsed === "object") {
            const parts = [];
            if (parsed.ip) parts.push(`IP: ${String(parsed.ip)}`);
            if (parsed.userAgent) parts.push(`Agent: ${String(parsed.userAgent)}`);
            if (parts.length > 0) displayDetails = parts.join(" · ");
          }
        } catch (_parseErr) {
          // Keep raw string safely escaped by EJS
        }
      }
      return {
        _id: log._id,
        action: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        actor: log.actor,
        displayDetails,
        createdAt: log.createdAt,
      };
    });

    const fundsSummary = summarizeAccountFunds(enrichedAccounts);

    const override = req._clientDetailOverride || null;
    const statusCode = override?.statusCode || 200;

    return res.status(statusCode).render("admin/client-detail", {
      currentPage: "admin-clients",
      title: `Client Inspector — ${client.fullName}`,
      portalRole: "admin",
      isLoggedIn: req.isLoggedIn,
      client,
      countries,
      statuses: ALLOWED_USER_STATUSES,
      allowedAccountTypes: ALLOWED_ACCOUNT_TYPES,
      allowedLeverages: ALLOWED_LEVERAGES,
      allowedCurrencies: ALLOWED_CURRENCIES,
      kycSubmissions,
      mt5Accounts: enrichedAccounts,
      fundsSummary,
      deposits,
      withdrawals,
      transfers,
      copySubscriptions,
      changeRequests,
      auditLogs: formattedAuditLogs,
      availableMt5Count,
      availableMt5Accounts,
      fieldErrors: override?.fieldErrors || {},
      oldInput: override?.oldInput || {},
      syncFieldErrors: override?.syncFieldErrors || {},
      syncOldInput: override?.syncOldInput || {},
      syncModalAccountId: override?.syncModalAccountId || "",
      successMessage: override ? null : safeQueryMsg(req.query.success),
      errorMessage: override
        ? override.errorMessage || null
        : safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postAdminUpdateClient = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/clients?error=Invalid+client+ID");
    }
    const id = idCheck.value;

    const client = await User.findOne({ _id: id, role: "user" });
    if (!client) {
      return res.redirect("/admin/clients?error=Client+not+found");
    }

    const nameCheck = validatePersonName(req.body?.fullName);
    const phoneCheck = validatePhoneStrict(req.body?.phone);
    const countryCheck = validateCountryStrict(req.body?.country);
    const emailCheck = validateEmailStrict(req.body?.email);
    const rawStatus =
      typeof req.body?.accountStatus === "string"
        ? req.body.accountStatus
        : req.body?.status;
    const status = sanitizePlainString(rawStatus, 20).toLowerCase();
    const curPrefs = client.tradingPreferences || {};
    const accountType =
      typeof req.body?.accountType === "string" && req.body.accountType.trim()
        ? sanitizePlainString(req.body.accountType, 40)
        : curPrefs.accountType || "Standard";
    const leverage =
      typeof req.body?.leverage === "string" && req.body.leverage.trim()
        ? sanitizePlainString(req.body.leverage, 20)
        : curPrefs.leverage || "1:100";
    const currency =
      typeof req.body?.currency === "string" && req.body.currency.trim()
        ? sanitizePlainString(req.body.currency, 10).toUpperCase()
        : curPrefs.currency || "USD";

    const fieldErrors = {};
    if (!nameCheck.valid) fieldErrors.fullName = nameCheck.reason || "Enter a valid full name.";
    if (!phoneCheck.valid) fieldErrors.phone = phoneCheck.reason || "Enter a valid phone number.";
    if (!countryCheck.valid || !ALLOWED_COUNTRY_NAMES.has(countryCheck.value)) {
      fieldErrors.country = "Please select a valid country.";
    }
    if (!emailCheck.valid) fieldErrors.email = emailCheck.reason || "Enter a valid email address.";
    if (!ALLOWED_USER_STATUSES.includes(status)) {
      fieldErrors.accountStatus = "Invalid account status selected.";
    }
    if (!ALLOWED_ACCOUNT_TYPES.includes(accountType)) {
      fieldErrors.accountType = "Invalid account type selected.";
    }
    if (!ALLOWED_LEVERAGES.includes(leverage)) {
      fieldErrors.leverage = "Invalid leverage selected.";
    }
    if (!ALLOWED_CURRENCIES.includes(currency)) {
      fieldErrors.currency = "Invalid currency selected.";
    }

    const oldEmail = normalizeEmail(client.email);
    const newEmail = emailCheck.valid ? normalizeEmail(emailCheck.value) : "";
    if (!fieldErrors.email && newEmail && newEmail !== oldEmail) {
      const duplicate = await User.exists({
        email: newEmail,
        _id: { $ne: client._id },
      });
      if (duplicate) {
        fieldErrors.email = "That email address is already registered to another account.";
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      req.params.id = String(client._id);
      req._clientDetailOverride = {
        statusCode: 422,
        fieldErrors,
        oldInput: {
          fullName: typeof req.body?.fullName === "string" ? req.body.fullName : "",
          email: typeof req.body?.email === "string" ? req.body.email : "",
          phone: typeof req.body?.phone === "string" ? req.body.phone : "",
          country: typeof req.body?.country === "string" ? req.body.country : "",
          accountStatus: status,
          accountType,
          leverage,
          currency,
        },
      };
      return exports.getAdminClientDetail(req, res, next);
    }

    const fullName = nameCheck.value;
    const phone = phoneCheck.value;
    const country = countryCheck.value;

    const diffs = [];
    if (client.fullName !== fullName) {
      diffs.push(`fullName: "${client.fullName}" -> "${fullName}"`);
      client.fullName = fullName;
    }
    if (client.phone !== phone) {
      diffs.push(`phone: "${client.phone}" -> "${phone}"`);
      client.phone = phone;
    }
    if (client.country !== country) {
      diffs.push(`country: "${client.country}" -> "${country}"`);
      client.country = country;
    }
    const emailChanged = oldEmail !== newEmail;
    if (emailChanged) {
      diffs.push(`email: "${client.email}" -> "${newEmail}"`);
      client.email = newEmail;
    }
    if (client.status !== status) {
      diffs.push(`status: "${client.status}" -> "${status}"`);
      client.status = status;
    }
    const oldPrefsStr = `${curPrefs.accountType || "Standard"} · ${curPrefs.leverage || "1:100"} · ${curPrefs.currency || "USD"}`;
    const newPrefsStr = `${accountType} · ${leverage} · ${currency}`;
    if (oldPrefsStr !== newPrefsStr) {
      diffs.push(`tradingPreferences: "${oldPrefsStr}" -> "${newPrefsStr}"`);
      client.tradingPreferences = { accountType, leverage, currency };
    }

    if (diffs.length === 0) {
      return res.redirect(
        `/admin/clients/${client._id}?success=${encodeURIComponent(
          "No changes detected."
        )}`
      );
    }

    await client.save();

    await Promise.all([
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_CLIENT_UPDATED",
        targetType: "User",
        targetId: client._id,
        details: `Admin updated client ${client.clientUid || client._id}: ${diffs.join("; ")}`,
      }),
      createSafeNotification({
        user: client._id,
        title: "Account Profile Updated by Support",
        message: "Our compliance team updated your account details. Please review your Settings page.",
        type: "profile",
        link: "/portal/settings",
      }),
    ]);

    const summaryHtml = buildInstitutionalEmail({
      eyebrow: "Account Update",
      heading: "Account Details Updated",
      greeting: `Hello ${client.fullName},`,
      intro: `Our compliance desk updated the following details on your ${getSiteName()} account:`,
      rows: [
        { label: "Client UID", value: client.clientUid || "—", mono: true },
        ...diffs.map((d, i) => ({ label: `Change #${i + 1}`, value: d })),
      ],
      ctaLabel: "Review Account Settings →",
      ctaUrl: "/portal/settings",
      note: "If you did not request this update, please contact support immediately.",
    });

    const emailJobs = [
      sendEmail({
        to: client.email,
        subject: `Account Profile Updated — ${getSiteName()}`,
        html: summaryHtml,
      }),
    ];
    if (emailChanged && oldEmail) {
      emailJobs.push(
        sendEmail({
          to: oldEmail,
          subject: `Security Notice: Account Email Updated — ${getSiteName()}`,
          html: summaryHtml,
        })
      );
    }
    await Promise.allSettled(emailJobs);

    return res.redirect(
      `/admin/clients/${client._id}?success=${encodeURIComponent(
        "Client details updated, logged, and client notified."
      )}`
    );
  } catch (error) {
    if (error && error.code === 11000) {
      return res.redirect(
        `/admin/clients/${encodeURIComponent(
          req.params.id
        )}?error=${encodeURIComponent(
          "That email address is already registered to another account."
        )}`
      );
    }
    return next(error);
  }
};

// ============================================================
// ADMIN: DETAIL CHANGE REQUEST APPROVAL QUEUE
// ============================================================

const CHANGE_REQ_LABELS = Object.freeze({
  fullName: "Full Name",
  phone: "Phone Number",
  country: "Country",
  email: "Email Address",
  tradingPreferences: "Trading Preferences",
});

function getSafeChangeReqRedirect(rawReturnTo) {
  const raw = typeof rawReturnTo === "string" ? rawReturnTo.trim() : "";
  if (/^\/admin\/clients\/[a-f0-9]{24}$/i.test(raw)) {
    return `${raw}#change-requests`;
  }
  return "/admin/clients";
}

function appendQueryToPath(pathWithHash, key, value) {
  const [basePath, hash] = pathWithHash.split("#");
  const sep = basePath.includes("?") ? "&" : "?";
  return `${basePath}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash ? `#${hash}` : ""}`;
}

function parseTradingPrefsFromText(rawText, currentPrefs = {}) {
  const text = String(rawText || "");
  const next = {
    accountType: currentPrefs.accountType || "Standard",
    leverage: currentPrefs.leverage || "1:100",
    currency: currentPrefs.currency || "USD",
  };
  let matchedAny = false;

  const sortedTypes = ALLOWED_ACCOUNT_TYPES.slice().sort((a, b) => b.length - a.length);
  for (const t of sortedTypes) {
    const re = new RegExp(`\\b${escapeRegex(t)}\\b`, "i");
    if (re.test(text)) {
      next.accountType = t;
      matchedAny = true;
      break;
    }
  }
  for (const lev of ALLOWED_LEVERAGES.slice().sort((a, b) => b.length - a.length)) {
    if (text.includes(lev)) {
      next.leverage = lev;
      matchedAny = true;
      break;
    }
  }
  for (const cur of ALLOWED_CURRENCIES) {
    const re = new RegExp(`\\b${cur}\\b`, "i");
    if (re.test(text)) {
      next.currency = cur;
      matchedAny = true;
      break;
    }
  }
  return { matchedAny, next };
}

exports.postApproveChangeRequest = async (req, res, next) => {
  const redirectBase = getSafeChangeReqRedirect(req.body?.returnTo);
  let flippedRequest = null;

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect(appendQueryToPath(redirectBase, "error", "Invalid change request ID."));
    }
    const id = idCheck.value;

    const existingReq = await ProfileChangeRequest.findById(id).lean();
    if (!existingReq || existingReq.status !== "pending") {
      return res.redirect(
        appendQueryToPath(redirectBase, "error", "Pending change request not found or already processed.")
      );
    }

    const client = await User.findById(existingReq.user);
    if (!client) {
      return res.redirect(appendQueryToPath(redirectBase, "error", "Client account not found."));
    }

    const field = existingReq.field;
    const fieldLabel = CHANGE_REQ_LABELS[field] || field;
    const requestedValue = sanitizePlainString(existingReq.requestedValue, 160);
    const noteCheck = sanitizeStrictText(req.body?.adminNote, {
      min: 0,
      max: 400,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const adminNote = noteCheck.valid ? noteCheck.value : "";

    let oldEmail = "";
    let emailChanged = false;
    let appliedValue = requestedValue;

    if (field === "fullName") {
      const check = validatePersonName(requestedValue);
      if (!check.valid) {
        return res.redirect(
          appendQueryToPath(redirectBase, "error", check.reason)
        );
      }
      client.fullName = check.value;
      appliedValue = check.value;
    } else if (field === "phone") {
      const check = validatePhoneStrict(requestedValue);
      if (!check.valid) {
        return res.redirect(
          appendQueryToPath(redirectBase, "error", check.reason)
        );
      }
      client.phone = check.value;
      appliedValue = check.value;
    } else if (field === "country") {
      const check = validateCountryStrict(requestedValue);
      if (!check.valid || !ALLOWED_COUNTRY_NAMES.has(check.value)) {
        return res.redirect(
          appendQueryToPath(redirectBase, "error", "Requested country does not match allowed country names.")
        );
      }
      client.country = check.value;
      appliedValue = check.value;
    } else if (field === "email") {
      const check = validateEmailStrict(requestedValue);
      if (!check.valid) {
        return res.redirect(
          appendQueryToPath(redirectBase, "error", "Requested email address format is invalid.")
        );
      }
      oldEmail = normalizeEmail(client.email);
      const newEmail = normalizeEmail(check.value);
      if (newEmail !== oldEmail) {
        const duplicate = await User.exists({ email: newEmail, _id: { $ne: client._id } });
        if (duplicate) {
          return res.redirect(
            appendQueryToPath(redirectBase, "error", "Cannot approve: that email is already used by another account.")
          );
        }
        emailChanged = true;
      }
      client.email = newEmail;
      appliedValue = newEmail;
    } else if (field === "tradingPreferences") {
      const parsed = parseTradingPrefsFromText(requestedValue, client.tradingPreferences || {});
      if (!parsed.matchedAny) {
        return res.redirect(
          appendQueryToPath(
            redirectBase,
            "error",
            "Could not parse valid Trading Preferences automatically. Edit them directly in the Client Inspector above and reject this note if needed."
          )
        );
      }
      client.tradingPreferences = parsed.next;
      appliedValue = `${parsed.next.accountType} · ${parsed.next.leverage} · ${parsed.next.currency}`;
    } else {
      return res.redirect(appendQueryToPath(redirectBase, "error", "Unsupported field on change request."));
    }

    // Atomically flip pending -> approved before saving User
    flippedRequest = await ProfileChangeRequest.findOneAndUpdate(
      { _id: id, status: "pending" },
      {
        $set: {
          status: "approved",
          adminNote,
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!flippedRequest) {
      return res.redirect(
        appendQueryToPath(redirectBase, "error", "This change request was already processed.")
      );
    }

    await client.save();

    await Promise.all([
      createSafeAuditLog({
        actor: req.user._id,
        action: "PROFILE_CHANGE_APPROVED",
        targetType: "User",
        targetId: client._id,
        details: `Approved ${fieldLabel} change request ${flippedRequest._id}: "${existingReq.currentValue}" -> "${appliedValue}".${adminNote ? ` Note: ${adminNote}` : ""}`,
      }),
      createSafeNotification({
        user: client._id,
        title: `${fieldLabel} Change Approved`,
        message: `Your request to update ${fieldLabel} to "${appliedValue}" has been approved and applied.`,
        type: "profile",
        link: "/portal/settings",
      }),
      createSafeClientSecurityEvent({
        user: client._id,
        severity: "info",
        title: "Account / Profile Updated",
        message: `Your approved change request for ${fieldLabel} was applied (${appliedValue}).`,
        learningTip:
          "Keeping your verified email and profile accurate ensures you always receive withdrawal OTPs and security notices. Contact Support immediately if you did not authorize this update.",
        ipAddress: extractClientIp(req),
      }),
    ]);

    const emailHtml = buildInstitutionalEmail({
      eyebrow: "Profile Change Approved",
      heading: "Detail Change Approved",
      greeting: `Hello ${client.fullName},`,
      intro: `Your request to update ${fieldLabel} has been approved and applied to your account.`,
      highlightLabel: "Request Status",
      highlightValue: "Approved",
      highlightTone: "success",
      rows: [
        { label: "Field", value: fieldLabel },
        { label: "Previous Value", value: existingReq.currentValue || "—" },
        { label: "New Value", value: appliedValue },
        ...(adminNote ? [{ label: "Compliance Note", value: adminNote }] : []),
      ],
      ctaLabel: "View Account Settings →",
      ctaUrl: "/portal/settings",
      note: "If you did not authorize this update, contact support immediately.",
    });

    const mailJobs = [
      sendEmail({
        to: client.email,
        subject: `${fieldLabel} Change Approved — ${getSiteName()}`,
        html: emailHtml,
      }),
    ];
    if (emailChanged && oldEmail) {
      mailJobs.push(
        sendEmail({
          to: oldEmail,
          subject: `Security Notice: Account Email Updated — ${getSiteName()}`,
          html: emailHtml,
        })
      );
    }
    await Promise.allSettled(mailJobs);

    return res.redirect(
      appendQueryToPath(
        redirectBase,
        "success",
        `${fieldLabel} change approved, applied to client profile, and client notified.`
      )
    );
  } catch (error) {
    if (flippedRequest) {
      await ProfileChangeRequest.findByIdAndUpdate(flippedRequest._id, {
        $set: { status: "pending", reviewedBy: null, reviewedAt: null, adminNote: "" },
      }).catch(() => {});
    }
    if (error && error.code === 11000) {
      return res.redirect(
        appendQueryToPath(redirectBase, "error", "Cannot approve: that email is already registered to another account.")
      );
    }
    return next(error);
  }
};

exports.postRejectChangeRequest = async (req, res, next) => {
  const redirectBase = getSafeChangeReqRedirect(req.body?.returnTo);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect(appendQueryToPath(redirectBase, "error", "Invalid change request ID."));
    }
    const id = idCheck.value;

    const noteCheck = sanitizeStrictText(req.body?.adminNote, {
      min: 0,
      max: 400,
      allowNewlines: false,
      rejectMarkup: true,
    });
    const adminNote = noteCheck.valid ? noteCheck.value : "";

    const updated = await ProfileChangeRequest.findOneAndUpdate(
      { _id: id, status: "pending" },
      {
        $set: {
          status: "rejected",
          adminNote,
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!updated) {
      return res.redirect(
        appendQueryToPath(redirectBase, "error", "Pending change request not found or already processed.")
      );
    }

    const fieldLabel = CHANGE_REQ_LABELS[updated.field] || updated.field;
    const client = await User.findById(updated.user).select("fullName email").lean();

    await Promise.all([
      createSafeAuditLog({
        actor: req.user._id,
        action: "PROFILE_CHANGE_REJECTED",
        targetType: "User",
        targetId: updated.user,
        details: `Rejected ${fieldLabel} change request ${updated._id} ("${updated.requestedValue}").${adminNote ? ` Note: ${adminNote}` : ""}`,
      }),
      createSafeNotification({
        user: updated.user,
        title: `${fieldLabel} Change Request Declined`,
        message: `Your request to update ${fieldLabel} to "${updated.requestedValue}" was declined.${adminNote ? ` Reason: ${adminNote}` : ""}`,
        type: "profile",
        link: "/portal/settings",
      }),
    ]);

    if (client?.email) {
      await Promise.allSettled([
        sendEmail({
          to: client.email,
          subject: `${fieldLabel} Change Request Declined — ${getSiteName()}`,
          html: buildInstitutionalEmail({
            eyebrow: "Profile Change Update",
            heading: "Detail Change Request Declined",
            greeting: `Hello ${client.fullName},`,
            intro: `Your request to update ${fieldLabel} was declined by our compliance desk.`,
            highlightLabel: "Request Status",
            highlightValue: "Declined",
            highlightTone: "danger",
            rows: [
              { label: "Field", value: fieldLabel },
              { label: "Requested Value", value: updated.requestedValue },
              ...(adminNote ? [{ label: "Compliance Note", value: adminNote }] : []),
            ],
            ctaLabel: "Open Account Settings →",
            ctaUrl: "/portal/settings",
            note: "Contact support if you need assistance or would like to submit supporting documentation.",
          }),
        }),
      ]);
    }

    return res.redirect(
      appendQueryToPath(redirectBase, "success", `${fieldLabel} change request rejected and client notified.`)
    );
  } catch (error) {
    return next(error);
  }
};



// ============================================================
// ADMIN: SECURITY & RISK ALERTS COMMAND CENTER
// ============================================================

const SECURITY_SEVERITY_RANK = Object.freeze({
  critical: 0,
  high: 1,
  warning: 2,
});

const SECURITY_CATEGORY_LABELS = Object.freeze({
  withdrawal_fraud: "Withdrawal Fraud",
  otp_lockout: "OTP Lockout",
  mt5_password_reset: "MT5 Password Reset",
  injection_blocked: "Injection Blocked",
  kyc_revoked: "KYC Revoked",
});

function decorateSecurityAlert(doc) {
  return {
    ...doc,
    actionUrl: sanitizeInternalActionUrl(doc.actionUrl),
    categoryLabel: SECURITY_CATEGORY_LABELS[doc.category] || String(doc.category || "Security"),
    createdAtFormatted: doc.createdAt ? formatPortalDateTime(doc.createdAt) : "—",
    resolvedAtFormatted: doc.resolvedAt ? formatPortalDateTime(doc.resolvedAt) : "—",
  };
}

exports.getAdminSecurityAlerts = async (req, res, next) => {
  try {
    const [rawOpen, rawResolved, totalResolvedCount] = await Promise.all([
      SecurityAlert.find({ status: "open" })
        .populate("user", "fullName email clientUid")
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
      SecurityAlert.find({ status: "resolved" })
        .populate("user", "fullName email clientUid")
        .populate("resolvedBy", "fullName email")
        .sort({ resolvedAt: -1, updatedAt: -1 })
        .limit(100)
        .lean(),
      SecurityAlert.countDocuments({ status: "resolved" }),
    ]);

    const openAlerts = rawOpen.map(decorateSecurityAlert).sort((a, b) => {
      const rankA = Object.prototype.hasOwnProperty.call(SECURITY_SEVERITY_RANK, a.severity)
        ? SECURITY_SEVERITY_RANK[a.severity]
        : 3;
      const rankB = Object.prototype.hasOwnProperty.call(SECURITY_SEVERITY_RANK, b.severity)
        ? SECURITY_SEVERITY_RANK[b.severity]
        : 3;
      if (rankA !== rankB) return rankA - rankB;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

    const resolvedAlerts = rawResolved.map(decorateSecurityAlert);

    const stats = {
      open: openAlerts.length,
      critical: openAlerts.filter((a) => a.severity === "critical").length,
      high: openAlerts.filter((a) => a.severity === "high").length,
      warning: openAlerts.filter((a) => a.severity === "warning").length,
      resolved: Number(totalResolvedCount || 0),
    };

    const successMessage =
      req.query.resolved === "1"
        ? "Security alert marked as resolved."
        : null;

    return res.render("admin/security-alerts", {
      currentPage: "admin-security-alerts",
      title: "Security & Risk Alerts",
      isLoggedIn: req.isLoggedIn,
      openAlerts,
      resolvedAlerts,
      stats,
      successMessage,
      errorMessage: safeQueryMsg(req.query.error),
    });
  } catch (error) {
    return next(error);
  }
};

exports.postResolveSecurityAlert = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/security-alerts?error=Invalid+alert+ID");
    }

    const noteCheck = sanitizeStrictText(req.body?.resolutionNote, {
      min: 0,
      max: 300,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!noteCheck.valid) {
      return res.redirect(
        `/admin/security-alerts?error=${encodeURIComponent(
          noteCheck.reason || "Invalid resolution note."
        )}`
      );
    }

    const updated = await SecurityAlert.findOneAndUpdate(
      { _id: idCheck.value, status: "open" },
      {
        $set: {
          status: "resolved",
          resolvedBy: req.user._id,
          resolvedAt: new Date(),
          resolutionNote: noteCheck.value,
        },
      },
      { new: true }
    );

    if (!updated) {
      return res.redirect("/admin/security-alerts?error=Open+security+alert+not+found");
    }

    await createSafeAuditLog({
      actor: req.user._id,
      action: "SECURITY_ALERT_RESOLVED",
      targetType: "SecurityAlert",
      targetId: updated._id,
      details: `Resolved [${updated.severity}] ${updated.category}: ${updated.title}${
        noteCheck.value ? ` — Note: ${noteCheck.value}` : ""
      }`,
    });

    return res.redirect("/admin/security-alerts?resolved=1");
  } catch (error) {
    return next(error);
  }
};
