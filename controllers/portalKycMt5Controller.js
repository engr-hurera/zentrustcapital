const mongoose = require("mongoose");
const User = require("../models/user");
const KycSubmission = require("../models/KycSubmission");
const Mt5Account = require("../models/Mt5Account");
const Deposit = require("../models/Deposit");
const Withdrawal = require("../models/Withdrawal");
const InternalTransfer = require("../models/InternalTransfer");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const AppSetting = require("../models/AppSetting");
const SecurityAlert = require("../models/SecurityAlert");
const countries = require("../helpers/countries");
const { formatPortalDateTime } = require("../middleware/portalContext");
const {
  getSiteName,
  buildInstitutionalEmail,
  buildMt5AccountAssignedEmail,
  buildMt5PasswordResetAlertEmail,
  buildMt5AccountSyncedEmail,
  sendEmail,
  sendAdminAlertEmail,
} = require("../services/emailServices");
const {
  createSafeSecurityAlert,
  resolveSecurityAlertsByRef,
} = require("../services/securityAlertService");
const {
  createSafeClientSecurityEvent,
} = require("../services/clientSecurityEventService");
const {
  uploadToBunnyStorage,
  deleteFromBunnyStorage,
} = require("../middleware/privateUpload");
const {
  MAX_ACCOUNTS_PER_USER,
  importAccountsFromSheet,
  assignSingleAccountToUser,
  resetUserAccountPassword,
  getUserAccountsMetadata,
  revealUserAccountPasswords,
  revealAdminAccountPasswords,
  rollbackClaimedAccounts,
  summarizeAccountFunds,
} = require("../services/mt5Service");
const {
  sanitizeStrictText,
  cleanOptionalText,
  validateCountryStrict,
  validateObjectIdStrict,
  validateMt5LoginStrict,
  validateMoneyCents,
  extractClientIp,
} = require("../utils/inputSanitizer");

const ALLOWED_LEVERAGES = ["1:50", "1:100", "1:200", "1:500", "1:1000", "1:2000"];
const ALLOWED_ACCOUNT_TYPES = ["Standard", "ECN", "Raw Spread", "Cent", "Islamic"];
const ALLOWED_CURRENCIES = ["USD", "EUR", "GBP"];
const ALLOWED_DOC_TYPES = ["cnic", "passport"];
const ALLOWED_COUNTRY_NAMES = new Set(countries.map((c) => c.name));

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

async function renderKycView(req, res, options = {}) {
  const user = await User.findById(req.user._id).select(
    "fullName email clientUid country kycStatus kycRejectionReason tradingPreferences"
  );
  const latestSubmission = await KycSubmission.findOne({ user: req.user._id })
    .sort({ createdAt: -1 })
    .lean();

  return res.status(options.statusCode || 200).render("client/kyc", {
    currentPage: "portal-kyc",
    title: "KYC Verification & Preferences",
    isLoggedIn: req.isLoggedIn,
    user,
    latestSubmission,
    countries,
    leverages: ALLOWED_LEVERAGES,
    accountTypes: ALLOWED_ACCOUNT_TYPES,
    currencies: ALLOWED_CURRENCIES,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || {},
  });
}

// ============================================================
// CLIENT: KYC VERIFICATION & PREFERENCES
// ============================================================

exports.getKycPage = async (req, res, next) => {
  try {
    const successMessage =
      req.query.submitted === "1"
        ? "Your KYC documents and trading preferences have been submitted for review."
        : req.query.additionalSubmitted === "1"
          ? "Your requested KYC document(s) have been securely uploaded and forwarded to compliance."
          : null;
    const errorMessage = cleanOptionalText(req.query?.error, 240, false) || null;
    return await renderKycView(req, res, { successMessage, errorMessage });
  } catch (error) {
    return next(error);
  }
};

