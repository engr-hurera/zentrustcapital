const mongoose = require("mongoose");
const { toSlug } = require("../../helpers/slugmaker.js");


const categorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    // Where this category can be used: "article", "broker", "signal", "education", or "all"
    scope: {
      type: String,
      enum: ["article", "broker", "signal", "education", "all"],
      default: "all",
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

// Auto-generate slug from name before saving if not provided
categorySchema.pre("validate", function (next) {
  if (this.name && !this.slug) {
    this.slug = toSlug(this.name);
  }
  next();
});

// Prevent duplicate category names within the same scope
categorySchema.index({ name: 1, scope: 1 }, { unique: true });

module.exports = mongoose.model("Category", categorySchema);