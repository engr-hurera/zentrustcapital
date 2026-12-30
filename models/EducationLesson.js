const mongoose = require("mongoose");
const { toSlug } = require("../helpers/slugmaker.js");

const ALLOWED_SECTIONS = ["roadmap", "course"];
const ALLOWED_LEVELS = ["Beginner", "Intermediate", "Advanced", "All Levels"];

function isValidHttpsVideoUrl(value) {
  if (!value) return true;
  try {
    const parsed = new URL(String(value).trim());
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

const educationLessonSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180,
    },

    slug: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
    },

    sectionType: {
      type: String,
      enum: ALLOWED_SECTIONS,
      default: "course",
      index: true,
    },

    stepNumber: {
      type: Number,
      default: 1,
      min: 1,
      max: 99,
    },

    iconEmoji: {
      type: String,
      trim: true,
      default: "📘",
      maxlength: 16,
    },

    category: {
      type: String,
      trim: true,
      default: "Forex Basics",
      maxlength: 80,
    },

    level: {
      type: String,
      enum: ALLOWED_LEVELS,
      default: "Beginner",
    },

    lessonCountLabel: {
      type: String,
      trim: true,
      default: "6 Lessons · 2 Hours",
      maxlength: 80,
    },

    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30000,
    },

    videoUrl: {
      type: String,
      trim: true,
      default: "",
      maxlength: 600,
      validate: {
        validator: isValidHttpsVideoUrl,
        message: "Video URL must be a valid https:// link.",
      },
    },

    isPublished: {
      type: Boolean,
      default: true,
      index: true,
    },

    sortOrder: {
      type: Number,
      default: 0,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

educationLessonSchema.pre("validate", function (next) {
  if (this.slug) {
    this.slug = toSlug(this.slug) || undefined;
  } else if (this.title) {
    const generated = toSlug(this.title);
    if (generated) {
      this.slug = generated;
    }
  }
  next();
});

educationLessonSchema.statics.ALLOWED_SECTIONS = ALLOWED_SECTIONS;
educationLessonSchema.statics.ALLOWED_LEVELS = ALLOWED_LEVELS;
educationLessonSchema.statics.isValidHttpsVideoUrl = isValidHttpsVideoUrl;

module.exports = mongoose.model("EducationLesson", educationLessonSchema);
