const User = require("../models/user");
const Notification = require("../models/Notification");

const CLIENT_NOTIF_FALLBACKS = Object.freeze({
  deposit: "/portal/history",
  withdrawal: "/portal/history",
  transfer: "/portal/history",
  kyc: "/portal/accounts",
  mt5: "/portal/accounts",
  signal: "/portal/signals",
  copy: "/portal/copy-trading",
  profile: "/portal/settings",
  security: "/portal/security-alerts",
  support: "/portal/support",
});

const ADMIN_NOTIF_FALLBACKS = Object.freeze({
  deposit: "/admin/deposits",
  withdrawal: "/admin/withdrawals",
  transfer: "/admin/transfers",
  kyc: "/admin/kyc-requests",
  mt5: "/admin/mt5-pool",
  copy: "/admin/copy-trading",
  profile: "/admin/clients",
  security: "/admin/security-alerts",
  support: "/admin/support",
  contact: "/admin/contact-messages",
});

const TX_REF_IN_MESSAGE_REGEX = /\b((?:DEP|WDR|TRF|CNT)-[A-Za-z0-9-]+)\b/i;

function appendRefAnchor(href, message) {
  if (!href || href.includes("#item-")) return href;
  const msg = typeof message === "string" ? message : "";
  const match = msg.match(TX_REF_IN_MESSAGE_REGEX);
  if (!match || !match[1]) return href;
  const baseHref = href.split("#")[0];
  return `${baseHref}#item-${match[1]}`;
}

function resolveNotificationHref(note, isAdmin = false) {
  const rawLink = note && typeof note.link === "string" ? note.link.trim() : "";
  const isLoopHome = rawLink === "/portal/dashboard" || rawLink === "/admin/portal";
  let href = "";
  if (rawLink && /^\/(?!\/)/.test(rawLink) && !isLoopHome) {
    href = rawLink;
  } else {
    const type = note && typeof note.type === "string" ? note.type.trim().toLowerCase() : "";
    if (isAdmin) {
      href = ADMIN_NOTIF_FALLBACKS[type] || "/admin/deposits";
    } else {
      href = CLIENT_NOTIF_FALLBACKS[type] || "/portal/history";
    }
  }
  return appendRefAnchor(href, note && note.message);
}

const PORTAL_TIMEZONE = (() => {
  const candidate = String(process.env.PORTAL_TIMEZONE || "Asia/Karachi").trim();
  if (!candidate) return "Asia/Karachi";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch (_err) {
    return "Asia/Karachi";
  }
})();

const PORTAL_TZ_ABBR_OVERRIDE = Object.freeze({
  "Asia/Karachi": "PKT",
});

const PORTAL_DT_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: PORTAL_TIMEZONE,
  month: "short",
  day: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
  timeZoneName: "short",
});

function formatPortalDateTime(value) {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = {};
  for (const p of PORTAL_DT_FORMATTER.formatToParts(d)) {
    parts[p.type] = p.value;
  }
  const period = (parts.dayPeriod || "").toUpperCase();
  const tzLabel =
    PORTAL_TZ_ABBR_OVERRIDE[PORTAL_TIMEZONE] || (parts.timeZoneName || "").trim();
  const base = `${parts.month} ${parts.day}, ${parts.year} · ${parts.hour}:${parts.minute} ${period}`.trim();
  return tzLabel ? `${base} ${tzLabel}` : base;
}

const mongoose = require("mongoose");
const AppSetting = require("../models/AppSetting");

let _brandConfig = {
  siteName: "",
  siteShortName: "",
};

function setBrandConfig({ siteName, siteShortName } = {}) {
  if (typeof siteName === "string" && siteName.trim()) {
    _brandConfig.siteName = siteName.trim();
  }
  if (typeof siteShortName === "string" && siteShortName.trim()) {
    _brandConfig.siteShortName = siteShortName.trim().toUpperCase().slice(0, 6);
  }
}

function getSiteName() {
  const fromEnv = String(process.env.SITE_NAME || "").trim();
  if (fromEnv) return fromEnv;
  return _brandConfig.siteName || "";
}

function getSiteShortName() {
  const fromEnv = String(process.env.SITE_SHORT_NAME || "").trim().toUpperCase().slice(0, 6);
  if (fromEnv) return fromEnv;
  if (_brandConfig.siteShortName) return _brandConfig.siteShortName;
  const name = getSiteName();
  return name ? name.charAt(0).toUpperCase() : "";
}

let _siteConfigCache = {
  expiresAt: 0,
  supportWhatsappNumber: "",
  supportLabel: "Live Support",
  facebookUrl: "",
  twitterUrl: "",
  instagramUrl: "",
  telegramUrl: "",
  youtubeUrl: "",
  contactEmail: "",
  contactOffice: "",
  contactHours: "",
};

function invalidatePublicSiteSettingsCache() {
  _siteConfigCache.expiresAt = 0;
}

