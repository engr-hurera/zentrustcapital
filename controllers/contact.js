const { validationResult } = require("express-validator");
const {
  buildInstitutionalEmail,
  sendEmail,
} = require("../services/emailServices.js");
const { cleanOptionalText } = require("../utils/inputSanitizer");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
    subject: cleanOptionalText(req.body?.subject, 120, false),
    message: cleanOptionalText(req.body?.message, 3000, true),
  };

  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      const fieldErrors = {};
      errors.array().forEach((err) => {
        const key = err.path || err.param;
        if (key && !fieldErrors[key]) {
          fieldErrors[key] = err.msg;
        }
      });
      return renderContact(res, req, {
        statusCode: 422,
        fieldErrors,
        formData,
      });
    }

    const recipientEmail = process.env.EMAIL_USER;
    if (!recipientEmail) {
      return renderContact(res, req, {
        statusCode: 503,
        errorMessage:
          "Email delivery is currently unavailable. Please message us on WhatsApp.",
        formData,
      });
    }

    const safeMessage = escapeHtml(formData.message).replace(/\r?\n/g, "<br>");
    const html = buildInstitutionalEmail({
      eyebrow: "Contact Inquiry",
      heading: "New Contact Message",
      intro: "A visitor submitted a message through the website contact form.",
      bodyHtml: `<div style="margin:0 0 18px; padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:14px; line-height:1.6; color:#0d1526;">${safeMessage}</div>`,
      rows: [
        { label: "Name", value: formData.name },
        { label: "Email", value: formData.email },
        { label: "Subject", value: formData.subject },
      ],
    });

    await sendEmail({
      to: recipientEmail,
      subject: `[Contact Form] ${formData.subject}`,
      html,
    });

    return renderContact(res, req, {
      statusCode: 200,
      successMessage:
        "Thank you! Your message has been sent and our team will respond shortly.",
      formData: {},
    });
  } catch (error) {
    console.error("Contact form email error:", error.message);
    return renderContact(res, req, {
      statusCode: 500,
      errorMessage:
        "We could not send your message right now. Please try again later or message us on WhatsApp.",
      formData,
    });
  }
};