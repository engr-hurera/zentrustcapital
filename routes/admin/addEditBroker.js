const express = require("express");
const path = require("path");

const rootdir = require("../../utils/pathutils");

const addEditBrokerController = require(
  path.join(rootdir, "controllers", "admin", "addEditbroker.js"),
);
const authMiddleware = require(
  path.join(rootdir, "middleware", "authMiddleware"),
);

const addEditBrokerRouter = express.Router();

/*
|--------------------------------------------------------------------------
| Broker Management (Admin Only)
|--------------------------------------------------------------------------
| Authentication and authorization are applied only to these endpoints.
|--------------------------------------------------------------------------
*/

addEditBrokerRouter.get(
  "/admin/add-broker",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  addEditBrokerController.getAddBrokerController,
);

addEditBrokerRouter.post(
  "/admin/add-broker",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  addEditBrokerController.postAddBrokerController,
);

addEditBrokerRouter.get(
  "/admin/edit-broker/:h",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  addEditBrokerController.getEditBrokerController,
);

addEditBrokerRouter.post(
  "/admin/edit-broker",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  addEditBrokerController.postEditBrokerController,
);

addEditBrokerRouter.post(
  "/admin/delete-broker/:h",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  addEditBrokerController.postDeleteBrokerController,
);

module.exports = addEditBrokerRouter;
