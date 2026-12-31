const mongoose = require("mongoose");

const appSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: "singleton",
      unique: true,
      immutable: true,
      enum: ["singleton"],
    },

    usdtTrc20Address: {
      type: String,
      default: "",
      trim: true,
      maxlength: 160,
    },

    usdtBep20Address: {
      type: String,
      default: "",
      trim: true,
      maxlength: 160,
    },

    usdtErc20Address: {
      type: String,
      default: "",
      trim: true,
      maxlength: 160,
    },

    bankWireDetails: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },

    marketApiProvider: {
      type: String,
      enum: ["none", "twelvedata", "finnhub", "custom"],
      default: "none",
    },

    marketApiKeyEnc: {
      type: {
        iv: { type: String, default: "" },
        authTag: { type: String, default: "" },
        encryptedData: { type: String, default: "" },
      },
      default: undefined,
      select: false,
      _id: false,
    },

    marketApiBaseUrl: {
      type: String,
      default: "",
      trim: true,
      maxlength: 400,
    },

    supportWhatsappNumber: {
      type: String,
      default: "",
      trim: true,
      maxlength: 20,
      validate: {
        validator: (v) => v === "" || /^\+?[1-9]\d{6,15}$/.test(v),
        message: "WhatsApp number must be 7-16 digits (optional leading +).",
      },
    },

    supportLabel: {
      type: String,
      default: "Live Support",
      trim: true,
      maxlength: 60,
    },

    facebookUrl: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    twitterUrl: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    instagramUrl: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    telegramUrl: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    youtubeUrl: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    contactEmail: {
      type: String,
      default: "",
      trim: true,
      maxlength: 254,
    },

    contactOffice: {
      type: String,
      default: "",
      trim: true,
      maxlength: 200,
    },

    contactHours: {
      type: String,
      default: "",
      trim: true,
      maxlength: 120,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    strict: true,
  }
);

// Explicit safeguard: auto-approving deposits is never permitted in AppSetting.
function stripForbiddenFields() {
  if (this.$set && "autoApproveDeposits" in this.$set) {
    delete this.$set.autoApproveDeposits;
  }
  const update = typeof this.getUpdate === "function" ? this.getUpdate() : null;
  if (update && typeof update === "object") {
    delete update.autoApproveDeposits;
    if (update.$set && typeof update.$set === "object") {
      delete update.$set.autoApproveDeposits;
    }
  }
}

appSettingSchema.pre("findOneAndUpdate", stripForbiddenFields);
appSettingSchema.pre("updateOne", stripForbiddenFields);
appSettingSchema.pre("updateMany", stripForbiddenFields);

module.exports = mongoose.model("AppSetting", appSettingSchema);
