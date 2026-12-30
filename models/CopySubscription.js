const mongoose = require("mongoose");

const copySubscriptionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    masterTrader: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MasterTrader",
      required: true,
      index: true,
    },

    mt5Login: {
      type: String,
      required: true,
      trim: true,
    },

    lotSize: {
      type: Number,
      required: true,
      min: [0.01, "Minimum lot size is 0.01."],
      max: [100, "Maximum lot size is 100."],
    },

    isCopying: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

copySubscriptionSchema.index({ user: 1, mt5Login: 1 }, { unique: true });

module.exports = mongoose.model("CopySubscription", copySubscriptionSchema);
