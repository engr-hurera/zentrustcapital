const express = require("express");
const session = require("express-session");
const MongoDBStore = require("connect-mongodb-session")(session);
const helmet = require("helmet");
const path = require("path");

// Load environment variables
require("dotenv").config();

const app = express();

const rootdir = require("./utils/pathutils.js");
const { connectMongo } = require("./utils/databaseutil.js");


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

// Error Controller
const pageNotFoundRouter = require("./controllers/error404.js");

const PORT = process.env.PORT || 3000;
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
        upgradeInsecureRequests:
          process.env.NODE_ENV === "production" ? [] : null,
      },
    },
  })
);

// Body Parsers
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Static Files
app.use(express.static(path.join(rootdir, "Public")));

// View Engine
app.set("view engine", "ejs");
app.set("views", path.join(rootdir, "views"));

// Ensure a real session secret exists in production
if (process.env.NODE_ENV === "production" && !process.env.SESSION_SECRET) {
  throw new Error("FATAL: SESSION_SECRET is required in production.");
}

// Mongo Session Store
const store = new MongoDBStore({
  uri: DB_PATH,
  collection: "sessions",
});

store.on("error", (error) => {
  console.error("❌ Session Store Error:", error);
});

// Session Middleware
app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev-only-insecure-secret",
    resave: false,
    saveUninitialized: false,
    store,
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

  // Automatically keep /admin in the URL for logged-in admins only
  if (
    isAdmin &&
    req.method === "GET" &&
    !req.path.startsWith("/admin") &&
    !req.path.startsWith("/logout")
  ) {
    return res.redirect("/admin" + req.originalUrl);
  }

  next();
});

/* ============================================================
   PUBLIC ROUTES (Accessible via both / and /admin)
============================================================ */
app.use("/admin", authRouterPageRouter);
app.use("/", authRouterPageRouter);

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

  const statusCode = err.status || 500;

  return res.status(statusCode).json({
    success: false,
    message: "Something went wrong on our servers. Please try again later.",
  });
});

/* ============================================================
   START SERVER
============================================================ */
connectMongo()
  .then(() => {
    console.log("✅ MongoDB Connected");

    app.listen(PORT, () => {
      console.log(`🚀 Server running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed");
    console.error(err);
  });
