const express = require("express");
const session = require("express-session");
const MongoDBStore = require("connect-mongodb-session")(session);
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");

// Load environment variables
require("dotenv").config();

const app = express();

// Single source of truth for brand identity (.env-driven; sole fallback in repo)
const SITE_NAME = String(process.env.SITE_NAME || "Cash Market").trim() || "Cash Market";
const SITE_SHORT_NAME =
  String(process.env.SITE_SHORT_NAME || "CM").trim().toUpperCase().slice(0, 6) || "CM";

const { setBrandConfig: setEmailBrandConfig } = require("./services/emailServices.js");
const {
  setBrandConfig: setPortalBrandConfig,
  attachSiteBrandContext,
} = require("./middleware/portalContext.js");

setEmailBrandConfig({ siteName: SITE_NAME, siteShortName: SITE_SHORT_NAME });
setPortalBrandConfig({ siteName: SITE_NAME, siteShortName: SITE_SHORT_NAME });
app.locals.siteName = SITE_NAME;
app.locals.siteShortName = SITE_SHORT_NAME;

const rootdir = require("./utils/pathutils.js");
const { connectMongo } = require("./utils/databaseutil.js");
const { startKycReminderScheduler } = require("./services/kycReminderScheduler");


// Routers
const homePageRouter = require("./routes/home.js");
const brokerPageRouter = require("./routes/brokers.js");
const ibProgramPageRouter = require("./routes/ib-program.js");
const marketsPageRouter = require("./routes/markets.js");
const educationPageRouter = require("./routes/education.js");
const articlesPageRouter = require("./routes/articles.js");
const faqPageRouter = require("./routes/faq.js");
const authRouterPageRouter = require("./routes/authRouter.js");
const openAccountPageRouter = require("./routes/open-account.js");
const privacyPageRouter = require("./routes/privacy.js");
const termsPageRouter = require("./routes/terms.js");
const cookiesPageRouter = require("./routes/cookies.js");
const contactPageRouter = require("./routes/contact.js");
const compareBrokersPageRouter = require("./routes/compare-brokers.js");
const brokerReviewRouter = require("./routes/broker-review.js");
const aboutReviewRouter = require("./routes/about.js");
const dashboardPageRouter = require("./routes/dashboard.js");
const signalsPageRouter = require("./routes/signals.js");
const addEditBroker = require("./routes/admin/addEditBroker.js");
const addEditArticle = require("./routes/admin/addEditArticle.js");
const privateFilesRouter = require("./routes/privateFiles.js");
const portalRoutes = require("./routes/portalRoutes.js");

// Error Controller
const pageNotFoundRouter = require("./controllers/error404.js");

const PORT =
  process.env.NODE_ENV === "production" ? process.env.PORT || 3000 : 3000;
const DB_PATH = process.env.MONGO_URI;

// Trust proxy (recommended for production)
app.set("trust proxy", 1);

// Security Headers
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://fonts.googleapis.com",
          "https://cdnjs.cloudflare.com",
        ],
        fontSrc: [
          "'self'",
          "data:",
          "https://fonts.gstatic.com",
          "https://cdnjs.cloudflare.com",
        ],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        upgradeInsecureRequests: [],
      },
    },
  })
);

// Body Parsers
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Global Input Guard (blocks $, dotted, and prototype-pollution keys + strips invisible Unicode chars)
const { createRequestSanitizer } = require("./utils/inputSanitizer.js");
app.use(createRequestSanitizer());

// Static Files
app.use(express.static(path.join(rootdir, "Public")));

// View Engine
app.set("view engine", "ejs");
app.set("views", path.join(rootdir, "views"));

// Ensure a real session secret exists in production; use an ephemeral secret in dev if unset
const SESSION_SECRET = process.env.SESSION_SECRET
  ? process.env.SESSION_SECRET
  : process.env.NODE_ENV === "production"
    ? (() => {
        throw new Error("FATAL: SESSION_SECRET is required.");
      })()
    : crypto.randomBytes(32).toString("hex");

if (!process.env.SESSION_SECRET) {
  console.warn(
    "⚠️ SESSION_SECRET not set — using an ephemeral in-memory secret for development."
  );
}

