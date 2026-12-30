const mongoose = require("mongoose");
const Article = require("../../models/Admin/Article.js");
const Category = require("../../models/Admin/category.js");
const {
  sanitizeStrictText,
  cleanOptionalText,
  escapeRegexLiteral,
  validateObjectIdStrict,
  validateSafeMediaUrl,
} = require("../../utils/inputSanitizer.js");

function escapeRegex(text = "") {
  return escapeRegexLiteral(text);
}

function parseTags(rawTags) {
  const list = Array.isArray(rawTags)
    ? rawTags
    : typeof rawTags === "string"
      ? rawTags.split(",")
      : [];
  return list
    .map((tag) => cleanOptionalText(tag, 40, false))
    .filter(Boolean)
    .slice(0, 16);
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

  const count = Math.min(
    Math.max(headings.length, bodies.length, bulletsRaw.length),
    30
  );
  const sections = [];

  for (let idx = 0; idx < count; idx++) {
    const heading = cleanOptionalText(headings[idx], 200, false);
    const textBody = cleanOptionalText(bodies[idx], 10000, true);
    const bullets =
      typeof bulletsRaw[idx] === "string"
        ? bulletsRaw[idx]
            .split(/\r?\n/)
            .map((line) => cleanOptionalText(line, 400, false))
            .filter(Boolean)
            .slice(0, 30)
        : [];

    if (heading || textBody || bullets.length > 0) {
      sections.push({ heading, body: textBody, bullets });
    }
  }

  return sections;
}

function buildArticlePayload(body = {}) {
  const parsedReadTime = Number(body.articleReadTime);
  const finalReadTime =
    Number.isFinite(parsedReadTime) && parsedReadTime > 0 && parsedReadTime <= 180
      ? Math.round(parsedReadTime)
      : 5;

  const rawCover = cleanOptionalText(body.articleCoverImage, 1024, false);
  const coverCheck = rawCover ? validateSafeMediaUrl(rawCover) : { valid: true, value: "" };

  return {
    articleTitle: cleanOptionalText(body.articleTitle, 200, false),
    articleReadTime: finalReadTime,
    articleAuthorName: cleanOptionalText(body.articleAuthorName, 100, false) || "Zain Ahmed",
    articleTags: parseTags(body.articleTags),
    articleEmoji: cleanOptionalText(body.articleEmoji, 16, false) || "📊",
    articleCoverImage: coverCheck.valid ? coverCheck.value : "",
    _invalidCoverImage: Boolean(rawCover && !coverCheck.valid),
    articleExcerpt: cleanOptionalText(body.articleExcerpt, 600, true),
    articleKeyTakeaway: cleanOptionalText(body.articleKeyTakeaway, 1000, true),
    sections: parseSections(body),
    articleIsFeatured: Boolean(body.articleIsFeatured),
    articleStatus: body.articleStatus === "draft" ? "draft" : "published",
  };
}