exports.postKycSubmission = async (req, res, next) => {
  const uploadedFiles = [];

  try {
    const user = await User.findById(req.user._id).select(
      "fullName email clientUid country kycStatus kycRejectionReason tradingPreferences"
    );
    if (!user) {
      return res.redirect("/login");
    }

    if (user.kycStatus === "approved") {
      return renderKycView(req, res, {
        statusCode: 403,
        errorMessage:
          "Your KYC is already approved. Country and trading preferences are locked — submit a Detail Change Request in Account Settings to update them.",
      });
    }

    if (user.kycStatus === "pending") {
      return renderKycView(req, res, {
        statusCode: 403,
        errorMessage:
          "Your KYC submission is currently under review and cannot be modified. Contact support or submit a Detail Change Request in Account Settings if needed.",
      });
    }

    const countryCheck = validateCountryStrict(req.body?.country);
    const country = countryCheck.valid ? countryCheck.value : "";
    const leverage = typeof req.body?.leverage === "string" ? req.body.leverage.trim() : "";
    const accountType =
      typeof req.body?.accountType === "string" ? req.body.accountType.trim() : "";
    const currency = typeof req.body?.currency === "string" ? req.body.currency.trim() : "";
    const docType = typeof req.body?.docType === "string" ? req.body.docType.trim().toLowerCase() : "cnic";

    const files = req.files || {};
    const frontFile = files.frontImage?.[0];
    const backFile = files.backImage?.[0];
    const selfieFile = files.selfieImage?.[0];
    const addressFile = files.addressProof?.[0];

    const latestRejectedSub =
      user.kycStatus === "rejected"
        ? await KycSubmission.findOne({ user: user._id, status: "rejected" })
            .sort({ createdAt: -1 })
        : null;
    const selectiveRejectedDocs =
      latestRejectedSub && Array.isArray(latestRejectedSub.rejectedDocs)
        ? latestRejectedSub.rejectedDocs.filter((d) =>
            ["front", "back", "selfie", "address"].includes(d)
          )
        : [];

    if (latestRejectedSub && selectiveRejectedDocs.length > 0) {
      const DOC_MAP = {
        front: { field: "frontImage", prop: "frontImageFile", label: "ID Front Side", file: frontFile },
        back: { field: "backImage", prop: "backImageFile", label: "ID Back Side", file: backFile },
        selfie: { field: "selfieImage", prop: "selfieImageFile", label: "Selfie Holding ID", file: selfieFile },
        address: { field: "addressProof", prop: "addressProofFile", label: "Proof of Address", file: addressFile },
      };

      const fieldErrors = {};
      for (const docKey of selectiveRejectedDocs) {
        const meta = DOC_MAP[docKey];
        if (!meta.file) {
          fieldErrors[meta.field] = `Please upload a replacement for ${meta.label}.`;
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return renderKycView(req, res, {
          statusCode: 422,
          errorMessage: "Please upload replacement file(s) for all rejected document(s).",
          fieldErrors,
        });
      }

      const replacedLabels = [];
      if (!Array.isArray(latestRejectedSub.previousDocuments)) {
        latestRejectedSub.previousDocuments = [];
      }
      const prevReason = String(
        latestRejectedSub.docRejectionReason || latestRejectedSub.rejectionReason || ""
      ).trim().slice(0, 300);
      let prevAdminName = "";
      if (latestRejectedSub.reviewedBy) {
        const revAdmin = await User.findById(latestRejectedSub.reviewedBy)
          .select("fullName")
          .lean();
        prevAdminName = String(revAdmin?.fullName || "").trim().slice(0, 160);
      }
      const prevUploadedAt =
        latestRejectedSub.updatedAt || latestRejectedSub.createdAt || null;

      for (const docKey of selectiveRejectedDocs) {
        const meta = DOC_MAP[docKey];
        const oldFilename = String(latestRejectedSub[meta.prop] || "").trim();
        const key = await uploadToBunnyStorage(meta.file);
        uploadedFiles.push(key);
        if (oldFilename) {
          latestRejectedSub.previousDocuments.push({
            docType: docKey,
            filename: oldFilename,
            rejectionReason: prevReason,
            rejectedByAdminName: prevAdminName,
            originallyUploadedAt: prevUploadedAt,
            archivedAt: new Date(),
          });
        }
        latestRejectedSub[meta.prop] = key;
        replacedLabels.push(meta.label);
      }

      latestRejectedSub.rejectedDocs = [];
      latestRejectedSub.docRejectionReason = "";
      latestRejectedSub.rejectionReason = "";
      latestRejectedSub.additionalDocsRequested = false;
      latestRejectedSub.requestedDocs = [];
      latestRejectedSub.additionalDocsNote = "";
      latestRejectedSub.autoReminderEnabled = false;
      latestRejectedSub.lastReminderSentAt = null;
      latestRejectedSub.rejectionAutoReminderEnabled = false;
      latestRejectedSub.rejectionLastReminderSentAt = null;
      latestRejectedSub.rejectionReminderCount = 0;
      latestRejectedSub.status = "pending";
      await latestRejectedSub.save();

      user.kycStatus = "pending";
      user.kycRejectionReason = "";
      await user.save();

      const clientLabel = user.clientUid || user.fullName || user.email || "Client";
      const replacedText = replacedLabels.join(", ");
      await Promise.all([
        createSafeNotification({
          user: user._id,
          title: "KYC Documents Re-Submitted",
          message: `Your replacement document(s) (${replacedText}) are now under review.`,
          type: "kyc",
          link: "/portal/kyc",
        }),
        notifyAdmins({
          title: "KYC Rejected Docs Re-Uploaded",
          message: `${clientLabel} replaced rejected KYC document(s): ${replacedText}.`,
          type: "kyc",
          link: `/admin/kyc-requests#item-${latestRejectedSub._id}`,
        }),
        createSafeAuditLog({
          actor: user._id,
          action: "KYC_REJECTED_DOCS_RESUBMITTED",
          targetType: "KycSubmission",
          targetId: latestRejectedSub._id,
          details: `Replaced rejected KYC document(s): ${replacedText}.`,
        }),
      ]);

      const appOrigin = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
      void sendAdminAlertEmail({
        subject: `KYC Re-Submission — ${user.clientUid || user.fullName || "Client"}`,
        heading: "Rejected KYC Document(s) Re-Uploaded",
        rows: [
          { label: "Client Name", value: user.fullName || "—" },
          { label: "Client UID", value: user.clientUid || "—" },
          { label: "Replaced Document(s)", value: replacedText },
        ],
        actionPath: "/admin/kyc-requests",
        baseUrl: appOrigin,
      });

      return res.redirect("/portal/kyc?submitted=1");
    }

    const fieldErrors = {};
    if (!countryCheck.valid || !ALLOWED_COUNTRY_NAMES.has(country)) {
      fieldErrors.country = "Please select a valid country.";
    }
    if (!ALLOWED_LEVERAGES.includes(leverage)) {
      fieldErrors.leverage = "Please select a valid leverage option.";
    }
    if (!ALLOWED_ACCOUNT_TYPES.includes(accountType)) {
      fieldErrors.accountType = "Please select a valid account type.";
    }
    if (!ALLOWED_CURRENCIES.includes(currency)) {
      fieldErrors.currency = "Please select a valid account currency.";
    }
    if (!ALLOWED_DOC_TYPES.includes(docType)) {
      fieldErrors.docType = "Please select a valid identity document type.";
    }
    if (!frontFile) fieldErrors.frontImage = "Please upload the front side of your ID.";
    if (!backFile) fieldErrors.backImage = "Please upload the back side of your ID.";

    if (Object.keys(fieldErrors).length > 0) {
      return renderKycView(req, res, {
        statusCode: 422,
        errorMessage: null,
        fieldErrors,
        oldInput: {
          country: typeof req.body?.country === "string" ? req.body.country : "",
          leverage,
          accountType,
          currency,
          docType,
        },
      });
    }

    const frontImageFile = await uploadToBunnyStorage(frontFile);
    uploadedFiles.push(frontImageFile);

    const backImageFile = await uploadToBunnyStorage(backFile);
    uploadedFiles.push(backImageFile);

    let selfieImageFile = "";
    if (selfieFile) {
      selfieImageFile = await uploadToBunnyStorage(selfieFile);
      uploadedFiles.push(selfieImageFile);
    }

    let addressProofFile = "";
    if (addressFile) {
      addressProofFile = await uploadToBunnyStorage(addressFile);
      uploadedFiles.push(addressProofFile);
    }

    const previousDocuments = [];
    if (latestRejectedSub) {
      const priorHistory = Array.isArray(latestRejectedSub.previousDocuments)
        ? latestRejectedSub.previousDocuments
        : [];
      for (const entry of priorHistory) {
        if (
          entry &&
          ["front", "back", "selfie", "address"].includes(entry.docType) &&
          entry.filename
        ) {
          previousDocuments.push({
            docType: entry.docType,
            filename: String(entry.filename).trim(),
            rejectionReason: String(entry.rejectionReason || "").trim().slice(0, 300),
            rejectedByAdminName: String(entry.rejectedByAdminName || "").trim().slice(0, 160),
            originallyUploadedAt: entry.originallyUploadedAt || null,
            archivedAt: entry.archivedAt || new Date(),
          });
        }
      }
      const fullPrevReason = String(
        latestRejectedSub.rejectionReason || latestRejectedSub.docRejectionReason || ""
      ).trim().slice(0, 300);
      let fullPrevAdminName = "";
      if (latestRejectedSub.reviewedBy) {
        const revAdmin = await User.findById(latestRejectedSub.reviewedBy)
          .select("fullName")
          .lean();
        fullPrevAdminName = String(revAdmin?.fullName || "").trim().slice(0, 160);
      }
      const fullPrevUploadedAt =
        latestRejectedSub.updatedAt || latestRejectedSub.createdAt || null;
      const archivedNow = new Date();
      const prevPairs = [
        ["front", latestRejectedSub.frontImageFile],
        ["back", latestRejectedSub.backImageFile],
        ["selfie", latestRejectedSub.selfieImageFile],
        ["address", latestRejectedSub.addressProofFile],
      ];
      for (const [docKey, oldFile] of prevPairs) {
        const cleanOld = String(oldFile || "").trim();
        if (cleanOld) {
          previousDocuments.push({
            docType: docKey,
            filename: cleanOld,
            rejectionReason: fullPrevReason,
            rejectedByAdminName: fullPrevAdminName,
            originallyUploadedAt: fullPrevUploadedAt,
            archivedAt: archivedNow,
          });
        }
      }
    }

    const submission = await KycSubmission.create({
      user: user._id,
      docType,
      frontImageFile,
      backImageFile,
      selfieImageFile,
      addressProofFile,
      previousDocuments,
      status: "pending",
      rejectionReason: "",
    });

    user.country = country;
    user.tradingPreferences = { leverage, accountType, currency };
    user.kycStatus = "pending";
    user.kycRejectionReason = "";
    await user.save();

    const clientLabel = user.clientUid || user.fullName || user.email || "Client";
    await Promise.all([
      createSafeNotification({
        user: user._id,
        title: "KYC Submission Received",
        message:
          "Your identity documents are now under review. We will notify you once verification is complete.",
        type: "kyc",
        link: "/portal/accounts",
      }),
      notifyAdmins({
        title: "New KYC Verification",
        message: `${clientLabel} submitted ${docType.toUpperCase()} documents for review (${country}, ${accountType}).`,
        type: "kyc",
        link: `/admin/kyc-requests#item-${submission._id}`,
      }),
      createSafeAuditLog({
        actor: user._id,
        action: "KYC_SUBMITTED",
        targetType: "KycSubmission",
        targetId: submission._id,
        details: `Submitted ${docType} verification (${country}, ${accountType}, ${leverage}, ${currency}).`,
      }),
    ]);

    const appOrigin = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
    void sendAdminAlertEmail({
      subject: `New KYC Verification — ${user.clientUid || user.fullName || "Client"}`,
      heading: "New KYC Verification Submitted",
      rows: [
        { label: "Client Name", value: user.fullName || "—" },
        { label: "Client UID", value: user.clientUid || "—" },
        { label: "Country", value: country },
        { label: "Document Type", value: docType.toUpperCase() },
        { label: "Trading Preferences", value: `${accountType} · ${leverage} · ${currency}` },
      ],
      actionPath: "/admin/kyc-requests",
      baseUrl: appOrigin,
    });

    return res.redirect("/portal/kyc?submitted=1");
  } catch (error) {
    if (uploadedFiles.length > 0) {
      await Promise.all(uploadedFiles.map((f) => deleteFromBunnyStorage(f)));
    }
    if (error && (error.status === 400 || error.status === 502)) {
      return renderKycView(req, res, {
        statusCode: error.status,
        errorMessage: error.message,
      });
    }
    return next(error);
  }
};

// ============================================================
// CLIENT: MT5 ACCOUNTS
// ============================================================

exports.getClientAccounts = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select(
      "fullName email clientUid country kycStatus kycRejectionReason tradingPreferences"
    );
    const accounts = await getUserAccountsMetadata(req.user._id);
    const fundsSummary = summarizeAccountFunds(accounts);

    const rawBroker = cleanOptionalText(req.query?.broker, 80, false);
    const noticeMessage =
      req.query.notice === "broker_referral_pending"
        ? `Direct partner registration for ${rawBroker || "this broker"} is not configured yet. You can manage your live MT5 accounts below or contact support for assistance.`
        : null;

    const loginCheck = validateMt5LoginStrict(req.query?.login);
    const rawLogin = loginCheck.valid ? loginCheck.value : "";
    let successMessage = null;
    if (req.query.opened === "1") {
      successMessage = rawLogin
        ? `Additional MT5 account ${rawLogin} has been opened and emailed to you.`
        : "Additional MT5 account opened and emailed to you.";
    } else if (req.query.resetDone === "1") {
      const resetLabel = req.query.type === "investor" ? "Investor" : "Master";
      successMessage =
        req.query.emailWarning === "1"
          ? `New ${resetLabel} password generated securely for MT5 ${rawLogin || "account"}. Email alert could not be sent; use Show or Copy below to reveal it.`
          : `New ${resetLabel} password generated securely for MT5 ${rawLogin || "account"}. A security alert email was sent (no password included) — use Show or Copy below to retrieve it.`;
    } else if (req.query.resetRequested === "1") {
      successMessage =
        "Password reset request submitted. Our team will update your credentials shortly.";
    }

    return res.render("client/accounts", {
      currentPage: "portal-accounts",
      title: "My MT5 Trading Accounts",
      isLoggedIn: req.isLoggedIn,
      user,
      accounts,
      fundsSummary,
      maxAccounts: MAX_ACCOUNTS_PER_USER,
      canOpenAdditional:
        user?.kycStatus === "approved" && accounts.length < MAX_ACCOUNTS_PER_USER,
      allowedAccountTypes: ALLOWED_ACCOUNT_TYPES,
      allowedLeverages: ALLOWED_LEVERAGES,
      noticeMessage,
      successMessage,
      errorMessage: cleanOptionalText(req.query?.error, 200, false) || null,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postRevealAccountPasswords = async (req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.set("Pragma", "no-cache");

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ error: "Invalid account ID." });
    }
    const id = idCheck.value;

    const secrets = await revealUserAccountPasswords(req.user._id, id);
    if (!secrets) {
      return res.status(404).json({ error: "MT5 account not found." });
    }

    await createSafeAuditLog({
      actor: req.user._id,
      action: "MT5_PASSWORD_REVEALED",
      targetType: "Mt5Account",
      targetId: secrets._id,
      details: `role=${req.user.role || "user"}, loginNumber=${secrets.loginNumber}`,
    });

    return res.status(200).json({
      masterPassword: secrets.masterPassword,
      investorPassword: secrets.investorPassword,
      masterSourceLabel: secrets.masterSourceLabel,
      investorSourceLabel: secrets.investorSourceLabel,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postOpenAdditionalAccount = async (req, res, next) => {
  let claimedAccount = null;

  try {
    const user = await User.findById(req.user._id).select(
      "fullName email clientUid kycStatus tradingPreferences"
    );
    if (!user || user.kycStatus !== "approved") {
      return res.redirect(
        `/portal/accounts?error=${encodeURIComponent(
          "Withdrawals and new MT5 accounts are paused while your KYC verification is pending or rejected. Please complete KYC verification first."
        )}`
      );
    }

    const existingCount = await Mt5Account.countDocuments({
      assignedTo: user._id,
      status: "assigned",
    });
    if (existingCount >= MAX_ACCOUNTS_PER_USER || existingCount >= 3) {
      return res.redirect(
        `/portal/accounts?error=${encodeURIComponent(
          `Maximum of ${Math.min(3, MAX_ACCOUNTS_PER_USER)} live MT5 accounts reached.`
        )}`
      );
    }

    const prefs = user.tradingPreferences || {};
    const rawType =
      typeof req.body?.accountType === "string" ? req.body.accountType.trim() : "";
    const rawLev =
      typeof req.body?.leverage === "string" ? req.body.leverage.trim() : "";

    const accountType = ALLOWED_ACCOUNT_TYPES.includes(rawType)
      ? rawType
      : ALLOWED_ACCOUNT_TYPES.includes(prefs.accountType)
      ? prefs.accountType
      : "Standard";
    const leverage = ALLOWED_LEVERAGES.includes(rawLev)
      ? rawLev
      : ALLOWED_LEVERAGES.includes(prefs.leverage)
      ? prefs.leverage
      : "1:100";
    const currency = ALLOWED_CURRENCIES.includes(prefs.currency)
      ? prefs.currency
      : "USD";

    claimedAccount = await assignSingleAccountToUser(user._id, {
      accountType,
      leverage,
      currency,
      assignedSource: "client_self",
      assignedByAdminName: "",
    });

    // Deterministic rank guard prevents concurrent spam-clicks from exceeding the cap of 3
    const assignedIds = await Mt5Account.find({
      assignedTo: user._id,
      status: "assigned",
    })
      .sort({ assignedAt: 1, createdAt: 1, _id: 1 })
      .select("_id")
      .lean();
    const assignedRank = assignedIds.findIndex(
      (doc) => String(doc._id) === String(claimedAccount._id)
    );
    if (assignedRank === -1 || assignedRank >= MAX_ACCOUNTS_PER_USER) {
      await rollbackClaimedAccounts([claimedAccount._id]);
      claimedAccount = null;
      return res.redirect(
        `/portal/accounts?error=${encodeURIComponent(
          `Maximum of ${MAX_ACCOUNTS_PER_USER} live MT5 accounts reached.`
        )}`
      );
    }

    const clientLabel = user.clientUid || user.fullName || user.email || "Client";
    await Promise.all([
      createSafeNotification({
        user: user._id,
        title: "New MT5 Account Opened",
        message: `Additional MT5 account ${claimedAccount.loginNumber} (${claimedAccount.accountType} · ${claimedAccount.leverage}) is now active in your portal.`,
        type: "mt5",
        link: `/portal/accounts#item-${claimedAccount.loginNumber}`,
      }),
      notifyAdmins({
        title: "Additional MT5 Account Assigned",
        message: `${clientLabel} opened additional MT5 login ${claimedAccount.loginNumber} (${claimedAccount.accountType} · ${claimedAccount.leverage}).`,
        type: "mt5",
        link: `/admin/mt5-pool#item-${claimedAccount.loginNumber}`,
      }),
      createSafeAuditLog({
        actor: user._id,
        action: "MT5_ADDITIONAL_ACCOUNT_OPENED",
        targetType: "Mt5Account",
        targetId: claimedAccount._id,
        details: `Opened additional MT5 login ${claimedAccount.loginNumber} (${claimedAccount.accountType}, ${claimedAccount.leverage}, ${claimedAccount.currency}).`,
      }),
    ]);

    try {
      await sendEmail({
        to: user.email,
        subject: `New MT5 Account Ready — Login ${claimedAccount.loginNumber}`,
        html: buildInstitutionalEmail({
          eyebrow: "MT5 Trading Account",
          heading: "Additional MT5 Account Opened",
          greeting: `Hello ${user.fullName},`,
          intro: "Your new MetaTrader 5 trading account has been provisioned and is ready to trade.",
          rows: [
            { label: "MT5 Login", value: claimedAccount.loginNumber, mono: true },
            { label: "Master Password", value: claimedAccount.masterPassword, mono: true },
            { label: "Investor Password", value: claimedAccount.investorPassword, mono: true },
            { label: "Server", value: claimedAccount.serverName },
            { label: "Account Type", value: claimedAccount.accountType },
            { label: "Leverage / Currency", value: `${claimedAccount.leverage} · ${claimedAccount.currency}` },
            { label: "Status", value: "Active" },
          ],
          ctaLabel: "Open My MT5 Accounts →",
          ctaUrl: `/portal/accounts#item-${encodeURIComponent(claimedAccount.loginNumber)}`,
          note: "Keep these credentials confidential. You can also reveal or reset them anytime inside your Client Portal.",
        }),
      });
    } catch (emailErr) {
      console.error("Additional MT5 account email failed:", emailErr.message);
    }

    return res.redirect(
      `/portal/accounts?opened=1&login=${encodeURIComponent(
        claimedAccount.loginNumber
      )}#item-${encodeURIComponent(claimedAccount.loginNumber)}`
    );
  } catch (error) {
    if (claimedAccount && !error.status) {
      await rollbackClaimedAccounts([claimedAccount._id]);
    }
    if (error && error.status === 409) {
      return res.redirect(
        `/portal/accounts?error=${encodeURIComponent(error.message)}`
      );
    }
    return next(error);
  }
};

exports.postResetAccountPassword = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/portal/accounts?error=Invalid+account+ID");
    }
    const id = idCheck.value;

    const rawType =
      typeof req.body?.passwordType === "string"
        ? req.body.passwordType.trim().toLowerCase()
        : "master";
    const passwordType = rawType === "investor" ? "investor" : "master";
    const label = passwordType === "investor" ? "Investor" : "Master";

    const result = await resetUserAccountPassword(req.user._id, id, passwordType);
    if (!result) {
      return res.redirect("/portal/accounts?error=MT5+account+not+found");
    }

    const { account, resetAt } = result;
    const clientIp = extractClientIp(req);
    // Always query authoritative email/fullName/clientUid directly from MongoDB
    const [freshUser, siteCfg] = await Promise.all([
      User.findById(req.user._id).select("email fullName clientUid").lean(),
      AppSetting.findOne({ key: "singleton" })
        .select("supportWhatsappNumber")
        .lean(),
    ]);
    const clientEmail = String(freshUser?.email || req.user?.email || "")
      .trim()
      .toLowerCase();
    const clientFullName = String(freshUser?.fullName || req.user?.fullName || "").trim();
    const clientUid = String(freshUser?.clientUid || req.user?.clientUid || "").trim();
    const clientLabel = clientUid || clientFullName || clientEmail || "Client";
    const resetAtDate = resetAt instanceof Date ? resetAt : new Date();
    const resetAtIso = resetAtDate.toISOString();
    const resetAtPkt = formatPortalDateTime(resetAtDate);
    const supportDigits = String(siteCfg?.supportWhatsappNumber || "").replace(/\D/g, "");
    const supportUrl =
      supportDigits.length >= 7 ? `https://wa.me/${supportDigits}` : "/portal/settings";

    await Promise.all([
      createSafeAuditLog({
        actor: req.user._id,
        action: "MT5_PASSWORD_RESET",
        targetType: "Mt5Account",
        targetId: account._id,
        details: `loginNumber=${account.loginNumber}, passwordType=${label}, resetAt=${resetAtIso}`,
      }),
      createSafeNotification({
        user: req.user._id,
        title: `MT5 ${label} Password Reset Initiated`,
        message: `A new ${label} password was generated for MT5 account ${account.loginNumber}. Use Show or Copy in My MT5 Accounts while live server sync completes.`,
        type: "mt5",
        link: `/portal/accounts#item-${account.loginNumber}`,
      }),
      notifyAdmins({
        title: `Sync Required: MT5 ${label} Reset`,
        message: `${clientLabel} auto-reset the ${label} password for MT5 login ${account.loginNumber}. Please sync MT5 Manager.`,
        type: "mt5",
        link: `/admin/mt5-pool#item-${account.loginNumber}`,
      }),
      createSafeSecurityAlert({
        severity: "warning",
        category: "mt5_password_reset",
        title: `MT5 ${label} Password Reset — Login ${account.loginNumber}`,
        summary: `${clientFullName || clientLabel} (${clientUid || "No UID"}) reset the ${label} password for MT5 login ${account.loginNumber} on ${account.serverName || "MT5"}. Sync MT5 Manager and click Mark Synced.`,
        user: req.user._id,
        referenceCode: String(account.loginNumber || ""),
        clientIp,
        actionUrl: `/admin/mt5-pool#item-${encodeURIComponent(account.loginNumber)}`,
      }),
      createSafeClientSecurityEvent({
        user: req.user._id,
        severity: "warning",
        title: `MT5 ${label} Password Reset Initiated`,
        message: `A fresh ${label} password was generated for MT5 login ${account.loginNumber} on ${account.serverName || "MT5"}.`,
        learningTip:
          "Password resets update your portal vault immediately and queue MT5 Manager server sync. Allow a few minutes before signing in to your MT5 terminal with the new password, and alert Support immediately if you did not request this.",
        ipAddress: clientIp,
      }),
    ]);

    const forwardedProto = String(req.headers?.["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim();
    const requestProto =
      forwardedProto === "https" || forwardedProto === "http"
        ? forwardedProto
        : req.protocol || "https";
    const appOrigin =
      String(process.env.APP_URL || "").trim().replace(/\/+$/, "") ||
      `${requestProto}://${req.get("host")}`;

    const siteNameLabel = getSiteName() || "Portal";
    const resetEmailHtml = buildMt5PasswordResetAlertEmail({
      fullName: clientFullName || "Trader",
      loginNumber: account.loginNumber,
      serverName: account.serverName,
      passwordTypeLabel: label,
      resetAtText: resetAtPkt,
      ctaUrl: `/portal/accounts#item-${encodeURIComponent(account.loginNumber)}`,
      supportUrl,
      baseUrl: appOrigin,
    });

    let emailWarning = false;
    const [clientMailRes, adminMailRes] = await Promise.allSettled([
      clientEmail
        ? sendEmail({
            to: clientEmail,
            subject: `MT5 ${label} Password Reset Initiated — Login ${account.loginNumber} (${siteNameLabel})`,
            html: resetEmailHtml,
          })
        : Promise.reject(new Error("Missing client email address on account.")),
      sendAdminAlertEmail({
        eyebrow: "High-Priority Alert",
        subject: `[Action Required] MT5 ${label} Password Reset — Login ${account.loginNumber} (${clientFullName || clientUid || "Client"})`,
        heading: `MT5 ${label} Password Reset — Sync Required`,
        intro: `A client initiated a ${label} password reset inside the portal. Please update the credential in MT5 Manager and click Mark Synced once complete.`,
        highlightLabel: "Action Required",
        highlightValue: `Sync MT5 Login ${account.loginNumber}`,
        highlightSubtext: `Auto-resolves the open Security Alert after Mark Synced is clicked`,
        highlightTone: "gold",
        rows: [
          { label: "Client Name", value: clientFullName || "—" },
          { label: "Client UID", value: clientUid || "—", mono: true },
          { label: "Client Email", value: clientEmail || "—" },
          { label: "MT5 Login", value: String(account.loginNumber || "—"), mono: true },
          { label: "Server Name", value: String(account.serverName || "—") },
          { label: "Password Type", value: `${label} Password` },
          { label: "Reset Timestamp (PKT)", value: resetAtPkt, mono: true },
          { label: "Client IP", value: clientIp || "—", mono: true },
        ],
        ctaLabel: "Open MT5 Sync Queue",
        actionPath: `/admin/mt5-pool#item-${encodeURIComponent(account.loginNumber)}`,
        secondaryCtaLabel: "Security Alerts Center",
        secondaryActionPath: "/admin/security-alerts",
        baseUrl: appOrigin,
      }),
    ]);

    if (clientMailRes.status === "rejected") {
      emailWarning = true;
      console.error(
        "[MT5 Reset Email Failed]",
        JSON.stringify({
          recipientType: "client",
          passwordType: label,
          loginNumber: account.loginNumber,
          to: clientEmail || "missing",
          error:
            clientMailRes.reason && clientMailRes.reason.message
              ? clientMailRes.reason.message
              : String(clientMailRes.reason),
        })
      );
    }

    if (adminMailRes.status === "rejected") {
      console.error(
        "[MT5 Reset Email Failed]",
        JSON.stringify({
          recipientType: "admin",
          passwordType: label,
          loginNumber: account.loginNumber,
          error:
            adminMailRes.reason && adminMailRes.reason.message
              ? adminMailRes.reason.message
              : String(adminMailRes.reason),
        })
      );
    } else if (!adminMailRes.value || !adminMailRes.value.sent) {
      console.error(
        "[MT5 Reset Email Failed]",
        JSON.stringify({
          recipientType: "admin",
          passwordType: label,
          loginNumber: account.loginNumber,
          reason: adminMailRes.value?.reason || adminMailRes.value?.error || "brevo_delivery_failed",
          failed: adminMailRes.value?.failed ?? 0,
          errors: adminMailRes.value?.errors || [],
        })
      );
    } else if (adminMailRes.value.failed > 0) {
      console.error(
        "[MT5 Reset Email Failed]",
        JSON.stringify({
          recipientType: "admin_partial",
          passwordType: label,
          loginNumber: account.loginNumber,
          sent: adminMailRes.value.count,
          failed: adminMailRes.value.failed,
          errors: adminMailRes.value.errors || [],
        })
      );
    }

    const qs = `resetDone=1&type=${encodeURIComponent(passwordType)}&login=${encodeURIComponent(
      account.loginNumber
    )}${emailWarning ? "&emailWarning=1" : ""}`;
    return res.redirect(
      `/portal/accounts?${qs}#item-${encodeURIComponent(account.loginNumber)}`
    );
  } catch (error) {
    return next(error);
  }
};

exports.postPasswordResetRequest = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/portal/accounts?error=Invalid+account+ID");
    }
    const id = idCheck.value;

    const updated = await Mt5Account.findOneAndUpdate(
      { _id: id, assignedTo: req.user._id, status: "assigned" },
      { $set: { passwordResetRequested: true, passwordResetRequestedAt: new Date() } },
      { new: true }
    );

    if (!updated) {
      return res.redirect("/portal/accounts?error=Account+not+found");
    }

    const clientLabel = req.user.clientUid || req.user.fullName || req.user.email || "Client";
    await Promise.all([
      createSafeAuditLog({
        actor: req.user._id,
        action: "MT5_PASSWORD_RESET_REQUESTED",
        targetType: "Mt5Account",
        targetId: updated._id,
        details: `Client requested password reset for MT5 login ${updated.loginNumber}.`,
      }),
      createSafeNotification({
        user: req.user._id,
        title: "MT5 Password Reset Requested",
        message: `Your password reset request for MT5 account ${updated.loginNumber} has been received.`,
        type: "mt5",
        link: `/portal/accounts#item-${updated.loginNumber}`,
      }),
      notifyAdmins({
        title: "MT5 Password Reset Requested",
        message: `${clientLabel} requested a password reset for MT5 login ${updated.loginNumber}.`,
        type: "mt5",
        link: `/admin/mt5-pool#item-${updated.loginNumber}`,
      }),
    ]);

    return res.redirect("/portal/accounts?resetRequested=1");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: MT5 POOL MANAGEMENT
// ============================================================

function roundCents(num) {
  return Math.round(Number(num || 0) * 100) / 100;
}

async function attachMt5DepositLedgers(accounts) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return [];
  }

  const assignedLogins = Array.from(
    new Set(
      accounts
        .filter((acc) => acc && acc.status === "assigned" && acc.loginNumber)
        .map((acc) => String(acc.loginNumber).trim())
        .filter(Boolean)
    )
  );

  const ledgerByLogin = new Map();
  const withdrawalsByLogin = new Map();
  if (assignedLogins.length > 0) {
    const [deposits, approvedWithdrawals] = await Promise.all([
      Deposit.find({
        targetMt5Login: { $in: assignedLogins },
      })
        .sort({ createdAt: -1 })
        .select("targetMt5Login referenceId amount method status txId createdAt")
        .lean(),
      Withdrawal.find({
        sourceMt5Login: { $in: assignedLogins },
        status: "approved",
      })
        .select("sourceMt5Login amount")
        .lean(),
    ]);

    for (const dep of deposits) {
      const login = String(dep.targetMt5Login || "").trim();
      if (!login) continue;
      if (!ledgerByLogin.has(login)) {
        ledgerByLogin.set(login, {
          totalApprovedDeposits: 0,
          pendingDepositsCount: 0,
          pendingDepositsTotal: 0,
          depositHistory: [],
        });
      }
      const bucket = ledgerByLogin.get(login);
      const amt = roundCents(dep.amount);
      if (dep.status === "approved") {
        bucket.totalApprovedDeposits = roundCents(bucket.totalApprovedDeposits + amt);
      } else if (dep.status === "pending") {
        bucket.pendingDepositsCount += 1;
        bucket.pendingDepositsTotal = roundCents(bucket.pendingDepositsTotal + amt);
      }
      bucket.depositHistory.push({
        referenceId: String(dep.referenceId || "—"),
        amount: amt,
        method: String(dep.method || "—"),
        status: String(dep.status || "pending"),
        txId: String(dep.txId || ""),
        createdAtText: formatPortalDateTime(dep.createdAt),
      });
    }

    for (const wd of approvedWithdrawals) {
      const login = String(wd.sourceMt5Login || "").trim();
      if (!login) continue;
      const amt = roundCents(wd.amount);
      withdrawalsByLogin.set(login, roundCents((withdrawalsByLogin.get(login) || 0) + amt));
    }
  }

  return accounts.map((acc) => {
    const login = String(acc?.loginNumber || "").trim();
    const ledger = ledgerByLogin.get(login) || {
      totalApprovedDeposits: 0,
      pendingDepositsCount: 0,
      pendingDepositsTotal: 0,
      depositHistory: [],
    };
    return {
      ...acc,
      totalApprovedDeposits: ledger.totalApprovedDeposits,
      totalApprovedWithdrawals: withdrawalsByLogin.get(login) || 0,
      pendingDepositsCount: ledger.pendingDepositsCount,
      pendingDepositsTotal: ledger.pendingDepositsTotal,
      depositHistory: ledger.depositHistory,
    };
  });
}

