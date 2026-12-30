const crypto = require("crypto");
const mongoose = require("mongoose");

function generateReference(prefix) {
  const token = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${token}`;
}

const depositSchema = new mongoose.Schema(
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

    targetMt5Login: {
      type: String,
      required: true,
      trim: true,
    },

    method: {
      type: String,
      enum: ["USDT_TRC20", "USDT_BEP20", "USDT_ERC20", "WIRE"],
      required: true,
    },

    amount: {
      type: Number,
      required: true,
      min: [1, "Amount must be at least $1."],
    },

    txId: {
      type: String,
      default: "",
      trim: true,
      maxlength: 128,
    },

    screenshotFile: {
      type: String,
      default: "",
      trim: true,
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
  },
  {
    timestamps: true,
  }
);

depositSchema.pre("validate", async function ensureReferenceId() {
  if (this.referenceId) return;

  for (let i = 0; i < 10; i += 1) {
    const candidate = generateReference("DEP");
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
  throw new Error("Could not generate a unique deposit reference ID.");
});

depositSchema.index(
  { txId: 1 },
  {
    unique: true,
    partialFilterExpression: { txId: { $type: "string", $gt: "" } },
  }
);

module.exports = mongoose.model("Deposit", depositSchema);