// Mongo Session Store (falls back to in-memory store when MONGO_URI is not configured)
let store;
if (DB_PATH) {
  store = new MongoDBStore({
    uri: DB_PATH,
    collection: "sessions",
  });

  store.on("error", (error) => {
    console.error("❌ Session Store Error:", error);
  });
} else {
  console.warn(
    "⚠️ MONGO_URI not set — using express-session in-memory store."
  );
}

// Session Middleware
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    ...(store ? { store } : {}),
    cookie: {
      maxAge: 1000 * 60 * 60 * 24, // 1 day
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  })
);

// Make session values & basePath available everywhere
app.use((req, res, next) => {
  req.isLoggedIn = !!req.session.isLoggedIn;

  res.locals.isAuthenticated = !!req.session.isLoggedIn;
  res.locals.currentUser = req.session.user || null;

  const isAdmin =
    res.locals.isAuthenticated &&
    (res.locals.currentUser === "admin" || res.locals.currentUser?.role === "admin");

  res.locals.basePath = isAdmin ? "/admin" : "";

  next();
});

app.use(attachSiteBrandContext);

/* ============================================================
   AUTH ROUTES (Accessible via both / and /admin)
============================================================ */
app.use("/admin", authRouterPageRouter);
app.use("/", authRouterPageRouter);

/* ============================================================
   ADMIN ROOT REDIRECT (Prevents duplicate homepage at /admin/)
============================================================ */
app.get(["/admin", "/admin/"], (req, res) => {
  const isAuthed = Boolean(req.session?.isLoggedIn && req.session?.user?.id);
  if (!isAuthed) {
    return res.redirect("/login");
  }
  const role = req.session?.user?.role;
  if (role === "admin" || req.session?.user === "admin") {
    return res.redirect("/admin/portal");
  }
  return res.status(403).send("Forbidden – insufficient permissions");
});

const publicPageRouters = [
  homePageRouter,
  brokerPageRouter,
  ibProgramPageRouter,
  marketsPageRouter,
  educationPageRouter,
  articlesPageRouter,
  faqPageRouter,
  openAccountPageRouter,
  privacyPageRouter,
  termsPageRouter,
  cookiesPageRouter,
  contactPageRouter,
  compareBrokersPageRouter,
  brokerReviewRouter,
  aboutReviewRouter,
  signalsPageRouter,
];

/* ============================================================
   PORTAL & ADMIN SHELL ROUTES
   Mounted before /admin publicPageRouters so /admin/brokers,
   /admin/articles, /admin/education, and /admin/signals render
   inside the Admin Left-Sidebar Portal Shell.
============================================================ */
app.use(portalRoutes);

app.use("/admin", publicPageRouters);
app.use("/", publicPageRouters);

/* ============================================================
   PROTECTED USER ROUTES (Middleware is scoped to dashboard paths)
============================================================ */
app.use("/admin", dashboardPageRouter);
app.use("/", dashboardPageRouter);

/* ============================================================
   ADMIN ROUTES (Middleware is scoped to each admin endpoint)
============================================================ */
app.use(addEditBroker);
app.use(addEditArticle);
app.use(privateFilesRouter);

/* ============================================================
   404 HANDLER
============================================================ */
app.use(pageNotFoundRouter.pageNotFoundController);

/* ============================================================
   GLOBAL ERROR HANDLING MIDDLEWARE
============================================================ */
app.use((err, req, res, next) => {
  console.error("=== PRODUCTION SERVER ERROR LOG ===");
  console.error(err.stack);
  console.error("===================================");

  const isMongoOffline =
    err?.name === "MongooseError" ||
    err?.name === "MongoNetworkError" ||
    err?.name === "MongoServerSelectionError" ||
    (typeof err?.message === "string" &&
      (err.message.includes("buffering timed out") ||
        err.message.includes("Client must be connected")));

  if (isMongoOffline) {
    console.warn("⚠️ Database offline — request failed gracefully.");
    return res.status(503).json({
      success: false,
      message: "Database is not connected. Please configure MONGO_URI and try again.",
    });
  }

  const statusCode = err.status || 500;

  return res.status(statusCode).json({
    success: false,
    message: "Something went wrong on our servers. Please try again later.",
  });
});

/* ============================================================
   START SERVER
============================================================ */
connectMongo().then((connected) => {
  if (connected) {
    console.log("✅ MongoDB Connected");
    startKycReminderScheduler();
  } else {
    console.warn("⚠️ Starting server without an active MongoDB connection.");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 Server running at http://0.0.0.0:${PORT}`);
  });
});
