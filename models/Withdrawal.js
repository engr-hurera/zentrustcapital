const crypto = require("crypto");
const mongoose = require("mongoose");

function generateReference(prefix) {
  const token = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${token}`;
}

const withdrawalSchema = new mongoose.Schema(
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

    sourceMt5Login: {
      type: String,
      required: true,
      trim: true,
    },

    method: {
      type: String,
      enum: ["USDT_TRC20", "USDT_BEP20", "USDT_ERC20", "WIRE"],
      required: true,
    },

    walletOrBankDetails: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },

    amount: {
      type: Number,
      required: true,
      min: [1, "Amount must be at least $1."],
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

    // Admin-only anti-fraud telemetry (excluded from default/client queries)
    clientIp: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
      select: false,
    },

    ipIsVpn: {
      type: Boolean,
      default: false,
      select: false,
    },

    ipIsp: {
      type: String,
      default: "",
      trim: true,
      maxlength: 120,
      select: false,
    },

    addressFingerprint: {
      type: String,
      default: "",
      trim: true,
      maxlength: 240,
      index: true,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

withdrawalSchema.pre("validate", async function ensureReferenceId() {
  if (this.referenceId) return;

  for (let i = 0; i < 10; i += 1) {
    const candidate = generateReference("WDR");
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
  throw new Error("Could not generate a unique withdrawal reference ID.");
});

module.exports = mongoose.model("Withdrawal", withdrawalSchema);
