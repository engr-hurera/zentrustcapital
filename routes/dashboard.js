const express = require("express");
const path = require("path");

const rootdir = require("../utils/pathutils");

const dashboardController = require(
  path.join(rootdir, "controllers", "dashboard"),
);
const authMiddleware = require(
  path.join(rootdir, "middleware", "authMiddleware"),
);

const dashboardRouter = express.Router();

/*
|--------------------------------------------------------------------------
| User Dashboard
|--------------------------------------------------------------------------
| Authentication and role checks are scoped to these routes.
|--------------------------------------------------------------------------
*/

dashboardRouter.get(
  "/dashboard",
  authMiddleware.isAuthenticated,
  dashboardController.clientDashboardController,
);

/*
|--------------------------------------------------------------------------
| Admin Dashboard
|--------------------------------------------------------------------------
| Admin dashboard access is restricted to admin users.
|--------------------------------------------------------------------------
*/

dashboardRouter.get(
  "/dashboard/admin",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  dashboardController.adminDashboardController,
);

module.exports = dashboardRouter;