exports.attachMt5DepositLedgers = attachMt5DepositLedgers;

async function renderMt5Pool(req, res, options = {}) {
  const [availableCount, assignedCount, disabledCount, rawAccounts, approvedClients] =
    await Promise.all([
      Mt5Account.countDocuments({ status: "available" }),
      Mt5Account.countDocuments({ status: "assigned" }),
      Mt5Account.countDocuments({ status: "disabled" }),
      Mt5Account.find()
        .populate("assignedTo", "fullName email clientUid")
        .sort({ passwordResetRequested: -1, createdAt: -1 })
        .lean(),
      User.find({
        role: "user",
        kycStatus: "approved",
        status: { $ne: "suspended" },
      })
        .select(
          "fullName email emailVerified phone country clientUid kycStatus status"
        )
        .sort({ fullName: 1 })
        .lean(),
    ]);

  const STATUS_RANK = { assigned: 0, available: 1, disabled: 2 };
  rawAccounts.sort((a, b) => {
    const rankA = Object.prototype.hasOwnProperty.call(STATUS_RANK, a.status) ? STATUS_RANK[a.status] : 3;
    const rankB = Object.prototype.hasOwnProperty.call(STATUS_RANK, b.status) ? STATUS_RANK[b.status] : 3;
    if (rankA !== rankB) return rankA - rankB;

    if (a.status === "assigned") {
      const timeA = a.assignedAt ? new Date(a.assignedAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
      const timeB = b.assignedAt ? new Date(b.assignedAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
      if (timeB !== timeA) return timeB - timeA;
    } else {
      const cA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const cB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (cB !== cA) return cB - cA;
    }

    const numA = Number(a.loginNumber);
    const numB = Number(b.loginNumber);
    if (Number.isFinite(numA) && Number.isFinite(numB) && numB !== numA) {
      return numB - numA;
    }
    return String(b.loginNumber || "").localeCompare(String(a.loginNumber || ""));
  });

  const accounts = await attachMt5DepositLedgers(rawAccounts);

  // Build zero-password Client Eligibility & Financial Biodata lookup map for #assignMt5Modal
  const approvedClientIds = approvedClients.map((c) => c._id);
  const assignStatsByUser = new Map();
  if (approvedClientIds.length > 0) {
    const [depAgg, wdAgg, pendingDepAgg, pendingWdAgg, pendingTrAgg] =
      await Promise.all([
        Deposit.aggregate([
          { $match: { user: { $in: approvedClientIds }, status: "approved" } },
          { $group: { _id: "$user", total: { $sum: "$amount" } } },
        ]),
        Withdrawal.aggregate([
          { $match: { user: { $in: approvedClientIds }, status: "approved" } },
          { $group: { _id: "$user", total: { $sum: "$amount" } } },
        ]),
        Deposit.aggregate([
          { $match: { user: { $in: approvedClientIds }, status: "pending" } },
          { $group: { _id: "$user", count: { $sum: 1 } } },
        ]),
        Withdrawal.aggregate([
          { $match: { user: { $in: approvedClientIds }, status: "pending" } },
          { $group: { _id: "$user", count: { $sum: 1 } } },
        ]),
        InternalTransfer.aggregate([
          { $match: { user: { $in: approvedClientIds }, status: "pending" } },
          { $group: { _id: "$user", count: { $sum: 1 } } },
        ]),
      ]);

    const ensureBucket = (uid) => {
      const key = String(uid);
      if (!assignStatsByUser.has(key)) {
        assignStatsByUser.set(key, {
          totalApprovedDeposits: 0,
          totalApprovedWithdrawals: 0,
          pendingRequestsCount: 0,
          assignedAccounts: [],
        });
      }
      return assignStatsByUser.get(key);
    };

    for (const r of depAgg || []) {
      ensureBucket(r._id).totalApprovedDeposits =
        Math.round(Number(r.total || 0) * 100) / 100;
    }
    for (const r of wdAgg || []) {
      ensureBucket(r._id).totalApprovedWithdrawals =
        Math.round(Number(r.total || 0) * 100) / 100;
    }
    for (const r of pendingDepAgg || []) {
      ensureBucket(r._id).pendingRequestsCount += Number(r.count || 0);
    }
    for (const r of pendingWdAgg || []) {
      ensureBucket(r._id).pendingRequestsCount += Number(r.count || 0);
    }
    for (const r of pendingTrAgg || []) {
      ensureBucket(r._id).pendingRequestsCount += Number(r.count || 0);
    }
    for (const acc of rawAccounts) {
      if (acc.status === "assigned" && acc.assignedTo) {
        const ownerId = acc.assignedTo._id || acc.assignedTo;
        ensureBucket(ownerId).assignedAccounts.push({
          loginNumber: String(acc.loginNumber || ""),
          accountType: String(acc.accountType || "Standard"),
          balance: Math.round(Number(acc.balance || 0) * 100) / 100,
          assignedAtText: acc.assignedAt
            ? formatPortalDateTime(acc.assignedAt)
            : "—",
        });
      }
    }
  }

  const assignClientsPayload = approvedClients.map((cl) => {
    const key = String(cl._id);
    const stats = assignStatsByUser.get(key) || {
      totalApprovedDeposits: 0,
      totalApprovedWithdrawals: 0,
      pendingRequestsCount: 0,
      assignedAccounts: [],
    };
    return {
      id: key,
      fullName: String(cl.fullName || "Client"),
      clientUid: String(cl.clientUid || ""),
      email: String(cl.email || ""),
      emailVerified: Boolean(cl.emailVerified),
      phone: String(cl.phone || "—"),
      country: String(cl.country || "—"),
      kycStatus: String(cl.kycStatus || "approved").toUpperCase(),
      status: String(cl.status || "active").toUpperCase(),
      totalApprovedDeposits: stats.totalApprovedDeposits,
      totalApprovedWithdrawals: stats.totalApprovedWithdrawals,
      pendingRequestsCount: stats.pendingRequestsCount,
      assignedAccounts: stats.assignedAccounts,
      assignedCount: stats.assignedAccounts.length,
      maxAccounts: MAX_ACCOUNTS_PER_USER,
    };
  });

  const pendingSyncAccounts = accounts
    .filter(
      (acc) =>
        acc &&
        acc.status === "assigned" &&
        (acc.masterSyncPending || acc.investorSyncPending || acc.passwordResetRequested)
    )
    .sort((a, b) => {
      const tA = a.passwordResetRequestedAt ? new Date(a.passwordResetRequestedAt).getTime() : 0;
      const tB = b.passwordResetRequestedAt ? new Date(b.passwordResetRequestedAt).getTime() : 0;
      return tB - tA;
    });

  const last24hCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const newlyAssignedAccounts = accounts
    .filter((acc) => {
      if (!acc || acc.status !== "assigned" || !acc.assignedAt) return false;
      const t = new Date(acc.assignedAt).getTime();
      return Number.isFinite(t) && t >= last24hCutoff;
    })
    .sort((a, b) => {
      const tA = new Date(a.assignedAt).getTime();
      const tB = new Date(b.assignedAt).getTime();
      return tB - tA;
    });

  return res.status(options.statusCode || 200).render("admin/mt5-pool", {
    currentPage: "admin-mt5-pool",
    title: "MT5 Account Pool",
    isLoggedIn: req.isLoggedIn,
    stats: {
      available: availableCount,
      assigned: assignedCount,
      disabled: disabledCount,
      total: availableCount + assignedCount + disabledCount,
    },
    accounts,
    newlyAssignedAccounts,
    pendingSyncAccounts,
    approvedClients,
    assignClientsPayload,
    allowedLeverages: ALLOWED_LEVERAGES,
    importResult: options.importResult || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || {},
    syncFieldErrors: options.syncFieldErrors || {},
    syncOldInput: options.syncOldInput || {},
    syncModalAccountId: options.syncModalAccountId || "",
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
  });
}

exports.getMt5Pool = async (req, res, next) => {
  try {
    let successMessage = cleanOptionalText(req.query?.success, 240, false) || null;
    if (req.query.updated === "1") successMessage = "Account status updated.";
    if (req.query.resetCleared === "1") {
      successMessage = "Password reset flag cleared.";
    }
    const errorMessage = cleanOptionalText(req.query?.error, 200, false) || null;

    return await renderMt5Pool(req, res, { successMessage, errorMessage });
  } catch (error) {
    return next(error);
  }
};

exports.postMt5PoolUpload = async (req, res, next) => {
  try {
    if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
      return renderMt5Pool(req, res, {
        statusCode: 422,
        fieldErrors: {
          sheetFile: "Please select an Excel (.xlsx, .xls) or CSV (.csv) file.",
        },
      });
    }

    const importResult = await importAccountsFromSheet(req.file.buffer);

    await createSafeAuditLog({
      actor: req.user._id,
      action: "MT5_POOL_IMPORT",
      targetType: "Mt5Account",
      targetId: "bulk-upload",
      details: `Imported ${importResult.importedCount}, skipped ${importResult.skippedCount}, errors ${importResult.errors.length}.`,
    });

    const hasSuccess = importResult.importedCount > 0;
    return renderMt5Pool(req, res, {
      statusCode: hasSuccess || importResult.errors.length === 0 ? 200 : 422,
      importResult,
      successMessage: hasSuccess
        ? `Imported ${importResult.importedCount} MT5 account(s) into the pool.`
        : null,
      errorMessage:
        !hasSuccess && importResult.errors.length > 0
          ? "No accounts were imported. Please check the errors below."
          : null,
    });
  } catch (error) {
    if (error && /MT5_ENCRYPTION_KEY/.test(error.message)) {
      return renderMt5Pool(req, res, {
        statusCode: 500,
        errorMessage:
          "Server encryption key (MT5_ENCRYPTION_KEY) is missing or invalid.",
      });
    }
    return next(error);
  }
};

exports.postMt5ToggleStatus = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/mt5-pool?error=Invalid+account+ID");
    }
    const id = idCheck.value;

    const targetStatus =
      typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!["available", "disabled"].includes(targetStatus)) {
      return res.redirect("/admin/mt5-pool?error=Invalid+status+transition");
    }

    const account = await Mt5Account.findById(id);
    if (!account) {
      return res.redirect("/admin/mt5-pool?error=Account+not+found");
    }

    if (account.status === "assigned") {
      return res.redirect(
        "/admin/mt5-pool?error=Cannot+toggle+an+already+assigned+account"
      );
    }

    account.status = targetStatus;
    await account.save();

    await createSafeAuditLog({
      actor: req.user._id,
      action: "MT5_STATUS_CHANGED",
      targetType: "Mt5Account",
      targetId: account._id,
      details: `Set MT5 ${account.loginNumber} status to ${targetStatus}.`,
    });

    return res.redirect("/admin/mt5-pool?updated=1");
  } catch (error) {
    return next(error);
  }
};

