const mongoose = require("mongoose");
const EducationLesson = require("../models/EducationLesson");
const Broker = require("../models/Admin/broker");
const Article = require("../models/Admin/Article");
require("../models/Admin/category");
const AuditLog = require("../models/AuditLog");
const { seedDefaultLessonsIfEmpty } = require("../services/educationSeedService");
const { toSlug } = require("../helpers/slugmaker");
const {
  sanitizeStrictText,
  cleanOptionalText,
  escapeRegexLiteral,
  validateObjectIdStrict,
  validateSlugStrict,
  validateHttpsUrlStrict,
  validateSafeMediaUrl,
} = require("../utils/inputSanitizer");

const ALLOWED_SECTIONS = EducationLesson.ALLOWED_SECTIONS || ["roadmap", "course"];
const ALLOWED_LEVELS = EducationLesson.ALLOWED_LEVELS || [
  "Beginner",
  "Intermediate",
  "Advanced",
  "All Levels",
];

function escapeRegex(input) {
  return escapeRegexLiteral(input);
}

function sanitizeSafeHttpsUrl(value) {
  const check = validateHttpsUrlStrict(value);
  return check.valid ? check.value : "";
}

async function writeAudit({ actor, action, targetType, targetId, details }) {
  try {
    await AuditLog.create({
      actor,
      action,
      targetType,
      targetId: String(targetId || ""),
      details: String(details || "").slice(0, 2000),
    });
  } catch (err) {
    console.error("AuditLog write failed:", err.message);
  }
}

function parseLessonInput(body) {
  const titleCheck = sanitizeStrictText(body?.title, {
    min: 3,
    max: 180,
    allowNewlines: false,
    rejectMarkup: true,
  });
  const rawSlug = cleanOptionalText(body?.slug, 120, false);
  const sectionType = ALLOWED_SECTIONS.includes(body?.sectionType)
    ? body.sectionType
    : "course";
  const level = ALLOWED_LEVELS.includes(body?.level) ? body.level : "Beginner";
  const iconEmoji = cleanOptionalText(body?.iconEmoji, 16, false) || "📘";
  const category = cleanOptionalText(body?.category, 80, false) || "Forex Basics";
  const lessonCountLabel =
    cleanOptionalText(body?.lessonCountLabel, 80, false) || "6 Lessons · 2 Hours";
  const summaryCheck = sanitizeStrictText(body?.summary, {
    min: 5,
    max: 500,
    allowNewlines: false,
    rejectMarkup: true,
  });
  const contentCheck = sanitizeStrictText(body?.content, {
    min: 10,
    max: 30000,
    allowNewlines: true,
    rejectMarkup: true,
  });
  const videoUrlRaw = typeof body?.videoUrl === "string" ? body.videoUrl.trim() : "";

  const parsedStep = Number.parseInt(body?.stepNumber, 10);
  const stepNumber =
    Number.isFinite(parsedStep) && parsedStep >= 1 && parsedStep <= 99
      ? parsedStep
      : 1;

  const parsedSort = Number.parseInt(body?.sortOrder, 10);
  const sortOrder = Number.isFinite(parsedSort) ? parsedSort : 0;

  const isPublished =
    body?.isPublished === "on" ||
    body?.isPublished === "true" ||
    body?.isPublished === true;

  const fieldErrors = {};

  if (!titleCheck.valid) {
    fieldErrors.title = titleCheck.reason || "Lesson title must be between 3 and 180 characters.";
  }
  if (rawSlug) {
    const slugCheck = validateSlugStrict(rawSlug);
    if (!slugCheck.valid) {
      fieldErrors.slug = "Slug may only contain lowercase letters, numbers, and hyphens.";
    }
  }
  if (!summaryCheck.valid) {
    fieldErrors.summary = summaryCheck.reason || "Summary must be between 5 and 500 characters.";
  }
  if (!contentCheck.valid) {
    fieldErrors.content = contentCheck.reason || "Lesson content must be between 10 and 30,000 characters.";
  }
  const safeVideo = videoUrlRaw ? sanitizeSafeHttpsUrl(videoUrlRaw) : "";
  if (videoUrlRaw && !safeVideo) {
    fieldErrors.videoUrl = "Video URL must be a valid public https:// link.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors };
  }

  const title = titleCheck.value;
  const summary = summaryCheck.value;
  const content = contentCheck.value;

  return {
    data: {
      title,
      slug: rawSlug ? toSlug(rawSlug) || toSlug(title) : toSlug(title),
      sectionType,
      stepNumber,
      iconEmoji,
      category,
      level,
      lessonCountLabel,
      summary,
      content,
      videoUrl: safeVideo,
      isPublished,
      sortOrder,
    },
  };
}

