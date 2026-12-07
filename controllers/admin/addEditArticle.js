const mongoose = require("mongoose");
const Article = require("../../models/Admin/Article.js");
const Category = require("../../models/Admin/category.js");

function escapeRegex(text = "") {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return rawTags.map((tag) => String(tag).trim()).filter(Boolean);
  }
  return String(rawTags || "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function parseSections(body = {}) {
  const headings = [].concat(
    body["articleSectionHeadings[]"] || body.articleSectionHeadings || []
  );
  const bodies = [].concat(
    body["articleSectionBodies[]"] || body.articleSectionBodies || []
  );
  const bulletsRaw = [].concat(
    body["articleSectionBullets[]"] || body.articleSectionBullets || []
  );

  const count = Math.max(headings.length, bodies.length, bulletsRaw.length);
  const sections = [];

  for (let idx = 0; idx < count; idx++) {
    const heading = String(headings[idx] || "").trim();
    const textBody = String(bodies[idx] || "").trim();
    const bullets = String(bulletsRaw[idx] || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (heading || textBody || bullets.length > 0) {
      sections.push({ heading, body: textBody, bullets });
    }
  }

  return sections;
}

function buildArticlePayload(body = {}) {
  const parsedReadTime = Number(body.articleReadTime);
  const finalReadTime =
    Number.isFinite(parsedReadTime) && parsedReadTime > 0 ? parsedReadTime : 5;

  return {
    articleTitle: String(body.articleTitle || "").trim(),
    articleReadTime: finalReadTime,
    articleAuthorName:
      String(body.articleAuthorName || "").trim() || "Zain Ahmed",
    articleTags: parseTags(body.articleTags),
    articleEmoji: String(body.articleEmoji || "").trim() || "📊",
    articleCoverImage: String(body.articleCoverImage || "").trim(),
    articleExcerpt: String(body.articleExcerpt || "").trim(),
    articleKeyTakeaway: String(body.articleKeyTakeaway || "").trim(),
    sections: parseSections(body),
    articleIsFeatured: Boolean(body.articleIsFeatured),
    articleStatus: body.articleStatus === "draft" ? "draft" : "published",
  };
}

async function resolveCategoryId({ newCategoryName, articleCategory }) {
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
        isActive: true,
      });
    }

    return existingCategory._id;
  }

  if (articleCategory && mongoose.isValidObjectId(articleCategory)) {
    return articleCategory;
  }

  return null;
}

async function renderArticleForm(res, req, options = {}) {
  const categories = await Category.find({
    scope: { $in: ["article", "all"] },
    isActive: true,
  })
    .sort({ name: 1 })
    .lean();

  const isEditing = Boolean(options.isEditing);
  const rawFormData = options.formData || {};

  // Always guarantee at least 1 section box so EJS never crashes on .forEach()
  const safeSections =
    Array.isArray(rawFormData.sections) && rawFormData.sections.length > 0
      ? rawFormData.sections
      : [{ heading: "", body: "", bullets: [] }];

  const formData = {
    ...rawFormData,
    articleTags: parseTags(rawFormData.articleTags),
    sections: safeSections,
  };

  return res.status(options.statusCode || 200).render("admin/addEditArticle", {
    currentPage: "addEditArticle",
    title: isEditing ? "Edit Article" : "Add Article",
    isEditing,
    categories,
    isLoggedIn: req.session ? req.session.isLoggedIn : req.isLoggedIn,
    error: options.error || null,
    formData,
  });
}

// ============================================================
// ADD ARTICLE - GET
// ============================================================

exports.getAddArticleController = async (req, res, next) => {
  try {
    await renderArticleForm(res, req, { isEditing: false });
  } catch (error) {
    next(error);
  }
};

// ============================================================
// ADD ARTICLE - POST
// ============================================================

exports.postAddArticleController = async (req, res, next) => {
  try {
    const payload = buildArticlePayload(req.body);

    if (!payload.articleTitle) {
      return await renderArticleForm(res, req, {
        statusCode: 400,
        isEditing: false,
        error: "Article title is required.",
        formData: { ...payload, category: req.body.articleCategory || null },
      });
    }

    // Prevent duplicate titles (case-insensitive)
    const existingArticle = await Article.findOne({
      articleTitle: {
        $regex: `^${escapeRegex(payload.articleTitle)}$`,
        $options: "i",
      },
    }).lean();

    if (existingArticle) {
      return await renderArticleForm(res, req, {
        statusCode: 400,
        isEditing: false,
        error: "An article with this title already exists.",
        formData: { ...payload, category: req.body.articleCategory || null },
      });
    }

    const categoryId = await resolveCategoryId({
      newCategoryName: req.body.newCategoryName,
      articleCategory: req.body.articleCategory,
    });

    const createdArticle = await Article.create({
      ...payload,
      category: categoryId,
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
  try {
    const articleId = req.params.id;

    if (!mongoose.isValidObjectId(articleId)) {
      return res.status(400).send("Invalid article ID.");
    }

    const deletedArticle = await Article.findByIdAndDelete(articleId);

    if (!deletedArticle) {
      return res.status(404).send("Article not found.");
    }

    // Only remove the category if no other article still uses it
    if (deletedArticle.category) {
      const stillUsed = await Article.exists({
        category: deletedArticle.category,
      });

      if (!stillUsed) {
        await Category.findByIdAndDelete(deletedArticle.category);
      }
    }

    return res.redirect("/articles");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// EDIT ARTICLE - GET
// ============================================================

exports.getEditArticleController = async (req, res, next) => {
  try {
    const articleId = req.params.id;
    const isEditing = req.query.editing === "true";

    if (!isEditing) {
      return res.redirect("/articles");
    }

    if (!mongoose.isValidObjectId(articleId)) {
      return res.status(400).send("Invalid article ID.");
    }

    const article = await Article.findById(articleId).lean();

    if (!article) {
      return res.status(404).send("Article not found.");
    }

    return await renderArticleForm(res, req, {
      isEditing: true,
      formData: article,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// EDIT ARTICLE - POST
// ============================================================

exports.postEditArticleController = async (req, res, next) => {
  try {
    const { articleId } = req.body;

    if (!mongoose.isValidObjectId(articleId)) {
      return res.status(400).send("Invalid article ID.");
    }

    const payload = buildArticlePayload(req.body);

    if (!payload.articleTitle) {
      return await renderArticleForm(res, req, {
        statusCode: 400,
        isEditing: true,
        error: "Article title is required.",
        formData: {
          ...payload,
          _id: articleId,
          category: req.body.articleCategory || null,
        },
      });
    }

    // Prevent duplicate titles on OTHER articles
    const duplicateArticle = await Article.findOne({
      _id: { $ne: articleId },
      articleTitle: {
        $regex: `^${escapeRegex(payload.articleTitle)}$`,
        $options: "i",
      },
    }).lean();

    if (duplicateArticle) {
      return await renderArticleForm(res, req, {
        statusCode: 400,
        isEditing: true,
        error: "Another article with this title already exists.",
        formData: {
          ...payload,
          _id: articleId,
          category: req.body.articleCategory || null,
        },
      });
    }

    const categoryId = await resolveCategoryId({
      newCategoryName: req.body.newCategoryName,
      articleCategory: req.body.articleCategory,
    });

    const updatedArticle = await Article.findByIdAndUpdate(
      articleId,
      {
        ...payload,
        category: categoryId,
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!updatedArticle) {
      return res.status(404).send("Article not found.");
    }

    return res.redirect("/articles");
  } catch (error) {
    return next(error);
  }
};