exports.postMt5ClearReset = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/mt5-pool?error=Invalid+account+ID");
    }
    const id = idCheck.value;

    const account = await Mt5Account.findByIdAndUpdate(
      id,
      {
        $set: {
          passwordResetRequested: false,
          passwordResetRequestedAt: null,
          passwordResetType: "",
          masterSyncPending: false,
          investorSyncPending: false,
        },
      },
      { new: true }
    );

    if (!account) {
      return res.redirect("/admin/mt5-pool?error=Account+not+found");
    }

    const syncedAt = new Date();
    const syncedAtPkt = formatPortalDateTime(syncedAt);

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "MT5_RESET_CLEARED",
        targetType: "Mt5Account",
        targetId: account._id,
        details: `Marked MT5 login ${account.loginNumber} synced at ${syncedAt.toISOString()}.`,
      }),
      resolveSecurityAlertsByRef({
        category: "mt5_password_reset",
        referenceCode: String(account.loginNumber || ""),
        resolvedBy: req.user._id,
        resolutionNote: `Auto-resolved when MT5 login ${account.loginNumber} was marked synced.`,
      }),
    ];

    if (account.assignedTo) {
      tasks.push(
        createSafeNotification({
          user: account.assignedTo,
          title: "MT5 Account Ready — Password Synced",
          message: `MT5 Login ${account.loginNumber} password has been synced to the live trading server on ${syncedAtPkt}. You can now log into MetaTrader 5.`,
          type: "mt5",
          link: `/portal/accounts#item-${account.loginNumber}`,
        })
      );
    }

    await Promise.all(tasks);

    if (account.assignedTo) {
      const forwardedProto = String(req.headers?.["x-forwarded-proto"] || "")
        .split(",")[0]
        .trim();
      const requestProto =
        forwardedProto === "https" || forwardedProto === "http"
          ? forwardedProto
          : req.protocol || "https";
      const appOrigin =
        String(process.env.APP_URL || "").trim().replace(/\/+$/, "") ||
        `${requestProto}://${req.get("host")}`;

      try {
        const clientUser = await User.findById(account.assignedTo)
          .select("email fullName clientUid")
          .lean();
        const clientEmail = String(clientUser?.email || "").trim().toLowerCase();
        if (clientEmail) {
          const siteNameLabel = getSiteName() || "Portal";
          const syncedHtml = buildMt5AccountSyncedEmail({
            fullName: String(clientUser?.fullName || "").trim() || "Trader",
            loginNumber: account.loginNumber,
            serverName: account.serverName,
            syncedAtText: syncedAtPkt,
            ctaUrl: `/portal/accounts#item-${encodeURIComponent(account.loginNumber)}`,
            baseUrl: appOrigin,
          });
          await sendEmail({
            to: clientEmail,
            subject: `MT5 Account Ready — Login ${account.loginNumber} Synced (${siteNameLabel})`,
            html: syncedHtml,
          });
        }
      } catch (emailErr) {
        console.error(
          "[MT5 Synced Email Failed]",
          JSON.stringify({
            loginNumber: account.loginNumber,
            error: emailErr && emailErr.message ? emailErr.message : String(emailErr),
          })
        );
      }
    }

    return res.redirect("/admin/mt5-pool?resetCleared=1");
  } catch (error) {
    return next(error);
  }
};

