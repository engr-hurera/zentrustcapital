const Article = require("../../models/Admin/Article.js");
const Category = require("../../models/Admin/category.js");

function escapeRegex(text = "") {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function renderAddArticleForm(res, req, options = {}) {
  const categories = await Category.find({
    scope: { $in: ["article", "all"] },
    isActive: true,
  })
    .sort({ name: 1 })
    .lean();

  return res.status(options.statusCode || 200).render("admin/addEditArticle", {
    currentPage: "addEditArticle",
    title: "Add Article",
    editing: false,
    categories,
    isLoggedIn: req.session ? req.session.isLoggedIn : req.isLoggedIn,
    error: options.error || null,
    formData: options.formData || {},
  });
}

// ============================================================
// ADD ARTICLE - GET
// ============================================================

exports.getAddArticleController = async (req, res, next) => {
  try {
    await renderAddArticleForm(res, req);
  } catch (error) {
    next(error);
  }
};

// ============================================================
// ADD ARTICLE - POST
// ============================================================

exports.postAddArticleController = async (req, res, next) => {
  try {
    const {
      articleTitle,
      articleCategory,
      newCategoryName,
      articleReadTime,
      articleAuthorName,
      articleTags,
      articleEmoji,
      articleCoverImage,
      articleExcerpt,
      articleKeyTakeaway,
      articleIsFeatured,
      articleStatus,
    } = req.body;
console.log("Received form data:", String(articleStatus));
    const cleanTitle = String(articleTitle || "").trim();

    if (!cleanTitle) {
      return await renderAddArticleForm(res, req, {
        statusCode: 400,
        error: "Article title is required.",
        formData: req.body,
      });
    }

    // 1. Prevent duplicate titles (case-insensitive)
    const existingArticle = await Article.findOne({
      articleTitle: {
        $regex: `^${escapeRegex(cleanTitle)}$`,
        $options: "i",
      },
    }).lean();

    if (existingArticle) {
      return await renderAddArticleForm(res, req, {
        statusCode: 400,
        error: "An article with this title already exists.",
        formData: req.body,
      });
    }

    // 2. Resolve Category ObjectId (new category input overrides dropdown)
    let categoryId = null;
    const cleanNewCategory = String(newCategoryName || "").trim();

    if (cleanNewCategory) {
      const escapedCategory = escapeRegex(cleanNewCategory);
      let existingCategory = await Category.findOne({
        name: new RegExp(`^${escapedCategory}$`, "i"),
        scope: { $in: ["article", "all"] },
      });

      if (!existingCategory) {
        existingCategory = await Category.create({
          name: cleanNewCategory,
          scope: "article",
          isActive: articleStatus !== "draft"? true : false,
        });
      }

      categoryId = existingCategory._id;
    } else if (articleCategory) {
      categoryId = articleCategory;
    }

    // 3. Build structured sections array from form inputs
    const headings = [].concat(
      req.body["articleSectionHeadings[]"] || req.body.articleSectionHeadings || []
    );
    const bodies = [].concat(
      req.body["articleSectionBodies[]"] || req.body.articleSectionBodies || []
    );
    const bulletsRaw = [].concat(
      req.body["articleSectionBullets[]"] || req.body.articleSectionBullets || []
    );

    const sections = headings
      .map((heading, idx) => ({
        heading: String(heading || "").trim(),
        body: String(bodies[idx] || "").trim(),
        bullets: String(bulletsRaw[idx] || "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      }))
      .filter((sec) => sec.heading || sec.body || sec.bullets.length > 0);

    // 4. Normalize tags, read time, checkbox boolean, and status
    const parsedTags = String(articleTags || "")
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);

    const parsedReadTime = Number(articleReadTime);
    const finalReadTime =
      Number.isFinite(parsedReadTime) && parsedReadTime > 0 ? parsedReadTime : 5;

    // 5. Save article to MongoDB
    const createdArticle = await Article.create({
      articleTitle: cleanTitle,
      category: categoryId,
      articleReadTime: finalReadTime,
      articleAuthorName: String(articleAuthorName || "").trim() || "Zain Ahmed",
      articleTags: parsedTags,
      articleEmoji: String(articleEmoji || "").trim() || "📊",
      articleCoverImage: String(articleCoverImage || "").trim(),
      articleExcerpt: String(articleExcerpt || "").trim(),
      articleKeyTakeaway: String(articleKeyTakeaway || "").trim(),
      sections,
      articleIsFeatured: Boolean(articleIsFeatured),
      articleStatus: articleStatus === "draft" ? "draft" : "published",
    });

    console.log("Article added successfully:", createdArticle._id);
    return res.redirect("/articles");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// DELETE ARTICLE
// ============================================================

exports.postArticleDeleteController = async (req, res, next) => {
  try{
const articleId = req.params.id;
const deletedArticle = await Article.findOneAndDelete({
  _id: articleId
});
if (!deletedArticle) {
  return res.status(404).send("Article not found.");
}
res.redirect("/articles");
  }catch(error){
    next(error);
  }
}

// ============================================================
// GET EDIT PAGE ARTICLE
// ============================================================

exports.getEditArticleController = async (req, res, next) => {
  try {
    const articleId = req.params.id;
    const isEditing = req.query.editing === "true";

    if (!isEditing) {
      return res.redirect("/articles");
    }
    const article = await Article.findById(articleId).lean();

    if (!article) {
      return res.status(404).send("Article not found.");
    }

    const categories = await Category.find({
      scope: { $in: ["article", "all"] },
      isActive: true,
    })
      .sort({ name: 1 })
      .lean();

    return res.render("admin/addEditArticle", {
      currentPage: "addEditArticle",
      title: "Edit Article",
      isEditing: true,
      categories,
      isLoggedIn: req.session ? req.session.isLoggedIn : req.isLoggedIn,
      formData: article,
    });
  } catch (error) {
    next(error);
  }
};

// ============================================================
// POST EDIT PAGE ARTICLE
// ============================================================

exports.postEditArticleController = async (req, res, next) => {
  try {
    const {
      articleId,
      articleTitle,
      articleCategory,
      newCategoryName,
      articleReadTime,
      articleAuthorName,
      articleTags,
      articleEmoji,
      articleCoverImage,
      articleExcerpt,
      articleKeyTakeaway,
      articleIsFeatured,
      articleStatus,
    } = req.body;

    const updatedArticle = await Article.findByIdAndUpdate(
      articleId,
      {
        articleTitle,
        articleCategory,
        newCategoryName,
        articleReadTime,
        articleAuthorName,
        articleTags,
        articleEmoji,
        articleCoverImage,
        articleExcerpt,
        articleKeyTakeaway,
        articleIsFeatured,
        articleStatus,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!updatedArticle) {
      return res.status(404).send("Article not found.");
    }

    res.redirect("/articles");
  } catch (error) {
    next(error);
  }
};