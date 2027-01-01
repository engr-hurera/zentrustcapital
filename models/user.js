const crypto = require("crypto");
const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, "Full name is required."],
      trim: true,
    },

    email: {
      type: String,
      required: [true, "Email is required."],
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: function () {
        return this.authProvider === "local";
      },
      minlength: [8, "Password must be at least 8 characters long."],
      select: false,
    },

    phone: {
      type: String,
      required: [true, "Phone/WhatsApp number is required."],
    },

    country: {
      type: String,
      required: [true, "Country selection is required."],
    },

    emailVerified: {
      type: Boolean,
      default: false,
    },

    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active",
    },

    failedLoginAttempts: {
      type: Number,
      default: 0,
    },

    lockUntil: {
      type: Date,
    },

    authProvider: {
      type: String,
      enum: ["local", "google"],
      default: "local",
    },

    role: {
      type: String,
      required: true,
      enum: ["user", "admin"],
      default: "user",
    },

    clientUid: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
      match: [/^\d{8}$/, "Client UID must be an 8-digit numeric ID."],
    },

    kycStatus: {
      type: String,
      enum: ["not_submitted", "pending", "approved", "rejected"],
      default: "not_submitted",
    },

    kycRejectionReason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },

    lastSeenSignalsAt: {
      type: Date,
      default: null,
    },

    lastActiveAt: {
      type: Date,
      default: null,
    },

    tradingPreferences: {
      leverage: {
        type: String,
        default: "1:100",
        trim: true,
      },
      accountType: {
        type: String,
        default: "Standard",
        trim: true,
      },
      currency: {
        type: String,
        default: "USD",
        trim: true,
      },
    },

    // Admin-only IP history telemetry (strictly excluded from default/client queries)
    registrationIp: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
      select: false,
    },

    lastLoginIp: {
      type: String,
      default: "",
      trim: true,
      maxlength: 64,
      select: false,
    },

    knownIps: {
      type: [String],
      default: [],
      select: false,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length <= 25,
        message: "knownIps cannot exceed 25 entries.",
      },
    },
  },
  {
    timestamps: true,
  }
);

userSchema.pre("validate", async function generateClientUid() {
  if (this.clientUid) return;

  const MAX_ATTEMPTS = 10;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const candidate = crypto.randomInt(10000000, 100000000).toString();
    if (mongoose.connection.readyState !== 1) {
      this.clientUid = candidate;
      return;
    }

    const exists = await this.constructor.exists({ clientUid: candidate });
    if (!exists) {
      this.clientUid = candidate;
      return;
    }
  }

  throw new Error("Failed to generate a unique 8-digit client UID.");
});

module.exports = mongoose.model("User", userSchema);