exports.postAdminRevealAccountPasswords = async (req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.set("Pragma", "no-cache");

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ error: "Invalid account ID." });
    }
    const id = idCheck.value;

    const secrets = await revealAdminAccountPasswords(id);
    if (!secrets) {
      return res.status(404).json({ error: "MT5 account not found." });
    }

    await createSafeAuditLog({
      actor: req.user._id,
      action: "MT5_PASSWORD_REVEALED",
      targetType: "Mt5Account",
      targetId: secrets._id,
      details: `role=${req.user.role || "admin"}, loginNumber=${secrets.loginNumber}`,
    });

    return res.status(200).json({
      loginNumber: secrets.loginNumber,
      masterPassword: secrets.masterPassword,
      investorPassword: secrets.investorPassword,
      previousMasterPassword: secrets.previousMasterPassword || "",
      previousInvestorPassword: secrets.previousInvestorPassword || "",
      masterSourceLabel: secrets.masterSourceLabel,
      investorSourceLabel: secrets.investorSourceLabel,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN: KYC REQUESTS REVIEW
// ============================================================

async function renderKycRequests(req, res, options = {}) {
  const [allRawSubmissions, availableMt5Count] = await Promise.all([
    KycSubmission.find({})
      .populate(
        "user",
        "fullName email clientUid country tradingPreferences kycStatus"
      )
      .populate("reviewedBy", "fullName email")
      .sort({ updatedAt: -1, createdAt: -1 })
      .lean(),
    Mt5Account.countDocuments({ status: "available" }),
  ]);

  // Deduplicate by client user ID, keeping ONLY each client's latest submission
  const latestByUser = new Map();
  const orderedLatest = [];
  for (const sub of allRawSubmissions) {
    if (!sub) continue;
    const rawUserKey =
      sub.user && sub.user._id
        ? String(sub.user._id)
        : sub.user
          ? String(sub.user)
          : `orphan:${String(sub._id)}`;
    const subTs = new Date(
      sub.updatedAt || sub.reviewedAt || sub.createdAt || 0
    ).getTime();

    if (!latestByUser.has(rawUserKey)) {
      latestByUser.set(rawUserKey, { sub, ts: subTs });
      orderedLatest.push(rawUserKey);
    } else {
      const existing = latestByUser.get(rawUserKey);
      if (subTs > existing.ts) {
        latestByUser.set(rawUserKey, { sub, ts: subTs });
      }
    }
  }

  const allSubmissions = orderedLatest
    .map((k) => latestByUser.get(k).sub)
    .sort(
      (a, b) =>
        new Date(b.updatedAt || b.reviewedAt || b.createdAt || 0).getTime() -
        new Date(a.updatedAt || a.reviewedAt || a.createdAt || 0).getTime()
    );

  const pendingSubmissions = allSubmissions
    .filter((s) => s.status === "pending")
    .sort(
      (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
    );
  const approvedSubmissions = allSubmissions.filter((s) => s.status === "approved");
  const rejectedSubmissions = allSubmissions.filter((s) => s.status === "rejected");
  const reviewedSubmissions = allSubmissions.filter(
    (s) => s.status === "approved" || s.status === "rejected"
  );

  const kycCounts = {
    all: allSubmissions.length,
    pending: pendingSubmissions.length,
    approved: approvedSubmissions.length,
    rejected: rejectedSubmissions.length,
  };

  return res.status(options.statusCode || 200).render("admin/kyc-requests", {
    currentPage: "admin-kyc-requests",
    title: "KYC Verification Requests",
    isLoggedIn: req.isLoggedIn,
    allSubmissions,
    pendingSubmissions,
    approvedSubmissions,
    rejectedSubmissions,
    reviewedSubmissions,
    kycCounts,
    availableMt5Count,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
  });
}

exports.getKycRequests = async (req, res, next) => {
  try {
    let successMessage = null;
    const rawSuccess = cleanOptionalText(req.query?.success, 240, false);
    if (rawSuccess) {
      successMessage = rawSuccess;
    } else if (req.query.approved === "1") {
      successMessage =
        req.query.emailWarning === "1"
          ? "KYC approved and 1 MT5 account assigned. Note: Welcome email could not be sent via Brevo; the client can still view credentials in /portal/accounts."
          : "KYC approved, 1 MT5 account assigned, and welcome credentials emailed.";
    } else if (req.query.rejected === "1") {
      successMessage =
        req.query.emailWarning === "1"
          ? "KYC submission rejected and client notified in portal. Note: Rejection email could not be sent via Brevo."
          : "KYC submission rejected and client notified.";
    } else if (req.query.revoked === "1") {
      successMessage = "KYC verification revoked and client notified.";
    }

    const errorMessage = cleanOptionalText(req.query?.error, 240, false) || null;

    return await renderKycRequests(req, res, { successMessage, errorMessage });
  } catch (error) {
    return next(error);
  }
};

exports.postApproveKyc = async (req, res, next) => {
  let claimedAccounts = [];

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/kyc-requests?error=Invalid+submission+ID");
    }
    const id = idCheck.value;

    const submission = await KycSubmission.findById(id);
    if (!submission) {
      return res.redirect("/admin/kyc-requests?error=KYC+submission+not+found");
    }
    if (submission.status !== "pending") {
      return res.redirect(
        "/admin/kyc-requests?error=Submission+has+already+been+reviewed"
      );
    }

    const clientUser = await User.findById(submission.user).select(
      "fullName email clientUid"
    );
    if (!clientUser) {
      return res.redirect("/admin/kyc-requests?error=Client+account+not+found");
    }

    // Atomically assign 1 MT5 account before flipping status to approved
    const assignedAccount = await assignSingleAccountToUser(clientUser._id, {
      assignedSource: "kyc_auto",
      assignedByAdminName: String(req.user?.fullName || "Admin").trim(),
    });
    claimedAccounts = [assignedAccount];

    const updatedSubmission = await KycSubmission.findOneAndUpdate(
      { _id: submission._id, status: "pending" },
      {
        $set: {
          status: "approved",
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
          rejectionReason: "",
        },
      },
      { new: true }
    );

    if (!updatedSubmission) {
      await rollbackClaimedAccounts(claimedAccounts.map((acc) => acc._id));
      claimedAccounts = [];
      return res.redirect(
        "/admin/kyc-requests?error=Submission+was+already+processed"
      );
    }

    await User.findByIdAndUpdate(clientUser._id, {
      $set: { kycStatus: "approved", kycRejectionReason: "" },
    });

    const loginList = claimedAccounts.map((a) => a.loginNumber).join(", ");
    await Promise.all([
      createSafeNotification({
        user: clientUser._id,
        title: "KYC Approved & MT5 Account Ready",
        message: `Your identity verification is approved. MT5 trading account (${loginList}) has been assigned and is ready in your portal.`,
        type: "kyc",
        link: assignedAccount.loginNumber
          ? `/portal/accounts#item-${assignedAccount.loginNumber}`
          : "/portal/accounts",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "KYC_APPROVED",
        targetType: "KycSubmission",
        targetId: updatedSubmission._id,
        details: `Approved KYC for client ${clientUser.clientUid || clientUser.email} and assigned MT5 account: ${loginList}.`,
      }),
    ]);

    let emailWarning = false;
    try {
      await sendEmail({
        to: clientUser.email,
        subject: "KYC Approved — Your MT5 Trading Account Is Ready",
        html: buildMt5AccountAssignedEmail({
          eyebrow: "Verification Complete",
          heading: `Welcome to ${getSiteName()}`,
          fullName: clientUser.fullName,
          intro: "Your KYC verification has been approved. Below is your assigned MetaTrader 5 trading account (you may hold up to 3 total live accounts inside your portal).",
          highlightLabel: "Verification Status",
          highlightValue: "KYC Approved",
          highlightSubtext: assignedAccount.serverName
            ? `Server: ${assignedAccount.serverName}`
            : "",
          highlightTone: "success",
          clientUid: clientUser.clientUid || "Assigned",
          account: assignedAccount,
          masterPassword: assignedAccount.masterPassword,
          investorPassword: assignedAccount.investorPassword,
          statusLabel: "Verified & Active",
          extraRows: [
            { label: "Accounts Assigned", value: String(claimedAccounts.length) },
          ],
          ctaLabel: "Open Client Portal →",
          ctaUrl: assignedAccount.loginNumber
            ? `/portal/accounts#item-${encodeURIComponent(assignedAccount.loginNumber)}`
            : "/portal/accounts",
          note: "For security, store your passwords safely and update them after your first login.",
        }),
      });
    } catch (emailErr) {
      emailWarning = true;
      console.error("KYC welcome email failed:", emailErr.message);
    }

    return res.redirect(
      emailWarning
        ? "/admin/kyc-requests?approved=1&emailWarning=1"
        : "/admin/kyc-requests?approved=1"
    );
  } catch (error) {
    if (claimedAccounts.length > 0 && !error.status) {
      await rollbackClaimedAccounts(claimedAccounts.map((acc) => acc._id));
    }
    if (error && error.status === 409) {
      return res.redirect(
        `/admin/kyc-requests?error=${encodeURIComponent(error.message)}`
      );
    }
    return next(error);
  }
};

exports.postRejectKyc = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect(`${safeBaseRedirect}?error=Invalid+submission+ID`);
    }
    const id = idCheck.value;

    const reasonCheck = sanitizeStrictText(req.body?.rejectionReason, {
      min: 1,
      max: 500,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!reasonCheck.valid) {
      return res.redirect(
        `${safeBaseRedirect}?error=${encodeURIComponent(
          reasonCheck.reason || "A rejection reason is required."
        )}`
      );
    }
    const rejectionReason = reasonCheck.value;

    const updatedSubmission = await KycSubmission.findOneAndUpdate(
      { _id: id, status: { $in: ["pending", "rejected"] } },
      {
        $set: {
          status: "rejected",
          rejectionReason,
          additionalDocsRequested: false,
          requestedDocs: [],
          additionalDocsNote: "",
          autoReminderEnabled: false,
          lastReminderSentAt: null,
          rejectedDocs: [],
          docRejectionReason: "",
          rejectionAutoReminderEnabled: false,
          rejectionLastReminderSentAt: null,
          rejectionReminderCount: 0,
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!updatedSubmission) {
      return res.redirect(
        `${safeBaseRedirect}?error=Submission+not+found+or+already+approved`
      );
    }

    const clientUser = await User.findByIdAndUpdate(
      updatedSubmission.user,
      {
        $set: {
          kycStatus: "rejected",
          kycRejectionReason: rejectionReason,
        },
      },
      { new: true }
    ).select("fullName email clientUid");

    await Promise.all([
      createSafeNotification({
        user: updatedSubmission.user,
        title: "KYC Verification Rejected",
        message: `Your KYC submission was rejected: ${rejectionReason}. Please re-upload clear documents.`,
        type: "kyc",
        link: "/portal/kyc",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "KYC_REJECTED",
        targetType: "KycSubmission",
        targetId: updatedSubmission._id,
        details: `Rejected KYC: ${rejectionReason}`,
      }),
    ]);

    let emailWarning = false;
    if (clientUser?.email) {
      try {
        await sendEmail({
          to: clientUser.email,
          subject: `Action Required: KYC Verification Rejected — ${getSiteName() || "Client Portal"}`,
          html: buildInstitutionalEmail({
            eyebrow: "Compliance Notice",
            heading: "KYC Verification Rejected",
            greeting: `Hello ${clientUser.fullName || "Client"},`,
            intro: "Our compliance team could not approve your recent KYC submission for the reason listed below. Please submit clear replacement documents in your Client Portal.",
            highlightLabel: "Rejection Reason",
            highlightValue: rejectionReason,
            highlightTone: "danger",
            rows: [
              { label: "Client UID", value: clientUser.clientUid || "—", mono: true },
              { label: "KYC Status", value: "Rejected / Re-Submission Required" },
              {
                label: "Documents On File",
                value: [
                  updatedSubmission.frontImageFile ? "ID Front" : null,
                  updatedSubmission.backImageFile ? "ID Back" : null,
                  updatedSubmission.selfieImageFile ? "Selfie" : null,
                  updatedSubmission.addressProofFile ? "Address Proof" : null,
                ]
                  .filter(Boolean)
                  .join(", ") || "Submitted ID Documents",
              },
            ],
            ctaLabel: "Re-Submit KYC Documents →",
            ctaUrl: "/portal/kyc",
            note: "Selfie Holding ID and Proof of Address remain optional on re-submission unless specifically requested by compliance.",
          }),
        });
      } catch (emailErr) {
        emailWarning = true;
        console.error(
          "[KYC Reject Email Error]",
          emailErr?.message || emailErr,
          emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
        );
      }
    }

    return res.redirect(
      emailWarning
        ? `${safeBaseRedirect}?rejected=1&emailWarning=1`
        : `${safeBaseRedirect}?rejected=1`
    );
  } catch (error) {
    return next(error);
  }
};

exports.postRejectSpecificKycDocs = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid KYC submission ID.");
    }

    const reasonCheck = sanitizeStrictText(req.body?.reason, {
      min: 1,
      max: 300,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!reasonCheck.valid) {
      return redirectWith(
        "error",
        reasonCheck.reason || "A clear reason is required when rejecting specific documents."
      );
    }
    const reason = reasonCheck.value;

    const submission = await KycSubmission.findById(idCheck.value).populate(
      "user",
      "fullName email clientUid"
    );
    if (!submission) {
      return redirectWith("error", "KYC submission not found.");
    }

    const ALLOWED_REJECT_DOCS = ["front", "back", "selfie", "address"];
    const DOC_LABELS = {
      front: "ID Front",
      back: "ID Back",
      selfie: "Selfie Holding ID",
      address: "Proof of Address",
    };
    const DOC_FILES = {
      front: submission.frontImageFile,
      back: submission.backImageFile,
      selfie: submission.selfieImageFile,
      address: submission.addressProofFile,
    };

    const rawRejected = Array.isArray(req.body?.rejectedDocs)
      ? req.body.rejectedDocs
      : typeof req.body?.rejectedDocs === "string"
        ? [req.body.rejectedDocs]
        : [];
    const selectedDocs = [
      ...new Set(
        rawRejected
          .map((item) => String(item || "").trim().toLowerCase())
          .filter((item) => ALLOWED_REJECT_DOCS.includes(item) && Boolean(DOC_FILES[item]))
      ),
    ];

    if (selectedDocs.length === 0) {
      return redirectWith(
        "error",
        "Please select at least one uploaded document to reject."
      );
    }

    const existingRejectedDocs = (
      Array.isArray(submission.rejectedDocs) ? submission.rejectedDocs : []
    ).filter((item) => ALLOWED_REJECT_DOCS.includes(item) && Boolean(DOC_FILES[item]));
    const mergedRejectedDocs = [
      ...new Set([...existingRejectedDocs, ...selectedDocs]),
    ];

    submission.rejectedDocs = mergedRejectedDocs;
    submission.docRejectionReason = reason;
    submission.status = "rejected";
    submission.rejectionReason = reason;
    submission.rejectionLastReminderSentAt = new Date();
    submission.rejectionReminderCount =
      Number(submission.rejectionReminderCount || 0) + 1;
    submission.reviewedBy = req.user._id;
    submission.reviewedAt = new Date();
    await submission.save();

    const targetUser = submission.user || null;
    if (targetUser && targetUser._id) {
      await User.findByIdAndUpdate(targetUser._id, {
        $set: {
          kycStatus: "rejected",
          kycRejectionReason: reason,
        },
      });
    }

    const rejectedLabels = mergedRejectedDocs.map((k) => DOC_LABELS[k]);
    const rejectedSummary = rejectedLabels.join(", ");

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_KYC_DOCS_REJECTED",
        targetType: "KycSubmission",
        targetId: submission._id,
        details: `Rejected specific KYC document(s): ${rejectedSummary}. Reason: ${reason}`,
      }),
    ];

    if (targetUser && targetUser._id) {
      tasks.push(
        createSafeNotification({
          user: targetUser._id,
          title: "KYC Document(s) Need Re-Upload",
          message: `Please re-upload: ${rejectedSummary}. Reason: ${reason}`,
          type: "kyc",
          link: "/portal/kyc",
        }),
        createSafeClientSecurityEvent({
          user: targetUser._id,
          severity: "warning",
          title: "Action required: Re-upload rejected KYC document(s)",
          message: `Compliance rejected ${rejectedSummary}. Reason: ${reason}`,
          learningTip: "Your other valid documents stay on file — only re-upload the rejected file(s) inside /portal/kyc.",
          ipAddress: extractClientIp(req),
        })
      );
    }

    await Promise.all(tasks);

    let emailWarning = false;
    if (targetUser && targetUser.email) {
      try {
        await sendEmail({
          to: targetUser.email,
          subject: `Action Required: Re-Upload Rejected KYC Document(s) — ${getSiteName() || "Client Portal"}`,
          html: buildInstitutionalEmail({
            eyebrow: "Compliance Notice",
            heading: "Re-Upload Rejected Document(s)",
            greeting: `Hello ${targetUser.fullName || "Client"},`,
            intro: "Our compliance team reviewed your KYC files. Your other uploaded documents remain safe on file — please re-upload only the rejected document(s) listed below.",
            highlightLabel: "Reason",
            highlightValue: reason,
            highlightTone: "danger",
            rows: [
              { label: "Client UID", value: targetUser.clientUid || "—", mono: true },
              { label: "Rejected Document(s)", value: rejectedSummary },
              { label: "Other Valid Docs", value: "Kept on file — no re-upload needed" },
            ],
            ctaLabel: "Re-Upload Rejected Document(s) →",
            ctaUrl: "/portal/kyc",
            note: "Once you upload the replacement file(s), our compliance team will review your verification promptly.",
          }),
        });
      } catch (emailErr) {
        emailWarning = true;
        console.error(
          "[KYC Reject Docs Email Error]",
          emailErr?.message || emailErr,
          emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
        );
      }
    }

    const msg = emailWarning
      ? `Rejected document(s): ${rejectedSummary} (in-app alert sent; email could not be delivered via Brevo).`
      : `Rejected document(s): ${rejectedSummary}`;
    return redirectWith("success", msg);
  } catch (error) {
    return next(error);
  }
};

