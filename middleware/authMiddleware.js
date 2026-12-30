const mongoose = require("mongoose");
const User = require("../models/user");

function isApiRequest(req) {
  return Boolean(
    req.xhr ||
      (req.originalUrl && req.originalUrl.startsWith("/portal/api/")) ||
      (req.headers.accept && req.headers.accept.includes("application/json"))
  );
}

const SUSPENDED_MSG = "Your account has been suspended. Please contact support.";

function clearInvalidSession(req, res, redirectTo = "/login") {
  const isSuspended = Boolean(req._accountSuspended);
  const finalRedirect = isSuspended
    ? `/login?error=${encodeURIComponent(SUSPENDED_MSG)}`
    : redirectTo;
  const statusCode = isSuspended ? 403 : 401;
  const jsonMessage = isSuspended
    ? SUSPENDED_MSG
    : "Your session is no longer valid. Please log in again.";

  req.session.destroy((err) => {
    if (err) {
      console.error("Failed to destroy invalid session:", err);
    }

    res.clearCookie("connect.sid");

    if (isApiRequest(req)) {
      return res.status(statusCode).json({
        success: false,
        message: jsonMessage,
      });
    }

    return res.redirect(finalRedirect);
  });
}

async function loadActiveUser(req, res) {
  if (!req.session || !req.session.isLoggedIn || !req.session.user?.id) {
    return null;
  }

  // Reuse if already loaded earlier in this same request (avoids duplicate DB queries)
  if (req.user) {
    if (req.user.status === "suspended") {
      req._accountSuspended = true;
      return null;
    }
    return req.user;
  }

  if (!mongoose.isValidObjectId(req.session.user.id)) {
    return null;
  }

  const user = await User.findById(req.session.user.id).select(
    "fullName email role status emailVerified lockUntil"
  );

  if (!user) return null;
  if (user.status === "suspended") {
    req._accountSuspended = true;
    return null;
  }
  if (!user.emailVerified) return null;
  if (user.lockUntil && user.lockUntil > Date.now()) return null;

  // Keep session & view locals synced with the live database values
  req.user = user;
  req.session.user = {
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
  };
  res.locals.currentUser = req.session.user;

  return user;
}

exports.isAuthenticated = async (req, res, next) => {
  try {
    if (!req.session || !req.session.isLoggedIn || !req.session.user?.id) {
      if (isApiRequest(req)) {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      if (req.method === "GET") {
        req.session.returnTo = req.originalUrl;
      }

      return res.redirect("/login");
    }

    const user = await loadActiveUser(req, res);

    if (!user) {
      return clearInvalidSession(req, res, "/login");
    }

    return next();
  } catch (error) {
    return next(error);
  }
};

exports.isGuest = async (req, res, next) => {
  try {
    if (req.session && req.session.isLoggedIn && req.session.user?.id) {
      const user = await loadActiveUser(req, res);

      if (!user) {
        return req.session.destroy(() => {
          res.clearCookie("connect.sid");
          next();
        });
      }

      const isAdmin = user.role === "admin";
      return res.redirect(isAdmin ? "/admin/portal" : "/portal/dashboard");
    }

    return next();
  } catch (error) {
    return next(error);
  }
};

exports.isRole = (...roles) => {
  const allowedRoles = roles.flat();

  return async (req, res, next) => {
    try {
      if (!req.session || !req.session.isLoggedIn || !req.session.user?.id) {
        if (isApiRequest(req)) {
          return res.status(401).json({
            success: false,
            message: "Authentication required.",
          });
        }
        return res.redirect("/login");
      }

      const user = await loadActiveUser(req, res);

      if (!user) {
        return clearInvalidSession(req, res, "/login");
      }

      if (allowedRoles.includes(user.role)) {
        return next();
      }

      if (isApiRequest(req)) {
        return res.status(403).json({
          success: false,
          message: "Forbidden – insufficient permissions.",
        });
      }

      return res.status(403).send("Forbidden – insufficient permissions");
    } catch (error) {
      return next(error);
    }
  };
};