const { check, validationResult } = require("express-validator");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const { normalizeEmail } = require("../helpers/emailNormalizer");
const countryList = require("../helpers/countries");
const User = require("../models/user.js");
const EmailVerification = require("../models/emailVerification.js");
const PasswordReset = require("../models/passwordReset.js");
const AuditLog = require("../models/AuditLog");
const {
  createSafeClientSecurityEvent,
} = require("../services/clientSecurityEventService");
const {
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require("../utils/mailer.js");
const {
  validateEmailStrict,
  validatePersonName,
  validateOtpStrict,
  validateResetTokenStrict,
  cleanOptionalText,
  extractClientIp,
  recordUserIp,
} = require("../utils/inputSanitizer");

// ============================================================
// CONSTANTS
// ============================================================

const OTP_EXPIRATION_MINUTES = 15;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_RESENDS = 3;
const MAX_OTP_ATTEMPTS = 5;
const PASSWORD_RESET_EXPIRATION_MINUTES = 15;

// ============================================================
// HELPERS
// ============================================================

const validCountryCodes = countryList.map((country) => country.code);

// Generate secure 6-digit OTP
function generateOTP() {
  return crypto.randomInt(100000, 1000000).toString();
}

// Hash OTP before storing it
async function hashOTP(otp) {
  return bcrypt.hash(otp, 12);
}

// Calculate fresh OTP expiration timestamp (15 minutes from now)
function getOtpExpiryDate() {
  return new Date(Date.now() + OTP_EXPIRATION_MINUTES * 60 * 1000);
}

// Non-blocking authentication audit log (details stored as JSON string per schema)
function writeAuthAuditLog(req, actorId, action) {
  if (!actorId) return;
  const safeIp = extractClientIp(req);
  const detailsPayload = JSON.stringify({
    ip: safeIp,
    userAgent: cleanOptionalText(req.get("user-agent"), 180, false),
  });
  AuditLog.create({
    actor: actorId,
    action,
    targetType: "User",
    targetId: String(actorId),
    details: detailsPayload,
  }).catch((err) => {
    console.error("Auth AuditLog write failed:", err.message);
  });
}

// ============================================================
// LOGIN PAGE
// ============================================================

exports.getLogInPageController = (req, res, next) => {
  try {
    let bannerMessage = null;
    let bannerType = "info";

    if (req.query.verified === "true") {
      bannerMessage = "Your email has been verified. You can now sign in.";
      bannerType = "success";
    } else if (req.query.passwordReset === "true") {
      bannerMessage = "Your password has been updated. Please sign in with your new password.";
      bannerType = "success";
    } else if (req.query.notice === "broker_account_setup") {
      bannerMessage =
        "Direct partner registration for this broker is being finalized. Please sign in to continue in your MT5 Accounts portal.";
      bannerType = "info";
    } else if (typeof req.query.error === "string" && req.query.error.trim()) {
      bannerMessage = cleanOptionalText(req.query.error, 240, false);
      bannerType = "error";
    }

    return res.render("auth/login", {
      currentPage: "login",
      title: "Login",
      isLoggedIn: false,
      errors: null,
      oldInput: null,
      bannerMessage,
      bannerType,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// LOGIN
// ============================================================

exports.postLogInPageController = async (req, res) => {
  const emailCheck = validateEmailStrict(req.body?.email);
  const safeEmailInput = emailCheck.valid
    ? emailCheck.value
    : cleanOptionalText(req.body?.email, 254, false);

  const renderLoginForm = (statusCode, { errors = null, bannerMessage = null, bannerType = "error" } = {}) =>
    res.status(statusCode).render("auth/login", {
      currentPage: "login",
      title: "Login",
      isLoggedIn: false,
      errors,
      oldInput: { email: safeEmailInput },
      bannerMessage,
      bannerType,
    });

  try {
    const email = emailCheck.valid ? normalizeEmail(emailCheck.value) : "";
    const password =
      typeof req.body?.password === "string" && req.body.password.length <= 256
        ? req.body.password
        : "";

    const invalidCredentialsError = {
      email: {
        msg: "Invalid email or password. If you signed up with Google, use 'Continue with Google' or reset your password.",
      },
    };

    if (!email || !password) {
      return renderLoginForm(401, {
        errors: invalidCredentialsError,
      });
    }

    const user = await User.findOne({ email }).select("+password");

    if (!user) {
      return renderLoginForm(401, {
        errors: invalidCredentialsError,
      });
    }

    // Account lock check
    if (user.lockUntil && user.lockUntil > Date.now()) {
      const minutesLeft = Math.ceil((user.lockUntil - Date.now()) / 60000);

      return renderLoginForm(429, {
        errors: {
          email: {
            msg: `Account temporarily locked. Try again in ${minutesLeft} minute(s).`,
          },
        },
      });
    }

    // Guard against Google-only or passwordless accounts before calling bcrypt.compare
    if (!user.password) {
      return renderLoginForm(401, {
        errors: invalidCredentialsError,
      });
    }

    // Password check
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;

      if (user.failedLoginAttempts >= 5) {
        user.lockUntil = Date.now() + 15 * 60 * 1000;
        user.failedLoginAttempts = 0;
      }

      await user.save();

      return renderLoginForm(401, {
        errors: invalidCredentialsError,
      });
    }

    // Email verification check
    if (!user.emailVerified) {
      return res.status(403).render("auth/login", {
        currentPage: "login",
        title: "Login",
        isLoggedIn: false,
        errors: {
          email: {
            msg: "Please verify your email address before logging in.",
          },
        },
        oldInput: {
          email: req.body.email,
        },
      });
    }

    // Account suspension check
    if (user.status === "suspended") {
      return res.status(403).render("auth/login", {
        currentPage: "login",
        title: "Login",
        isLoggedIn: false,
        errors: {
          email: {
            msg: "Your account has been suspended. Please contact support.",
          },
        },
        oldInput: {
          email: req.body.email,
        },
      });
    }

    // Reset login lockout
    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    await user.save();

    // Preserve & validate single-slash returnTo before regenerating session
    const rawReturnTo = req.session?.returnTo;
    const safeReturnTo =
      typeof rawReturnTo === "string" &&
      rawReturnTo.startsWith("/") &&
      !rawReturnTo.startsWith("//") &&
      !rawReturnTo.startsWith("/\\")
        ? rawReturnTo
        : null;
    if (req.session) {
      delete req.session.returnTo;
    }

    const defaultRedirect =
      user.role === "admin" ? "/admin/portal" : "/portal/dashboard";
    const redirectTarget = safeReturnTo || defaultRedirect;

    // Prevent session fixation
    req.session.regenerate((err) => {
      if (err) {
        console.error("Login session regenerate error:", err);
        return renderLoginForm(500, {
          bannerMessage: "Unable to start your session right now. Please try again.",
          bannerType: "error",
        });
      }

      req.session.isLoggedIn = true;
      req.session.user = {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
      };

      req.session.save((saveErr) => {
        if (saveErr) {
          console.error("Login session save error:", saveErr);
          return renderLoginForm(500, {
            bannerMessage: "Unable to save your session right now. Please try again.",
            bannerType: "error",
          });
        }

        writeAuthAuditLog(req, user._id, "USER_LOGIN_PASSWORD");
        const loginIp = extractClientIp(req);
        void recordUserIp(User, user._id, loginIp, { isLogin: true });
        if (user.role !== "admin") {
          void createSafeClientSecurityEvent({
            user: user._id,
            severity: "info",
            title: "New Portal Sign-In",
            message: `Your client portal was accessed from IP ${loginIp || "unknown"}.`,
            learningTip:
              "If you recognize this sign-in, no action is needed. If you ever see an unfamiliar location or IP address, change your password immediately and message our Support Desk.",
            ipAddress: loginIp,
          });
        }
        console.log("Login success:", email);
        return res.redirect(redirectTarget);
      });
    });
  } catch (error) {
    console.error("Login error:", error);
    return renderLoginForm(500, {
      bannerMessage: "Something went wrong while signing you in. Please try again.",
      bannerType: "error",
    });
  }
};

// ============================================================
// LOGOUT
// ============================================================

exports.postLogOutPageController = (req, res) => {
  try {
    const actorId = req.user?._id || req.session?.user?.id || null;
    if (actorId) {
      writeAuthAuditLog(req, actorId, "USER_LOGOUT");
    }
    req.session.destroy((err) => {
      if (err) {
        console.error("Logout session destroy error:", err);
      }
      res.clearCookie("connect.sid");
      return res.redirect("/");
    });
  } catch (error) {
    console.error("Logout error:", error);
    return res.redirect("/");
  }
};

// ============================================================
// SIGN UP PAGE
// ============================================================

exports.getSignUpPageController = (req, res, next) => {
  try {
    return res.render("auth/sign-up", {
      currentPage: "SignUp",
      title: "Sign Up",
      isLoggedIn: false,
      countryList,
      errors: null,
      oldInput: null,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// SIGN UP
// ============================================================

exports.postSignUpPageController = [
  check("fullName")
    .custom((value) => {
      const checkName = validatePersonName(value);
      if (!checkName.valid) {
        throw new Error(checkName.reason);
      }
      return true;
    })
    .customSanitizer((value) => validatePersonName(value).value),

  check("email")
    .custom(async (value) => {
      const emailCheck = validateEmailStrict(value);
      if (!emailCheck.valid) {
        throw new Error("Please enter a valid email address.");
      }
      const normalized = normalizeEmail(emailCheck.value);
      const existingUser = await User.findOne({ email: normalized });

      if (existingUser) {
        throw new Error("This email is already registered.");
      }

      return true;
    })
    .customSanitizer((value) => {
      const emailCheck = validateEmailStrict(value);
      return emailCheck.valid ? emailCheck.value : "";
    }),

  check("password")
    .trim()
    .notEmpty()
    .withMessage("Password is required.")
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters long.")
    .matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[!@#$%^&*])/)
    .withMessage(
      "Password must contain uppercase, lowercase, number, and special character."
    ),

  check("confirm_password")
    .trim()
    .notEmpty()
    .withMessage("Please confirm your password.")
    .custom((value, { req }) => {
      if (value !== req.body.password) {
        throw new Error("Passwords do not match.");
      }
      return true;
    }),

  check("agree")
    .equals("1")
    .withMessage("You must accept the Terms of Service and Privacy Policy."),

  // Validation error handler
  (req, res, next) => {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res.status(422).render("auth/sign-up", {
        currentPage: "SignUp",
        title: "Sign Up",
        isLoggedIn: false,
        errors: errors.mapped(),
        oldInput: req.body,
        countryList,
      });
    }

    next();
  },

  // Create temporary verification
  async (req, res, next) => {
    try {
      const { fullName, password, phone, country } = req.body;
      const email = normalizeEmail(req.body.email);

      const hashedPassword = await bcrypt.hash(password, 12);
      const otp = generateOTP();
      const otpHash = await hashOTP(otp);

      await EmailVerification.deleteOne({ email });

      await EmailVerification.create({
        email,
        fullName,
        password: hashedPassword,
        phone,
        country,
        otpHash,
        attempts: 0,
        resendCount: 0,
        lastOtpSentAt: new Date(),
        expiresAt: getOtpExpiryDate(),
      });

      await sendVerificationEmail(email, otp);

      console.log(`Verification OTP sent to ${email}`);

      req.session.verificationEmail = email;

      req.session.save((err) => {
        if (err) {
          return next(err);
        }

        res.redirect("/verify-email");
      });
    } catch (error) {
      console.error("Sign-up error:", error);
      return res.status(500).render("auth/sign-up", {
        currentPage: "SignUp",
        title: "Sign Up",
        isLoggedIn: false,
        errors: {
          email: {
            msg: "We could not complete your sign-up right now. Please try again.",
          },
        },
        oldInput: req.body,
        countryList,
      });
    }
  },
];

// ============================================================
// RESEND VERIFICATION OTP
// ============================================================

exports.resendVerificationOtpController = async (req, res, next) => {
  try {
    const email = normalizeEmail(req.session.verificationEmail);

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Verification session expired. Please sign up again.",
      });
    }

    const verification = await EmailVerification.findOne({ email });

    if (!verification) {
      return res.status(404).json({
        success: false,
        message: "No pending email verification was found. Please sign up again.",
      });
    }

    // Reject if verification record has expired
    if (verification.expiresAt && verification.expiresAt <= new Date()) {
      await EmailVerification.deleteOne({ _id: verification._id });
      delete req.session.verificationEmail;

      return res.status(410).json({
        success: false,
        message: "Your verification session has expired. Please sign up again.",
        retryAfter: 0,
        remainingResends: 0,
      });
    }

    // Server-side 60-second cooldown
    const now = Date.now();
    const lastSent = verification.lastOtpSentAt
      ? verification.lastOtpSentAt.getTime()
      : 0;
    const secondsSinceLastOtp = Math.floor((now - lastSent) / 1000);

    if (secondsSinceLastOtp < OTP_RESEND_COOLDOWN_SECONDS) {
      const secondsRemaining =
        OTP_RESEND_COOLDOWN_SECONDS - secondsSinceLastOtp;

      return res.status(429).json({
        success: false,
        message: `Please wait ${secondsRemaining} seconds before requesting another OTP.`,
        retryAfter: secondsRemaining,
        remainingResends: Math.max(0, MAX_OTP_RESENDS - verification.resendCount),
      });
    }

    // Maximum resend check
    if (verification.resendCount >= MAX_OTP_RESENDS) {
      return res.status(429).json({
        success: false,
        message:
          "You have requested too many verification codes. Please start the signup process again.",
        retryAfter: 0,
        remainingResends: 0,
      });
    }

    // Generate & save new OTP with fresh 15-minute expiry
    const newOtp = generateOTP();
    const newOtpHash = await hashOTP(newOtp);

    verification.otpHash = newOtpHash;
    verification.attempts = 0;
    verification.resendCount += 1;
    verification.lastOtpSentAt = new Date();
    verification.expiresAt = getOtpExpiryDate();

    await verification.save();

    await sendVerificationEmail(verification.email, newOtp);

    return res.status(200).json({
      success: true,
      message: "A new verification code has been sent to your email.",
      retryAfter: OTP_RESEND_COOLDOWN_SECONDS,
      remainingResends: MAX_OTP_RESENDS - verification.resendCount,
    });
  } catch (error) {
    console.error("Resend OTP error:", error);
    next(error);
  }
};

// ============================================================
// VERIFY EMAIL PAGE
// ============================================================

exports.getVerifyEmailController = async (req, res, next) => {
  try {
    const email = req.session.verificationEmail;

    if (!email) {
      return res.redirect("/sign-up");
    }

    const verification = await EmailVerification.findOne({ email });

    if (!verification) {
      return res.redirect("/sign-up");
    }

    // Redirect back to signup if expired
    if (verification.expiresAt && verification.expiresAt <= new Date()) {
      await EmailVerification.deleteOne({ _id: verification._id });
      delete req.session.verificationEmail;

      return res.redirect("/sign-up");
    }

    const now = Date.now();
    const lastSent = verification.lastOtpSentAt
      ? verification.lastOtpSentAt.getTime()
      : 0;
    const secondsSinceLastOtp = Math.floor((now - lastSent) / 1000);

    const resendRemainingSeconds = Math.max(
      0,
      OTP_RESEND_COOLDOWN_SECONDS - secondsSinceLastOtp
    );
    const remainingResends = Math.max(
      0,
      MAX_OTP_RESENDS - verification.resendCount
    );

    res.render("auth/verify-email", {
      currentPage: "verify-email",
      title: "Verify Email",
      isLoggedIn: false,
      email,
      error: null,
      fieldErrors: {},
      success: null,
      resendRemainingSeconds,
      remainingResends,
    });
  } catch (error) {
    next(error);
  }
};

// ============================================================
// VERIFY EMAIL OTP
// ============================================================

exports.postVerifyEmailController = async (req, res, next) => {
  try {
    const email = req.session.verificationEmail;

    if (!email) {
      return res.redirect("/sign-up");
    }

    const otpCheck = validateOtpStrict(req.body?.otp);
    const otp = otpCheck.value;

    if (!otpCheck.valid) {
      return res.status(422).render("auth/verify-email", {
        currentPage: "verify-email",
        title: "Verify Email",
        isLoggedIn: false,
        email,
        error: null,
        fieldErrors: { otp: "Please enter the 6-digit verification code." },
        success: null,
        resendRemainingSeconds: 0,
        remainingResends: MAX_OTP_RESENDS,
      });
    }

    const verification = await EmailVerification.findOne({ email });

    if (
      !verification ||
      (verification.expiresAt && verification.expiresAt <= new Date())
    ) {
      if (verification) {
        await EmailVerification.deleteOne({ _id: verification._id });
      }
      delete req.session.verificationEmail;

      return res.status(410).render("auth/verify-email", {
        currentPage: "verify-email",
        title: "Verify Email",
        isLoggedIn: false,
        email,
        error: "This verification code has expired. Please sign up again.",
        fieldErrors: {},
        success: null,
        resendRemainingSeconds: 0,
        remainingResends: 0,
      });
    }

    // Calculate current server cooldown
    const now = Date.now();
    const lastSent = verification.lastOtpSentAt
      ? verification.lastOtpSentAt.getTime()
      : 0;
    const secondsSinceLastOtp = Math.floor((now - lastSent) / 1000);

    const resendRemainingSeconds = Math.max(
      0,
      OTP_RESEND_COOLDOWN_SECONDS - secondsSinceLastOtp
    );
    const remainingResends = Math.max(
      0,
      MAX_OTP_RESENDS - verification.resendCount
    );

    // Limit OTP attempts
    if (verification.attempts >= MAX_OTP_ATTEMPTS) {
      await EmailVerification.deleteOne({ _id: verification._id });
      delete req.session.verificationEmail;

      return res.status(429).render("auth/verify-email", {
        currentPage: "verify-email",
        title: "Verify Email",
        isLoggedIn: false,
        email,
        error:
          "Too many incorrect attempts. Please start the verification process again.",
        fieldErrors: {},
        success: null,
        resendRemainingSeconds: 0,
        remainingResends: 0,
      });
    }

    // Compare OTP with hash
    const validOTP = await bcrypt.compare(otp, verification.otpHash);

    if (!validOTP) {
      verification.attempts += 1;
      await verification.save();

      return res.status(422).render("auth/verify-email", {
        currentPage: "verify-email",
        title: "Verify Email",
        isLoggedIn: false,
        email,
        error: null,
        fieldErrors: { otp: "Incorrect verification code." },
        success: null,
        resendRemainingSeconds,
        remainingResends,
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email });

    if (existingUser) {
      await EmailVerification.deleteOne({ _id: verification._id });
      delete req.session.verificationEmail;

      return res.redirect("/login");
    }

    const signupIp = extractClientIp(req);
    const user = new User({
      fullName: verification.fullName,
      email: verification.email,
      password: verification.password,
      phone: verification.phone,
      country: verification.country,
      emailVerified: true,
      authProvider: "local",
      role: "user",
      failedLoginAttempts: 0,
      registrationIp: signupIp,
      knownIps: signupIp ? [signupIp] : [],
    });

    await user.save();

    await EmailVerification.deleteOne({ _id: verification._id });
    delete req.session.verificationEmail;

    console.log("Email verified and account created:", email);
    res.redirect("/login?verified=true");
  } catch (error) {
    console.error("Verify email error:", error);
    return res.status(500).render("auth/verify-email", {
      currentPage: "verify-email",
      title: "Verify Email",
      isLoggedIn: false,
      email: req.session?.verificationEmail || "",
      error: "Something went wrong while verifying your code. Please try again.",
      success: null,
      resendRemainingSeconds: 0,
      remainingResends: MAX_OTP_RESENDS,
    });
  }
};

// ============================================================
// FORGOT PASSWORD PAGE
// ============================================================

exports.getForgotPasswordController = (req, res) => {
  res.render("auth/forgot-password", {
    currentPage: "forgot-password",
    title: "Forgot Password",
    isLoggedIn: false,
    error: null,
    fieldErrors: {},
    success: null,
    oldInput: null,
  });
};

// ============================================================
// FORGOT PASSWORD
// ============================================================

exports.postForgotPasswordController = async (req, res, next) => {
  try {
    const emailCheck = validateEmailStrict(req.body?.email);
    const email = emailCheck.valid ? normalizeEmail(emailCheck.value) : "";

    if (!email) {
      return res.status(422).render("auth/forgot-password", {
        currentPage: "forgot-password",
        title: "Forgot Password",
        isLoggedIn: false,
        error: null,
        fieldErrors: { email: "Please enter a valid email address." },
        success: null,
        oldInput: { email: cleanOptionalText(req.body?.email, 254, false) },
      });
    }

    const user = await User.findOne({ email });

    // Generic response to prevent account enumeration; Google-only accounts are allowed to set a local password
    if (!user) {
      return res.render("auth/forgot-password", {
        currentPage: "forgot-password",
        title: "Forgot Password",
        isLoggedIn: false,
        error: null,
        success:
          "If an account exists for this email address, a password reset link has been sent.",
        oldInput: null,
      });
    }

    await PasswordReset.deleteMany({ userId: user._id });

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    const expiresAt = new Date(
      Date.now() + PASSWORD_RESET_EXPIRATION_MINUTES * 60 * 1000
    );

    await PasswordReset.create({
      userId: user._id,
      email: user.email,
      tokenHash,
      expiresAt,
    });

    const baseUrl =
      process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
    const resetUrl = `${baseUrl}/reset-password/${rawToken}`;

    await sendPasswordResetEmail(user.email, resetUrl);

    return res.render("auth/forgot-password", {
      currentPage: "forgot-password",
      title: "Forgot Password",
      isLoggedIn: false,
      error: null,
      success:
        "If an account exists for this email address, a password reset link has been sent.",
      oldInput: null,
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return res.status(500).render("auth/forgot-password", {
      currentPage: "forgot-password",
      title: "Forgot Password",
      isLoggedIn: false,
      error: "We could not send a reset email right now. Please try again shortly.",
      success: null,
      oldInput: req.body,
    });
  }
};

// ============================================================
// RESET PASSWORD PAGE
// ============================================================

exports.getResetPasswordController = async (req, res, next) => {
  try {
    const tokenCheck = validateResetTokenStrict(req.params?.token);
    const rawToken = tokenCheck.value;

    if (!tokenCheck.valid) {
      return res.status(400).render("auth/reset-password", {
        currentPage: "reset-password",
        title: "Reset Password",
        isLoggedIn: false,
        token: null,
        error: "This password reset link is invalid or has expired.",
      });
    }

    const tokenHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    const resetRecord = await PasswordReset.findOne({
      tokenHash,
      expiresAt: { $gt: new Date() },
    });

    if (!resetRecord) {
      return res.status(410).render("auth/reset-password", {
        currentPage: "reset-password",
        title: "Reset Password",
        isLoggedIn: false,
        token: null,
        error: "This password reset link is invalid or has expired.",
      });
    }

    res.render("auth/reset-password", {
      currentPage: "reset-password",
      title: "Reset Password",
      isLoggedIn: false,
      token: rawToken,
      error: null,
    });
  } catch (error) {
    next(error);
  }
};

// ============================================================
// RESET PASSWORD
// ============================================================

exports.postResetPasswordController = async (req, res, next) => {
  try {
    const tokenCheck = validateResetTokenStrict(req.params?.token);
    const rawToken = tokenCheck.value;
    const password =
      typeof req.body?.password === "string" && req.body.password.length <= 256
        ? req.body.password
        : "";
    const confirmPassword =
      typeof req.body?.confirm_password === "string" && req.body.confirm_password.length <= 256
        ? req.body.confirm_password
        : "";

    if (!tokenCheck.valid) {
      return res.status(400).render("auth/reset-password", {
        currentPage: "reset-password",
        title: "Reset Password",
        isLoggedIn: false,
        token: null,
        error: "This password reset link is invalid or has expired.",
        fieldErrors: {},
      });
    }

    const fieldErrors = {};
    if (password.length < 8) {
      fieldErrors.password = "Password must be at least 8 characters long.";
    } else if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[!@#$%^&*])/.test(password)) {
      fieldErrors.password =
        "Password must contain uppercase, lowercase, number, and special character.";
    }

    if (!confirmPassword || password !== confirmPassword) {
      fieldErrors.confirm_password = "Passwords do not match.";
    }

    if (Object.keys(fieldErrors).length > 0) {
      return res.status(422).render("auth/reset-password", {
        currentPage: "reset-password",
        title: "Reset Password",
        isLoggedIn: false,
        token: rawToken,
        error: null,
        fieldErrors,
      });
    }

    const tokenHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    const resetRecord = await PasswordReset.findOne({
      tokenHash,
      expiresAt: { $gt: new Date() },
    });

    if (!resetRecord) {
      return res.status(410).render("auth/reset-password", {
        currentPage: "reset-password",
        title: "Reset Password",
        isLoggedIn: false,
        token: null,
        error: "This password reset link is invalid or has expired.",
      });
    }

    const user = await User.findById(resetRecord.userId).select("+password");

    if (!user) {
      await PasswordReset.deleteOne({ _id: resetRecord._id });

      return res.status(410).render("auth/reset-password", {
        currentPage: "reset-password",
        title: "Reset Password",
        isLoggedIn: false,
        token: null,
        error: "This password reset link is invalid or has expired.",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    user.password = hashedPassword;
    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    await user.save();

    // Delete all reset tokens for this user (single-use)
    await PasswordReset.deleteMany({ userId: user._id });

    console.log("Password successfully reset:", user.email);
    res.redirect("/login?passwordReset=true");
  } catch (error) {
    console.error("Reset password error:", error);
    return res.status(500).render("auth/reset-password", {
      currentPage: "reset-password",
      title: "Reset Password",
      isLoggedIn: false,
      token: null,
      error: "We could not reset your password right now. Please try again.",
    });
  }
};