async function getPublicSupportConfig() {
  const now = Date.now();
  if (_siteConfigCache.expiresAt > now) {
    return _siteConfigCache;
  }
  if (mongoose.connection.readyState !== 1) {
    return _siteConfigCache;
  }
  try {
    const doc = await AppSetting.findOne({ key: "singleton" })
      .select(
        "supportWhatsappNumber supportLabel facebookUrl twitterUrl instagramUrl telegramUrl youtubeUrl contactEmail contactOffice contactHours"
      )
      .lean();
    _siteConfigCache = {
      expiresAt: now + 30 * 1000,
      supportWhatsappNumber: String(doc?.supportWhatsappNumber || "").trim(),
      supportLabel: String(doc?.supportLabel || "Live Support").trim() || "Live Support",
      facebookUrl: String(doc?.facebookUrl || "").trim(),
      twitterUrl: String(doc?.twitterUrl || "").trim(),
      instagramUrl: String(doc?.instagramUrl || "").trim(),
      telegramUrl: String(doc?.telegramUrl || "").trim(),
      youtubeUrl: String(doc?.youtubeUrl || "").trim(),
      contactEmail: String(doc?.contactEmail || "").trim(),
      contactOffice: String(doc?.contactOffice || "").trim(),
      contactHours: String(doc?.contactHours || "").trim(),
    };
  } catch (_err) {
    // Fall back safely to cached/default values
  }
  return _siteConfigCache;
}

function applySiteLocals(res, cfg) {
  const rawNumber = String(cfg?.supportWhatsappNumber || "").trim();
  const digits = rawNumber.replace(/\D/g, "");
  res.locals.siteName = getSiteName();
  res.locals.siteShortName = getSiteShortName();
  res.locals.supportWhatsappNumber = rawNumber;
  res.locals.supportWhatsappDigits = digits;
  res.locals.supportLabel = String(cfg?.supportLabel || "Live Support").trim() || "Live Support";
  res.locals.siteSettings = {
    facebookUrl: String(cfg?.facebookUrl || "").trim(),
    twitterUrl: String(cfg?.twitterUrl || "").trim(),
    instagramUrl: String(cfg?.instagramUrl || "").trim(),
    telegramUrl: String(cfg?.telegramUrl || "").trim(),
    youtubeUrl: String(cfg?.youtubeUrl || "").trim(),
    contactEmail: String(cfg?.contactEmail || "").trim(),
    contactOffice: String(cfg?.contactOffice || "").trim(),
    contactHours: String(cfg?.contactHours || "").trim(),
  };
}

const attachSiteBrandContext = async (req, res, next) => {
  const cfg = await getPublicSupportConfig();
  applySiteLocals(res, cfg);
  return next();
};

async function getAdminPendingBadges() {
  if (mongoose.connection.readyState !== 1) {
    return {
      deposits: 0,
      withdrawals: 0,
      transfers: 0,
      kyc: 0,
      mt5Syncs: 0,
      changeRequests: 0,
      securityAlerts: 0,
      supportTickets: 0,
      openTickets: 0,
      contactMessages: 0,
    };
  }
  const Deposit = require("../models/Deposit");
  const Withdrawal = require("../models/Withdrawal");
  const InternalTransfer = require("../models/InternalTransfer");
  const KycSubmission = require("../models/KycSubmission");
  const Mt5Account = require("../models/Mt5Account");
  const ProfileChangeRequest = require("../models/ProfileChangeRequest");
  const SecurityAlert = require("../models/SecurityAlert");
  const SupportTicket = require("../models/SupportTicket");
  const ContactMessage = require("../models/ContactMessage");

  const [
    deposits,
    withdrawals,
    transfers,
    kyc,
    mt5Syncs,
    changeRequests,
    securityAlerts,
    supportTickets,
    contactMessages,
  ] = await Promise.all([
    Deposit.countDocuments({ status: "pending" }),
    Withdrawal.countDocuments({ status: "pending" }),
    InternalTransfer.countDocuments({ status: "pending" }),
    KycSubmission.countDocuments({ status: "pending" }),
    Mt5Account.countDocuments({
      status: "assigned",
      $or: [
        { masterSyncPending: true },
        { investorSyncPending: true },
        { passwordResetRequested: true },
      ],
    }),
    ProfileChangeRequest.countDocuments({ status: "pending" }),
    SecurityAlert.countDocuments({ status: "open" }),
    SupportTicket.countDocuments({
      $or: [{ status: "open" }, { unreadByAdmin: true }],
    }),
    ContactMessage.countDocuments({ status: "new" }),
  ]);

  const openTicketCount = Number(supportTickets || 0);
  return {
    deposits: Number(deposits || 0),
    withdrawals: Number(withdrawals || 0),
    transfers: Number(transfers || 0),
    kyc: Number(kyc || 0),
    mt5Syncs: Number(mt5Syncs || 0),
    changeRequests: Number(changeRequests || 0),
    securityAlerts: Number(securityAlerts || 0),
    supportTickets: openTicketCount,
    openTickets: openTicketCount,
    contactMessages: Number(contactMessages || 0),
  };
}