// ============================================================
// CLIENT PORTAL ACADEMY
// ============================================================

exports.getPortalEducation = async (req, res, next) => {
  try {
    await seedDefaultLessonsIfEmpty();

    const lessons = await EducationLesson.find({ isPublished: true })
      .sort({ sortOrder: 1, stepNumber: 1, createdAt: 1 })
      .lean();

    const roadmapLessons = lessons.filter((l) => l.sectionType === "roadmap");
    const courseLessons = lessons.filter((l) => l.sectionType !== "roadmap");

    return res.render("client/education", {
      currentPage: "portal-education",
      title: "Trading Academy",
      isLoggedIn: req.isLoggedIn,
      roadmapLessons,
      courseLessons,
    });
  } catch (err) {
    return next(err);
  }
};

exports.getPortalEducationDetail = async (req, res, next) => {
  try {
    await seedDefaultLessonsIfEmpty();

    const slugCheck = validateSlugStrict(req.params?.slug);
    const safeSlug = slugCheck.valid ? slugCheck.value : toSlug(req.params?.slug || "");
    if (!safeSlug) {
      return res.redirect("/portal/education");
    }

    const lesson = await EducationLesson.findOne({
      slug: safeSlug,
      isPublished: true,
    }).lean();

    if (!lesson) {
      return res.status(404).render("client/education-detail", {
        currentPage: "portal-education",
        title: "Lesson Not Found",
        isLoggedIn: req.isLoggedIn,
        lesson: null,
        paragraphs: [],
        relatedLessons: [],
      });
    }

    const relatedLessons = await EducationLesson.find({
      isPublished: true,
      _id: { $ne: lesson._id },
      sectionType: lesson.sectionType,
    })
      .sort({ sortOrder: 1, stepNumber: 1 })
      .limit(3)
      .select("title slug iconEmoji level lessonCountLabel sectionType")
      .lean();

    const paragraphs = String(lesson.content || "")
      .split(/\r?\n\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    return res.render("client/education-detail", {
      currentPage: "portal-education",
      title: `${lesson.title} — Academy`,
      isLoggedIn: req.isLoggedIn,
      lesson: {
        ...lesson,
        safeVideoUrl: sanitizeSafeHttpsUrl(lesson.videoUrl),
      },
      paragraphs,
      relatedLessons,
    });
  } catch (err) {
    return next(err);
  }
};

// ============================================================
// ADMIN EDUCATION CRUD (INSIDE ADMIN LEFT-SIDEBAR SHELL)
// ============================================================

function extractLessonDraft(body = {}, existingId = null) {
  const draft = {
    title: typeof body?.title === "string" ? body.title.trim() : "",
    slug: typeof body?.slug === "string" ? body.slug.trim() : "",
    sectionType: ALLOWED_SECTIONS.includes(body?.sectionType)
      ? body.sectionType
      : "course",
    level: ALLOWED_LEVELS.includes(body?.level) ? body.level : "Beginner",
    category: typeof body?.category === "string" ? body.category.trim() : "Forex Basics",
    lessonCountLabel:
      typeof body?.lessonCountLabel === "string"
        ? body.lessonCountLabel.trim()
        : "6 Lessons · 2 Hours",
    iconEmoji: typeof body?.iconEmoji === "string" ? body.iconEmoji.trim() : "📘",
    stepNumber: body?.stepNumber !== undefined && body?.stepNumber !== "" ? body.stepNumber : 1,
    sortOrder: body?.sortOrder !== undefined && body?.sortOrder !== "" ? body.sortOrder : 0,
    videoUrl: typeof body?.videoUrl === "string" ? body.videoUrl.trim() : "",
    isPublished:
      body?.isPublished === "on" ||
      body?.isPublished === "true" ||
      body?.isPublished === true,
    summary: typeof body?.summary === "string" ? body.summary.trim() : "",
    content: typeof body?.content === "string" ? body.content.trim() : "",
  };
  if (existingId) {
    draft._id = existingId;
  }
  return draft;
}

async function renderAdminEducation(req, res, options = {}) {
  const lessons = await EducationLesson.find()
    .sort({ sectionType: -1, sortOrder: 1, stepNumber: 1, createdAt: 1 })
    .lean();

  return res.status(options.statusCode || 200).render("admin/education", {
    currentPage: "admin-education",
    portalRole: "admin",
    title: "Manage Education",
    isLoggedIn: req.isLoggedIn,
    lessons,
    editLesson: options.editLesson || null,
    formData: options.formData || null,
    allowedSections: ALLOWED_SECTIONS,
    allowedLevels: ALLOWED_LEVELS,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
  });
}

exports.getAdminEducation = async (req, res, next) => {
  try {
    await seedDefaultLessonsIfEmpty();

    const editCheck = validateObjectIdStrict(req.query?.edit);
    const editId = editCheck.valid ? editCheck.value : null;

    const editLesson = editId ? await EducationLesson.findById(editId).lean() : null;

    const successMessage =
      req.query.created === "1"
        ? "Education lesson created successfully."
        : req.query.updated === "1"
          ? "Education lesson updated successfully."
          : req.query.deleted === "1"
            ? "Education lesson deleted successfully."
            : null;
    const errorMessage = cleanOptionalText(req.query?.error, 240, false) || null;

    return await renderAdminEducation(req, res, {
      editLesson,
      formData: null,
      successMessage,
      errorMessage,
    });
  } catch (err) {
    return next(err);
  }
};

exports.postCreateEducation = async (req, res, next) => {
  try {
    const parsed = parseLessonInput(req.body);
    if (parsed.fieldErrors) {
      return await renderAdminEducation(req, res, {
        statusCode: 422,
        editLesson: null,
        formData: extractLessonDraft(req.body),
        fieldErrors: parsed.fieldErrors,
      });
    }

    let slug = parsed.data.slug || `lesson-${Date.now().toString(36)}`;
    const existingSlug = await EducationLesson.exists({ slug });
    if (existingSlug) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    }

    const created = await EducationLesson.create({
      ...parsed.data,
      slug,
      createdBy: req.user._id,
    });

    await writeAudit({
      actor: req.user._id,
      action: "EDUCATION_LESSON_CREATED",
      targetType: "EducationLesson",
      targetId: created._id,
      details: `Created ${created.sectionType} lesson "${created.title}" (${created.slug}).`,
    });

    return res.redirect("/admin/education?created=1");
  } catch (err) {
    if (err && err.code === 11000) {
      return await renderAdminEducation(req, res, {
        statusCode: 409,
        editLesson: null,
        formData: extractLessonDraft(req.body),
        fieldErrors: { slug: "A lesson with that slug already exists." },
      });
    }
    return next(err);
  }
};

