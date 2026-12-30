const mongoose = require("mongoose");
const Article = require("../models/Admin/Article.js");
const Category = require("../models/Admin/category.js");
const { formatShortDate, formatFullDate } = require("../helpers/dateFormatter.js");
const { validateSlugStrict } = require("../utils/inputSanitizer");

function getInitials(name = "ZA") {
  const parts = String(name || "ZA").trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => p[0] || "").join("").toUpperCase() || "ZA";
}

exports.articlesDetailPageController = async (req, res, next) => {
  try {
    const slugCheck = validateSlugStrict(req.params.slug);

    if (!slugCheck.valid) {
      return res.status(400).render("error404", {
        currentPage: "pagenotfound",
        title: "Invalid Article",
        isLoggedIn: req.isLoggedIn,
      });
    }

    // 1. Fetch the article once and populate only the category's name
    const fetchedArticle = await Article.findOne({
      articleSlug: slugCheck.value,
      articleStatus: "published",
    })
      .populate("category", "name")
      .lean();

    if (!fetchedArticle) {
      return res.status(404).render("error404", {
        currentPage: "pagenotfound",
        title: "Article Not Found",
        isLoggedIn: req.isLoggedIn,
      });
    }

    // 2. Extract just the name string
    const categoryName = fetchedArticle.category?.name || "Article";
    const formattedDate = formatFullDate(fetchedArticle.createdAt);
    const authorInitials = getInitials(fetchedArticle.articleAuthorName);

    const relatedFilter = { articleStatus: "published" };
    if (mongoose.isValidObjectId(fetchedArticle._id)) {
      relatedFilter._id = { $ne: fetchedArticle._id };
    }

    const relatedArticles = await Article.find(relatedFilter)
      .sort({ createdAt: -1 })
      .limit(3)
      .lean();

    return res.render("article-detail", {
      currentPage: "article-detail",
      title: fetchedArticle.articleTitle,
      isLoggedIn: req.isLoggedIn,
      article: fetchedArticle,
      categoryName,
      formattedDate,
      initials: authorInitials,
      isAdmin: req.isAdmin || false,
      relatedArticles: relatedArticles || [],
    });
  } catch (error) {
    return next(error);
  }
};
  
   
