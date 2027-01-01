const crypto = require("crypto");
const path = require("path");
const { Readable } = require("stream");
const User = require("../models/user");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const SupportTicket = require("../models/SupportTicket");
const {
  uploadToBunnyStorage,
  deleteFromBunnyStorage,
  buildBunnyFileUrl,
  SAFE_FILENAME_REGEX,
  MIME_BY_EXT,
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

function wantsJsonResponse(req) {
  const accept = String(req.headers?.accept || "").toLowerCase();
  const xrw = String(req.headers?.["x-requested-with"] || "").toLowerCase();
  return accept.includes("application/json") || xrw === "fetch" || xrw === "xmlhttprequest";
}

function serializeTicketMessage(ticketId, msg, isAdmin) {
  const filename = msg && msg.attachmentFilename ? String(msg.attachmentFilename) : "";
  const attachmentUrl = filename
    ? isAdmin
      ? `/admin/private-file/${encodeURIComponent(filename)}`
      : `/portal/support/attachment/${encodeURIComponent(String(ticketId))}/${encodeURIComponent(filename)}`
    : "";
  return {
    id: msg && msg._id ? String(msg._id) : "",
    senderRole: msg && msg.senderRole === "admin" ? "admin" : "user",
    senderName: String((msg && msg.senderName) || "User"),
    body: SupportTicket.decryptMessageBody((msg && msg.body) || ""),
    attachmentUrl,
    createdAt: msg && msg.createdAt ? new Date(msg.createdAt).toISOString() : new Date().toISOString(),
    createdAtFormatted: formatPortalDateTime(msg && msg.createdAt),
  };
}

function decryptTicketMessagesLean(tickets) {
  if (!Array.isArray(tickets)) return;
  tickets.forEach((ticket) => {
    if (ticket && Array.isArray(ticket.messages)) {
      ticket.messages.forEach((m) => {
        if (m) m.body = SupportTicket.decryptMessageBody(m.body);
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

async function safeUploadAttachment(file) {
  if (!file) return "";
  return uploadToBunnyStorage(file);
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

    const successMessage = cleanOptionalText(req.query?.success, 200, false) || null;
    const errorMessage = cleanOptionalText(req.query?.error, 200, false) || null;

    return res.render("client/support", {
      currentPage: "portal-support",
      title: "Support Desk",
      isLoggedIn: req.isLoggedIn,
      tickets,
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
      uploadedFile = await safeUploadAttachment(req.file);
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

    const ticket = await SupportTicket.findOne({
      _id: idCheck.value,
      user: req.user._id,
    })
      .select("_id ticketCode status unreadByClient messages")
      .lean();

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
      messages,
    });
  } catch (error) {
    return next(error);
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

    const bodyCheck = sanitizeStrictText(req.body?.body, {
      min: 1,
      max: 2000,
      label: "Reply",
      required: true,
    });
    if (!bodyCheck.valid) {
      return sendErr(400, bodyCheck.error || "Please enter a reply.");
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
      uploadedFile = await safeUploadAttachment(req.file);
    }

    const senderName = String(req.user.fullName || req.user.email || "Client").trim().slice(0, 120);
    const now = new Date();
    ticket.messages.push({
      senderRole: "user",
      senderName,
      body: SupportTicket.encryptMessageBody(bodyCheck.value),
      attachmentFilename: uploadedFile,
      createdAt: now,
    });
    ticket.status = "open";
    ticket.unreadByAdmin = true;
    ticket.unreadByClient = false;
    ticket.lastMessageAt = now;
    await ticket.save();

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

    const ticket = await SupportTicket.findOne({
      user: req.user._id,
      status: { $ne: "closed" },
    })
      .sort({ lastMessageAt: -1, createdAt: -1 })
      .select("_id ticketCode subject status unreadByClient messages")
      .lean();

    if (!ticket) {
      return res.json({
        success: true,
        hasTicket: false,
        ticketId: "",
        ticketCode: "",
        status: "new",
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
      messages,
    });
  } catch (error) {
    return next(error);
  }
};

exports.postWidgetChatSend = async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    if (!req.user || req.user.role !== "user") {
      return res.status(403).json({ success: false, message: "Client access required." });
    }

    const bodyCheck = sanitizeStrictText(req.body?.body, {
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

    const senderName = String(req.user.fullName || req.user.email || "Client")
      .trim()
      .slice(0, 120);
    const now = new Date();
    const encryptedBody = SupportTicket.encryptMessageBody(bodyCheck.value);

    let ticket = await SupportTicket.findOne({
      user: req.user._id,
      status: { $ne: "closed" },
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
        lastMessageAt: now,
        messages: [
          {
            senderRole: "user",
            senderName,
            body: encryptedBody,
            attachmentFilename: "",
            createdAt: now,
          },
        ],
      });
    } else {
      if (String(ticket.user) !== String(req.user._id)) {
        return res.status(403).json({ success: false, message: "Forbidden." });
      }
      ticket.messages.push({
        senderRole: "user",
        senderName,
        body: encryptedBody,
        attachmentFilename: "",
        createdAt: now,
      });
      ticket.status = "open";
      ticket.unreadByAdmin = true;
      ticket.unreadByClient = false;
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
    const rawStatus = String(req.query?.status || "all").trim().toLowerCase();
    const statusFilter = ["open", "answered", "resolved", "closed"].includes(rawStatus)
      ? rawStatus
      : "all";
    const filter = statusFilter === "all" ? {} : { status: statusFilter };

    const [tickets, openCount, unreadCount, answeredCount, resolvedCount, closedCount] =
      await Promise.all([
        SupportTicket.find(filter)
          .populate("user", "fullName email clientUid")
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

exports.getAdminTicketMessages = async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const idCheck = validateObjectIdStrict(req.params?.id);
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, message: "Invalid ticket ID." });
    }

    const ticket = await SupportTicket.findById(idCheck.value)
      .select("_id ticketCode status messages")
      .lean();
    if (!ticket) {
      return res.status(404).json({ success: false, message: "Support ticket not found." });
    }

    const messages = (ticket.messages || []).map((m) =>
      serializeTicketMessage(ticket._id, m, true)
    );
    return res.json({
      success: true,
      ticketId: String(ticket._id),
      ticketCode: String(ticket.ticketCode || ""),
      status: String(ticket.status || "open"),
      messages,
    });
  } catch (error) {
    return next(error);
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

    const bodyCheck = sanitizeStrictText(req.body?.body, {
      min: 1,
      max: 2000,
      label: "Reply",
      required: true,
    });
    if (!bodyCheck.valid) {
      return sendErr(400, bodyCheck.error || "Please enter a reply.");
    }

    const ticket = await SupportTicket.findById(idCheck.value).populate(
      "user",
      "fullName email clientUid"
    );
    if (!ticket) {
      return sendErr(404, "Support ticket not found");
    }

    if (req.file) {
      uploadedFile = await safeUploadAttachment(req.file);
    }

    const adminName = String(req.user.fullName || "Support Team").trim().slice(0, 120);
    const now = new Date();
    ticket.messages.push({
      senderRole: "admin",
      senderName: adminName,
      body: SupportTicket.encryptMessageBody(bodyCheck.value),
      attachmentFilename: uploadedFile,
      createdAt: now,
    });
    ticket.status = "answered";
    ticket.unreadByAdmin = false;
    ticket.unreadByClient = true;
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

    return res.redirect(
      `/admin/support?success=${encodeURIComponent(`Ticket ${ticket.ticketCode} closed.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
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

    return res.redirect(
      `/admin/support?success=${encodeURIComponent(`Ticket ${ticket.ticketCode} marked as resolved.`)}#item-${encodeURIComponent(ticket.ticketCode)}`
    );
  } catch (error) {
    return next(error);
  }
};
