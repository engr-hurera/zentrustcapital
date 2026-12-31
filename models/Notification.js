const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },

    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },

    type: {
      type: String,
      required: true,
      enum: ["kyc", "mt5", "deposit", "withdrawal", "transfer", "signal", "copy", "profile", "security", "support", "contact"],
    },

    link: {
      type: String,
      default: "",
      trim: true,
      maxlength: 240,
      validate: {
        validator: (v) => v === "" || /^\/(?!\/)/.test(v),
        message: "Notification link must be an internal path starting with a single '/'",
      },
    },

    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

notificationSchema.index({ user: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);
