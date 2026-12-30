const EducationLesson = require("../models/EducationLesson");
const { seedDefaultLessonsIfEmpty } = require("../services/educationSeedService");
const { toSlug } = require("../helpers/slugmaker");
const { validateSlugStrict, validateHttpsUrlStrict } = require("../utils/inputSanitizer");

function sanitizeSafeHttpsUrl(value) {
  const check = validateHttpsUrlStrict(value);
  return check.valid ? check.value : "";
}

exports.educationPageController = async (req, res, next) => {
  try {
    await seedDefaultLessonsIfEmpty();

    const lessons = await EducationLesson.find({ isPublished: true })
      .sort({ sortOrder: 1, stepNumber: 1, createdAt: 1 })
      .lean();

    const roadmapLessons = lessons.filter((l) => l.sectionType === "roadmap");
    const courseLessons = lessons.filter((l) => l.sectionType !== "roadmap");

    return res.render("education", {
      currentPage: "education",
      title: `Education | ${res.locals.siteName || ""}`.replace(/\s+\|\s*$/, ""),
      isLoggedIn: req.isLoggedIn,
      roadmapLessons,
      courseLessons,
      totalLessons: lessons.length,
    });
  } catch (err) {
    return next(err);
  }
};

exports.educationDetailController = async (req, res, next) => {
  try {
    await seedDefaultLessonsIfEmpty();

    const slugCheck = validateSlugStrict(req.params.slug);
    const safeSlug = slugCheck.valid ? slugCheck.value : toSlug(typeof req.params.slug === "string" ? req.params.slug.slice(0, 120) : "");
    if (!safeSlug || !validateSlugStrict(safeSlug).valid) {
      return res.status(404).render("error404", {
        currentPage: "education",
        title: "Lesson Not Found",
        isLoggedIn: req.isLoggedIn,
      });
    }

    const lesson = await EducationLesson.findOne({
      slug: safeSlug,
      isPublished: true,
    }).lean();

    if (!lesson) {
      return res.status(404).render("error404", {
        currentPage: "education",
        title: "Lesson Not Found",
        isLoggedIn: req.isLoggedIn,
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

    return res.render("education-detail", {
      currentPage: "education",
      title: `${lesson.title} | ${res.locals.siteName || ""} Academy`.replace(/\s+\|\s*Academy$/, " Academy"),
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