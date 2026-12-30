const mongoose = require("mongoose");

const brokerClickSchema = new mongoose.Schema(
  {
    clickId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },

    broker: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Broker",
      required: true,
      index: true,
    },

    brokerSlug: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    source: {
      type: String,
      trim: true,
      default: "direct",
    },

    referrer: {
      type: String,
      trim: true,
      default: "",
    },

    userAgent: {
      type: String,
      trim: true,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("BrokerClick", brokerClickSchema);
