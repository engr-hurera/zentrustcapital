const mongoose = require("mongoose");

const encryptedPasswordSchema = new mongoose.Schema(
  {
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    encryptedData: { type: String, required: true },
  },
  { _id: false }
);

const mt5AccountSchema = new mongoose.Schema(
  {
    loginNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    masterPasswordEnc: {
      type: encryptedPasswordSchema,
      required: true,
      select: false,
    },

    investorPasswordEnc: {
      type: encryptedPasswordSchema,
      required: true,
      select: false,
    },

    previousMasterPasswordEnc: {
      type: encryptedPasswordSchema,
      default: null,
      select: false,
    },

    previousInvestorPasswordEnc: {
      type: encryptedPasswordSchema,
      default: null,
      select: false,
    },

    serverName: {
      type: String,
      required: true,
      trim: true,
    },

    accountType: {
      type: String,
      default: "Standard",
      trim: true,
    },

    leverage: {
      type: String,
      default: "1:100",
      trim: true,
    },

    currency: {
      type: String,
      default: "USD",
      trim: true,
    },

    status: {
      type: String,
      enum: ["available", "assigned", "disabled"],
      default: "available",
      index: true,
    },

    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    assignedAt: {
      type: Date,
      default: null,
    },

    assignedSource: {
      type: String,
      enum: ["", "kyc_auto", "client_self", "admin_manual"],
      default: "",
    },

    assignedByAdminName: {
      type: String,
      default: "",
      trim: true,
      maxlength: 120,
    },

    balance: {
      type: Number,
      default: 0,
      min: 0,
    },

    reservedBalance: {
      type: Number,
      default: 0,
      min: 0,
    },

    equity: {
      type: Number,
      default: 0,
      min: 0,
    },

    balanceSyncedAt: {
      type: Date,
      default: null,
    },

    passwordResetRequested: {
      type: Boolean,
      default: false,
    },

    passwordResetRequestedAt: {
      type: Date,
      default: null,
    },

    passwordResetType: {
      type: String,
      enum: ["", "master", "investor"],
      default: "",
    },

    masterSyncPending: {
      type: Boolean,
      default: false,
      index: true,
    },

    investorSyncPending: {
      type: Boolean,
      default: false,
      index: true,
    },

    masterPasswordResetAt: {
      type: Date,
      default: null,
    },

    investorPasswordResetAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Mt5Account", mt5AccountSchema);
