const crypto = require("crypto");
const mongoose = require("mongoose");

function generateReference(prefix) {
  const token = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${token}`;
}

const internalTransferSchema = new mongoose.Schema(
  {
    referenceId: {
      type: String,
      unique: true,
      index: true,
      trim: true,
    },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    fromMt5Login: {
      type: String,
      required: true,
      trim: true,
    },

    toMt5Login: {
      type: String,
      required: true,
      trim: true,
    },

    amount: {
      type: Number,
      required: true,
      min: [1, "Amount must be at least $1."],
    },

    status: {
      type: String,
      enum: ["pending", "approved", "blocked", "rejected"],
      default: "pending",
      index: true,
    },

    adminNote: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    processedAt: {
      type: Date,
      default: null,
    },

    clientIp: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

internalTransferSchema.pre("validate", async function ensureReferenceId() {
  if (this.referenceId) return;

  for (let i = 0; i < 10; i += 1) {
    const candidate = generateReference("TRF");
    if (mongoose.connection.readyState !== 1) {
      this.referenceId = candidate;
      return;
    }
    const exists = await this.constructor.exists({ referenceId: candidate });
    if (!exists) {
      this.referenceId = candidate;
      return;
    }
  }
  throw new Error("Could not generate a unique transfer reference ID.");
});

module.exports = mongoose.model("InternalTransfer", internalTransferSchema);