exports.postReapproveKyc = async (req, res, next) => {
  let claimedAccounts = [];

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    const rawReturnTo =
      typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
    const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
      ? rawReturnTo
      : "/admin/kyc-requests";

    if (!idCheck.valid) {
      return res.redirect(`${safeBaseRedirect}?error=Invalid+submission+ID`);
    }
    const id = idCheck.value;

    const submission = await KycSubmission.findById(id);
    if (!submission) {
      return res.redirect(`${safeBaseRedirect}?error=KYC+submission+not+found`);
    }
    if (submission.status !== "rejected") {
      return res.redirect(
        `${safeBaseRedirect}?error=Only+rejected+KYC+submissions+can+be+re-approved`
      );
    }

    const clientUser = await User.findById(submission.user).select(
      "fullName email clientUid"
    );
    if (!clientUser) {
      return res.redirect(`${safeBaseRedirect}?error=Client+account+not+found`);
    }

    const existingAssignedCount = await Mt5Account.countDocuments({
      assignedTo: clientUser._id,
      status: "assigned",
    });

    if (existingAssignedCount === 0) {
      const assignedAccount = await assignSingleAccountToUser(clientUser._id, {
        assignedSource: "kyc_auto",
        assignedByAdminName: String(req.user?.fullName || "Admin").trim(),
      });
      claimedAccounts = [assignedAccount];
    }

    const updatedSubmission = await KycSubmission.findOneAndUpdate(
      { _id: submission._id, status: "rejected" },
      {
        $set: {
          status: "approved",
          rejectionReason: "",
          rejectedDocs: [],
          docRejectionReason: "",
          rejectionAutoReminderEnabled: false,
          rejectionLastReminderSentAt: null,
          rejectionReminderCount: 0,
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!updatedSubmission) {
      if (claimedAccounts.length > 0) {
        await rollbackClaimedAccounts(claimedAccounts.map((acc) => acc._id));
        claimedAccounts = [];
      }
      return res.redirect(
        `${safeBaseRedirect}?error=Submission+was+already+processed`
      );
    }

    await User.findByIdAndUpdate(clientUser._id, {
      $set: { kycStatus: "approved", kycRejectionReason: "" },
    });

    const newlyAssigned = claimedAccounts[0] || null;
    const notifMessage = newlyAssigned
      ? `Your identity verification has been re-approved. MT5 trading account (${newlyAssigned.loginNumber}) has been assigned and is ready in your portal.`
      : "Your identity verification has been re-approved. Full trading portal access is restored and your existing MT5 account(s) remain active.";

    await Promise.all([
      createSafeNotification({
        user: clientUser._id,
        title: "KYC Re-Approved & Access Restored",
        message: notifMessage,
        type: "kyc",
        link: "/portal/accounts",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_KYC_REAPPROVED",
        targetType: "KycSubmission",
        targetId: updatedSubmission._id,
        details: newlyAssigned
          ? `Re-approved rejected KYC for ${clientUser.clientUid || clientUser.email} and assigned 1 MT5 account: ${newlyAssigned.loginNumber}.`
          : `Re-approved rejected KYC for ${clientUser.clientUid || clientUser.email}; kept ${existingAssignedCount} existing assigned MT5 account(s).`,
      }),
      SecurityAlert.updateMany(
        {
          user: clientUser._id,
          category: "kyc_revoked",
          status: "open",
        },
        {
          $set: {
            status: "resolved",
            resolvedBy: req.user._id,
            resolvedAt: new Date(),
            resolutionNote: "Auto-resolved on KYC re-approval.",
          },
        }
      ).catch((alertErr) => {
        console.error("[KYC Re-Approve Alert Resolve Failed]", alertErr.message);
      }),
    ]);

    let emailWarning = false;
    try {
      const forwardedProto = String(req.headers?.["x-forwarded-proto"] || "")
        .split(",")[0]
        .trim();
      const requestProto =
        forwardedProto === "https" || forwardedProto === "http"
          ? forwardedProto
          : req.protocol || "https";
      const appOrigin =
        String(process.env.APP_URL || "").trim().replace(/\/+$/, "") ||
        `${requestProto}://${req.get("host")}`;

      const emailHtml = newlyAssigned
        ? buildMt5AccountAssignedEmail({
            eyebrow: "Verification Complete",
            heading: `Welcome Back to ${getSiteName()}`,
            fullName: clientUser.fullName,
            intro: "Your KYC verification has been re-approved. Below is your assigned MetaTrader 5 trading account (you may hold up to 3 total live accounts inside your portal).",
            highlightLabel: "Verification Status",
            highlightValue: "KYC Approved",
            highlightSubtext: newlyAssigned.serverName
              ? `Server: ${newlyAssigned.serverName}`
              : "",
            highlightTone: "success",
            clientUid: clientUser.clientUid || "Assigned",
            account: newlyAssigned,
            masterPassword: newlyAssigned.masterPassword,
            investorPassword: newlyAssigned.investorPassword,
            statusLabel: "Verified & Active",
            extraRows: [
              { label: "MT5 Accounts", value: "1 New Account Assigned" },
            ],
            ctaLabel: "Open Client Portal →",
            ctaUrl: newlyAssigned.loginNumber
              ? `/portal/accounts#item-${encodeURIComponent(newlyAssigned.loginNumber)}`
              : "/portal/accounts",
            baseUrl: appOrigin,
            note: "For security, store your passwords safely and update them after your first login.",
          })
        : buildInstitutionalEmail({
            eyebrow: "Verification Complete",
            heading: `Welcome Back to ${getSiteName()}`,
            greeting: `Hello ${clientUser.fullName},`,
            intro: "Your KYC verification has been re-approved and full trading portal access has been restored. Your existing assigned MT5 account(s) remain active.",
            highlightLabel: "Verification Status",
            highlightValue: "KYC Approved",
            highlightTone: "success",
            rows: [
              { label: "Client UID", value: clientUser.clientUid || "Assigned", mono: true },
              { label: "MT5 Accounts", value: `${existingAssignedCount} Existing Account(s) Active` },
              { label: "Status", value: "Verified & Active" },
            ],
            ctaLabel: "Open Client Portal →",
            ctaUrl: "/portal/accounts",
            baseUrl: appOrigin,
            note: "For security, store your passwords safely and update them after your first login.",
          });

      await sendEmail({
        to: clientUser.email,
        subject: newlyAssigned
          ? "KYC Approved — Your MT5 Trading Account Is Ready"
          : `KYC Re-Approved — Trading Portal Access Restored (${getSiteName()})`,
        html: emailHtml,
      });
    } catch (emailErr) {
      emailWarning = true;
      console.error("[KYC Re-Approve Email Failed]", emailErr.message);
    }

    const redirectParams = emailWarning
      ? "success=KYC+re-approved+successfully&emailWarning=1"
      : "success=KYC+re-approved+successfully";
    return res.redirect(`${safeBaseRedirect}?${redirectParams}`);
  } catch (error) {
    if (claimedAccounts.length > 0 && !error.status) {
      await rollbackClaimedAccounts(claimedAccounts.map((acc) => acc._id));
    }
    const rawReturnTo =
      typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
    const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
      ? rawReturnTo
      : "/admin/kyc-requests";
    if (error && error.status === 409) {
      return res.redirect(
        `${safeBaseRedirect}?error=${encodeURIComponent(error.message)}`
      );
    }
    return next(error);
  }
};

exports.postRevokeKyc = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    const rawReturnTo =
      typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
    const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
      ? rawReturnTo
      : "/admin/kyc-requests";

    if (!idCheck.valid) {
      return res.redirect(`${safeBaseRedirect}?error=Invalid+submission+ID`);
    }
    const id = idCheck.value;

    const reasonCheck = sanitizeStrictText(req.body?.rejectionReason, {
      min: 1,
      max: 500,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!reasonCheck.valid) {
      return res.redirect(
        `${safeBaseRedirect}?error=${encodeURIComponent(
          reasonCheck.reason || "A revocation reason is required."
        )}`
      );
    }
    const rejectionReason = reasonCheck.value;

    const updatedSubmission = await KycSubmission.findOneAndUpdate(
      { _id: id, status: "approved" },
      {
        $set: {
          status: "rejected",
          rejectionReason,
          additionalDocsRequested: false,
          requestedDocs: [],
          additionalDocsNote: "",
          autoReminderEnabled: false,
          lastReminderSentAt: null,
          rejectedDocs: [],
          docRejectionReason: "",
          rejectionAutoReminderEnabled: false,
          rejectionLastReminderSentAt: null,
          rejectionReminderCount: 0,
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!updatedSubmission) {
      return res.redirect(
        `${safeBaseRedirect}?error=Approved+KYC+submission+not+found`
      );
    }

    const clientUser = await User.findByIdAndUpdate(
      updatedSubmission.user,
      {
        $set: {
          kycStatus: "rejected",
          kycRejectionReason: rejectionReason,
        },
      },
      { new: true }
    ).select("fullName email clientUid");

    await Promise.all([
      createSafeNotification({
        user: updatedSubmission.user,
        title: "KYC Verification Revoked",
        message: `Your KYC verification was revoked: ${rejectionReason}. Please re-submit updated documents on the KYC page.`,
        type: "kyc",
        link: "/portal/kyc",
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "KYC_REVOKED",
        targetType: "KycSubmission",
        targetId: updatedSubmission._id,
        details: `Revoked previously approved KYC for ${clientUser?.clientUid || updatedSubmission.user}: ${rejectionReason}`,
      }),
      createSafeSecurityAlert({
        severity: "high",
        category: "kyc_revoked",
        title: `Approved KYC Revoked — ${clientUser?.clientUid || clientUser?.fullName || "Client"}`,
        summary: `Admin revoked previously approved KYC for ${clientUser?.fullName || "Client"} (${clientUser?.clientUid || "No UID"}). Reason: ${rejectionReason}`,
        user: updatedSubmission.user,
        referenceCode: String(updatedSubmission._id),
        clientIp: extractClientIp(req),
        actionUrl: `/admin/clients/${encodeURIComponent(String(updatedSubmission.user))}`,
      }),
    ]);

    if (clientUser?.email) {
      try {
        await sendEmail({
          to: clientUser.email,
          subject: `Important: KYC Verification Revoked — ${getSiteName()}`,
          html: buildInstitutionalEmail({
            eyebrow: "Compliance Notice",
            heading: "KYC Verification Revoked",
            greeting: `Hello ${clientUser.fullName},`,
            intro: "Our compliance team has revoked your previous KYC approval for the reason noted below. Please submit updated documents in your Client Portal.",
            highlightLabel: "Reason",
            highlightValue: rejectionReason,
            highlightTone: "danger",
            rows: [
              { label: "Client UID", value: clientUser.clientUid || "—", mono: true },
              { label: "KYC Status", value: "Rejected / Action Required" },
            ],
            ctaLabel: "Re-Submit KYC Documents →",
            ctaUrl: "/portal/kyc",
            note: "If you believe this was in error or need help with document guidelines, contact support.",
          }),
        });
      } catch (emailErr) {
        console.error(
          "[KYC Reject Email Error]",
          emailErr?.message || emailErr,
          emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
        );
      }
    }

    return res.redirect(
      `${safeBaseRedirect}?success=${encodeURIComponent(
        "KYC verification revoked and client notified."
      )}`
    );
  } catch (error) {
    return next(error);
  }
};

const ALLOWED_MT5_SYNC_MODES = Object.freeze([
  "set_exact",
  "add_profit",
  "forfeit_deduct",
]);

exports.postAdminSyncMt5Balance = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/mt5-pool";

  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  const renderSyncError = (syncFieldErrors, syncOldInput, accountId) => {
    const clientMatch = safeBaseRedirect.match(/^\/admin\/clients\/([a-f0-9]{24})$/i);
    if (clientMatch) {
      req.params.id = clientMatch[1];
      req._clientDetailOverride = {
        statusCode: 422,
        fieldErrors: {},
        oldInput: {},
        syncFieldErrors,
        syncOldInput,
        syncModalAccountId: accountId,
      };
      const { getAdminClientDetail } = require("./portalFinanceController");
      return getAdminClientDetail(req, res, next);
    }
    return renderMt5Pool(req, res, {
      statusCode: 422,
      syncFieldErrors,
      syncOldInput,
      syncModalAccountId: accountId,
    });
  };

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid MT5 account ID.");
    }

    const rawMode =
      typeof req.body?.actionMode === "string"
        ? req.body.actionMode.trim()
        : "";
    const actionMode = ALLOWED_MT5_SYNC_MODES.includes(rawMode) ? rawMode : "";
    const matchEquity =
      req.body?.matchEquity === "1" ||
      req.body?.matchEquity === "true" ||
      req.body?.matchEquity === "on";

    const balCheck = validateMoneyCents(req.body?.balance, {
      minCents: 0,
      maxCents: 1000000000,
    });
    const eqCheck =
      actionMode === "set_exact" && !matchEquity
        ? validateMoneyCents(req.body?.equity, {
            minCents: 0,
            maxCents: 1000000000,
          })
        : { valid: true, cents: 0, dollars: 0 };
    const reasonCheck = sanitizeStrictText(req.body?.reason, {
      min: 2,
      max: 200,
      allowNewlines: false,
      rejectMarkup: true,
    });

    const syncOldInput = {
      actionMode: ALLOWED_MT5_SYNC_MODES.includes(rawMode) ? rawMode : "set_exact",
      matchEquity: matchEquity ? "1" : "0",
      balance:
        typeof req.body?.balance === "string" || typeof req.body?.balance === "number"
          ? String(req.body.balance)
          : "",
      equity:
        typeof req.body?.equity === "string" || typeof req.body?.equity === "number"
          ? String(req.body.equity)
          : "",
      reason: typeof req.body?.reason === "string" ? req.body.reason : "",
    };

    const syncFieldErrors = {};
    if (!actionMode) {
      syncFieldErrors.actionMode = "Please select a valid adjustment mode.";
    }
    if (!balCheck.valid) {
      syncFieldErrors.balance =
        balCheck.reason || "Amount must be between $0.00 and $10,000,000.00.";
    } else if (actionMode === "forfeit_deduct" && balCheck.cents <= 0) {
      syncFieldErrors.balance = "Amount to forfeit must be greater than $0.00.";
    }
    if (!eqCheck.valid) {
      syncFieldErrors.equity =
        eqCheck.reason || "Equity is required and must be between $0.00 and $10,000,000.00.";
    }
    if (!reasonCheck.valid) {
      syncFieldErrors.reason =
        reasonCheck.reason || "Audit reason / sync note is required (2–200 characters).";
    }

    if (Object.keys(syncFieldErrors).length > 0) {
      return renderSyncError(syncFieldErrors, syncOldInput, idCheck.value);
    }

    const account = await Mt5Account.findById(idCheck.value);
    if (!account) {
      return redirectWith("error", "MT5 account not found.");
    }

    const currentBalanceCents = Math.round(Number(account.balance || 0) * 100);
    const currentEquityCents = Math.round(Number(account.equity || 0) * 100);
    const inputCents = balCheck.cents;
    const equityInputCents = eqCheck.cents;

    let nextBalanceCents = currentBalanceCents;
    let nextEquityCents = currentEquityCents;

    if (actionMode === "set_exact") {
      nextBalanceCents = inputCents;
      nextEquityCents = matchEquity ? inputCents : equityInputCents;
    } else if (actionMode === "add_profit") {
      nextBalanceCents = currentBalanceCents + inputCents;
      nextEquityCents = matchEquity
        ? nextBalanceCents
        : currentEquityCents + inputCents;
      if (nextBalanceCents > 1000000000 || nextEquityCents > 1000000000) {
        return renderSyncError(
          {
            balance:
              "Resulting balance/equity exceeds the maximum allowed limit ($10,000,000.00).",
          },
          syncOldInput,
          idCheck.value
        );
      }
    } else if (actionMode === "forfeit_deduct") {
      if (inputCents > currentBalanceCents) {
        return renderSyncError(
          {
            balance: `Cannot forfeit more than the account's current balance ($${(currentBalanceCents / 100).toFixed(2)})`,
          },
          syncOldInput,
          idCheck.value
        );
      }
      nextBalanceCents = currentBalanceCents - inputCents;
      nextEquityCents = matchEquity
        ? nextBalanceCents
        : Math.max(0, currentEquityCents - inputCents);
    }

    const prevBalance = currentBalanceCents / 100;
    const prevEquity = currentEquityCents / 100;
    const nextBalance = nextBalanceCents / 100;
    const nextEquity = nextEquityCents / 100;
    const deltaAmount = inputCents / 100;
    const syncReason = reasonCheck.value;

    account.balance = nextBalance;
    account.equity = nextEquity;
    account.balanceSyncedAt = new Date();
    await account.save();

    const auditAction =
      actionMode === "forfeit_deduct"
        ? "ADMIN_MT5_BALANCE_FORFEIT"
        : "ADMIN_MT5_BALANCE_SYNC";

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: auditAction,
        targetType: "Mt5Account",
        targetId: account._id,
        details: `loginNumber=${account.loginNumber}; actionMode=${actionMode}; beforeBalance=$${prevBalance.toFixed(2)} -> afterBalance=$${nextBalance.toFixed(2)}; beforeEquity=$${prevEquity.toFixed(2)} -> afterEquity=$${nextEquity.toFixed(2)}; reason=${syncReason}`,
      }),
    ];

    // Keep set_exact and add_profit 100% silent; notify client on forfeit_deduct
    if (actionMode === "forfeit_deduct" && account.assignedTo) {
      tasks.push(
        createSafeNotification({
          user: account.assignedTo,
          title: `Funds Deducted — MT5 ${account.loginNumber}`,
          message: `$${deltaAmount.toFixed(2)} was deducted from your MT5 account (${account.loginNumber}) as a compliance adjustment. Reason: ${syncReason}.`,
          type: "mt5",
          link: `/portal/accounts#item-${account.loginNumber}`,
        }),
        createSafeClientSecurityEvent({
          user: account.assignedTo,
          severity: "warning",
          title: "Account / Profile Updated",
          message: `A compliance balance adjustment of -$${deltaAmount.toFixed(2)} was applied to MT5 login ${account.loginNumber}. Reason: ${syncReason}.`,
          learningTip:
            "Compliance adjustments are audited and recorded in your account history. If you have questions about this balance change, contact our Support Desk directly.",
          ipAddress: extractClientIp(req),
        })
      );
    }

    await Promise.all(tasks);

    const successMsg =
      actionMode === "forfeit_deduct"
        ? `Forfeited $${deltaAmount.toFixed(2)} from MT5 ${account.loginNumber}: Balance $${nextBalance.toFixed(2)}, Equity $${nextEquity.toFixed(2)}. Client notified.`
        : actionMode === "add_profit"
          ? `Added $${deltaAmount.toFixed(2)} profit silently to MT5 ${account.loginNumber}: Balance $${nextBalance.toFixed(2)}, Equity $${nextEquity.toFixed(2)}.`
          : `MT5 ${account.loginNumber} synced silently: Balance $${nextBalance.toFixed(2)}, Equity $${nextEquity.toFixed(2)}.`;

    return redirectWith("success", successMsg);
  } catch (error) {
    return next(error);
  }
};

