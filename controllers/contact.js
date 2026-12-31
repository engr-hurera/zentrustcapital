const crypto = require("crypto");
const { validationResult } = require("express-validator");
const ContactMessage = require("../models/ContactMessage");
const Notification = require("../models/Notification");
const User = require("../models/user");
const {
  buildInstitutionalEmail,
  sendAdminAlertEmail,
} = require("../services/emailServices.js");
const {
  cleanOptionalText,
  validatePersonName,
  validateEmailStrict,
  sanitizeStrictText,
  extractClientIp,
} = require("../utils/inputSanitizer");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function generateContactReference() {
  for (let i = 0; i < 6; i += 1) {
    const code = `CNT-${crypto.randomInt(100000, 999999)}`;
    const exists = await ContactMessage.exists({ referenceCode: code });
    if (!exists) return code;
  }
  return `CNT-${Date.now().toString().slice(-6)}`;
}

async function notifyAdminsContact({ referenceCode, fullName, subject }) {
  try {
    const admins = await User.find({ role: "admin", status: "active" })
      .select("_id")
      .lean();
    if (!admins.length) return;
    await Notification.insertMany(
      admins.map((admin) => ({
        user: admin._id,
        title: `New Contact Inquiry — ${referenceCode}`,
        message: `${fullName} submitted "${subject}" (${referenceCode}).`,
        type: "contact",
        link: `/admin/contact-messages#item-${referenceCode}`,
      })),
      { ordered: false }
    );
  } catch (err) {
    console.error("Contact admin notification failed:", err.message);
  }
}

function renderContact(res, req, options = {}) {
  return res.status(options.statusCode || 200).render("contact", {
    currentPage: "contact",
    title: "Contact Us",
    isLoggedIn: req.isLoggedIn,
    successMessage: options.successMessage || null,
    errorMessage: options.errorMessage || null,
    fieldErrors: options.fieldErrors || {},
    formData: options.formData || {},
  });
}

exports.contactPageController = (req, res, next) => {
  return renderContact(res, req);
};

exports.postContactController = async (req, res, next) => {
  const formData = {
    name: cleanOptionalText(req.body?.name, 80, false),
    email: cleanOptionalText(req.body?.email, 254, false),
    subject: cleanOptionalText(req.body?.subject, 140, false),
    message: cleanOptionalText(req.body?.message, 2000, true),
  };

  try {
    const fieldErrors = {};
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      errors.array().forEach((err) => {
        const key = err.path || err.param;
        if (key && !fieldErrors[key]) {
          fieldErrors[key] = err.msg;
        }
      });
    }

    const nameCheck = validatePersonName(req.body?.name);
    if (!nameCheck.valid && !fieldErrors.name) {
      fieldErrors.name = nameCheck.reason || "Please enter a valid full name.";
    }
    const emailCheck = validateEmailStrict(req.body?.email);
    if (!emailCheck.valid && !fieldErrors.email) {
      fieldErrors.email = emailCheck.reason || "Please enter a valid email address.";
    }
    const subjectCheck = sanitizeStrictText(req.body?.subject, {
      min: 2,
      max: 140,
      allowNewlines: false,
    });
    if (!subjectCheck.valid && !fieldErrors.subject) {
      fieldErrors.subject = subjectCheck.reason || "Please enter a valid subject.";
    }
    const messageCheck = sanitizeStrictText(req.body?.message, {
      min: 5,
      max: 2000,
      allowNewlines: true,
    });
    if (!messageCheck.valid && !fieldErrors.message) {
      fieldErrors.message = messageCheck.reason || "Please enter a valid message.";
    }

    if (Object.keys(fieldErrors).length > 0) {
      return renderContact(res, req, {
        statusCode: 422,
        fieldErrors,
        formData,
      });
    }

    const referenceCode = await generateContactReference();
    const clientIp = extractClientIp(req);

    await ContactMessage.create({
      referenceCode,
      fullName: nameCheck.value,
      email: emailCheck.value,
      subject: subjectCheck.value,
      message: messageCheck.value,
      clientIp,
      status: "new",
    });

    await notifyAdminsContact({
      referenceCode,
      fullName: nameCheck.value,
      subject: subjectCheck.value,
    });

    const appOrigin =
      String(process.env.APP_URL || "").trim().replace(/\/+$/, "") ||
      `${req.protocol}://${req.get("host")}`;
    const safeMessage = escapeHtml(messageCheck.value).replace(/\r?\n/g, "<br>");
    const html = buildInstitutionalEmail({
      eyebrow: "Contact Inquiry",
      heading: `New Contact Message (${referenceCode})`,
      intro: "A visitor submitted a message through the website contact form.",
      bodyHtml: `<div style="margin:0 0 18px; padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:14px; line-height:1.6; color:#0d1526;">${safeMessage}</div>`,
      rows: [
        { label: "Reference", value: referenceCode, mono: true },
        { label: "Name", value: nameCheck.value },
        { label: "Email", value: emailCheck.value },
        { label: "Subject", value: subjectCheck.value },
        { label: "Client IP", value: clientIp || "—", mono: true },
      ],
      ctaLabel: "Open Contact Inquiries →",
      ctaUrl: `/admin/contact-messages#item-${encodeURIComponent(referenceCode)}`,
      baseUrl: appOrigin,
    });

    void sendAdminAlertEmail({
      subject: `[Contact Inquiry ${referenceCode}] ${subjectCheck.value}`,
      html,
    }).catch((mailErr) => {
      console.error("Contact admin alert email failed:", mailErr.message);
    });

    return renderContact(res, req, {
      statusCode: 200,
      successMessage: `Thank you! Your inquiry (${referenceCode}) has been received and our team will respond shortly.`,
      formData: {},
    });
  } catch (error) {
    console.error("Contact form error:", error.message);
    return renderContact(res, req, {
      statusCode: 500,
      errorMessage:
        "We could not save your message right now. Please try again later.",
      formData,
    });
  }
};