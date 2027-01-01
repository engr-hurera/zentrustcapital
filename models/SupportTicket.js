const crypto = require("crypto");
const mongoose = require("mongoose");

const CHAT_ENC_PREFIX = "enc:v1:";
const CHAT_IV_BYTES = 12;
const CHAT_TAG_BYTES = 16;

function deriveChatKey() {
  const rawSecret =
    String(process.env.MT5_ENCRYPTION_KEY || "").trim() ||
    String(process.env.SESSION_SECRET || "").trim();
  if (!rawSecret) {
    throw new Error(
      "Chat encryption key unavailable: set MT5_ENCRYPTION_KEY or SESSION_SECRET."
    );
  }
  return crypto.createHash("sha256").update(rawSecret, "utf8").digest();
}

function encryptMessageBody(plaintext) {
  const text = String(plaintext || "");
  if (!text) return "";
  if (text.startsWith(CHAT_ENC_PREFIX)) return text;
  const key = deriveChatKey();
  const iv = crypto.randomBytes(CHAT_IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${CHAT_ENC_PREFIX}${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptMessageBody(storedValue) {
  const value = String(storedValue || "");
  if (!value) return "";
  if (!value.startsWith(CHAT_ENC_PREFIX)) {
    return value;
  }
  try {
    const payload = value.slice(CHAT_ENC_PREFIX.length);
    const parts = payload.split(":");
    if (parts.length !== 3) return "[Encrypted message unavailable]";
    const [ivHex, tagHex, cipherHex] = parts;
    if (
      !/^[0-9a-f]+$/i.test(ivHex) ||
      ivHex.length !== CHAT_IV_BYTES * 2 ||
      !/^[0-9a-f]+$/i.test(tagHex) ||
      tagHex.length !== CHAT_TAG_BYTES * 2 ||
      (cipherHex.length > 0 && !/^[0-9a-f]+$/i.test(cipherHex))
    ) {
      return "[Encrypted message unavailable]";
    }
    const key = deriveChatKey();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return "[Encrypted message unavailable]";
  }
}

const ticketMessageSchema = new mongoose.Schema(
  {
    senderRole: {
      type: String,
      enum: ["user", "admin"],
      required: true,
    },
    senderName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 20000,
    },
    attachmentFilename: {
      type: String,
      default: "",
      trim: true,
      maxlength: 240,
    },
    replyTo: {
      messageId: {
        type: String,
        default: "",
        trim: true,
        maxlength: 64,
      },
      senderName: {
        type: String,
        default: "",
        trim: true,
        maxlength: 120,
      },
      snippet: {
        type: String,
        default: "",
        trim: true,
        maxlength: 4000,
      },
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const supportTicketSchema = new mongoose.Schema(
  {
    ticketCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    category: {
      type: String,
      enum: ["deposit", "withdrawal", "mt5", "kyc", "general"],
      default: "general",
      index: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    status: {
      type: String,
      enum: ["open", "answered", "resolved", "closed"],
      default: "open",
      index: true,
    },
    unreadByAdmin: {
      type: Boolean,
      default: true,
      index: true,
    },
    unreadByClient: {
      type: Boolean,
      default: false,
      index: true,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    clientTypingUntil: {
      type: Date,
      default: null,
    },
    adminTypingUntil: {
      type: Date,
      default: null,
    },
    messages: {
      type: [ticketMessageSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

supportTicketSchema.index({ status: 1, lastMessageAt: -1 });
supportTicketSchema.index({ user: 1, lastMessageAt: -1 });

supportTicketSchema.statics.encryptMessageBody = encryptMessageBody;
supportTicketSchema.statics.decryptMessageBody = decryptMessageBody;

module.exports = mongoose.model("SupportTicket", supportTicketSchema);
