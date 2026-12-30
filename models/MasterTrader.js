const mongoose = require("mongoose");

const masterTraderSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    strategy: {
      type: String,
      default: "",
      trim: true,
      maxlength: 400,
    },

    winRate: {
      type: String,
      default: "",
      trim: true,
      maxlength: 40,
    },

    monthlyReturn: {
      type: String,
      default: "",
      trim: true,
      maxlength: 40,
    },

    minBalance: {
      type: Number,
      default: 100,
      min: 0,
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("MasterTrader", masterTraderSchema);
