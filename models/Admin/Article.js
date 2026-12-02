// models/Admin/Article.js
const mongoose = require("mongoose");
const { toSlug } = require("../../helpers/slugmaker.js");

const sectionSchema = new mongoose.Schema(
  {
    heading: {
      type: String,
      trim: true,
      default: "",
    },
    body: {
      type: String,
      trim: true,
      default: "",
    },
    bullets: {
      type: [String],
      default: [],
    },
  },
  { _id: false }
);

const articleSchema = new mongoose.Schema(
  {
    articleTitle: {
      type: String,
      required: true,
      trim: true,
    },

    articleSlug: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
    },

    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },

    articleReadTime: {
      type: Number,
      min: 1,
      default: 5,
    },

    articleAuthorName: {
      type: String,
      trim: true,
      default: "Zain Ahmed",
    },

    articleTags: {
      type: [String],
      default: [],
    },

    articleEmoji: {
      type: String,
      trim: true,
      default: "📊",
    },

    articleCoverImage: {
      type: String,
      trim: true,
      default: "",
    },

    articleExcerpt: {
      type: String,
      trim: true,
      default: "",
    },

    articleKeyTakeaway: {
      type: String,
      trim: true,
      default: "",
    },

    sections: {
      type: [sectionSchema],
      default: [],
    },

    articleIsFeatured: {
      type: Boolean,
      default: false,
    },

    articleStatus: {
      type: String,
      enum: ["draft", "published"],
      default: "published",
    },
  },
  {
    timestamps: true,
  }
);

// Auto-generate unique articleSlug before validation runs
articleSchema.pre("validate", function (next) {
  if (this.articleTitle && !this.articleSlug) {
    const baseSlug = toSlug(this.articleTitle) || "article";
    const uniqueSuffix = Date.now().toString(36).slice(-4);
    this.articleSlug = `${baseSlug}-${uniqueSuffix}`;
  }
  next();
});

module.exports = mongoose.model("Article", articleSchema);