exports.postUpdateEducation = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect(
        `/admin/education?error=${encodeURIComponent("Invalid lesson identifier.")}`
      );
    }
    const id = idCheck.value;

    const lesson = await EducationLesson.findById(id);
    if (!lesson) {
      return res.redirect(
        `/admin/education?error=${encodeURIComponent("Lesson not found.")}`
      );
    }

    const parsed = parseLessonInput(req.body);
    if (parsed.fieldErrors) {
      return await renderAdminEducation(req, res, {
        statusCode: 422,
        editLesson: lesson.toObject ? lesson.toObject() : lesson,
        formData: extractLessonDraft(req.body, lesson._id),
        fieldErrors: parsed.fieldErrors,
      });
    }

    let nextSlug = parsed.data.slug || lesson.slug;
    if (nextSlug !== lesson.slug) {
      const conflict = await EducationLesson.exists({
        slug: nextSlug,
        _id: { $ne: lesson._id },
      });
      if (conflict) {
        nextSlug = `${nextSlug}-${Date.now().toString(36).slice(-4)}`;
      }
    }

    Object.assign(lesson, {
      ...parsed.data,
      slug: nextSlug,
    });
    await lesson.save();

    await writeAudit({
      actor: req.user._id,
      action: "EDUCATION_LESSON_UPDATED",
      targetType: "EducationLesson",
      targetId: lesson._id,
      details: `Updated ${lesson.sectionType} lesson "${lesson.title}" (published=${lesson.isPublished}).`,
    });

    return res.redirect("/admin/education?updated=1");
  } catch (err) {
    if (err && err.code === 11000) {
      return await renderAdminEducation(req, res, {
        statusCode: 409,
        editLesson: mongoose.isValidObjectId(req.params.id)
          ? { _id: req.params.id }
          : null,
        formData: extractLessonDraft(req.body, req.params.id),
        fieldErrors: { slug: "A lesson with that slug already exists." },
      });
    }
    return next(err);
  }
};

