// ============================================================
// GOOGLE AUTH CONTROLLER
// ============================================================

const crypto = require("crypto");

const googleOAuth2Client = require("../config/googleAuth");
const User = require("../models/user.js");
const AuditLog = require("../models/AuditLog");
const { normalizeEmail } = require("../helpers/emailNormalizer");
const countryList = require("../helpers/countries");
const {
  validatePhoneStrict,
  validateCountryStrict,
  cleanOptionalText,
  extractClientIp,
  recordUserIp,
} = require("../utils/inputSanitizer");

// ============================================================
// HELPERS
// ============================================================

function writeAuthAuditLog(req, actorId, action) {
  if (!actorId) return;
  const detailsPayload = JSON.stringify({
    ip: extractClientIp(req),
    userAgent: cleanOptionalText(req.get("user-agent"), 180, false),
  });
  AuditLog.create({
    actor: actorId,
    action,
    targetType: "User",
    targetId: String(actorId),
    details: detailsPayload,
  }).catch((err) => {
    console.error("Google Auth AuditLog write failed:", err.message);
  });
}

function isSafeStateMatch(savedState, returnedState) {
  if (typeof savedState !== "string" || typeof returnedState !== "string") {
    return false;
  }

  const savedBuf = Buffer.from(savedState, "utf8");
  const returnedBuf = Buffer.from(returnedState, "utf8");

  if (savedBuf.length !== returnedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(savedBuf, returnedBuf);
}

function renderLoginError(res, statusCode, message) {
  return res.status(statusCode).render("auth/login", {
    currentPage: "login",
    title: "Login",
    isLoggedIn: false,
    errors: {
      email: {
        msg: message,
      },
    },
    oldInput: null,
  });
}

// ============================================================
// START GOOGLE SIGN-IN
// ============================================================

exports.startGoogleAuth = (req, res, next) => {
  const state = crypto.randomBytes(32).toString("hex");
  req.session.googleOAuthState = state;

  const scopes = ["openid", "email", "profile"];

  const authorizationUrl = googleOAuth2Client.generateAuthUrl({
    access_type: "online",
    scope: scopes,
    state,
    prompt: "select_account",
  });

  // Save OAuth state to MongoDB session store BEFORE redirecting to Google
  req.session.save((err) => {
    if (err) {
      return next(err);
    }

    return res.redirect(authorizationUrl);
  });
};

// ============================================================
// GOOGLE CALLBACK
// ============================================================

exports.googleAuthCallback = async (req, res, next) => {
  try {
    if (req.query.error) {
      console.log("Google OAuth error:", req.query.error);
      return res.redirect("/login");
    }

    // Verify OAuth state (timing-safe) and consume it immediately
    const savedState = req.session.googleOAuthState;
    const returnedState = req.query.state;
    delete req.session.googleOAuthState;

    if (!isSafeStateMatch(savedState, returnedState)) {
      console.warn("Google OAuth state mismatch.");
      return renderLoginError(
        res,
        400,
        "Your Google sign-in session expired or was invalid. Please try again."
      );
    }

    const code = req.query.code;
    if (!code) {
      return renderLoginError(
        res,
        400,
        "Google authentication code was not provided. Please try again."
      );
    }

    // Exchange authorization code for tokens
    const { tokens } = await googleOAuth2Client.getToken(code);

    if (!tokens || !tokens.id_token) {
      return renderLoginError(
        res,
        400,
        "Google did not return a valid identity token. Please try again."
      );
    }

    // Verify Google's ID token
    const ticket = await googleOAuth2Client.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();

    if (!payload || !payload.email || payload.email_verified !== true) {
      return renderLoginError(
        res,
        400,
        "Your Google account email could not be verified."
      );
    }

    const googleEmail = normalizeEmail(payload.email);
    const googleName = String(payload.name || "Google User").trim();

    // Find existing account
    const user = await User.findOne({ email: googleEmail });

    // ========================================================
    // EXISTING ACCOUNT
    // ========================================================

    if (user) {
      // 1. Block suspended accounts (matches local login security)
      if (user.status === "suspended") {
        return renderLoginError(
          res,
          403,
          "Your account has been suspended. Please contact support."
        );
      }

      // 2. Respect temporary login lockout
      if (user.lockUntil && user.lockUntil > Date.now()) {
        const minutesLeft = Math.ceil((user.lockUntil - Date.now()) / 60000);
        return renderLoginError(
          res,
          429,
          `Account temporarily locked. Try again in ${minutesLeft} minute(s).`
        );
      }

      // 3. Reset expired lockout counters and ensure emailVerified is true
      let needsSave = false;

      if (!user.emailVerified) {
        user.emailVerified = true;
        needsSave = true;
      }

      if (user.failedLoginAttempts > 0 || user.lockUntil) {
        user.failedLoginAttempts = 0;
        user.lockUntil = undefined;
        needsSave = true;
      }

      if (needsSave) {
        await user.save();
      }

      return loginWithGoogleSession(req, res, next, user);
    }

    // ========================================================
    // NEW GOOGLE USER -> COLLECT REQUIRED PHONE & COUNTRY
    // ========================================================

    req.session.googleSignup = {
      email: googleEmail,
      fullName: googleName,
      googleId: payload.sub,
    };

    return req.session.save((err) => {
      if (err) {
        return next(err);
      }

      return res.redirect("/google-signup");
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// GOOGLE SESSION LOGIN
// ============================================================

function loginWithGoogleSession(req, res, next, user) {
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
      return next(err);
    }

    req.session.isLoggedIn = true;
    req.session.user = {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
    };

    req.session.save((err) => {
      if (err) {
        return next(err);
      }

      writeAuthAuditLog(req, user._id, "USER_LOGIN_GOOGLE");
      void recordUserIp(User, user._id, extractClientIp(req), { isLogin: true });
      console.log("Google login success:", user.email);
      return res.redirect(redirectTarget);
    });
  });
}

// ============================================================
// GOOGLE SIGNUP COMPLETION PAGE
// ============================================================

exports.getGoogleSignupController = (req, res) => {
  const googleSignup = req.session.googleSignup;

  if (!googleSignup) {
    return res.redirect("/login");
  }

  return res.render("auth/google-signup", {
    currentPage: "google-signup",
    title: "Complete Your Account",
    isLoggedIn: false,
    googleSignup,
    countryList,
    errors: null,
    oldInput: {
      phone: "",
      country: "",
      terms: false,
    },
  });
};

// ============================================================
// COMPLETE GOOGLE SIGNUP
// ============================================================

exports.postGoogleSignupController = async (req, res, next) => {
  try {
    const googleSignup = req.session.googleSignup;

    if (!googleSignup) {
      return res.redirect("/login");
    }

    const phoneCheck = validatePhoneStrict(req.body?.phone);
    const countryCheck = validateCountryStrict(req.body?.country);
    const phone = phoneCheck.valid ? phoneCheck.value : cleanOptionalText(req.body?.phone, 32, false);
    const country = countryCheck.valid ? countryCheck.value.toUpperCase() : cleanOptionalText(req.body?.country, 64, false);
    const termsAccepted = req.body?.terms === "true";

    // Defensive validation for required fields
    const errors = {};

    if (!phoneCheck.valid) {
      errors.phone = { msg: phoneCheck.reason || "Phone/WhatsApp number is required." };
    }

    if (!countryCheck.valid) {
      errors.country = { msg: "Please select your country." };
    }

    if (!termsAccepted) {
      errors.terms = {
        msg: "You must accept the Terms & Conditions and Privacy Policy.",
      };
    }

    if (Object.keys(errors).length > 0) {
      return res.status(422).render("auth/google-signup", {
        currentPage: "google-signup",
        title: "Complete Your Account",
        isLoggedIn: false,
        googleSignup,
        countryList,
        errors,
        oldInput: {
          phone,
          country,
          terms: termsAccepted,
        },
      });
    }

    // Re-check database in case account was created in parallel
    const existingUser = await User.findOne({ email: googleSignup.email });

    if (existingUser) {
      delete req.session.googleSignup;
      return req.session.save((err) => {
        if (err) {
          return next(err);
        }
        return res.redirect("/login");
      });
    }

    const signupIp = extractClientIp(req);
    const user = await User.create({
      fullName: cleanOptionalText(googleSignup.fullName, 80, false) || "Google User",
      email: googleSignup.email,
      password: undefined,
      phone,
      country,
      emailVerified: true,
      status: "active",
      authProvider: "google",
      role: "user",
      registrationIp: signupIp,
      lastLoginIp: signupIp,
      knownIps: signupIp ? [signupIp] : [],
    });

    delete req.session.googleSignup;

    return loginWithGoogleSession(req, res, next, user);
  } catch (error) {
    return next(error);
  }
};