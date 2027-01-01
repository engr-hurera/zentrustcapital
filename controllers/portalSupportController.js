const crypto = require("crypto");
const path = require("path");
const { Readable } = require("stream");
const User = require("../models/user");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const SupportTicket = require("../models/SupportTicket");
const {
  uploadScreenshotToBunnyStorage,
  deleteFromBunnyStorage,
  buildBunnyFileUrl,
  SAFE_FILENAME_REGEX,
  MIME_BY_EXT,
  SCREENSHOT_ERROR_MSG,
} = require("../middleware/privateUpload");
const {
  getSiteName,
  buildInstitutionalEmail,
  sendEmail,
  sendAdminAlertEmail,
} = require("../services/emailServices");
const { formatPortalDateTime } = require("../middleware/portalContext");
const {
  sanitizeStrictText,
  cleanOptionalText,
  validateObjectIdStrict,
} = require("../utils/inputSanitizer");

const PRESENCE_ONLINE_MS = 25000;
const PRESENCE_TOUCH_THROTTLE_MS = 5000;
const TYPING_TTL_MS = 4000;
const _lastPresenceTouchMap = new Map();

const PKT_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Karachi",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

function formatLastSeenPkt(value) {
  if (!value) return "Offline";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "Offline";
  const parts = {};
  for (const p of PKT_TIME_FORMATTER.formatToParts(d)) {
    parts[p.type] = p.value;
  }
  const period = (parts.dayPeriod || "").toUpperCase();
  return `Last seen ${parts.hour}:${parts.minute} ${period} PKT`;
}

function computePresence(lastActiveAt) {
  if (!lastActiveAt) {
    return { online: false, lastSeenFormatted: "Offline" };
  }
  const ts = new Date(lastActiveAt).getTime();
  if (!Number.isFinite(ts)) {
    return { online: false, lastSeenFormatted: "Offline" };
  }
  const online = Date.now() - ts <= PRESENCE_ONLINE_MS;
  return {
    online,
    lastSeenFormatted: online ? "Online" : formatLastSeenPkt(ts),
  };
}

function touchUserPresence(userId) {
  if (!userId) return;
  const key = String(userId);
  const now = Date.now();
  const prev = _lastPresenceTouchMap.get(key) || 0;
  if (now - prev < PRESENCE_TOUCH_THROTTLE_MS) return;
  _lastPresenceTouchMap.set(key, now);
  if (_lastPresenceTouchMap.size > 2000) {
    const firstKey = _lastPresenceTouchMap.keys().next().value;
    if (firstKey) _lastPresenceTouchMap.delete(firstKey);
  }
  void User.updateOne(
    { _id: userId },
    { $set: { lastActiveAt: new Date(now) } },
    { timestamps: false }
  ).catch(() => {});
}

async function getAdminPeerPresence() {
  try {
    const admin = await User.findOne({ role: "admin" })
      .sort({ lastActiveAt: -1 })
      .select("lastActiveAt")
      .lean();
    return computePresence(admin && admin.lastActiveAt);
  } catch {
    return { online: false, lastSeenFormatted: "Offline" };
  }
}

function isTypingActive(typingUntil) {
  if (!typingUntil) return false;
  const ts = new Date(typingUntil).getTime();
  return Number.isFinite(ts) && ts > Date.now();
}

function wantsJsonResponse(req) {
  const accept = String(req.headers?.accept || "").toLowerCase();
  const xrw = String(req.headers?.["x-requested-with"] || "").toLowerCase();
  return accept.includes("application/json") || xrw === "fetch" || xrw === "xmlhttprequest";
}

function buildEncryptedReplyTo(ticket, rawReplyToId) {
  if (!ticket || !Array.isArray(ticket.messages)) return null;
  const idStr = typeof rawReplyToId === "string" ? rawReplyToId.trim() : "";
  if (!idStr) return null;
  const idCheck = validateObjectIdStrict(idStr);
  if (!idCheck.valid) return null;
  const target = ticket.messages.find((m) => m && String(m._id) === idCheck.value);
  if (!target) return null;
  const plainBody = SupportTicket.decryptMessageBody(target.body || "").trim();
  const rawSnippet = (plainBody || (target.attachmentFilename ? "Screenshot" : "")).slice(0, 120);
  if (!rawSnippet) return null;
  return {
    messageId: String(target._id),
    senderName: String(target.senderName || (target.senderRole === "admin" ? "Support Team" : "Client"))
      .trim()
      .slice(0, 120),
    snippet: SupportTicket.encryptMessageBody(rawSnippet),
  };
}

function serializeTicketMessage(ticketId, msg, isAdmin) {
  const filename = msg && msg.attachmentFilename ? String(msg.attachmentFilename) : "";
  const attachmentUrl = filename
    ? isAdmin
      ? `/admin/private-file/${encodeURIComponent(filename)}`
      : `/portal/support/attachment/${encodeURIComponent(String(ticketId))}/${encodeURIComponent(filename)}`
    : "";
  const isImage = /\.(png|jpe?g|webp)$/i.test(filename);
  const rawReply = msg && msg.replyTo;
  const replyTo =
    rawReply && (rawReply.messageId || rawReply.snippet)
      ? {
          messageId: String(rawReply.messageId || ""),
          senderName: String(rawReply.senderName || ""),
          snippet: SupportTicket.decryptMessageBody(rawReply.snippet || ""),
        }
      : null;
  return {
    id: msg && msg._id ? String(msg._id) : "",
    senderRole: msg && msg.senderRole === "admin" ? "admin" : "user",
    senderName: String((msg && msg.senderName) || "User"),
    body: SupportTicket.decryptMessageBody((msg && msg.body) || ""),
    attachmentUrl,
    attachmentIsImage: isImage,
    replyTo,
    createdAt: msg && msg.createdAt ? new Date(msg.createdAt).toISOString() : new Date().toISOString(),
    createdAtFormatted: formatPortalDateTime(msg && msg.createdAt),
  };
}

