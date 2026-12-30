const mongoose = require("mongoose");

const clientSecurityEventSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true,
  },
  severity: {
    type: String,
    enum: ["info", "warning", "critical"],
    default: "info",
    index: true,
  },
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 140,
  },
  message: {
    type: String,
    required: true,
    trim: true,
    maxlength: 500,
  },
  learningTip: {
    type: String,
    default: "",
    trim: true,
    maxlength: 400,
  },
  ipAddress: {
    type: String,
    default: "",
    trim: true,
    maxlength: 80,
  },
  isRead: {
    type: Boolean,
    default: false,
    index: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
});

clientSecurityEventSchema.index({ user: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model("ClientSecurityEvent", clientSecurityEventSchema);
