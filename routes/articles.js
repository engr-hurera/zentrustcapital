const path = require('path');
const rootdir = require('../utils/pathutils');
const getArticlesPage = require(path.join(rootdir, 'controllers', 'articles'));
const getArticleDetailPage = require(path.join(rootdir, 'controllers', 'article-detail'));
const express = require('express');

const articlesPageRouter = express.Router();
articlesPageRouter.get('/articles', getArticlesPage.articlesPageController);
articlesPageRouter.get('/article-detail/:slug', getArticleDetailPage.articlesDetailPageController);
articlesPageRouter.get('/admin/article-detail/:slug', getArticleDetailPage.articlesDetailPageController);

module.exports = articlesPageRouter;