function decryptTicketMessagesLean(tickets) {
  if (!Array.isArray(tickets)) return;
  tickets.forEach((ticket) => {
    if (ticket && Array.isArray(ticket.messages)) {
      ticket.messages.forEach((m) => {
        if (!m) return;
        m.body = SupportTicket.decryptMessageBody(m.body);
        if (m.replyTo && m.replyTo.snippet) {
          m.replyTo.snippet = SupportTicket.decryptMessageBody(m.replyTo.snippet);
        }
      });
    }
  });
}

const ALLOWED_CATEGORIES = new Set([
  "deposit",
  "withdrawal",
  "mt5",
  "kyc",
  "general",
]);

const CATEGORY_LABELS = {
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  mt5: "MT5 Account",
  kyc: "KYC Verification",
  general: "General Inquiry",
};

function generateTicketCode() {
  return `TKT-${crypto.randomInt(100000, 999999)}`;
}

async function createUniqueTicketCode() {
  for (let i = 0; i < 6; i += 1) {
    const code = generateTicketCode();
    const exists = await SupportTicket.exists({ ticketCode: code });
    if (!exists) return code;
  }
  return `TKT-${Date.now().toString().slice(-6)}`;
}

async function createSafeNotification({ user, title, message, type, link }) {
  try {
    if (!user) return null;
    return await Notification.create({
      user,
      title: String(title || "").slice(0, 120),
      message: String(message || "").slice(0, 400),
      type: String(type || "support"),
      link: typeof link === "string" && link.startsWith("/") ? link : "/portal/support",
    });
  } catch (err) {
    console.error("[Support Notification Error]", err.message);
    return null;
  }
}

async function notifyAdminsSupport({ title, message, link }) {
  try {
    const admins = await User.find({ role: "admin" }).select("_id").lean();
    if (!admins.length) return;
    await Notification.insertMany(
      admins.map((admin) => ({
        user: admin._id,
        title: String(title || "").slice(0, 120),
        message: String(message || "").slice(0, 400),
        type: "support",
        link: typeof link === "string" && link.startsWith("/") ? link : "/admin/support",
      }))
    );
  } catch (err) {
    console.error("[Support Admin Notify Error]", err.message);
  }
}

async function createSafeAuditLog({ actor, action, targetId, details }) {
  try {
    await AuditLog.create({
      actor,
      action,
      targetType: "SupportTicket",
      targetId: targetId ? String(targetId) : "",
      details: String(details || "").slice(0, 500),
    });
  } catch (err) {
    console.error("[Support Audit Error]", err.message);
  }
}