exports.postAdminAssignMt5Account = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/mt5-pool";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid MT5 account ID.");
    }
    const userCheck = validateObjectIdStrict(req.body?.userId);
    if (!userCheck.valid) {
      return redirectWith("error", "Please select a valid approved client.");
    }

    const [targetUser, existingAccount] = await Promise.all([
      User.findOne({
        _id: userCheck.value,
        role: "user",
        kycStatus: "approved",
        status: { $ne: "suspended" },
      })
        .select("fullName email clientUid tradingPreferences")
        .lean(),
      Mt5Account.findById(idCheck.value)
        .select("_id loginNumber serverName accountType leverage currency status")
        .lean(),
    ]);

    if (!targetUser) {
      return redirectWith(
        "error",
        "Selected client must be an active, KYC-approved trader."
      );
    }
    if (!existingAccount || existingAccount.status !== "available") {
      return redirectWith(
        "error",
        "Selected MT5 account is not available for assignment."
      );
    }

    const currentAssignedCount = await Mt5Account.countDocuments({
      assignedTo: targetUser._id,
      status: "assigned",
    });
    if (currentAssignedCount >= MAX_ACCOUNTS_PER_USER || currentAssignedCount >= 3) {
      return redirectWith(
        "error",
        `Cannot assign: ${targetUser.fullName} already holds the maximum of ${Math.min(3, MAX_ACCOUNTS_PER_USER)} active MT5 accounts (3/3 Limit Reached).`
      );
    }

    const adminName = String(req.user?.fullName || "Admin").trim().slice(0, 120);
    const setPayload = {
      status: "assigned",
      assignedTo: targetUser._id,
      assignedAt: new Date(),
      assignedSource: "admin_manual",
      assignedByAdminName: adminName,
    };
    const prefs = targetUser.tradingPreferences || {};
    if (
      !String(existingAccount.accountType || "").trim() &&
      typeof prefs.accountType === "string" &&
      prefs.accountType.trim()
    ) {
      setPayload.accountType = prefs.accountType.trim();
    }
    if (
      !String(existingAccount.leverage || "").trim() &&
      typeof prefs.leverage === "string" &&
      prefs.leverage.trim()
    ) {
      setPayload.leverage = prefs.leverage.trim();
    }

    const assigned = await Mt5Account.findOneAndUpdate(
      { _id: idCheck.value, status: "available" },
      { $set: setPayload },
      { new: true }
    );

    if (!assigned) {
      return redirectWith(
        "error",
        "This MT5 account was already assigned or disabled. Please refresh."
      );
    }

    // Deterministic cap guard against concurrent manual assignments
    const assignedIds = await Mt5Account.find({
      assignedTo: targetUser._id,
      status: "assigned",
    })
      .sort({ assignedAt: 1, createdAt: 1, _id: 1 })
      .select("_id")
      .lean();
    const assignedRank = assignedIds.findIndex(
      (doc) => String(doc._id) === String(assigned._id)
    );
    if (assignedRank === -1 || assignedRank >= MAX_ACCOUNTS_PER_USER) {
      await rollbackClaimedAccounts([assigned._id]);
      return redirectWith(
        "error",
        `Cannot assign: ${targetUser.fullName} already holds the maximum of ${MAX_ACCOUNTS_PER_USER} active MT5 accounts.`
      );
    }

    await Promise.all([
      createSafeNotification({
        user: targetUser._id,
        title: `New MT5 Account Assigned — ${assigned.loginNumber}`,
        message: `MT5 trading account ${assigned.loginNumber} (${assigned.serverName}) has been assigned to your profile and is ready in your portal.`,
        type: "mt5",
        link: `/portal/accounts#item-${assigned.loginNumber}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_MT5_MANUAL_ASSIGN",
        targetType: "Mt5Account",
        targetId: assigned._id,
        details: `Manually assigned MT5 ${assigned.loginNumber} to client ${targetUser.fullName} (${targetUser.clientUid || targetUser.email}).`,
      }),
    ]);

    let emailWarning = false;
    try {
      const secrets = await revealAdminAccountPasswords(assigned._id);
      if (targetUser.email && secrets) {
        const forwardedProto = String(req.headers?.["x-forwarded-proto"] || "")
          .split(",")[0]
          .trim();
        const requestProto =
          forwardedProto === "https" || forwardedProto === "http"
            ? forwardedProto
            : req.protocol || "https";
        const appOrigin =
          String(process.env.APP_URL || "").trim().replace(/\/+$/, "") ||
          `${requestProto}://${req.get("host")}`;

        await sendEmail({
          to: targetUser.email,
          subject: `New MT5 Trading Account Assigned — Login ${assigned.loginNumber} (${getSiteName()})`,
          html: buildMt5AccountAssignedEmail({
            eyebrow: "MT5 Account Assigned",
            heading: "Your New MT5 Account Is Ready",
            fullName: targetUser.fullName,
            intro: "Our team has assigned a live MetaTrader 5 trading account to your profile. Your credentials are included below and securely accessible inside your portal.",
            highlightLabel: "MT5 Login",
            highlightValue: String(assigned.loginNumber || "—"),
            highlightSubtext: `Server: ${assigned.serverName || "—"}`,
            highlightTone: "success",
            clientUid: targetUser.clientUid || "Assigned",
            account: assigned,
            masterPassword: secrets.masterPassword || "",
            investorPassword: secrets.investorPassword || "",
            statusLabel: "Assigned & Ready",
            ctaLabel: "Open MT5 Accounts →",
            ctaUrl: `/portal/accounts#item-${encodeURIComponent(assigned.loginNumber)}`,
            baseUrl: appOrigin,
            note: "For security, store your passwords safely and update them after your first login.",
          }),
        });
      }
    } catch (emailErr) {
      emailWarning = true;
      console.error("[MT5 Manual Assign Email Failed]", emailErr.message);
    }

    const suffix = emailWarning ? " (Email delivery warning — client can view credentials in portal.)" : "";
    return redirectWith(
      "success",
      `MT5 account ${assigned.loginNumber} assigned to ${targetUser.fullName}.${suffix}`
    );
  } catch (error) {
    return next(error);
  }
};

exports.postAdminUnassignMt5Account = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/mt5-pool";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid MT5 account ID.");
    }

    const account = await Mt5Account.findById(idCheck.value)
      .select("_id loginNumber status assignedTo balance reservedBalance")
      .lean();
    if (!account) {
      return redirectWith("error", "MT5 account not found.");
    }
    if (account.status !== "assigned") {
      return redirectWith(
        "error",
        "Only currently assigned MT5 accounts can be unassigned."
      );
    }

    const safetyErrorMsg = `Cannot unassign MT5 account ${account.loginNumber}: balance and reserved funds must be $0.00 with zero pending transactions first.`;
    if (
      Number(account.balance || 0) !== 0 ||
      Number(account.reservedBalance || 0) !== 0
    ) {
      return redirectWith("error", safetyErrorMsg);
    }

    const [pendingDeposits, pendingWithdrawals, pendingTransfers] =
      await Promise.all([
        Deposit.countDocuments({
          targetMt5Login: account.loginNumber,
          status: "pending",
        }),
        Withdrawal.countDocuments({
          sourceMt5Login: account.loginNumber,
          status: "pending",
        }),
        InternalTransfer.countDocuments({
          $or: [
            { fromMt5Login: account.loginNumber },
            { toMt5Login: account.loginNumber },
          ],
          status: "pending",
        }),
      ]);

    if (
      pendingDeposits > 0 ||
      pendingWithdrawals > 0 ||
      pendingTransfers > 0
    ) {
      return redirectWith("error", safetyErrorMsg);
    }

    const previousOwnerId = account.assignedTo || null;
    const resetAccount = await Mt5Account.findOneAndUpdate(
      {
        _id: account._id,
        status: "assigned",
        balance: { $in: [0, null] },
        reservedBalance: { $in: [0, null] },
      },
      {
        $set: {
          status: "available",
          assignedTo: null,
          assignedAt: null,
          assignedSource: "",
          assignedByAdminName: "",
          masterSyncPending: false,
          investorSyncPending: false,
          passwordResetRequested: false,
        },
      },
      { new: true }
    );

    if (!resetAccount) {
      return redirectWith("error", safetyErrorMsg);
    }

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_MT5_UNASSIGNED",
        targetType: "Mt5Account",
        targetId: resetAccount._id,
        details: `Unassigned MT5 ${resetAccount.loginNumber} from user ${previousOwnerId || "unknown"} and returned to available pool.`,
      }),
    ];

    if (previousOwnerId) {
      tasks.push(
        createSafeNotification({
          user: previousOwnerId,
          title: `MT5 Account Removed — ${resetAccount.loginNumber}`,
          message: `MT5 trading account ${resetAccount.loginNumber} has been removed from your profile by administration.`,
          type: "mt5",
          link: "/portal/accounts",
        })
      );
    }

    await Promise.all(tasks);

    return redirectWith(
      "success",
      `MT5 account ${resetAccount.loginNumber} unassigned and returned to the available pool.`
    );
  } catch (error) {
    return next(error);
  }
};

exports.postAdminUpdateMt5Leverage = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/mt5-pool";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid MT5 account ID.");
    }

    const leverage =
      typeof req.body?.leverage === "string" ? req.body.leverage.trim() : "";
    if (!ALLOWED_LEVERAGES.includes(leverage)) {
      return redirectWith(
        "error",
        "Please select a valid leverage (1:50, 1:100, 1:200, 1:500, 1:1000, or 1:2000)."
      );
    }

    const account = await Mt5Account.findById(idCheck.value);
    if (!account) {
      return redirectWith("error", "MT5 account not found.");
    }

    const beforeLeverage = String(account.leverage || "1:100");
    if (beforeLeverage === leverage) {
      return redirectWith("success", "MT5 leverage updated");
    }

    account.leverage = leverage;
    await account.save();

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_MT5_LEVERAGE_UPDATED",
        targetType: "Mt5Account",
        targetId: account._id,
        details: `loginNumber=${account.loginNumber}; beforeLeverage=${beforeLeverage} -> afterLeverage=${leverage}`,
      }),
    ];

    if (account.assignedTo) {
      tasks.push(
        createSafeNotification({
          user: account.assignedTo,
          title: `MT5 Leverage Updated — ${account.loginNumber}`,
          message: `The leverage on your MT5 trading account ${account.loginNumber} has been updated from ${beforeLeverage} to ${leverage}.`,
          type: "mt5",
          link: `/portal/accounts#item-${encodeURIComponent(account.loginNumber)}`,
        })
      );
    }

    await Promise.all(tasks);

    return res.redirect(`${safeBaseRedirect}?success=MT5+leverage+updated`);
  } catch (error) {
    return next(error);
  }
};

exports.postRequestAdditionalKycDocs = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid KYC submission ID.");
    }

    const submission = await KycSubmission.findById(idCheck.value).populate(
      "user",
      "fullName email clientUid"
    );
    if (!submission) {
      return redirectWith("error", "KYC submission not found.");
    }

    const missingSelfie = !submission.selfieImageFile;
    const missingAddress = !submission.addressProofFile;
    if (!missingSelfie && !missingAddress) {
      return redirectWith(
        "error",
        "Both Selfie Holding ID and Proof of Address are already on file."
      );
    }

    const ALLOWED_OPTIONAL_DOCS = ["selfie", "address"];
    const DOC_LABELS = {
      selfie: "Selfie Holding ID",
      address: "Proof of Address",
    };

    const rawDocs = Array.isArray(req.body?.docs)
      ? req.body.docs
      : typeof req.body?.docs === "string"
        ? [req.body.docs]
        : [];
    const selectedDocs = [
      ...new Set(
        rawDocs
          .map((item) => String(item || "").trim().toLowerCase())
          .filter((item) => ALLOWED_OPTIONAL_DOCS.includes(item))
      ),
    ];

    if (selectedDocs.length === 0) {
      return redirectWith(
        "error",
        "Please select at least one document to request (Selfie and/or Address Proof)."
      );
    }

    const requestedDocs = selectedDocs.filter((docKey) =>
      docKey === "selfie" ? missingSelfie : missingAddress
    );
    if (requestedDocs.length === 0) {
      return redirectWith(
        "error",
        "The selected document(s) are already uploaded on this KYC submission."
      );
    }

    const existingRequestedDocs =
      submission.additionalDocsRequested && Array.isArray(submission.requestedDocs)
        ? submission.requestedDocs.filter(
            (docKey) =>
              ALLOWED_OPTIONAL_DOCS.includes(docKey) &&
              (docKey === "selfie" ? missingSelfie : missingAddress)
          )
        : [];
    const mergedRequestedDocs = ALLOWED_OPTIONAL_DOCS.filter(
      (docKey) =>
        (existingRequestedDocs.includes(docKey) || requestedDocs.includes(docKey)) &&
        (docKey === "selfie" ? missingSelfie : missingAddress)
    );
    const mergedLabels = mergedRequestedDocs.map((k) => DOC_LABELS[k]);
    const mergedSummary = mergedLabels.join(" and ");

    const requestedLabels = requestedDocs.map((k) => DOC_LABELS[k]);
    const missingSummary = requestedLabels.join(" and ");

    submission.additionalDocsRequested = true;
    submission.requestedDocs = mergedRequestedDocs;
    submission.additionalDocsNote = `Compliance requested ${mergedSummary}.`;
    submission.lastReminderSentAt = new Date();
    submission.reminderCount = Number(submission.reminderCount || 0) + 1;
    if (String(req.body?.autoReminder || "") === "1") {
      submission.autoReminderEnabled = true;
    }
    await submission.save();

    const targetUser = submission.user || null;
    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_KYC_ADDITIONAL_DOCS_REQUESTED",
        targetType: "KycSubmission",
        targetId: submission._id,
        details: `Requested missing optional KYC document(s): ${missingSummary} for user ${targetUser?._id || "unknown"}.`,
      }),
    ];

    if (targetUser && targetUser._id) {
      tasks.push(
        createSafeNotification({
          user: targetUser._id,
          title: "Additional KYC Documents Requested",
          message: `Compliance has requested your ${missingSummary}. Please upload the requested document(s) on your KYC page.`,
          type: "kyc",
          link: "/portal/kyc",
        }),
        createSafeClientSecurityEvent({
          user: targetUser._id,
          severity: "warning",
          title: "Please complete your KYC verification",
          message: `Our compliance team requested the following document(s): ${missingSummary}.`,
          learningTip: "Submit only the requested document(s) inside /portal/kyc.",
          ipAddress: extractClientIp(req),
        })
      );
    }

    await Promise.all(tasks);

    let emailWarning = false;
    if (targetUser && targetUser.email) {
      try {
        await sendEmail({
          to: targetUser.email,
          subject: "Additional KYC Documents Requested — Action Needed",
          html: buildInstitutionalEmail({
            eyebrow: "Compliance Verification",
            heading: "Additional KYC Documents Requested",
            greeting: `Hello ${targetUser.fullName || "Client"},`,
            intro: `Our compliance team reviewed your KYC file and needs the following additional verification document(s): ${missingSummary}.`,
            rows: [
              { label: "Client UID", value: targetUser.clientUid || "—", mono: true },
              { label: "Requested Document(s)", value: missingSummary },
              { label: "Current KYC Status", value: String(submission.status || "pending").toUpperCase() },
            ],
            ctaLabel: "Upload Requested Documents →",
            ctaUrl: "/portal/kyc",
            note: "Your existing ID Front/Back and current verification status will remain unchanged when you upload the requested document(s).",
          }),
        });
      } catch (emailErr) {
        emailWarning = true;
        console.error(
          "[KYC Request Docs Email Error]",
          emailErr?.message || emailErr,
          emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
        );
      }
    }

    const msg = emailWarning
      ? `Requested: ${missingSummary} (in-app alert sent; email could not be delivered via Brevo).`
      : `Requested: ${missingSummary}`;
    return res.redirect(`${safeBaseRedirect}?success=${encodeURIComponent(msg)}`);
  } catch (error) {
    return next(error);
  }
};

