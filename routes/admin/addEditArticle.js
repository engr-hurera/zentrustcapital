const express = require("express");
const path = require("path");

const rootdir = require("../../utils/pathutils");

const addEditArticleController = require(
  path.join(rootdir, "controllers", "admin", "addEditArticle.js"),
);
const authMiddleware = require(
  path.join(rootdir, "middleware", "authMiddleware"),
);
const { attachPortalContext } = require(
  path.join(rootdir, "middleware", "portalContext"),
);

const addEditArticleRouter = express.Router();

/*
|--------------------------------------------------------------------------
| Article Management (Admin Only)
|--------------------------------------------------------------------------
| Authentication and authorization are applied only to these endpoints.
|--------------------------------------------------------------------------
*/

addEditArticleRouter.get(
  "/admin/add-article",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  attachPortalContext,
  addEditArticleController.getAddArticleController,
);
addEditArticleRouter.post(
  "/admin/add-article",
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  attachPortalContext,
  addEditArticleController.postAddArticleController,
);
addEditArticleRouter.post(
  '/admin/delete-article/:id', 
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  addEditArticleController.postArticleDeleteController
);
addEditArticleRouter.get(
  '/admin/edit-article/:id', 
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  attachPortalContext,
  addEditArticleController.getEditArticleController
);
addEditArticleRouter.post(
  '/admin/edit-article',
  authMiddleware.isAuthenticated,
  authMiddleware.isRole("admin"),
  attachPortalContext,
  addEditArticleController.postEditArticleController
);

module.exports = addEditArticleRouter;