function getAppOrigin(req) {
  const envUrl = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (envUrl) return envUrl;
  const forwardedProto = String(req.headers?.["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : req.protocol || "https";
  return `${proto}://${req.get("host")}`;
}

async function safeUploadScreenshot(file) {
  if (!file) return "";
  return uploadScreenshotToBunnyStorage(file);
}

// ============================================================
// CLIENT SUPPORT DESK
// ============================================================

exports.getClientSupport = async (req, res, next) => {
  try {
    const tickets = await SupportTicket.find({ user: req.user._id })
      .sort({ lastMessageAt: -1, createdAt: -1 })
      .lean();

    const unreadIds = tickets
      .filter((t) => t && t.unreadByClient)
      .map((t) => t._id);
    if (unreadIds.length > 0) {
      await SupportTicket.updateMany(
        { _id: { $in: unreadIds }, user: req.user._id },
        { $set: { unreadByClient: false } }
      );
      tickets.forEach((t) => {
        t.unreadByClient = false;
      });
    }

    decryptTicketMessagesLean(tickets);
    touchUserPresence(req.user._id);
    const supportPresence = await getAdminPeerPresence();

    const successMessage = cleanOptionalText(req.query?.success, 200, false) || null;
    const errorMessage = cleanOptionalText(req.query?.error, 200, false) || null;

    return res.render("client/support", {
      currentPage: "portal-support",
      title: "Support Desk",
      isLoggedIn: req.isLoggedIn,
      tickets,
      supportPresence,
      categoryLabels: CATEGORY_LABELS,
      successMessage,
      errorMessage,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postCreateTicket = async (req, res, next) => {
  let uploadedFile = "";
  try {
    const rawCat = String(req.body?.category || "general").trim().toLowerCase();
    const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "general";

    const subjectCheck = sanitizeStrictText(req.body?.subject, {
      min: 3,
      max: 160,
      label: "Subject",
      required: true,
    });
    if (!subjectCheck.valid) {
      return res.redirect(
        `/portal/support?error=${encodeURIComponent(subjectCheck.error || "Please enter a valid subject.")}`
      );
    }

    const bodyCheck = sanitizeStrictText(req.body?.body, {
      min: 5,
      max: 2000,
      label: "Message",
      required: true,
    });
    if (!bodyCheck.valid) {
      return res.redirect(
        `/portal/support?error=${encodeURIComponent(bodyCheck.error || "Please enter a valid message.")}`
      );
    }

    if (req.file) {
      try {
        uploadedFile = await safeUploadScreenshot(req.file);
      } catch (uploadErr) {
        const msg = uploadErr && uploadErr.status === 400
          ? SCREENSHOT_ERROR_MSG
          : "Unable to upload screenshot right now.";
        return res.redirect(`/portal/support?error=${encodeURIComponent(msg)}`);
      }
    }

    const ticketCode = await createUniqueTicketCode();
    const senderName = String(req.user.fullName || req.user.email || "Client").trim().slice(0, 120);
    const now = new Date();

    const ticket = await SupportTicket.create({
      ticketCode,
      user: req.user._id,
      category,
      subject: subjectCheck.value,
      status: "open",
      unreadByAdmin: true,
      unreadByClient: false,
      lastMessageAt: now,
      messages: [
        {
          senderRole: "user",
          senderName,
          body: SupportTicket.encryptMessageBody(bodyCheck.value),
          attachmentFilename: uploadedFile,
          createdAt: now,
        },
      ],
    });

    const catLabel = CATEGORY_LABELS[category] || "General";
    const clientLabel = req.user.clientUid
      ? `${senderName} (UID ${req.user.clientUid})`
      : senderName;

    await Promise.all([
      notifyAdminsSupport({
        title: `New Support Ticket — ${ticketCode}`,
        message: `${clientLabel} opened a ${catLabel} ticket: "${subjectCheck.value}".`,
        link: `/admin/support#item-${ticketCode}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "SUPPORT_TICKET_CREATED",
        targetId: ticket._id,
        details: `${ticketCode} [${category}] ${subjectCheck.value}`,
      }),
    ]);

    try {
      const origin = getAppOrigin(req);
      await sendAdminAlertEmail({
        subject: `New Support Ticket ${ticketCode} — ${catLabel} (${getSiteName()})`,
        html: buildInstitutionalEmail({
          eyebrow: "Support Desk Alert",
          heading: `New Ticket: ${ticketCode}`,
          intro: `A client opened a new support ticket and is awaiting a response.`,
          highlightLabel: "Ticket Reference",
          highlightValue: ticketCode,
          highlightSubtext: `Category: ${catLabel}`,
          highlightTone: "warning",
          rows: [
            { label: "Client", value: clientLabel },
            { label: "Subject", value: subjectCheck.value },
            { label: "Message", value: bodyCheck.value.slice(0, 300) },
          ],
          ctaLabel: "Open Support Ticket →",
          ctaUrl: `/admin/support#item-${encodeURIComponent(ticketCode)}`,
          baseUrl: origin,
        }),
      });
    } catch (mailErr) {
      console.error("[Support Create Admin Email Failed]", mailErr.message);
    }

    return res.redirect(
      `/portal/support?success=${encodeURIComponent(`Ticket ${ticketCode} submitted. Our team will reply shortly.`)}#item-${encodeURIComponent(ticketCode)}`
    );
  } catch (error) {
    if (uploadedFile) {
      void deleteFromBunnyStorage(uploadedFile);
    }
    return next(error);
  }
};

exports.getClientTicketMessages = async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    if (!req.user || req.user.role !== "user") {
      return res.status(403).json({ success: false, message: "Client access required." });
    }
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, message: "Invalid ticket ID." });
    }

    touchUserPresence(req.user._id);

    const [ticket, peerPresence] = await Promise.all([
      SupportTicket.findOne({
        _id: idCheck.value,
        user: req.user._id,
      })
        .select("_id ticketCode status unreadByClient adminTypingUntil messages")
        .lean(),
      getAdminPeerPresence(),
    ]);

    if (!ticket) {
      return res.status(404).json({ success: false, message: "Support ticket not found." });
    }

    if (ticket.unreadByClient) {
      void SupportTicket.updateOne(
        { _id: ticket._id, user: req.user._id },
        { $set: { unreadByClient: false } }
      ).catch(() => {});
    }

    const messages = (ticket.messages || []).map((m) =>
      serializeTicketMessage(ticket._id, m, false)
    );
    return res.json({
      success: true,
      ticketId: String(ticket._id),
      ticketCode: String(ticket.ticketCode || ""),
      status: String(ticket.status || "open"),
      peerOnline: peerPresence.online,
      peerLastSeenFormatted: peerPresence.lastSeenFormatted,
      peerTyping: isTypingActive(ticket.adminTypingUntil),
      messages,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postClientTyping = async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    if (!req.user || req.user.role !== "user") {
      return res.status(403).json({ success: false, message: "Client access required." });
    }
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, message: "Invalid ticket ID." });
    }
    touchUserPresence(req.user._id);
    await SupportTicket.updateOne(
      { _id: idCheck.value, user: req.user._id, status: { $ne: "closed" } },
      { $set: { clientTypingUntil: new Date(Date.now() + TYPING_TTL_MS) } }
    );
    return res.json({ success: true });
  } catch {
    return res.status(500).json({ success: false });
  }
};