exports.postSendKycDocReminder = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid KYC submission ID.");
    }

    const submission = await KycSubmission.findById(idCheck.value).populate(
      "user",
      "fullName email clientUid"
    );
    if (!submission) {
      return redirectWith("error", "KYC submission not found.");
    }
    const isFullRejected =
      submission.status === "rejected" &&
      !(Array.isArray(submission.rejectedDocs) && submission.rejectedDocs.length > 0);
    if (isFullRejected || !submission.additionalDocsRequested) {
      return redirectWith(
        "error",
        "No active optional document request exists on this KYC submission."
      );
    }

    const ALLOWED_OPTIONAL_DOCS = ["selfie", "address"];
    const DOC_LABELS = {
      selfie: "Selfie Holding ID",
      address: "Proof of Address",
    };

    const missingSelfie = !submission.selfieImageFile;
    const missingAddress = !submission.addressProofFile;
    const activeRequested = (Array.isArray(submission.requestedDocs)
      ? submission.requestedDocs
      : []
    ).filter(
      (docKey) =>
        ALLOWED_OPTIONAL_DOCS.includes(docKey) &&
        (docKey === "selfie" ? missingSelfie : missingAddress)
    );

    if (activeRequested.length === 0) {
      submission.additionalDocsRequested = false;
      submission.requestedDocs = [];
      submission.additionalDocsNote = "";
      submission.autoReminderEnabled = false;
      await submission.save();
      return redirectWith("error", "All requested documents have already been uploaded.");
    }

    const rawDocs = Array.isArray(req.body?.docs)
      ? req.body.docs
      : typeof req.body?.docs === "string"
        ? [req.body.docs]
        : [];
    const selectedDocs = [
      ...new Set(
        rawDocs
          .map((item) => String(item || "").trim().toLowerCase())
          .filter((item) => activeRequested.includes(item))
      ),
    ];

    if (selectedDocs.length === 0) {
      return redirectWith(
        "error",
        "Please select which requested document(s) to remind the client about."
      );
    }

    const reminderSummary = selectedDocs.map((k) => DOC_LABELS[k]).join(" and ");
    const targetUser = submission.user || null;

    submission.lastReminderSentAt = new Date();
    submission.reminderCount = Number(submission.reminderCount || 0) + 1;
    await submission.save();

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_KYC_DOC_REMINDER_SENT",
        targetType: "KycSubmission",
        targetId: submission._id,
        details: `Sent manual KYC reminder #${submission.reminderCount} for ${reminderSummary} to user ${targetUser?._id || "unknown"}.`,
      }),
    ];

    if (targetUser && targetUser._id) {
      tasks.push(
        createSafeNotification({
          user: targetUser._id,
          title: "KYC Verification Reminder",
          message: `Reminder: Compliance is still awaiting your ${reminderSummary}. Please upload the requested document(s) on your KYC page.`,
          type: "kyc",
          link: "/portal/kyc",
        }),
        createSafeClientSecurityEvent({
          user: targetUser._id,
          severity: "warning",
          title: "Please complete your KYC verification",
          message: `Compliance sent a reminder for your missing document(s): ${reminderSummary}.`,
          learningTip: "Upload the requested document(s) inside /portal/kyc.",
          ipAddress: extractClientIp(req),
        })
      );
    }

    await Promise.all(tasks);

    let emailWarning = false;
    if (targetUser && targetUser.email) {
      try {
        await sendEmail({
          to: targetUser.email,
          subject: "Reminder: Please Complete Your KYC Verification",
          html: buildInstitutionalEmail({
            eyebrow: "Compliance Reminder",
            heading: "Please Complete Your KYC Verification",
            greeting: `Hello ${targetUser.fullName || "Client"},`,
            intro: `This is a friendly reminder from our compliance team that we still need the following document(s): ${reminderSummary}.`,
            rows: [
              { label: "Client UID", value: targetUser.clientUid || "—", mono: true },
              { label: "Pending Document(s)", value: reminderSummary },
              { label: "Current KYC Status", value: String(submission.status || "pending").toUpperCase() },
            ],
            ctaLabel: "Upload Requested Documents →",
            ctaUrl: "/portal/kyc",
            note: "Your existing ID Front/Back and current verification status remain unchanged until upload is complete.",
          }),
        });
      } catch (emailErr) {
        emailWarning = true;
        console.error(
          "[KYC Reminder Email Error]",
          emailErr?.message || emailErr,
          emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
        );
      }
    }

    const msg = emailWarning
      ? `Reminder sent in-app for ${reminderSummary} (email could not be delivered via Brevo).`
      : `Reminder sent for ${reminderSummary}.`;
    return redirectWith("success", msg);
  } catch (error) {
    return next(error);
  }
};

exports.postToggleKycAutoReminder = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid KYC submission ID.");
    }

    const submission = await KycSubmission.findById(idCheck.value);
    if (!submission) {
      return redirectWith("error", "KYC submission not found.");
    }

    const nextEnabled = !Boolean(submission.autoReminderEnabled);
    const isFullRejected =
      submission.status === "rejected" &&
      !(Array.isArray(submission.rejectedDocs) && submission.rejectedDocs.length > 0);
    if (nextEnabled) {
      if (isFullRejected || !submission.additionalDocsRequested) {
        return redirectWith(
          "error",
          "Auto-remind can only be enabled when optional documents are actively requested."
        );
      }
      if (Number(submission.reminderCount || 0) >= 4) {
        return redirectWith(
          "error",
          "Maximum of 3 automated reminders already reached for this request. Use Send Reminder manually."
        );
      }
      if (!submission.lastReminderSentAt) {
        submission.lastReminderSentAt = new Date();
      }
    }

    submission.autoReminderEnabled = nextEnabled;
    await submission.save();

    await createSafeAuditLog({
      actor: req.user._id,
      action: nextEnabled
        ? "ADMIN_KYC_AUTO_REMINDER_ENABLED"
        : "ADMIN_KYC_AUTO_REMINDER_DISABLED",
      targetType: "KycSubmission",
      targetId: submission._id,
      details: `${nextEnabled ? "Enabled" : "Disabled"} 12-hour auto-reminder for KYC submission ${submission._id}.`,
    });

    return redirectWith(
      "success",
      nextEnabled
        ? "Auto-Remind every 12h (max 3x) enabled."
        : "Auto-Remind disabled."
    );
  } catch (error) {
    return next(error);
  }
};

exports.postSendKycRejectionReminder = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid KYC submission ID.");
    }

    const submission = await KycSubmission.findById(idCheck.value).populate(
      "user",
      "fullName email clientUid"
    );
    if (!submission) {
      return redirectWith("error", "KYC submission not found.");
    }

    const REJ_DOC_LABELS = {
      front: "ID Front",
      back: "ID Back",
      selfie: "Selfie Holding ID",
      address: "Proof of Address",
    };
    const rejDocs = (Array.isArray(submission.rejectedDocs)
      ? submission.rejectedDocs
      : []
    ).filter((k) => Boolean(REJ_DOC_LABELS[k]));

    if (submission.status !== "rejected" || rejDocs.length === 0) {
      return redirectWith(
        "error",
        "No rejected documents are pending re-upload on this KYC submission."
      );
    }

    const rejectedSummary = rejDocs.map((k) => REJ_DOC_LABELS[k]).join(", ");
    const reason = String(
      submission.docRejectionReason || submission.rejectionReason || "Please upload a clearer document."
    ).trim();
    const targetUser = submission.user || null;

    submission.rejectionLastReminderSentAt = new Date();
    submission.rejectionReminderCount =
      Number(submission.rejectionReminderCount || 0) + 1;
    await submission.save();

    const tasks = [
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_KYC_REJECTION_REMINDER_SENT",
        targetType: "KycSubmission",
        targetId: submission._id,
        details: `Sent re-upload reminder #${submission.rejectionReminderCount} for rejected doc(s): ${rejectedSummary}. Reason: ${reason}`,
      }),
    ];

    if (targetUser && targetUser._id) {
      tasks.push(
        createSafeNotification({
          user: targetUser._id,
          title: "KYC Re-Upload Reminder",
          message: `Reminder: Please re-upload ${rejectedSummary}. Reason: ${reason}`,
          type: "kyc",
          link: "/portal/kyc",
        }),
        createSafeClientSecurityEvent({
          user: targetUser._id,
          severity: "warning",
          title: "Reminder: Re-upload rejected KYC document(s)",
          message: `Compliance sent a reminder for: ${rejectedSummary}. Reason: ${reason}`,
          learningTip: "Your other valid documents stay on file — only re-upload the rejected file(s) in /portal/kyc.",
          ipAddress: extractClientIp(req),
        })
      );
    }

    await Promise.all(tasks);

    let emailWarning = false;
    if (targetUser && targetUser.email) {
      try {
        await sendEmail({
          to: targetUser.email,
          subject: `Reminder: Re-Upload Rejected KYC Document(s) — ${getSiteName() || "Client Portal"}`,
          html: buildInstitutionalEmail({
            eyebrow: "Compliance Reminder",
            heading: "Action Required: Re-Upload Rejected Document(s)",
            greeting: `Hello ${targetUser.fullName || "Client"},`,
            intro: `This is a reminder from our compliance team that we still need replacement file(s) for: ${rejectedSummary}.`,
            highlightLabel: "Reason",
            highlightValue: reason,
            highlightTone: "danger",
            rows: [
              { label: "Client UID", value: targetUser.clientUid || "—", mono: true },
              { label: "Rejected Document(s)", value: rejectedSummary },
              { label: "Other Valid Docs", value: "Kept on file — no re-upload needed" },
            ],
            ctaLabel: "Re-Upload Rejected Document(s) →",
            ctaUrl: "/portal/kyc",
            note: "Upload only the rejected file(s) listed above to resume your KYC review.",
          }),
        });
      } catch (emailErr) {
        emailWarning = true;
        console.error(
          "[KYC Rejection Reminder Email Error]",
          emailErr?.message || emailErr,
          emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
        );
      }
    }

    const msg = emailWarning
      ? `Re-upload reminder sent in-app for ${rejectedSummary} (email could not be delivered via Brevo).`
      : `Re-upload reminder sent for ${rejectedSummary}.`;
    return redirectWith("success", msg);
  } catch (error) {
    return next(error);
  }
};

exports.postToggleKycRejectionAutoReminder = async (req, res, next) => {
  const rawReturnTo =
    typeof req.body?.returnTo === "string" ? req.body.returnTo.trim() : "";
  const safeBaseRedirect = /^\/admin\/clients\/[a-f0-9]{24}$/i.test(rawReturnTo)
    ? rawReturnTo
    : "/admin/kyc-requests";
  const redirectWith = (key, msg) =>
    res.redirect(`${safeBaseRedirect}?${key}=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return redirectWith("error", "Invalid KYC submission ID.");
    }

    const submission = await KycSubmission.findById(idCheck.value);
    if (!submission) {
      return redirectWith("error", "KYC submission not found.");
    }

    const nextEnabled = !Boolean(submission.rejectionAutoReminderEnabled);
    if (nextEnabled) {
      const hasRejectedDocs =
        submission.status === "rejected" &&
        Array.isArray(submission.rejectedDocs) &&
        submission.rejectedDocs.length > 0;
      if (!hasRejectedDocs) {
        return redirectWith(
          "error",
          "Auto-remind can only be enabled when specific documents are rejected and awaiting re-upload."
        );
      }
      if (Number(submission.rejectionReminderCount || 0) >= 4) {
        return redirectWith(
          "error",
          "Maximum of 3 automated reminders already reached. Use Send Re-Upload Reminder manually."
        );
      }
      if (!submission.rejectionLastReminderSentAt) {
        submission.rejectionLastReminderSentAt = new Date();
      }
    }

    submission.rejectionAutoReminderEnabled = nextEnabled;
    await submission.save();

    await createSafeAuditLog({
      actor: req.user._id,
      action: "ADMIN_KYC_REJECTION_AUTO_REMINDER_TOGGLED",
      targetType: "KycSubmission",
      targetId: submission._id,
      details: `${nextEnabled ? "Enabled" : "Disabled"} 12-hour rejection auto-reminder for KYC submission ${submission._id}.`,
    });

    return redirectWith(
      "success",
      nextEnabled
        ? "Rejected-doc Auto-Remind every 12h (max 3x) enabled."
        : "Rejected-doc Auto-Remind disabled."
    );
  } catch (error) {
    return next(error);
  }
};

exports.postAdditionalKycDocs = async (req, res, next) => {
  const uploadedFiles = [];

  try {
    const submission = await KycSubmission.findOne({
      user: req.user._id,
      additionalDocsRequested: true,
    }).sort({ createdAt: -1 });

    if (!submission) {
      return res.redirect(
        `/portal/kyc?error=${encodeURIComponent(
          "No additional KYC documents are currently requested for your account."
        )}`
      );
    }

    const DOC_LABELS = {
      selfie: "Selfie Holding ID",
      address: "Proof of Address",
    };
    const storedRequested = Array.isArray(submission.requestedDocs)
      ? submission.requestedDocs.filter((d) => d === "selfie" || d === "address")
      : [];
    const activeRequestedDocs =
      storedRequested.length > 0
        ? storedRequested
        : [
            ...(!submission.selfieImageFile ? ["selfie"] : []),
            ...(!submission.addressProofFile ? ["address"] : []),
          ];

    const files = req.files || {};
    const selfieFile = activeRequestedDocs.includes("selfie")
      ? files.selfieImage?.[0]
      : null;
    const addressFile = activeRequestedDocs.includes("address")
      ? files.addressProof?.[0]
      : null;

    if (!selfieFile && !addressFile) {
      const neededText =
        activeRequestedDocs.map((k) => DOC_LABELS[k]).join(" and ") ||
        "the requested document(s)";
      return res.redirect(
        `/portal/kyc?error=${encodeURIComponent(
          `Please attach your ${neededText} file before uploading.`
        )}`
      );
    }

    const uploadedLabels = [];
    if (selfieFile) {
      const selfieKey = await uploadToBunnyStorage(selfieFile);
      uploadedFiles.push(selfieKey);
      submission.selfieImageFile = selfieKey;
      uploadedLabels.push("Selfie Holding ID");
    }

    if (addressFile) {
      const addressKey = await uploadToBunnyStorage(addressFile);
      uploadedFiles.push(addressKey);
      submission.addressProofFile = addressKey;
      uploadedLabels.push("Proof of Address");
    }

    const remainingRequested = activeRequestedDocs.filter((docKey) =>
      docKey === "selfie" ? !submission.selfieImageFile : !submission.addressProofFile
    );

    if (remainingRequested.length === 0) {
      submission.additionalDocsRequested = false;
      submission.requestedDocs = [];
      submission.additionalDocsNote = "";
      submission.autoReminderEnabled = false;
    } else {
      submission.additionalDocsRequested = true;
      submission.requestedDocs = remainingRequested;
      submission.additionalDocsNote = `Compliance requested ${remainingRequested
        .map((k) => DOC_LABELS[k])
        .join(" and ")}.`;
    }

    await submission.save();

    const user = await User.findById(req.user._id)
      .select("fullName clientUid email")
      .lean();
    const clientLabel = user?.clientUid || user?.fullName || user?.email || "Client";

    await Promise.all([
      createSafeAuditLog({
        actor: req.user._id,
        action: "KYC_ADDITIONAL_DOCS_SUBMITTED",
        targetType: "KycSubmission",
        targetId: submission._id,
        details: `Uploaded requested additional KYC document(s): ${uploadedLabels.join(", ")}.`,
      }),
      notifyAdmins({
        title: "Additional KYC Docs Uploaded",
        message: `${clientLabel} uploaded requested document(s): ${uploadedLabels.join(", ")}.`,
        type: "kyc",
        link: `/admin/kyc-requests#item-${submission._id}`,
      }),
    ]);

    return res.redirect("/portal/kyc?additionalSubmitted=1");
  } catch (error) {
    if (uploadedFiles.length > 0) {
      await Promise.all(uploadedFiles.map((f) => deleteFromBunnyStorage(f)));
    }
    return next(error);
  }
};

