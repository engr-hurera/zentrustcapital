const mongoose = require("mongoose");

const INTERNAL_PATH_REGEX = /^\/(?!\/|\\)/;

const securityAlertSchema = new mongoose.Schema(
  {
    severity: {
      type: String,
      enum: ["critical", "high", "warning"],
      default: "high",
      index: true,
    },

    category: {
      type: String,
      enum: [
        "withdrawal_fraud",
        "otp_lockout",
        "mt5_password_reset",
        "injection_blocked",
        "kyc_revoked",
      ],
      required: true,
      index: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },

    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    referenceCode: {
      type: String,
      default: "",
      trim: true,
      maxlength: 120,
    },

    clientIp: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
    },

    actionUrl: {
      type: String,
      default: "/admin/security-alerts",
      trim: true,
      maxlength: 240,
      set: (val) => {
        const raw = typeof val === "string" ? val.trim() : "";
        if (!raw || !INTERNAL_PATH_REGEX.test(raw)) {
          return "/admin/security-alerts";
        }
        return raw.slice(0, 240);
      },
      validate: {
        validator: (val) => !val || INTERNAL_PATH_REGEX.test(val),
        message: "actionUrl must be an internal path starting with '/'.",
      },
    },

    status: {
      type: String,
      enum: ["open", "resolved"],
      default: "open",
      index: true,
    },

    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    resolvedAt: {
      type: Date,
      default: null,
    },

    resolutionNote: {
      type: String,
      default: "",
      trim: true,
      maxlength: 300,
    },
  },
  {
    timestamps: true,
  }
);

securityAlertSchema.index({ status: 1, createdAt: -1 });
securityAlertSchema.index({ category: 1, referenceCode: 1, status: 1 });

module.exports = mongoose.model("SecurityAlert", securityAlertSchema);