exports.postClientReplyTicket = async (req, res, next) => {
  let uploadedFile = "";
  const isJson = wantsJsonResponse(req);
  const sendErr = (status, msg) =>
    isJson
      ? res.status(status).json({ success: false, message: msg })
      : res.redirect(`/portal/support?error=${encodeURIComponent(msg)}`);

  try {
    if (!req.user || req.user.role !== "user") {
      return sendErr(403, "Client access required.");
    }
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return sendErr(400, "Invalid ticket ID");
    }

    const rawBody = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    let cleanBody = "";
    if (rawBody) {
      const bodyCheck = sanitizeStrictText(rawBody, {
        min: 1,
        max: 2000,
        label: "Reply",
        required: true,
      });
      if (!bodyCheck.valid) {
        return sendErr(400, bodyCheck.error || "Please enter a reply.");
      }
      cleanBody = bodyCheck.value;
    } else if (req.file) {
      cleanBody = "Screenshot attached";
    } else {
      return sendErr(400, "Please enter a message or attach a screenshot.");
    }

    const ticket = await SupportTicket.findOne({
      _id: idCheck.value,
      user: req.user._id,
    });
    if (!ticket) {
      return sendErr(404, "Support ticket not found");
    }
    if (ticket.status === "closed") {
      return sendErr(
        400,
        "This ticket is closed. Please open a new ticket for further assistance."
      );
    }

    if (req.file) {
      try {
        uploadedFile = await safeUploadScreenshot(req.file);
      } catch (uploadErr) {
        return sendErr(
          uploadErr && uploadErr.status === 400 ? 400 : 502,
          uploadErr && uploadErr.status === 400
            ? SCREENSHOT_ERROR_MSG
            : "Unable to upload screenshot right now."
        );
      }
    }

    touchUserPresence(req.user._id);
    const senderName = String(req.user.fullName || req.user.email || "Client").trim().slice(0, 120);
    const replyTo = buildEncryptedReplyTo(ticket, req.body?.replyToMessageId);
    const now = new Date();
    const newMsg = {
      senderRole: "user",
      senderName,
      body: SupportTicket.encryptMessageBody(cleanBody),
      attachmentFilename: uploadedFile,
      createdAt: now,
    };
    if (replyTo) newMsg.replyTo = replyTo;
    ticket.messages.push(newMsg);
    ticket.status = "open";
    ticket.unreadByAdmin = true;
    ticket.unreadByClient = false;
    ticket.clientTypingUntil = null;
    ticket.lastMessageAt = now;
    await ticket.save();

    const bodyCheck = { value: cleanBody };
    const savedMsg = ticket.messages[ticket.messages.length - 1];
    const clientLabel = req.user.clientUid
      ? `${senderName} (UID ${req.user.clientUid})`
      : senderName;
    const origin = getAppOrigin(req);

    // Fire notifications & Brevo email non-blockingly so chat replies return instantly (<100ms)
    const runSideEffects = async () => {
      await notifyAdminsSupport({
        title: `Client Reply — ${ticket.ticketCode}`,
        message: `${clientLabel} replied to "${ticket.subject}".`,
        link: `/admin/support#item-${ticket.ticketCode}`,
      });
      try {
        await sendAdminAlertEmail({
          subject: `Client Reply on ${ticket.ticketCode} — ${getSiteName()}`,
          html: buildInstitutionalEmail({
            eyebrow: "Support Ticket Update",
            heading: `Client Replied to ${ticket.ticketCode}`,
            intro: `${clientLabel} added a new message to an open support ticket.`,
            rows: [
              { label: "Ticket", value: ticket.ticketCode, mono: true },
              { label: "Subject", value: ticket.subject },
              { label: "Reply", value: bodyCheck.value.slice(0, 300) },
            ],
            ctaLabel: "Reply in Support Desk →",
            ctaUrl: `/admin/support#item-${encodeURIComponent(ticket.ticketCode)}`,
            baseUrl: origin,
          }),
        });
      } catch (mailErr) {
        console.error("[Support Client Reply Admin Email Failed]", mailErr.message);
      }
    };

    if (isJson) {
      void runSideEffects().catch((e) =>
        console.error("[Support Client Reply BG Error]", e.message)
      );
      return res.json({
        success: true,
        status: ticket.status,
        message: serializeTicketMessage(ticket._id, savedMsg, false),
      });
    }

    await runSideEffects();
    return res.redirect(
      `/portal/support?success=${encodeURIComponent(`Reply added to ${ticket.ticketCode}.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
    if (uploadedFile) {
      void deleteFromBunnyStorage(uploadedFile);
    }
    if (isJson) {
      return res.status(500).json({ success: false, message: "Unable to send reply right now." });
    }
    return next(error);
  }
};

// ============================================================
// FLOATING LIVE CHAT WIDGET API (STRICT RLS + AES-256-GCM)
// ============================================================

