const mongoose = require("mongoose");

const profileChangeRequestSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    field: {
      type: String,
      required: true,
      enum: ["fullName", "phone", "country", "email", "tradingPreferences"],
    },

    currentValue: {
      type: String,
      default: "",
      trim: true,
      maxlength: 200,
    },

    requestedValue: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },

    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 400,
    },

    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },

    adminNote: {
      type: String,
      default: "",
      trim: true,
      maxlength: 400,
    },

    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

profileChangeRequestSchema.index({ status: 1, createdAt: -1 });
profileChangeRequestSchema.index(
  { user: 1, field: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } }
);

module.exports = mongoose.model("ProfileChangeRequest", profileChangeRequestSchema);
