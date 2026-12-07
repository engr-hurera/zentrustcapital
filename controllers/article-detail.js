const Article = require("../models/Admin/Article.js");
const Category = require("../models/Admin/category.js");
const { formatShortDate, formatFullDate } = require("../helpers/dateFormatter.js");

function getInitials(name = "ZA") {
  const parts = String(name || "ZA").trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => p[0] || "").join("").toUpperCase() || "ZA";
}

exports.articlesDetailPageController = async (req, res, next) => {
  try {
    const slug = req.params.slug;

    // 1. Fetch the article once and populate only the category's name
    const fetchedArticle = await Article.findOne({
      articleSlug: slug,
      articleStatus: "published",
    })
      .populate("category", "name")
      .lean();

    // 2. Extract just the name string (e.g., "drgf")
    const categoryName = fetchedArticle?.category?.name || "Article";
    const formattedDate = formatFullDate(fetchedArticle?.createdAt);
    const authorInitials = getInitials(fetchedArticle?.articleAuthorName);

    console.log("Category Name:", categoryName);
    console.log(fetchedArticle);

const relatedArticles = await Article.find({
      _id: { $ne: fetchedArticle._id }, // Exclude the current article
      articleStatus: "published",
      // category: fetchedArticle.category._id, 
      // Match the same category
    })
      .sort({ createdAt: -1 })
      .limit(3)
      .lean();
    console.log("Related Articles:", relatedArticles);

    res.render("article-detail", {
      currentPage: "article-detail",
      title: fetchedArticle ? fetchedArticle.articleTitle : "Article Not Found",
      isLoggedIn: req.isLoggedIn,
      article: fetchedArticle || null,
      categoryName: categoryName, // Now passes just "drgf"
      formattedDate: formattedDate,
      initials: authorInitials,
      isAdmin: req.isAdmin || false,
      relatedArticles: relatedArticles || [],
    });
  } catch (error) {
    next(error);
  }
}
  
   