exports.getWidgetChat = async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    if (!req.user || req.user.role !== "user") {
      return res.status(403).json({ success: false, message: "Client access required." });
    }

    touchUserPresence(req.user._id);

    const [ticket, peerPresence] = await Promise.all([
      SupportTicket.findOne({
        user: req.user._id,
        status: { $in: ["open", "answered"] },
      })
        .sort({ lastMessageAt: -1, createdAt: -1 })
        .select("_id ticketCode subject status unreadByClient adminTypingUntil messages")
        .lean(),
      getAdminPeerPresence(),
    ]);

    if (!ticket) {
      return res.json({
        success: true,
        hasTicket: false,
        ticketId: "",
        ticketCode: "",
        status: "new",
        peerOnline: peerPresence.online,
        peerLastSeenFormatted: peerPresence.lastSeenFormatted,
        peerTyping: false,
        messages: [],
      });
    }

    if (ticket.unreadByClient) {
      void SupportTicket.updateOne(
        { _id: ticket._id, user: req.user._id },
        { $set: { unreadByClient: false } }
      ).catch(() => {});
    }

    const messages = (ticket.messages || []).map((m) =>
      serializeTicketMessage(ticket._id, m, false)
    );
    return res.json({
      success: true,
      hasTicket: true,
      ticketId: String(ticket._id),
      ticketCode: String(ticket.ticketCode || ""),
      status: String(ticket.status || "open"),
      peerOnline: peerPresence.online,
      peerLastSeenFormatted: peerPresence.lastSeenFormatted,
      peerTyping: isTypingActive(ticket.adminTypingUntil),
      messages,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postWidgetChatSend = async (req, res) => {
  let uploadedFile = "";
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    if (!req.user || req.user.role !== "user") {
      return res.status(403).json({ success: false, message: "Client access required." });
    }

    const rawBody = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    let cleanBody = "";
    if (rawBody) {
      const bodyCheck = sanitizeStrictText(rawBody, {
        min: 1,
        max: 2000,
        label: "Message",
        required: true,
      });
      if (!bodyCheck.valid) {
        return res.status(400).json({
          success: false,
          message: bodyCheck.error || "Please type a valid message.",
        });
      }
      cleanBody = bodyCheck.value;
    } else if (req.file) {
      cleanBody = "Screenshot attached";
    } else {
      return res.status(400).json({
        success: false,
        message: "Please type a message or attach a screenshot.",
      });
    }

    if (req.file) {
      try {
        uploadedFile = await safeUploadScreenshot(req.file);
      } catch (uploadErr) {
        return res.status(uploadErr && uploadErr.status === 400 ? 400 : 502).json({
          success: false,
          message:
            uploadErr && uploadErr.status === 400
              ? SCREENSHOT_ERROR_MSG
              : "Unable to upload screenshot right now.",
        });
      }
    }

    touchUserPresence(req.user._id);
    const bodyCheck = { value: cleanBody };
    const senderName = String(req.user.fullName || req.user.email || "Client")
      .trim()
      .slice(0, 120);
    const now = new Date();
    const encryptedBody = SupportTicket.encryptMessageBody(bodyCheck.value);

    // Reuse client's single active/open ticket instead of creating duplicates
    let ticket = await SupportTicket.findOne({
      user: req.user._id,
      status: { $in: ["open", "answered"] },
    }).sort({ lastMessageAt: -1, createdAt: -1 });

    let isNewTicket = false;
    if (!ticket) {
      isNewTicket = true;
      const ticketCode = await createUniqueTicketCode();
      ticket = await SupportTicket.create({
        ticketCode,
        user: req.user._id,
        category: "general",
        subject: "Live Chat Support",
        status: "open",
        unreadByAdmin: true,
        unreadByClient: false,
        clientTypingUntil: null,
        lastMessageAt: now,
        messages: [
          {
            senderRole: "user",
            senderName,
            body: encryptedBody,
            attachmentFilename: uploadedFile,
            createdAt: now,
          },
        ],
      });
    } else {
      if (String(ticket.user) !== String(req.user._id)) {
        if (uploadedFile) void deleteFromBunnyStorage(uploadedFile);
        return res.status(403).json({ success: false, message: "Forbidden." });
      }
      const replyTo = buildEncryptedReplyTo(ticket, req.body?.replyToMessageId);
      const newMsg = {
        senderRole: "user",
        senderName,
        body: encryptedBody,
        attachmentFilename: uploadedFile,
        createdAt: now,
      };
      if (replyTo) newMsg.replyTo = replyTo;
      ticket.messages.push(newMsg);
      ticket.status = "open";
      ticket.unreadByAdmin = true;
      ticket.unreadByClient = false;
      ticket.clientTypingUntil = null;
      ticket.lastMessageAt = now;
      await ticket.save();
    }

    const savedMsg = ticket.messages[ticket.messages.length - 1];
    const clientLabel = req.user.clientUid
      ? `${senderName} (UID ${req.user.clientUid})`
      : senderName;
    const origin = getAppOrigin(req);

    void (async () => {
      await notifyAdminsSupport({
        title: isNewTicket
          ? `New Live Chat — ${ticket.ticketCode}`
          : `Live Chat Reply — ${ticket.ticketCode}`,
        message: `${clientLabel} sent a message via Live Chat widget.`,
        link: `/admin/support#item-${ticket.ticketCode}`,
      });
      if (isNewTicket) {
        await createSafeAuditLog({
          actor: req.user._id,
          action: "SUPPORT_TICKET_CREATED",
          targetId: ticket._id,
          details: `${ticket.ticketCode} [live-chat] Live Chat Support`,
        });
      }
      try {
        await sendAdminAlertEmail({
          subject: `${isNewTicket ? "New Live Chat" : "Live Chat Reply"} ${ticket.ticketCode} — ${getSiteName()}`,
          html: buildInstitutionalEmail({
            eyebrow: "Live Chat Widget",
            heading: `${isNewTicket ? "New Chat" : "New Reply"} on ${ticket.ticketCode}`,
            intro: `${clientLabel} sent a message using the floating Live Chat widget.`,
            rows: [
              { label: "Ticket Code", value: ticket.ticketCode, mono: true },
              { label: "Message", value: bodyCheck.value.slice(0, 300) },
            ],
            ctaLabel: "Open Support Desk →",
            ctaUrl: `/admin/support#item-${encodeURIComponent(ticket.ticketCode)}`,
            baseUrl: origin,
          }),
        });
      } catch (mailErr) {
        console.error("[Widget Chat Admin Email Failed]", mailErr.message);
      }
    })().catch((e) => console.error("[Widget Chat BG Error]", e.message));

    return res.json({
      success: true,
      hasTicket: true,
      ticketId: String(ticket._id),
      ticketCode: String(ticket.ticketCode || ""),
      status: String(ticket.status || "open"),
      message: serializeTicketMessage(ticket._id, savedMsg, false),
    });
  } catch (error) {
    if (uploadedFile) void deleteFromBunnyStorage(uploadedFile);
    console.error("[Widget Chat Send Error]", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to send message right now.",
    });
  }
};

// ============================================================
// CLIENT-SAFE ATTACHMENT STREAMING (STRICT OWNERSHIP CHECK)
// ============================================================