exports.postDeleteEducation = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect(
        `/admin/education?error=${encodeURIComponent("Invalid lesson identifier.")}`
      );
    }
    const id = idCheck.value;

    const deleted = await EducationLesson.findByIdAndDelete(id).lean();
    if (!deleted) {
      return res.redirect(
        `/admin/education?error=${encodeURIComponent("Lesson not found.")}`
      );
    }

    await writeAudit({
      actor: req.user._id,
      action: "EDUCATION_LESSON_DELETED",
      targetType: "EducationLesson",
      targetId: deleted._id,
      details: `Deleted ${deleted.sectionType} lesson "${deleted.title}".`,
    });

    return res.redirect("/admin/education?deleted=1");
  } catch (err) {
    return next(err);
  }
};

// ============================================================
// ADMIN IN-SHELL BROKERS & ARTICLES MANAGEMENT LISTS
// ============================================================

exports.getAdminPortalBrokers = async (req, res, next) => {
  try {
    const searchQuery = cleanOptionalText(req.query?.q, 80, false);
    const filter = {};
    if (searchQuery) {
      const safePattern = new RegExp(escapeRegex(searchQuery), "i");
      filter.$or = [{ brokerName: safePattern }, { brokerSlug: safePattern }];
    }

    const brokers = await Broker.find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const activeCount = brokers.filter((b) => (b.status || "active") === "active").length;
    const totalClicks = brokers.reduce((sum, b) => sum + Number(b.clickCount || 0), 0);

    return res.render("admin/portal-brokers", {
      currentPage: "admin-brokers",
      title: "Manage Brokers",
      isLoggedIn: req.isLoggedIn,
      brokers,
      searchQuery,
      activeCount,
      totalClicks,
    });
  } catch (err) {
    return next(err);
  }
};

exports.getAdminPortalArticles = async (req, res, next) => {
  try {
    const searchQuery = cleanOptionalText(req.query?.q, 80, false);
    const filter = {};
    if (searchQuery) {
      const safePattern = new RegExp(escapeRegex(searchQuery), "i");
      filter.$or = [
        { articleTitle: safePattern },
        { articleSlug: safePattern },
        { articleAuthorName: safePattern },
      ];
    }

    const articles = await Article.find(filter)
      .populate("category", "name")
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const publishedCount = articles.filter(
      (a) => (a.articleStatus || "published") === "published"
    ).length;

    return res.render("admin/portal-articles", {
      currentPage: "admin-articles",
      title: "Manage Articles",
      isLoggedIn: req.isLoggedIn,
      articles,
      searchQuery,
      publishedCount,
    });
  } catch (err) {
    return next(err);
  }
};

