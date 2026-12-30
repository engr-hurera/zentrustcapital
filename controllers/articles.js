const Article = require("../models/Admin/Article.js");
const Category = require("../models/Admin/category.js");
const { formatShortDate, formatFullDate } = require("../helpers/dateFormatter.js");
const { cleanOptionalText, escapeRegexLiteral } = require("../utils/inputSanitizer");

const ALLOWED_SORTS = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  title: { articleTitle: 1 },
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toCategorySlug(name = "") {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "");
}

function getInitials(name = "ZA") {
  const parts = String(name || "ZA").trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => p[0] || "").join("").toUpperCase() || "ZA";
}

function enrichArticle(article) {
  const categoryName =
    article.category && article.category.name ? article.category.name : "General";

  return {
    ...article,
    categoryName,
    catKey: toCategorySlug(categoryName),
    shortDate: formatShortDate(article.createdAt),
    fullDate: formatFullDate(article.createdAt),
    authorInitials: getInitials(article.articleAuthorName),
  };
}

exports.articlesPageController = async (req, res, next) => {
  try {
    const articleQuery = { articleStatus: "published" };
    const safeSearch = cleanOptionalText(req.query.q, 80, false);
    if (safeSearch) {
      const safePattern = new RegExp(escapeRegexLiteral(safeSearch), "i");
      articleQuery.articleTitle = { $regex: safePattern };
    }

    const sortKey = typeof req.query.sort === "string" ? req.query.sort : "";
    const sortOption = ALLOWED_SORTS[sortKey] || { createdAt: -1 };

    const [rawArticles, rawCategories] = await Promise.all([
      Article.find(articleQuery)
        .populate("category", "name")
        .sort(sortOption)
        .lean(),
      Category.find({
        scope: { $in: ["article", "all"] },
        isActive: true,
      })
        .sort({ name: 1 })
        .lean(),
    ]);

    const articles = rawArticles.map(enrichArticle);
    const categories = rawCategories.map((cat) => ({
      ...cat,
      slugKey: toCategorySlug(cat.name),
    }));

    const featuredArticle =
      articles.find((item) => item.articleIsFeatured) || null;

    const gridArticles = featuredArticle
      ? articles.filter(
          (item) => String(item._id) !== String(featuredArticle._id)
        )
      : articles;

    return res.render("articles", {
      currentPage: "articles",
      title: "Insights",
      isLoggedIn: req.session ? req.session.isLoggedIn : req.isLoggedIn,
      featuredArticle,
      articles: gridArticles,
      categories,
    });
  } catch (error) {
    return next(error);
  }
};