exports.getClientTicketAttachment = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.ticketId);
    const filename = String(req.params?.filename || "");
    if (
      !idCheck.valid ||
      !filename ||
      filename.includes("\0") ||
      filename.includes("/") ||
      filename.includes("\\") ||
      path.basename(filename) !== filename ||
      !SAFE_FILENAME_REGEX.test(filename)
    ) {
      return res.status(400).json({ success: false, message: "Invalid attachment request." });
    }

    const query =
      req.user.role === "admin"
        ? { _id: idCheck.value }
        : { _id: idCheck.value, user: req.user._id };

    const ticket = await SupportTicket.findOne(query)
      .select("messages.attachmentFilename")
      .lean();
    if (!ticket) {
      return res.status(404).json({ success: false, message: "Ticket not found." });
    }

    const belongsToTicket = Array.isArray(ticket.messages) &&
      ticket.messages.some((m) => m && m.attachmentFilename === filename);
    if (!belongsToTicket) {
      return res.status(404).json({ success: false, message: "Attachment not found." });
    }

    let target;
    try {
      target = buildBunnyFileUrl(filename);
    } catch {
      return res.status(503).json({
        success: false,
        message: "Private file storage is not configured.",
      });
    }

    const bunnyResponse = await fetch(target.url, {
      method: "GET",
      headers: { AccessKey: target.password },
    });

    if (bunnyResponse.status === 404) {
      return res.status(404).json({ success: false, message: "File not found." });
    }
    if (!bunnyResponse.ok || !bunnyResponse.body) {
      return res.status(502).json({ success: false, message: "Unable to retrieve attachment." });
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || "application/octet-stream";

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    res.setHeader("Cache-Control", "private, no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");

    const contentLength = bunnyResponse.headers.get("content-length");
    if (contentLength && /^\d+$/.test(contentLength)) {
      res.setHeader("Content-Length", contentLength);
    }

    const nodeStream = Readable.fromWeb(bunnyResponse.body);
    nodeStream.on("error", (streamErr) => {
      if (!res.headersSent) return next(streamErr);
      res.destroy(streamErr);
    });
    return nodeStream.pipe(res);
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADMIN SUPPORT TICKET DESK
// ============================================================

exports.getAdminSupport = async (req, res, next) => {
  try {
    touchUserPresence(req.user._id);
    const rawStatus = String(req.query?.status || "all").trim().toLowerCase();
    const statusFilter = ["open", "answered", "resolved", "closed"].includes(rawStatus)
      ? rawStatus
      : "all";
    const filter = statusFilter === "all" ? {} : { status: statusFilter };

    const [tickets, openCount, unreadCount, answeredCount, resolvedCount, closedCount] =
      await Promise.all([
        SupportTicket.find(filter)
          .populate("user", "fullName email clientUid lastActiveAt")
          .sort({ unreadByAdmin: -1, lastMessageAt: -1 })
          .limit(120)
          .lean(),
        SupportTicket.countDocuments({ status: "open" }),
        SupportTicket.countDocuments({ unreadByAdmin: true }),
        SupportTicket.countDocuments({ status: "answered" }),
        SupportTicket.countDocuments({ status: "resolved" }),
        SupportTicket.countDocuments({ status: "closed" }),
      ]);

    decryptTicketMessagesLean(tickets);
    tickets.forEach((t) => {
      const owner = t && t.user ? t.user : null;
      const pres = computePresence(owner && owner.lastActiveAt);
      t.clientOnline = pres.online;
      t.clientLastSeenFormatted = pres.lastSeenFormatted;
      t.clientTyping = isTypingActive(t && t.clientTypingUntil);
      const msgs = Array.isArray(t && t.messages) ? t.messages : [];
      const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      t.lastPreview = lastMsg ? String(lastMsg.body || "").slice(0, 72) : "No messages yet";
      t.unreadCount = t && t.unreadByAdmin
        ? Math.max(1, msgs.filter((m) => m && m.senderRole === "user").slice(-5).length)
        : 0;
    });

    const successMessage = cleanOptionalText(req.query?.success, 200, false) || null;
    const errorMessage = cleanOptionalText(req.query?.error, 200, false) || null;

    return res.render("admin/support", {
      currentPage: "admin-support",
      title: "Support Tickets",
      isLoggedIn: req.isLoggedIn,
      tickets,
      statusFilter,
      stats: {
        open: openCount,
        unread: unreadCount,
        answered: answeredCount,
        resolved: resolvedCount,
        closed: closedCount,
        total: openCount + answeredCount + resolvedCount + closedCount,
      },
      categoryLabels: CATEGORY_LABELS,
      successMessage,
      errorMessage,
    });
  } catch (error) {
    return next(error);
  }
};

exports.getAdminSupportThreads = async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    touchUserPresence(req.user._id);

    const [tickets, openCount, unreadCount, answeredCount, resolvedCount, closedCount] =
      await Promise.all([
        SupportTicket.find({})
          .populate("user", "fullName email clientUid lastActiveAt")
          .sort({ unreadByAdmin: -1, lastMessageAt: -1 })
          .limit(100)
          .select("_id ticketCode user category subject status unreadByAdmin clientTypingUntil lastMessageAt messages")
          .lean(),
        SupportTicket.countDocuments({ status: "open" }),
        SupportTicket.countDocuments({ unreadByAdmin: true }),
        SupportTicket.countDocuments({ status: "answered" }),
        SupportTicket.countDocuments({ status: "resolved" }),
        SupportTicket.countDocuments({ status: "closed" }),
      ]);

    // Deduplicate/group by client (user) so each client appears only once in Admin Quick-Chat
    const byClient = new Map();
    tickets.forEach((t) => {
      const owner = t && t.user ? t.user : {};
      const clientKey = owner._id ? String(owner._id) : `ticket:${String(t._id)}`;
      const pres = computePresence(owner.lastActiveAt);
      const msgs = Array.isArray(t.messages) ? t.messages : [];
      const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      const preview = lastMsg
        ? SupportTicket.decryptMessageBody(lastMsg.body || "").slice(0, 72)
        : "No messages yet";
      const lastTs = t.lastMessageAt ? new Date(t.lastMessageAt).getTime() : 0;
      const isUnread = Boolean(t.unreadByAdmin);
      const typingNow = isTypingActive(t.clientTypingUntil);

      const existing = byClient.get(clientKey);
      if (!existing) {
        byClient.set(clientKey, {
          id: String(t._id),
          ticketCode: String(t.ticketCode || ""),
          subject: String(t.subject || "Support"),
          category: String(t.category || "general"),
          categoryLabel: CATEGORY_LABELS[t.category] || "General",
          status: String(t.status || "open"),
          unreadByAdmin: isUnread,
          unreadCount: isUnread ? 1 : 0,
          lastMessageAt: t.lastMessageAt ? new Date(t.lastMessageAt).toISOString() : "",
          lastMessageTs: lastTs,
          lastMessageFormatted: formatPortalDateTime(t.lastMessageAt),
          preview,
          clientId: owner._id ? String(owner._id) : "",
          clientName: String(owner.fullName || owner.email || "Unknown Client"),
          clientUid: String(owner.clientUid || ""),
          clientOnline: pres.online,
          clientLastSeenFormatted: pres.lastSeenFormatted,
          clientTyping: typingNow,
          messageCount: msgs.length,
        });
      } else {
        existing.unreadCount += isUnread ? 1 : 0;
        existing.unreadByAdmin = existing.unreadByAdmin || isUnread;
        existing.clientTyping = existing.clientTyping || typingNow;
        existing.messageCount += msgs.length;
        const currentIsActive = existing.status === "open" || existing.status === "answered";
        const candidateIsActive = t.status === "open" || t.status === "answered";
        const shouldPrefer =
          (candidateIsActive && !currentIsActive) ||
          (candidateIsActive === currentIsActive && lastTs > existing.lastMessageTs);
        if (shouldPrefer) {
          existing.id = String(t._id);
          existing.ticketCode = String(t.ticketCode || "");
          existing.subject = String(t.subject || "Support");
          existing.category = String(t.category || "general");
          existing.categoryLabel = CATEGORY_LABELS[t.category] || "General";
          existing.status = String(t.status || "open");
          existing.lastMessageAt = t.lastMessageAt ? new Date(t.lastMessageAt).toISOString() : "";
          existing.lastMessageTs = lastTs;
          existing.lastMessageFormatted = formatPortalDateTime(t.lastMessageAt);
          existing.preview = preview;
        }
      }
    });

    const threads = Array.from(byClient.values())
      .sort((a, b) => {
        if (a.unreadByAdmin !== b.unreadByAdmin) return a.unreadByAdmin ? -1 : 1;
        return (b.lastMessageTs || 0) - (a.lastMessageTs || 0);
      })
      .map(({ lastMessageTs: _ts, ...rest }) => rest);

    return res.json({
      success: true,
      unreadTotal: unreadCount,
      counts: {
        open: openCount,
        answered: answeredCount,
        resolved: resolvedCount,
        closed: closedCount,
        all: openCount + answeredCount + resolvedCount + closedCount,
      },
      threads,
    });
  } catch (err) {
    console.error("[Admin Support Threads Error]", err.message);
    return res.status(500).json({ success: false, message: "Unable to load threads." });
  }
};