// ============================================================
// ADMIN IN-SHELL PREVIEWS (ARTICLES, BROKERS, EDUCATION)
// ============================================================

function sanitizeSafeMediaUrl(value) {
  const check = validateSafeMediaUrl(value);
  return check.valid ? check.value : "";
}

exports.getAdminArticlePreview = async (req, res, next) => {
  try {
    const slugCheck = validateSlugStrict(req.params?.slug);
    const article = slugCheck.valid
      ? await Article.findOne({ articleSlug: slugCheck.value })
          .populate("category", "name")
          .lean()
      : null;

    if (!article) {
      return res.status(404).render("admin/preview-article", {
        currentPage: "admin-articles",
        portalRole: "admin",
        title: "Article Not Found",
        isLoggedIn: req.isLoggedIn,
        article: null,
        categoryName: "",
      });
    }

    return res.render("admin/preview-article", {
      currentPage: "admin-articles",
      portalRole: "admin",
      title: `Preview: ${article.articleTitle}`,
      isLoggedIn: req.isLoggedIn,
      article: {
        ...article,
        safeCoverImage: sanitizeSafeMediaUrl(article.articleCoverImage),
      },
      categoryName: article.category?.name || "Uncategorized",
    });
  } catch (err) {
    return next(err);
  }
};

exports.getAdminBrokerPreview = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).render("admin/preview-broker", {
        currentPage: "admin-brokers",
        portalRole: "admin",
        title: "Broker Not Found",
        isLoggedIn: req.isLoggedIn,
        broker: null,
      });
    }
    const brokerId = idCheck.value;

    const broker = await Broker.findById(brokerId)
      .select("+referralUrl +subIdParam +ibPartnerCode +commissionModel +internalNotes")
      .lean();

    if (!broker) {
      return res.status(404).render("admin/preview-broker", {
        currentPage: "admin-brokers",
        portalRole: "admin",
        title: "Broker Not Found",
        isLoggedIn: req.isLoggedIn,
        broker: null,
      });
    }

    return res.render("admin/preview-broker", {
      currentPage: "admin-brokers",
      portalRole: "admin",
      title: `Preview: ${broker.brokerName}`,
      isLoggedIn: req.isLoggedIn,
      broker: {
        ...broker,
        safeBrokerLogo: sanitizeSafeMediaUrl(broker.brokerLogo),
      },
    });
  } catch (err) {
    return next(err);
  }
};

exports.getAdminEducationPreview = async (req, res, next) => {
  try {
    const slugCheck = validateSlugStrict(req.params?.slug);
    const safeSlug = slugCheck.valid ? slugCheck.value : toSlug(req.params?.slug || "");
    const lesson = safeSlug
      ? await EducationLesson.findOne({ slug: safeSlug }).lean()
      : null;

    if (!lesson) {
      return res.status(404).render("admin/preview-education", {
        currentPage: "admin-education",
        portalRole: "admin",
        title: "Lesson Not Found",
        isLoggedIn: req.isLoggedIn,
        lesson: null,
        paragraphs: [],
      });
    }

    const paragraphs = String(lesson.content || "")
      .split(/\r?\n\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    return res.render("admin/preview-education", {
      currentPage: "admin-education",
      portalRole: "admin",
      title: `Preview: ${lesson.title}`,
      isLoggedIn: req.isLoggedIn,
      lesson: {
        ...lesson,
        safeVideoUrl: sanitizeSafeHttpsUrl(lesson.videoUrl),
      },
      paragraphs,
    });
  } catch (err) {
    return next(err);
  }
};

