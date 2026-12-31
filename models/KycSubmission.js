const mongoose = require("mongoose");

const kycSubmissionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    docType: {
      type: String,
      enum: ["cnic", "passport"],
      default: "cnic",
    },

    frontImageFile: {
      type: String,
      required: true,
      trim: true,
    },

    backImageFile: {
      type: String,
      required: true,
      trim: true,
    },

    selfieImageFile: {
      type: String,
      required: false,
      default: "",
      trim: true,
    },

    addressProofFile: {
      type: String,
      required: false,
      default: "",
      trim: true,
    },

    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },

    rejectionReason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    additionalDocsRequested: {
      type: Boolean,
      default: false,
    },

    requestedDocs: {
      type: [String],
      enum: ["selfie", "address"],
      default: [],
    },

    additionalDocsNote: {
      type: String,
      default: "",
      trim: true,
      maxlength: 300,
    },

    lastReminderSentAt: {
      type: Date,
      default: null,
    },

    reminderCount: {
      type: Number,
      default: 0,
    },

    autoReminderEnabled: {
      type: Boolean,
      default: false,
    },

    rejectedDocs: {
      type: [String],
      enum: ["front", "back", "selfie", "address"],
      default: [],
    },

    docRejectionReason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 300,
    },

    rejectionLastReminderSentAt: {
      type: Date,
      default: null,
    },

    rejectionReminderCount: {
      type: Number,
      default: 0,
    },

    rejectionAutoReminderEnabled: {
      type: Boolean,
      default: false,
    },

    previousDocuments: [
      {
        docType: {
          type: String,
          enum: ["front", "back", "selfie", "address"],
        },
        filename: {
          type: String,
          required: true,
          trim: true,
        },
        rejectionReason: {
          type: String,
          default: "",
          trim: true,
          maxlength: 300,
        },
        rejectedByAdminName: {
          type: String,
          default: "",
          trim: true,
          maxlength: 160,
        },
        originallyUploadedAt: {
          type: Date,
          default: null,
        },
        archivedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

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

kycSubmissionSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("KycSubmission", kycSubmissionSchema);