exports.getAdminTicketMessages = async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, message: "Invalid ticket ID." });
    }

    touchUserPresence(req.user._id);

    const ticket = await SupportTicket.findById(idCheck.value)
      .populate("user", "fullName email clientUid lastActiveAt")
      .select("_id ticketCode subject status user unreadByAdmin clientTypingUntil messages")
      .lean();
    if (!ticket) {
      return res.status(404).json({ success: false, message: "Support ticket not found." });
    }

    if (ticket.unreadByAdmin) {
      void SupportTicket.updateOne(
        { _id: ticket._id },
        { $set: { unreadByAdmin: false } }
      ).catch(() => {});
    }

    const owner = ticket.user || {};
    const pres = computePresence(owner.lastActiveAt);
    const messages = (ticket.messages || []).map((m) =>
      serializeTicketMessage(ticket._id, m, true)
    );
    return res.json({
      success: true,
      ticketId: String(ticket._id),
      ticketCode: String(ticket.ticketCode || ""),
      subject: String(ticket.subject || "Support"),
      status: String(ticket.status || "open"),
      clientId: owner._id ? String(owner._id) : "",
      clientName: String(owner.fullName || owner.email || "Unknown Client"),
      clientUid: String(owner.clientUid || ""),
      peerOnline: pres.online,
      peerLastSeenFormatted: pres.lastSeenFormatted,
      peerTyping: isTypingActive(ticket.clientTypingUntil),
      messages,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postAdminTyping = async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, message: "Invalid ticket ID." });
    }
    touchUserPresence(req.user._id);
    await SupportTicket.updateOne(
      { _id: idCheck.value },
      { $set: { adminTypingUntil: new Date(Date.now() + TYPING_TTL_MS) } }
    );
    return res.json({ success: true });
  } catch {
    return res.status(500).json({ success: false });
  }
};

exports.postAdminReplyTicket = async (req, res, next) => {
  let uploadedFile = "";
  const isJson = wantsJsonResponse(req);
  const sendErr = (status, msg) =>
    isJson
      ? res.status(status).json({ success: false, message: msg })
      : res.redirect(`/admin/support?error=${encodeURIComponent(msg)}`);

  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return sendErr(400, "Invalid ticket ID");
    }

    const rawBody = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    let cleanBody = "";
    if (rawBody) {
      const bodyCheck = sanitizeStrictText(rawBody, {
        min: 1,
        max: 2000,
        label: "Reply",
        required: true,
      });
      if (!bodyCheck.valid) {
        return sendErr(400, bodyCheck.error || "Please enter a reply.");
      }
      cleanBody = bodyCheck.value;
    } else if (req.file) {
      cleanBody = "Screenshot attached";
    } else {
      return sendErr(400, "Please enter a message or attach a screenshot.");
    }

    const ticket = await SupportTicket.findById(idCheck.value).populate(
      "user",
      "fullName email clientUid"
    );
    if (!ticket) {
      return sendErr(404, "Support ticket not found");
    }

    if (req.file) {
      try {
        uploadedFile = await safeUploadScreenshot(req.file);
      } catch (uploadErr) {
        return sendErr(
          uploadErr && uploadErr.status === 400 ? 400 : 502,
          uploadErr && uploadErr.status === 400
            ? SCREENSHOT_ERROR_MSG
            : "Unable to upload screenshot right now."
        );
      }
    }

    touchUserPresence(req.user._id);
    const bodyCheck = { value: cleanBody };
    const adminName = String(req.user.fullName || "Support Team").trim().slice(0, 120);
    const replyTo = buildEncryptedReplyTo(ticket, req.body?.replyToMessageId);
    const now = new Date();
    const newMsg = {
      senderRole: "admin",
      senderName: adminName,
      body: SupportTicket.encryptMessageBody(bodyCheck.value),
      attachmentFilename: uploadedFile,
      createdAt: now,
    };
    if (replyTo) newMsg.replyTo = replyTo;
    ticket.messages.push(newMsg);
    ticket.status = "answered";
    ticket.unreadByAdmin = false;
    ticket.unreadByClient = true;
    ticket.adminTypingUntil = null;
    ticket.lastMessageAt = now;
    await ticket.save();

    const savedMsg = ticket.messages[ticket.messages.length - 1];
    const owner = ticket.user;
    const origin = getAppOrigin(req);

    // Fire notifications, audit log & Brevo email non-blockingly for instant chat response
    const runSideEffects = async () => {
      await Promise.all([
        owner
          ? createSafeNotification({
              user: owner._id,
              title: `Support Reply — ${ticket.ticketCode}`,
              message: `Our support team replied to your ticket "${ticket.subject}".`,
              type: "support",
              link: `/portal/support#item-${ticket.ticketCode}`,
            })
          : Promise.resolve(),
        createSafeAuditLog({
          actor: req.user._id,
          action: "ADMIN_SUPPORT_REPLY",
          targetId: ticket._id,
          details: `Replied to ${ticket.ticketCode}`,
        }),
      ]);

      if (owner && owner.email) {
        try {
          await sendEmail({
            to: owner.email,
            subject: `Support Reply on ${ticket.ticketCode} — ${getSiteName()}`,
            html: buildInstitutionalEmail({
              eyebrow: "Support Desk Response",
              heading: `New Reply on ${ticket.ticketCode}`,
              greeting: `Hello ${owner.fullName || "Trader"},`,
              intro: `Our support team has responded to your ticket: "${ticket.subject}".`,
              highlightLabel: "Ticket Status",
              highlightValue: "Answered",
              highlightTone: "success",
              rows: [
                { label: "Ticket Code", value: ticket.ticketCode, mono: true },
                { label: "Reply Preview", value: bodyCheck.value.slice(0, 350) },
              ],
              ctaLabel: "View Ticket & Reply →",
              ctaUrl: `/portal/support#item-${encodeURIComponent(ticket.ticketCode)}`,
              baseUrl: origin,
            }),
          });
        } catch (mailErr) {
          console.error("[Support Admin Reply Client Email Failed]", mailErr.message);
        }
      }
    };

    if (isJson) {
      void runSideEffects().catch((e) =>
        console.error("[Support Admin Reply BG Error]", e.message)
      );
      return res.json({
        success: true,
        status: ticket.status,
        message: serializeTicketMessage(ticket._id, savedMsg, true),
      });
    }

    await runSideEffects();
    return res.redirect(
      `/admin/support?success=${encodeURIComponent(`Reply sent to ${ticket.ticketCode}.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
    if (uploadedFile) {
      void deleteFromBunnyStorage(uploadedFile);
    }
    if (isJson) {
      return res.status(500).json({ success: false, message: "Unable to send reply right now." });
    }
    return next(error);
  }
};

