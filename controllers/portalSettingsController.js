const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/user");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const ProfileChangeRequest = require("../models/ProfileChangeRequest");
const ClientSecurityEvent = require("../models/ClientSecurityEvent");
const AppSetting = require("../models/AppSetting");
const countries = require("../helpers/countries");
const { normalizeEmail } = require("../helpers/emailNormalizer");
const {
  getSiteName,
  buildInstitutionalEmail,
  sendEmail,
} = require("../services/emailServices");
const { encryptPassword } = require("../utils/mt5Crypto");
const {
  ALLOWED_PROVIDERS,
  validateCustomMarketBaseUrl,
  invalidateMarketCache,
} = require("../services/marketApiService");
const {
  sanitizeStrictText,
  cleanOptionalText,
  validateEmailStrict,
  validatePersonName,
  validatePhoneStrict,
  validateCountryStrict,
  validateOtpStrict,
} = require("../utils/inputSanitizer");

const ALLOWED_LEVERAGES = ["1:50", "1:100", "1:200", "1:500", "1:1000", "1:2000"];
const ALLOWED_ACCOUNT_TYPES = ["Standard", "Pro", "ECN", "Raw Spread", "Cent", "Islamic"];
const ALLOWED_CURRENCIES = ["USD", "EUR", "GBP"];
const CHANGE_REQ_ACCOUNT_TYPES = ["Standard", "Pro", "ECN", "Raw Spread"];
const CHANGE_REQ_LEVERAGES = ["1:50", "1:100", "1:200", "1:500", "1:1000"];
const CHANGE_REQ_CURRENCIES = ["USD", "EUR", "GBP"];
const ALLOWED_COUNTRY_NAMES = new Set(countries.map((c) => c.name));

const EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
const EMAIL_OTP_COOLDOWN_MS = 60 * 1000;
const EMAIL_OTP_MAX_ATTEMPTS = 5;
const PASSWORD_POLICY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;

const CHANGE_REQUEST_FIELDS = Object.freeze({
  fullName: "Full Name",
  phone: "Phone Number",
  country: "Country",
  email: "Email Address",
  tradingPreferences: "Trading Preferences",
});

function sanitizePlainText(raw, maxLen = 300) {
  return cleanOptionalText(raw, maxLen, false);
}

