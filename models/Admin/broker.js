const mongoose = require("mongoose");
const { toSlug } = require("../../helpers/slugmaker.js");

const brokerSchema = new mongoose.Schema(
  {
    brokerDataTags: {
      type: [String],
      default: [],
    },

    brokerName: {
      type: String,
      required: true,
      trim: true,
    },

    brokerSlug: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
      index: true,
    },

    status: {
      type: String,
      enum: ["active", "paused", "draft"],
      default: "active",
    },

    brokerPick: {
      type: String,
      trim: true,
    },

    brokerLogo: {
      type: String,
      trim: true,
    },

    brokerHeading: {
      type: String,
      trim: true,
    },

    DeatiledBrokerDescription: {
      type: String,
      trim: true,
    },

    brokerRating: {
      type: Number,
      min: 0,
      max: 5,
    },

    brokerTags: {
      type: [String],
      default: [],
    },

    brokerFoundYear: {
      type: String,
    },

    brokerLeverage: {
      type: String,
      trim: true,
    },

    brokerMinDeposit: {
      type: Number,
      min: 0,
    },

    brokerMinSpread: {
      type: Number,
      min: 0,
    },

    commissionLot: {
      type: Number,
      min: 0,
    },

    welcomeBonus: {
      type: Number,
      min: 0,
    },

    riskDisclaimer: {
      type: String,
      trim: true,
      default: "",
    },

    clickCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Server-only monetization & affiliate tracking fields
    referralUrl: {
      type: String,
      trim: true,
      default: "",
      select: false,
    },

    subIdParam: {
      type: String,
      trim: true,
      default: "",
      select: false,
    },

    ibPartnerCode: {
      type: String,
      trim: true,
      default: "",
      select: false,
    },

    commissionModel: {
      type: String,
      enum: ["cpa", "ib", "hybrid", "none"],
      default: "ib",
      select: false,
    },

    internalNotes: {
      type: String,
      trim: true,
      default: "",
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

brokerSchema.pre("validate", function (next) {
  if (this.brokerSlug) {
    this.brokerSlug = toSlug(this.brokerSlug) || undefined;
  } else if (this.brokerName) {
    const generated = toSlug(this.brokerName);
    if (generated) {
      this.brokerSlug = generated;
    }
  }
  next();
});

module.exports = mongoose.model("Broker", brokerSchema);