function buildActiveSignalQuery(now = new Date()) {
  return {
    status: "active",
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  };
}

async function getClientPendingBadges(userId, userDoc = null, unreadNotificationsCount = 0) {
  if (!userId || mongoose.connection.readyState !== 1) {
    return {
      unreadNotificationsCount: Number(unreadNotificationsCount || 0),
      unreadTickets: 0,
      unreadSecurityEvents: 0,
      mt5SyncPendingCount: 0,
      kycPendingCount: 0,
      activeSignalsCount: 0,
      hasNewSignals: false,
      latestActiveSignalCreatedAt: null,
    };
  }

  const SupportTicket = require("../models/SupportTicket");
  const ClientSecurityEvent = require("../models/ClientSecurityEvent");
  const Mt5Account = require("../models/Mt5Account");
  const KycSubmission = require("../models/KycSubmission");
  const Signal = require("../models/Signal");

  const activeQuery = buildActiveSignalQuery(new Date());

  const [
    unreadTickets,
    unreadSecurityEvents,
    mt5SyncPendingCount,
    kycAdditionalDocs,
    activeSignalsCount,
    latestActiveSignalDoc,
  ] = await Promise.all([
    SupportTicket.countDocuments({ user: userId, unreadByClient: true }),
    ClientSecurityEvent.countDocuments({ user: userId, isRead: false }),
    Mt5Account.countDocuments({
      assignedTo: userId,
      status: "assigned",
      $or: [
        { masterSyncPending: true },
        { investorSyncPending: true },
        { passwordResetRequested: true },
      ],
    }),
    KycSubmission.exists({
      user: userId,
      additionalDocsRequested: true,
      status: { $ne: "approved" },
    }),
    Signal.countDocuments(activeQuery),
    Signal.findOne(activeQuery).sort({ createdAt: -1 }).select("_id createdAt updatedAt").lean(),
  ]);

  const kycStatus = String(userDoc?.kycStatus || "").toLowerCase();
  const kycPendingCount = kycStatus === "pending" || Boolean(kycAdditionalDocs) ? 1 : 0;

  const activeCount = Number(activeSignalsCount || 0);
  const latestActiveSignalCreatedAt = latestActiveSignalDoc?.createdAt || null;
  const lastSeenSignalsAt = userDoc?.lastSeenSignalsAt || null;
  const hasNewSignals = Boolean(
    activeCount > 0 &&
      latestActiveSignalCreatedAt &&
      (!lastSeenSignalsAt ||
        new Date(latestActiveSignalCreatedAt).getTime() >
          new Date(lastSeenSignalsAt).getTime())
  );

  return {
    unreadNotificationsCount: Number(unreadNotificationsCount || 0),
    unreadTickets: Number(unreadTickets || 0),
    unreadSecurityEvents: Number(unreadSecurityEvents || 0),
    mt5SyncPendingCount: Number(mt5SyncPendingCount || 0),
    kycPendingCount: Number(kycPendingCount || 0),
    activeSignalsCount: activeCount,
    hasNewSignals,
    latestActiveSignalCreatedAt: latestActiveSignalCreatedAt
      ? new Date(latestActiveSignalCreatedAt).toISOString()
      : null,
  };
}

// Populate shared portal shell user info & unread notification badge
const attachPortalContext = async (req, res, next) => {
  try {
    const sessionUserId = req.user?._id || req.session?.user?.id;
    res.locals.resolveNotificationHref = resolveNotificationHref;
    res.locals.formatPortalDateTime = formatPortalDateTime;
    const cfg = await getPublicSupportConfig();
    applySiteLocals(res, cfg);
    if (!sessionUserId) return next();

    const [pUser, unreadCount, recentNotifs] = await Promise.all([
      User.findById(sessionUserId)
        .select("fullName email role clientUid kycStatus emailVerified status lastSeenSignalsAt")
        .lean(),
      Notification.countDocuments({ user: sessionUserId, isRead: false }),
      Notification.find({ user: sessionUserId })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    if (pUser) {
      res.locals.portalUser = pUser;
      if (pUser.role === "admin") {
        res.locals.portalAdminBadges = await getAdminPendingBadges();
      } else {
        res.locals.portalClientBadges = await getClientPendingBadges(
          sessionUserId,
          pUser,
          unreadCount
        );
      }
    }
    res.locals.portalUnreadCount = unreadCount;
    res.locals.portalNotifications = recentNotifs;
    return next();
  } catch (err) {
    console.error("Portal context load warning:", err.message);
    return next();
  }
};

module.exports = {
  setBrandConfig,
  getSiteName,
  getSiteShortName,
  get SITE_NAME() {
    return getSiteName();
  },
  get SITE_SHORT_NAME() {
    return getSiteShortName();
  },
  attachSiteBrandContext,
  attachPortalContext,
  getAdminPendingBadges,
  getClientPendingBadges,
  buildActiveSignalQuery,
  invalidatePublicSiteSettingsCache,
  resolveNotificationHref,
  formatPortalDateTime,
};