function sanitizeNotifLink(link) {
  const raw = typeof link === "string" ? link.trim() : "";
  if (!raw || !/^\/(?!\/)/.test(raw)) return "";
  return raw.slice(0, 240);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getContext(req) {
  const isAdminRoute = req.path.startsWith("/admin");
  const isAdmin = isAdminRoute && req.user?.role === "admin";
  return {
    isAdmin,
    portalRole: isAdmin ? "admin" : "user",
    settingsPath: isAdmin ? "/admin/settings" : "/portal/settings",
    viewName: isAdmin ? "admin/settings" : "client/settings",
    currentPage: isAdmin ? "admin-settings" : "portal-settings",
  };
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

function getActivePendingEmailChange(req) {
  const pending = req.session?.emailChangeOtp;
  if (!pending) return null;
  if (pending.userId !== String(req.user._id)) return null;
  if (!pending.expiresAt || Number(pending.expiresAt) <= Date.now()) {
    delete req.session.emailChangeOtp;
    return null;
  }
  return pending;
}

async function renderSettings(req, res, options = {}) {
  const ctx = getContext(req);
  const user = await User.findById(req.user._id)
    .select(
      "+password fullName email phone country emailVerified status authProvider role clientUid kycStatus kycRejectionReason tradingPreferences createdAt"
    )
    .lean();

  if (!user) {
    return res.redirect("/login");
  }

  const hasLocalPassword = Boolean(user.password);
  delete user.password;

  const pendingEmail = getActivePendingEmailChange(req);

  let marketSettings = null;
  if (ctx.isAdmin) {
    const appCfg = await AppSetting.findOne({ key: "singleton" })
      .select("+marketApiKeyEnc marketApiProvider marketApiBaseUrl")
      .lean();
    marketSettings = {
      provider: appCfg?.marketApiProvider || "none",
      baseUrl: appCfg?.marketApiBaseUrl || "",
      hasApiKey: Boolean(appCfg?.marketApiKeyEnc?.encryptedData),
    };
  }

  return res.status(options.statusCode || 200).render(ctx.viewName, {
    currentPage: ctx.currentPage,
    title: ctx.isAdmin ? "Admin Account & Security" : "Account & Security",
    portalRole: ctx.portalRole,
    settingsPath: ctx.settingsPath,
    forgotPasswordHref: ctx.isAdmin ? "/admin/forgot-password" : "/forgot-password",
    isLoggedIn: req.isLoggedIn,
    user,
    hasLocalPassword,
    marketSettings,
    marketProviders: ALLOWED_PROVIDERS,
    pendingEmailChange: pendingEmail
      ? {
          newEmail: pendingEmail.newEmail,
          expiresAt: pendingEmail.expiresAt,
          attemptsLeft: Math.max(
            0,
            EMAIL_OTP_MAX_ATTEMPTS - Number(pendingEmail.attempts || 0)
          ),
        }
      : null,
    countries,
    leverages: ALLOWED_LEVERAGES,
    accountTypes: ALLOWED_ACCOUNT_TYPES,
    currencies: ALLOWED_CURRENCIES,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    oldInput: options.oldInput || {},
    activeForm: options.activeForm || "",
  });
}

// ============================================================
// GET SETTINGS PAGE
// ============================================================

exports.getSettingsPage = async (req, res, next) => {
  try {
    let successMessage = null;
    const rawSuccess = cleanOptionalText(req.query?.success, 240, false);
    if (rawSuccess) {
      successMessage = rawSuccess;
    } else if (req.query.profile === "updated") {
      successMessage = "Your profile details have been updated.";
    } else if (req.query.password === "updated") {
      successMessage = "Your password has been updated securely.";
    } else if (req.query.email === "otp_sent") {
      successMessage =
        "A 6-digit verification code has been sent to your new email address. Enter it below to confirm the change.";
    } else if (req.query.email === "updated") {
      successMessage =
        "Your email address has been verified and updated. Confirmation emails were sent to both addresses.";
    } else if (req.query.market === "updated") {
      successMessage = "Market Data API settings saved securely.";
    }

    const errorMessage = cleanOptionalText(req.query?.error, 240, false) || null;

    return await renderSettings(req, res, { successMessage, errorMessage });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// POST UPDATE PROFILE
// ============================================================

exports.postUpdateProfile = async (req, res, next) => {
  const ctx = getContext(req);
  try {
    if (!ctx.isAdmin) {
      return renderSettings(req, res, {
        statusCode: 403,
        errorMessage:
          "Identity details are locked for compliance. Please submit a Detail Change Request below.",
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) return res.redirect("/login");

    const rawFullName = typeof req.body?.fullName === "string" ? req.body.fullName : "";
    const rawPhone = typeof req.body?.phone === "string" ? req.body.phone : "";
    const rawCountry = typeof req.body?.country === "string" ? req.body.country : "";
    const profileOldInput = {
      fullName: rawFullName.trim(),
      phone: rawPhone.trim(),
      country: rawCountry.trim(),
    };
    const fieldErrors = {};

    const nameCheck = validatePersonName(req.body?.fullName);
    if (!nameCheck.valid) {
      fieldErrors.fullName = nameCheck.reason;
    }
    const phoneCheck = validatePhoneStrict(req.body?.phone);
    if (!phoneCheck.valid) {
      fieldErrors.phone = phoneCheck.reason;
    }
    const countryCheck = validateCountryStrict(req.body?.country);
    if (!countryCheck.valid || !ALLOWED_COUNTRY_NAMES.has(countryCheck.value)) {
      fieldErrors.country = "Please select a valid country from the list.";
    }
    if (Object.keys(fieldErrors).length > 0) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "profile",
        fieldErrors,
        oldInput: profileOldInput,
      });
    }
    const fullName = nameCheck.value;
    const phone = phoneCheck.value;
    const country = countryCheck.value;

    const changed = [];
    if (user.fullName !== fullName) {
      user.fullName = fullName;
      changed.push("fullName");
    }
    if (user.phone !== phone) {
      user.phone = phone;
      changed.push("phone");
    }
    if (user.country !== country) {
      user.country = country;
      changed.push("country");
    }

    if (!ctx.isAdmin) {
      const accountType =
        typeof req.body?.accountType === "string"
          ? req.body.accountType.trim()
          : user.tradingPreferences?.accountType || "Standard";
      const leverage =
        typeof req.body?.leverage === "string"
          ? req.body.leverage.trim()
          : user.tradingPreferences?.leverage || "1:100";
      const currency =
        typeof req.body?.currency === "string"
          ? req.body.currency.trim()
          : user.tradingPreferences?.currency || "USD";

      if (
        !ALLOWED_ACCOUNT_TYPES.includes(accountType) ||
        !ALLOWED_LEVERAGES.includes(leverage) ||
        !ALLOWED_CURRENCIES.includes(currency)
      ) {
        return renderSettings(req, res, {
          statusCode: 422,
          activeForm: "profile",
          errorMessage: "Please select valid trading preference options.",
          oldInput: profileOldInput,
        });
      }

      user.tradingPreferences = { accountType, leverage, currency };
      changed.push("tradingPreferences");
    }

    await user.save();

    if (req.session?.user) {
      req.session.user.fullName = user.fullName;
    }

    await Promise.all([
      createSafeAuditLog({
        actor: user._id,
        action: "PROFILE_UPDATED",
        targetType: "User",
        targetId: user._id,
        details: `Updated profile fields: ${changed.join(", ") || "none"}.`,
      }),
      new Promise((resolve) =>
        req.session && typeof req.session.save === "function"
          ? req.session.save(() => resolve())
          : resolve()
      ),
    ]);

    return res.redirect(`${ctx.settingsPath}?profile=updated`);
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// POST CHANGE / SET PASSWORD
// ============================================================

exports.postChangePassword = async (req, res, next) => {
  const ctx = getContext(req);
  try {
    const user = await User.findById(req.user._id).select("+password");
    if (!user) return res.redirect("/login");

    const hasLocalPassword = Boolean(user.password);
    const currentPassword =
      typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const newPassword =
      typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    const confirmPassword =
      typeof req.body?.confirmPassword === "string" ? req.body.confirmPassword : "";

    const fieldErrors = {};

    if (hasLocalPassword) {
      if (!currentPassword) {
        fieldErrors.currentPassword = "Please enter your current password.";
      } else {
        const matchesCurrent = await bcrypt.compare(currentPassword, user.password);
        if (!matchesCurrent) {
          fieldErrors.currentPassword = "Your current password is incorrect.";
        }
      }
    }

    if (!PASSWORD_POLICY_REGEX.test(newPassword)) {
      fieldErrors.newPassword =
        "New password must be at least 8 characters and include uppercase, lowercase, and a number.";
    } else if (hasLocalPassword && (await bcrypt.compare(newPassword, user.password))) {
      fieldErrors.newPassword =
        "Your new password must be different from your current password.";
    }

    if (!confirmPassword || newPassword !== confirmPassword) {
      fieldErrors.confirmPassword = "New password and confirmation do not match.";
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "password",
        fieldErrors,
      });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    await user.save();

    await Promise.all([
      createSafeAuditLog({
        actor: user._id,
        action: hasLocalPassword ? "PASSWORD_CHANGED" : "INITIAL_PASSWORD_SET",
        targetType: "User",
        targetId: user._id,
        details: hasLocalPassword
          ? "User changed their account password from settings."
          : "Google-linked account set an initial local password from settings.",
      }),
      createSafeNotification({
        user: user._id,
        title: hasLocalPassword ? "Password Changed" : "Password Added",
        message:
          "Your account password was just updated. If this was not you, reset your password immediately.",
        type: "security",
        link: ctx.settingsPath,
      }),
    ]);

    return res.redirect(`${ctx.settingsPath}?password=updated`);
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// POST CHANGE EMAIL — STEP 1 (REQUEST 6-DIGIT OTP)
// ============================================================

exports.postEmailChangeRequest = async (req, res, next) => {
  const ctx = getContext(req);
  try {
    if (!ctx.isAdmin) {
      return renderSettings(req, res, {
        statusCode: 403,
        errorMessage:
          "Email address changes are locked for compliance. Please submit a Detail Change Request below.",
      });
    }

    const user = await User.findById(req.user._id).select("+password");
    if (!user) return res.redirect("/login");

    const hasLocalPassword = Boolean(user.password);
    const currentPassword =
      typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const rawNewEmail =
      typeof req.body?.newEmail === "string" ? req.body.newEmail.trim() : "";

    const emailOldInput = { newEmail: rawNewEmail };
    const fieldErrors = {};

    if (hasLocalPassword) {
      if (!currentPassword) {
        fieldErrors.currentPassword =
          "Please confirm your current password before changing your email.";
      } else {
        const validPassword = await bcrypt.compare(currentPassword, user.password);
        if (!validPassword) {
          fieldErrors.currentPassword = "Your current password is incorrect.";
        }
      }
    }

    const emailCheck = validateEmailStrict(req.body?.newEmail);
    if (!emailCheck.valid) {
      fieldErrors.newEmail = emailCheck.reason;
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "emailRequest",
        fieldErrors,
        oldInput: emailOldInput,
      });
    }

    const newEmail = normalizeEmail(emailCheck.value);
    const currentEmail = normalizeEmail(user.email);

    if (newEmail === currentEmail) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "emailRequest",
        fieldErrors: {
          newEmail: "The new email address must be different from your current email.",
        },
        oldInput: emailOldInput,
      });
    }

    const existing = await User.exists({
      email: newEmail,
      _id: { $ne: user._id },
    });
    if (existing) {
      return renderSettings(req, res, {
        statusCode: 409,
        activeForm: "emailRequest",
        fieldErrors: {
          newEmail: "That email address is already registered to another account.",
        },
        oldInput: emailOldInput,
      });
    }

    const prevPending = req.session?.emailChangeOtp;
    if (
      prevPending &&
      prevPending.userId === String(user._id) &&
      prevPending.lastSentAt &&
      Date.now() - Number(prevPending.lastSentAt) < EMAIL_OTP_COOLDOWN_MS
    ) {
      const waitSec = Math.ceil(
        (EMAIL_OTP_COOLDOWN_MS - (Date.now() - Number(prevPending.lastSentAt))) / 1000
      );
      return renderSettings(req, res, {
        statusCode: 429,
        errorMessage: `Please wait ${waitSec} seconds before requesting another email verification code.`,
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = await bcrypt.hash(otp, 10);

    try {
      await sendEmail({
        to: newEmail,
        subject: `Verify Your New Email Address — ${getSiteName()}`,
        html: buildInstitutionalEmail({
          eyebrow: "Security Verification",
          heading: "Confirm Your New Email Address",
          greeting: `Hello ${user.fullName},`,
          intro: `Enter the 6-digit verification code below in your account settings to confirm switching your ${getSiteName()} account email address.`,
          highlightLabel: "One-Time Verification Code",
          highlightValue: otp,
          highlightSubtext: "Expires in 10 minutes · Single use only",
          rows: [
            { label: "New Email Address", value: newEmail },
            { label: "Action", value: "Email Address Change" },
            { label: "Status", value: "Pending Confirmation" },
          ],
          note: "If you did not request this email change, ignore this message — your account email will remain unchanged.",
        }),
      });
    } catch (emailErr) {
      console.error("Change-email OTP send failed:", emailErr.message);
      return renderSettings(req, res, {
        statusCode: 502,
        errorMessage:
          "We could not send the verification code right now. Please check email configuration and try again.",
      });
    }

    req.session.emailChangeOtp = {
      userId: String(user._id),
      newEmail,
      otpHash,
      expiresAt: Date.now() + EMAIL_OTP_TTL_MS,
      attempts: 0,
      lastSentAt: Date.now(),
    };

    await Promise.all([
      createSafeAuditLog({
        actor: user._id,
        action: "EMAIL_CHANGE_REQUESTED",
        targetType: "User",
        targetId: user._id,
        details: `Requested email change OTP for new address ${newEmail}.`,
      }),
      new Promise((resolve, reject) =>
        req.session.save((err) => (err ? reject(err) : resolve()))
      ),
    ]);

    return res.redirect(`${ctx.settingsPath}?email=otp_sent`);
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// POST CHANGE EMAIL — STEP 2 (VERIFY 6-DIGIT OTP & UPDATE)
// ============================================================

exports.postEmailChangeVerify = async (req, res, next) => {
  const ctx = getContext(req);
  try {
    if (!ctx.isAdmin) {
      return renderSettings(req, res, {
        statusCode: 403,
        errorMessage:
          "Email address changes are locked for compliance. Please submit a Detail Change Request below.",
      });
    }

    const pending = getActivePendingEmailChange(req);
    if (!pending) {
      return renderSettings(req, res, {
        statusCode: 400,
        errorMessage:
          "No active email change request was found or your code expired. Please request a new code.",
      });
    }

    const rawOtp = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";
    const otpCheck = validateOtpStrict(req.body?.otp);
    if (!otpCheck.valid) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "emailVerify",
        fieldErrors: {
          otp: "Please enter the 6-digit verification code sent to your new email.",
        },
        oldInput: { otp: rawOtp },
      });
    }
    const otp = otpCheck.value;

    if (Number(pending.attempts || 0) >= EMAIL_OTP_MAX_ATTEMPTS) {
      delete req.session.emailChangeOtp;
      return renderSettings(req, res, {
        statusCode: 429,
        activeForm: "emailVerify",
        fieldErrors: {
          otp: "Too many incorrect attempts. Please start the email change process again.",
        },
      });
    }

    const isValid = await bcrypt.compare(otp, pending.otpHash);
    if (!isValid) {
      pending.attempts = Number(pending.attempts || 0) + 1;
      if (pending.attempts >= EMAIL_OTP_MAX_ATTEMPTS) {
        delete req.session.emailChangeOtp;
        await new Promise((resolve) => req.session.save(() => resolve()));
        return renderSettings(req, res, {
          statusCode: 429,
          activeForm: "emailVerify",
          fieldErrors: {
            otp: "Too many incorrect attempts. Please request a new verification code.",
          },
        });
      }
      req.session.emailChangeOtp = pending;
      await new Promise((resolve) => req.session.save(() => resolve()));
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "emailVerify",
        fieldErrors: {
          otp: `Incorrect verification code. ${EMAIL_OTP_MAX_ATTEMPTS - pending.attempts} attempt(s) remaining.`,
        },
        oldInput: { otp: rawOtp },
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) return res.redirect("/login");

    const duplicate = await User.exists({
      email: pending.newEmail,
      _id: { $ne: user._id },
    });
    if (duplicate) {
      delete req.session.emailChangeOtp;
      return renderSettings(req, res, {
        statusCode: 409,
        errorMessage: "That email address is already registered to another account.",
      });
    }

    const oldEmail = user.email;
    const newEmail = pending.newEmail;

    user.email = newEmail;
    user.emailVerified = true;
    await user.save();

    if (req.session?.user) {
      req.session.user.email = newEmail;
    }
    delete req.session.emailChangeOtp;

    await Promise.all([
      createSafeAuditLog({
        actor: user._id,
        action: "EMAIL_CHANGED",
        targetType: "User",
        targetId: user._id,
        details: `Email changed from ${oldEmail} to ${newEmail} after OTP verification.`,
      }),
      createSafeNotification({
        user: user._id,
        title: "Email Address Updated",
        message: `Your account email was updated to ${newEmail}.`,
        type: "security",
        link: ctx.settingsPath,
      }),
      new Promise((resolve) => req.session.save(() => resolve())),
    ]);

    const confirmationHtml = buildInstitutionalEmail({
      eyebrow: "Security Alert",
      heading: "Account Email Address Updated",
      greeting: `Hello ${user.fullName},`,
      intro: `Your ${getSiteName()} account email address has been updated.`,
      rows: [
        { label: "Previous Email", value: oldEmail },
        { label: "New Email", value: newEmail },
        { label: "Status", value: "Confirmed" },
      ],
      ctaLabel: "Review Account Settings →",
      ctaUrl: ctx.settingsPath,
      note: "If you did not authorize this change, please contact support immediately.",
    });

    await Promise.allSettled([
      sendEmail({
        to: oldEmail,
        subject: `Security Notice: Your Account Email Was Changed — ${getSiteName()}`,
        html: confirmationHtml,
      }),
      sendEmail({
        to: newEmail,
        subject: `Email Address Confirmed — ${getSiteName()}`,
        html: confirmationHtml,
      }),
    ]);

    return res.redirect(`${ctx.settingsPath}?email=updated`);
  } catch (error) {
    if (error && error.code === 11000) {
      delete req.session.emailChangeOtp;
      return renderSettings(req, res, {
        statusCode: 409,
        errorMessage: "That email address is already registered to another account.",
      });
    }
    return next(error);
  }
};

// ============================================================
// ADMIN: ENCRYPTED MARKET DATA API KEY SETTINGS
// ============================================================

exports.postUpdateMarketApi = async (req, res, next) => {
  try {
    if (req.user?.role !== "admin") {
      return res.status(403).redirect("/portal/settings");
    }

    const rawProvider =
      typeof req.body?.marketApiProvider === "string"
        ? req.body.marketApiProvider.trim()
        : "none";
    const provider = ALLOWED_PROVIDERS.includes(rawProvider) ? rawProvider : "none";
    const rawBaseUrl =
      typeof req.body?.marketApiBaseUrl === "string"
        ? req.body.marketApiBaseUrl.trim()
        : "";
    const rawApiKey =
      typeof req.body?.marketApiKey === "string"
        ? req.body.marketApiKey.trim()
        : "";
    const clearApiKey =
      req.body?.clearMarketApiKey === "on" || req.body?.clearMarketApiKey === "true";

    const marketOldInput = {
      marketApiProvider: provider,
      marketApiBaseUrl: rawBaseUrl,
      clearMarketApiKey: clearApiKey,
    };
    const fieldErrors = {};

    if (rawProvider && !ALLOWED_PROVIDERS.includes(rawProvider)) {
      fieldErrors.marketApiProvider = "Please select a valid market data provider.";
    }

    let cleanBaseUrl = "";
    if (provider === "custom" || rawBaseUrl) {
      const check = validateCustomMarketBaseUrl(rawBaseUrl);
      if (!check.valid) {
        fieldErrors.marketApiBaseUrl = check.reason;
      } else {
        cleanBaseUrl = check.url;
      }
    }

    let keyAction = "unchanged";
    let encryptedPayload = null;
    if (!clearApiKey && provider !== "none" && rawApiKey) {
      if (rawApiKey.length < 6 || rawApiKey.length > 300) {
        fieldErrors.marketApiKey =
          "Market API key length must be between 6 and 300 characters.";
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "marketApi",
        fieldErrors,
        oldInput: marketOldInput,
      });
    }

    const updateDoc = {
      marketApiProvider: provider,
      marketApiBaseUrl: cleanBaseUrl,
      updatedBy: req.user._id,
    };

    const unsetDoc = {};

    if (clearApiKey || provider === "none") {
      unsetDoc.marketApiKeyEnc = "";
      keyAction = clearApiKey ? "cleared" : "removed_with_none";
    } else if (rawApiKey) {
      try {
        encryptedPayload = encryptPassword(rawApiKey);
      } catch (cryptoErr) {
        return renderSettings(req, res, {
          statusCode: 500,
          activeForm: "marketApi",
          errorMessage:
            "Server encryption key (MT5_ENCRYPTION_KEY) is missing or invalid. Configure it before saving API keys.",
          oldInput: marketOldInput,
        });
      }
      updateDoc.marketApiKeyEnc = {
        iv: encryptedPayload.iv,
        authTag: encryptedPayload.authTag,
        encryptedData: encryptedPayload.encryptedData,
      };
      keyAction = "rotated";
    }

    const mongoUpdate = { $set: updateDoc };
    if (Object.keys(unsetDoc).length > 0) {
      mongoUpdate.$unset = unsetDoc;
    }

    await AppSetting.findOneAndUpdate({ key: "singleton" }, mongoUpdate, {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
    });

    invalidateMarketCache();

    await createSafeAuditLog({
      actor: req.user._id,
      action: "MARKET_API_UPDATED",
      targetType: "AppSetting",
      targetId: "singleton",
      details: `Updated market data API provider="${provider}", keyAction="${keyAction}", hasCustomUrl=${Boolean(cleanBaseUrl)}.`,
    });

    return res.redirect("/admin/settings?market=updated");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// CLIENT: REQUEST PROFILE / DETAIL CHANGE (LOCKED IDENTITY FLOW)
// ============================================================

exports.postRequestDetailChange = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select(
      "fullName email phone country clientUid role tradingPreferences"
    );
    if (!user) return res.redirect("/login");

    const field =
      typeof req.body?.field === "string" ? req.body.field.trim() : "";
    const rawRequestedValue =
      typeof req.body?.requestedValue === "string" ? req.body.requestedValue.trim() : "";
    const rawAccountType =
      typeof req.body?.accountType === "string" ? req.body.accountType.trim() : "";
    const rawLeverage =
      typeof req.body?.leverage === "string" ? req.body.leverage.trim() : "";
    const rawCurrency =
      typeof req.body?.currency === "string" ? req.body.currency.trim().toUpperCase() : "";
    const rawReason =
      typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

    const changeOldInput = {
      field,
      requestedValue: rawRequestedValue,
      accountType: rawAccountType,
      leverage: rawLeverage,
      currency: rawCurrency,
      reason: rawReason,
    };
    const fieldErrors = {};
    const hasValidField = Object.prototype.hasOwnProperty.call(CHANGE_REQUEST_FIELDS, field);

    if (!hasValidField) {
      fieldErrors.field = "Please select a valid field to update.";
    }

    const reasonCheck = sanitizeStrictText(req.body?.reason, {
      min: 3,
      max: 300,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!reasonCheck.valid) {
      fieldErrors.reason =
        reasonCheck.reason || "Please provide a brief reason (3–300 characters).";
    }

    let requestedValue = "";
    if (hasValidField) {
      if (field === "tradingPreferences") {
        if (!CHANGE_REQ_ACCOUNT_TYPES.includes(rawAccountType)) {
          fieldErrors.accountType = "Please select a valid account type.";
        }
        if (!CHANGE_REQ_LEVERAGES.includes(rawLeverage)) {
          fieldErrors.leverage = "Please select a valid leverage option.";
        }
        if (!CHANGE_REQ_CURRENCIES.includes(rawCurrency)) {
          fieldErrors.currency = "Please select a valid base currency.";
        }
        if (!fieldErrors.accountType && !fieldErrors.leverage && !fieldErrors.currency) {
          requestedValue = `${rawAccountType} · ${rawLeverage} · ${rawCurrency}`;
        }
      } else if (field === "fullName") {
        const check = validatePersonName(req.body?.requestedValue);
        if (!check.valid) {
          fieldErrors.requestedValue = check.reason;
        } else {
          requestedValue = check.value;
        }
      } else if (field === "email") {
        const check = validateEmailStrict(req.body?.requestedValue);
        if (!check.valid) {
          fieldErrors.requestedValue = "Please enter a valid requested email address.";
        } else {
          requestedValue = check.value;
        }
      } else if (field === "phone") {
        const check = validatePhoneStrict(req.body?.requestedValue);
        if (!check.valid) {
          fieldErrors.requestedValue =
            "Please enter a valid requested phone / WhatsApp number.";
        } else {
          requestedValue = check.value;
        }
      } else if (field === "country") {
        const check = validateCountryStrict(req.body?.requestedValue);
        if (!check.valid || !ALLOWED_COUNTRY_NAMES.has(check.value)) {
          fieldErrors.requestedValue =
            "Please enter an exact valid country name (e.g., United Kingdom).";
        } else {
          requestedValue = check.value;
        }
      } else {
        const check = sanitizeStrictText(req.body?.requestedValue, {
          min: 2,
          max: 120,
          allowNewlines: false,
          rejectMarkup: true,
        });
        if (!check.valid) {
          fieldErrors.requestedValue =
            "Requested new value must be between 2 and 120 characters.";
        } else {
          requestedValue = check.value;
        }
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "changeRequest",
        fieldErrors,
        oldInput: changeOldInput,
      });
    }

    const reason = reasonCheck.value;
    const fieldLabel = CHANGE_REQUEST_FIELDS[field];
    const prefs = user.tradingPreferences || {};
    const currentValue =
      field === "tradingPreferences"
        ? `${prefs.accountType || "Standard"} · ${prefs.leverage || "1:100"} · ${prefs.currency || "USD"}`
        : String(user[field] || "—");
    const safeNewValue = field === "email" ? normalizeEmail(requestedValue) : requestedValue;

    if (
      field === "email"
        ? normalizeEmail(currentValue) === safeNewValue
        : currentValue.trim() === safeNewValue
    ) {
      return renderSettings(req, res, {
        statusCode: 422,
        activeForm: "changeRequest",
        fieldErrors: {
          [field === "tradingPreferences" ? "accountType" : "requestedValue"]:
            `The requested ${fieldLabel.toLowerCase()} matches your current value.`,
        },
        oldInput: changeOldInput,
      });
    }

    const existingPending = await ProfileChangeRequest.exists({
      user: user._id,
      field,
      status: "pending",
    });
    if (existingPending) {
      return renderSettings(req, res, {
        statusCode: 409,
        activeForm: "changeRequest",
        fieldErrors: {
          field: `You already have a pending ${fieldLabel} change request awaiting admin review.`,
        },
        oldInput: changeOldInput,
      });
    }

    const changeRequest = await ProfileChangeRequest.create({
      user: user._id,
      field,
      currentValue: currentValue.slice(0, 200),
      requestedValue: safeNewValue.slice(0, 160),
      reason: reason.slice(0, 400),
      status: "pending",
    });

    const clientLabel = user.clientUid || user.fullName || user.email || "Client";
    const admins = await User.find({ role: "admin", status: "active" })
      .select("email fullName")
      .lean();

    await Promise.all([
      notifyAdmins({
        title: `Detail Change Request (${fieldLabel})`,
        message: `${clientLabel} requested changing ${fieldLabel} from "${currentValue}" to "${safeNewValue}".`,
        type: "profile",
        link: `/admin/clients/${user._id}#change-requests`,
      }),
      createSafeNotification({
        user: user._id,
        title: "Detail Change Request Submitted",
        message: `Your request to update ${fieldLabel} to "${safeNewValue}" has been sent to our compliance team.`,
        type: "profile",
        link: "/portal/settings",
      }),
      createSafeAuditLog({
        actor: user._id,
        action: "PROFILE_CHANGE_REQUESTED",
        targetType: "User",
        targetId: user._id,
        details: `Request ${changeRequest._id}: ${fieldLabel} "${currentValue}" -> "${safeNewValue}". Reason: ${reason}`,
      }),
    ]);

    if (admins.length > 0) {
      const html = buildInstitutionalEmail({
        eyebrow: "Admin Alert",
        heading: "Client Detail Change Request",
        intro: "A client has submitted a profile change request awaiting compliance review.",
        rows: [
          { label: "Client", value: `${user.fullName} (UID: ${user.clientUid || "Pending"})` },
          { label: "Field", value: fieldLabel },
          { label: "Current Value", value: currentValue || "—" },
          { label: "Requested Value", value: safeNewValue },
          { label: "Reason", value: reason },
        ],
        ctaLabel: "Review in Admin Clients →",
        ctaUrl: `/admin/clients/${user._id}#change-requests`,
        note: `Open the Admin Client Inspector for ${user.clientUid || user.email} to approve or decline this request.`,
      });
      await Promise.allSettled(
        admins.map((admin) =>
          sendEmail({
            to: admin.email,
            subject: `Detail Change Request — ${clientLabel} (${fieldLabel})`,
            html,
          })
        )
      );
    }

    return res.redirect(
      `/portal/settings?success=${encodeURIComponent(
        `Your request to update ${fieldLabel} has been submitted for admin review.`
      )}`
    );
  } catch (error) {
    if (error && error.code === 11000) {
      return renderSettings(req, res, {
        statusCode: 409,
        errorMessage: "You already have a pending change request for that field awaiting admin review.",
      });
    }
    return next(error);
  }
};

exports.postProfileChangeRequest = exports.postRequestDetailChange;

exports.getClientSecurityAlerts = async (req, res, next) => {
  try {
    const events = await ClientSecurityEvent.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const unreadCount = events.reduce(
      (sum, ev) => sum + (ev && !ev.isRead ? 1 : 0),
      0
    );

    const successMessage = cleanOptionalText(req.query?.success, 200, false) || null;
    const errorMessage = cleanOptionalText(req.query?.error, 200, false) || null;

    return res.render("client/security-alerts", {
      currentPage: "portal-security-alerts",
      title: "Security & Activity Alerts",
      isLoggedIn: req.isLoggedIn,
      events,
      unreadCount,
      successMessage,
      errorMessage,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postMarkSecurityAlertsRead = async (req, res, next) => {
  try {
    await ClientSecurityEvent.updateMany(
      { user: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );
    return res.redirect(
      "/portal/security-alerts?success=" +
        encodeURIComponent("All security alerts marked as acknowledged.")
    );
  } catch (error) {
    return next(error);
  }
};