exports.postAdminCloseTicket = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/support?error=Invalid+ticket+ID");
    }

    const ticket = await SupportTicket.findByIdAndUpdate(
      idCheck.value,
      {
        $set: {
          status: "closed",
          unreadByAdmin: false,
        },
      },
      { new: true }
    );
    if (!ticket) {
      return res.redirect("/admin/support?error=Support+ticket+not+found");
    }

    await Promise.all([
      createSafeNotification({
        user: ticket.user,
        title: `Ticket Closed — ${ticket.ticketCode}`,
        message: `Your support ticket "${ticket.subject}" has been marked as closed. Open a new ticket if you need further help.`,
        type: "support",
        link: `/portal/support#item-${ticket.ticketCode}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_SUPPORT_CLOSE",
        targetId: ticket._id,
        details: `Closed ${ticket.ticketCode}`,
      }),
    ]);

    if (wantsJsonResponse(req)) {
      return res.json({ success: true, status: "closed", ticketId: String(ticket._id) });
    }
    return res.redirect(
      `/admin/support?success=${encodeURIComponent(`Ticket ${ticket.ticketCode} closed.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
    if (wantsJsonResponse(req)) {
      return res.status(500).json({ success: false, message: "Unable to close ticket." });
    }
    return next(error);
  }
};

exports.postClientResolveTicket = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/portal/support?error=Invalid+ticket+ID");
    }

    const ticket = await SupportTicket.findOneAndUpdate(
      { _id: idCheck.value, user: req.user._id },
      {
        $set: {
          status: "resolved",
          unreadByAdmin: false,
          unreadByClient: false,
        },
      },
      { new: true }
    );
    if (!ticket) {
      return res.redirect("/portal/support?error=Support+ticket+not+found");
    }

    await Promise.all([
      notifyAdminsSupport({
        title: `Ticket Resolved — ${ticket.ticketCode}`,
        message: `${req.user.fullName || "Client"} marked ticket "${ticket.subject}" as resolved.`,
        link: `/admin/support#item-${ticket.ticketCode}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "CLIENT_SUPPORT_RESOLVE",
        targetId: ticket._id,
        details: `Client marked ${ticket.ticketCode} resolved`,
      }),
    ]);

    return res.redirect(
      `/portal/support?success=${encodeURIComponent(`Ticket ${ticket.ticketCode} marked as resolved.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
    return next(error);
  }
};

exports.postAdminResolveTicket = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.redirect("/admin/support?error=Invalid+ticket+ID");
    }

    const ticket = await SupportTicket.findByIdAndUpdate(
      idCheck.value,
      {
        $set: {
          status: "resolved",
          unreadByAdmin: false,
          unreadByClient: false,
        },
      },
      { new: true }
    );
    if (!ticket) {
      return res.redirect("/admin/support?error=Support+ticket+not+found");
    }

    await Promise.all([
      createSafeNotification({
        user: ticket.user,
        title: `Ticket Resolved — ${ticket.ticketCode}`,
        message: `Your support ticket "${ticket.subject}" has been marked as resolved. Reply or open a new ticket if you need further help.`,
        type: "support",
        link: `/portal/support#item-${ticket.ticketCode}`,
      }),
      createSafeAuditLog({
        actor: req.user._id,
        action: "ADMIN_SUPPORT_RESOLVE",
        targetId: ticket._id,
        details: `Admin marked ${ticket.ticketCode} resolved`,
      }),
    ]);

    if (wantsJsonResponse(req)) {
      return res.json({ success: true, status: "resolved", ticketId: String(ticket._id) });
    }
    return res.redirect(
      `/admin/support?success=${encodeURIComponent(`Ticket ${ticket.ticketCode} marked as resolved.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
    if (wantsJsonResponse(req)) {
      return res.status(500).json({ success: false, message: "Unable to resolve ticket." });
    }
    return next(error);
  }
};
