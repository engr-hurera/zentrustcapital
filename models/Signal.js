const mongoose = require("mongoose");

const signalSchema = new mongoose.Schema(
  {
    symbol: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 20,
    },

    direction: {
      type: String,
      enum: ["BUY", "SELL"],
      required: true,
    },

    entryPrice: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },

    stopLoss: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },

    takeProfit: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },

    timeframe: {
      type: String,
      default: "H1",
      trim: true,
      maxlength: 16,
    },

    status: {
      type: String,
      enum: ["active", "hit_tp", "hit_sl", "closed", "expired"],
      default: "active",
      index: true,
    },

    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },

    notes: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    postedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Signal", signalSchema);