async function resolveCategoryId({ newCategoryName, articleCategory }) {
  const cleanNewCategory = cleanOptionalText(newCategoryName, 80, false);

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

  const catCheck = validateObjectIdStrict(articleCategory);
  if (catCheck.valid) {
    return catCheck.value;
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
    currentPage: "admin-articles",
    portalRole: "admin",
    title: isEditing ? "Edit Article" : "Add Article",
    isEditing,
    categories,
    isLoggedIn: req.session ? req.session.isLoggedIn : req.isLoggedIn,
    error: options.error || null,
    fieldErrors: options.fieldErrors || {},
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
    const invalidCover = payload._invalidCoverImage;
    delete payload._invalidCoverImage;

    const rawCover = cleanOptionalText(req.body?.articleCoverImage, 1024, false);
    const fieldErrors = {};

    const titleCheck = sanitizeStrictText(payload.articleTitle, {
      min: 1,
      max: 200,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!titleCheck.valid) {
      fieldErrors.articleTitle = "Article title is required (max 200 characters).";
    }

    if (invalidCover) {
      fieldErrors.articleCoverImage =
        "Cover image must be a valid local path or public https:// URL.";
    }

    const rawReadTime = typeof req.body?.articleReadTime === "string" ? req.body.articleReadTime.trim() : "";
    if (rawReadTime) {
      const parsedRt = Number(rawReadTime);
      if (!Number.isFinite(parsedRt) || parsedRt < 1 || parsedRt > 180) {
        fieldErrors.articleReadTime = "Read time must be a number between 1 and 180 minutes.";
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return await renderArticleForm(res, req, {
        statusCode: 422,
        isEditing: false,
        fieldErrors,
        formData: {
          ...payload,
          articleCoverImage: invalidCover ? rawCover : payload.articleCoverImage,
          articleReadTime: req.body.articleReadTime || payload.articleReadTime,
          articleAuthorName: payload.articleAuthorName,
          category: req.body.articleCategory || null,
          newCategoryName: cleanOptionalText(req.body.newCategoryName, 80, false),
        },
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
        statusCode: 422,
        isEditing: false,
        fieldErrors: { articleTitle: "An article with this title already exists." },
        formData: {
          ...payload,
          articleReadTime: req.body.articleReadTime || payload.articleReadTime,
          articleAuthorName:
            typeof req.body.articleAuthorName === "string"
              ? req.body.articleAuthorName.trim()
              : payload.articleAuthorName,
          category: req.body.articleCategory || null,
          newCategoryName: String(req.body.newCategoryName || "").trim(),
        },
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
    return res.redirect("/admin/articles");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// DELETE ARTICLE
// ============================================================

exports.postArticleDeleteController = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).send("Invalid article ID.");
    }
    const articleId = idCheck.value;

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

    return res.redirect("/admin/articles");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// EDIT ARTICLE - GET
// ============================================================

exports.getEditArticleController = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).send("Invalid article ID.");
    }
    const articleId = idCheck.value;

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
    const idCheck = validateObjectIdStrict(req.body?.articleId);
    if (!idCheck.valid) {
      return res.status(400).send("Invalid article ID.");
    }
    const articleId = idCheck.value;

    const payload = buildArticlePayload(req.body);
    const invalidCover = payload._invalidCoverImage;
    delete payload._invalidCoverImage;

    const rawCover = cleanOptionalText(req.body?.articleCoverImage, 1024, false);
    const fieldErrors = {};

    const titleCheck = sanitizeStrictText(payload.articleTitle, {
      min: 1,
      max: 200,
      allowNewlines: false,
      rejectMarkup: true,
    });
    if (!titleCheck.valid) {
      fieldErrors.articleTitle = "Article title is required (max 200 characters).";
    }

    if (invalidCover) {
      fieldErrors.articleCoverImage =
        "Cover image must be a valid local path or public https:// URL.";
    }

    const rawReadTime = typeof req.body?.articleReadTime === "string" ? req.body.articleReadTime.trim() : "";
    if (rawReadTime) {
      const parsedRt = Number(rawReadTime);
      if (!Number.isFinite(parsedRt) || parsedRt < 1 || parsedRt > 180) {
        fieldErrors.articleReadTime = "Read time must be a number between 1 and 180 minutes.";
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return await renderArticleForm(res, req, {
        statusCode: 422,
        isEditing: true,
        fieldErrors,
        formData: {
          ...payload,
          _id: articleId,
          articleCoverImage: invalidCover ? rawCover : payload.articleCoverImage,
          articleReadTime: req.body.articleReadTime || payload.articleReadTime,
          articleAuthorName: payload.articleAuthorName,
          category: req.body.articleCategory || null,
          newCategoryName: cleanOptionalText(req.body.newCategoryName, 80, false),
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
        statusCode: 422,
        isEditing: true,
        fieldErrors: { articleTitle: "Another article with this title already exists." },
        formData: {
          ...payload,
          _id: articleId,
          articleReadTime: req.body.articleReadTime || payload.articleReadTime,
          articleAuthorName:
            typeof req.body.articleAuthorName === "string"
              ? req.body.articleAuthorName.trim()
              : payload.articleAuthorName,
          category: req.body.articleCategory || null,
          newCategoryName: String(req.body.newCategoryName || "").trim(),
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

    return res.redirect("/admin/articles");
  } catch (error) {
    return next(error);
  }
};