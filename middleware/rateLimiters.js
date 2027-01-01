const rateLimit = require("express-rate-limit");


// ============================================================
// GENERAL AUTHENTICATION RATE LIMITER
// ============================================================

exports.authLimiter = rateLimit({

  windowMs: 15 * 60 * 1000,

  max: 20,

  message: {
    success: false,

    message:
      "Too many requests from this IP. Please try again after 15 minutes.",
  },

  standardHeaders: true,

  legacyHeaders: false,

});


// ============================================================
// MT5 CREDENTIAL REVEAL RATE LIMITER (60 / 15 MIN)
// ============================================================

exports.revealSecretLimiter = rateLimit({

  windowMs: 15 * 60 * 1000,

  max: 60,

  message: {
    error:
      "Too many credential reveal requests. Please wait a few minutes and try again.",
  },

  standardHeaders: true,

  legacyHeaders: false,

});


// ============================================================
// LOGIN RATE LIMITER
// ============================================================

exports.loginLimiter = rateLimit({

  windowMs: 15 * 60 * 1000,

  max: 10,

  message: {
    success: false,

    message:
      "Too many login attempts. Please try again later.",
  },

  standardHeaders: true,

  legacyHeaders: false,

});


// ============================================================
// RESEND OTP RATE LIMITER
// ============================================================

exports.resendOtpLimiter = rateLimit({

  windowMs: 60 * 60 * 1000,

  max: 5,

  message: {
    success: false,

    message:
      "Too many OTP resend requests. Please try again later.",
  },

  standardHeaders: true,

  legacyHeaders: false,

});


// ============================================================
// FORGOT PASSWORD RATE LIMITER
// ============================================================
//
// Maximum 5 password-reset requests per hour
// from the same IP.
//
// This is an additional protection layer.
// The controller ALSO prevents abuse by making the
// response generic and replacing previous reset tokens.
// ============================================================

exports.forgotPasswordLimiter = rateLimit({

  windowMs: 60 * 60 * 1000,

  max: 5,

  message: {
    success: false,

    message:
      "Too many password reset requests. Please try again later.",
  },

  standardHeaders: true,

  legacyHeaders: false,

});


// ============================================================
// CONTACT FORM RATE LIMITER
// ============================================================

exports.contactLimiter = rateLimit({

  windowMs: 15 * 60 * 1000,

  max: 5,

  standardHeaders: true,

  legacyHeaders: false,

  handler: (req, res) => {
    return res.status(429).render("contact", {
      currentPage: "contact",
      title: "Contact Us",
      isLoggedIn: req.isLoggedIn,
      successMessage: null,
      errorMessage:
        "Too many messages sent from this IP. Please try again after 15 minutes.",
      formData: {
        name: typeof req.body?.name === "string" ? req.body.name.trim() : "",
        email: typeof req.body?.email === "string" ? req.body.email.trim() : "",
        subject:
          typeof req.body?.subject === "string" ? req.body.subject.trim() : "",
        message:
          typeof req.body?.message === "string" ? req.body.message.trim() : "",
      },
    });
  },

});

// ============================================================
// LIVE CHAT / SUPPORT RATE LIMITERS
// ============================================================

exports.supportChatSendLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: {
    success: false,
    message: "You are sending messages too quickly. Please wait a moment and try again.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

exports.supportChatPollLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  message: {
    success: false,
    message: "Too many chat refresh requests. Please pause briefly.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

exports.supportTypingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: {
    success: false,
    message: "Too many typing updates.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});