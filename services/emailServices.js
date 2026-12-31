// ============================================================
// BREVO EMAIL SERVICE & INSTITUTIONAL HTML EMAIL WRAPPER
// ============================================================

let _brandConfig = {
  siteName: "",
  siteShortName: "",
};

function setBrandConfig({ siteName, siteShortName } = {}) {
  if (typeof siteName === "string" && siteName.trim()) {
    _brandConfig.siteName = siteName.trim();
  }
  if (typeof siteShortName === "string" && siteShortName.trim()) {
    _brandConfig.siteShortName = siteShortName.trim().toUpperCase().slice(0, 6);
  }
}

function getSiteName() {
  const fromEnv = String(process.env.SITE_NAME || "").trim();
  if (fromEnv) return fromEnv;
  if (_brandConfig.siteName) return _brandConfig.siteName;
  return "";
}

function getSiteShortName() {
  const fromEnv = String(process.env.SITE_SHORT_NAME || "").trim().toUpperCase().slice(0, 6);
  if (fromEnv) return fromEnv;
  if (_brandConfig.siteShortName) return _brandConfig.siteShortName;
  const name = getSiteName();
  return name ? name.charAt(0).toUpperCase() : "";
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getSafeTimestampPkt() {
  try {
    const { formatPortalDateTime } = require("../middleware/portalContext");
    return formatPortalDateTime(new Date());
  } catch (_err) {
    return new Date().toISOString();
  }
}

function htmlToPlainText(html) {
  if (typeof html !== "string" || !html) return "";
  return html
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
      const cleanLabel = String(label || "").replace(/<[^>]+>/g, "").trim();
      const cleanHref = String(href || "").trim();
      if (!cleanLabel) return cleanHref;
      if (cleanLabel === cleanHref) return cleanHref;
      return `${cleanLabel} (${cleanHref})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|tr|h[1-6]|li|table)>/gi, "\n")
    .replace(/<\/td>/gi, "  ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&copy;/gi, "(c)")
    .replace(/&middot;/gi, "·")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sanitizeActionUrl(actionPath, baseUrl) {
  const raw = String(actionPath || "").trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(raw)) {
    return raw;
  }
  const safePath = /^\/(?!\/)/.test(raw) ? raw : "/portal/dashboard";
  const rawBase = String(baseUrl || process.env.APP_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const safeBase = /^https?:\/\/[^\s"'<>]+$/i.test(rawBase)
    ? rawBase
    : "http://localhost:3000";
  return `${safeBase}${safePath}`;
}

function buildInstitutionalEmail({
  eyebrow = "Security & Account Notice",
  heading = "",
  greeting = "",
  intro = "",
  bodyHtml = "",
  highlightLabel = "",
  highlightValue = "",
  highlightSubtext = "",
  highlightTone = "gold",
  rows = [],
  ctaLabel = "",
  ctaUrl = "",
  secondaryCtaLabel = "",
  secondaryCtaUrl = "",
  note = "",
  footerText = "",
  includeTimestamp = true,
  baseUrl = "",
} = {}) {
  const currentSiteName = getSiteName();
  const currentShortName = getSiteShortName();
  const safeSiteName = escapeHtml(currentSiteName);
  const safeShortName = escapeHtml(currentShortName);
  const safeEyebrow = escapeHtml(eyebrow || "Account Notification");
  const safeHeading = escapeHtml(heading || currentSiteName);

  const safeGreetingHtml = greeting
    ? `<p style="margin:0 0 12px; font-size:15px; line-height:1.55; color:#0d1526; font-weight:600;">${escapeHtml(greeting)}</p>`
    : "";

  const safeIntroHtml = intro
    ? `<p style="margin:0 0 18px; font-size:14px; line-height:1.65; color:#334155;">${escapeHtml(intro)}</p>`
    : "";

  let highlightHtml = "";
  if (highlightValue || highlightLabel) {
    const toneStyles =
      highlightTone === "danger"
        ? { bg: "#fef2f2", border: "#fecaca", label: "#991b1b", value: "#7f1d1d" }
        : highlightTone === "success"
        ? { bg: "#ecfdf5", border: "#a7f3d0", label: "#065f46", value: "#064e3b" }
        : { bg: "#f8fafc", border: "#D4AF37", label: "#8a6d1c", value: "#0d1526" };

    const isOtpLike =
      String(highlightValue || "").trim().length >= 4 &&
      String(highlightValue || "").trim().length <= 16 &&
      !/\s{2,}/.test(String(highlightValue || "").trim());

    highlightHtml = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
        <tr>
          <td style="background:${toneStyles.bg}; border:1px solid ${toneStyles.border}; border-left:4px solid ${toneStyles.border}; border-radius:8px; padding:16px 20px; text-align:center;">
            ${highlightLabel ? `<div style="font-size:11px; letter-spacing:0.1em; text-transform:uppercase; color:${toneStyles.label}; font-weight:700; margin-bottom:6px;">${escapeHtml(highlightLabel)}</div>` : ""}
            ${highlightValue ? `<div style="font-family:'Courier New', Courier, monospace; font-size:${isOtpLike ? "28px" : "15px"}; letter-spacing:${isOtpLike ? "6px" : "0.02em"}; font-weight:800; color:${toneStyles.value}; word-break:break-word;">${escapeHtml(highlightValue)}</div>` : ""}
            ${highlightSubtext ? `<div style="margin-top:8px; font-size:12px; color:#475569;">${escapeHtml(highlightSubtext)}</div>` : ""}
          </td>
        </tr>
      </table>`;
  }

  const normalizedRows = Array.isArray(rows)
    ? rows.filter((r) => r && r.label !== undefined)
    : [];

  if (includeTimestamp) {
    const hasTs = normalizedRows.some((r) =>
      /timestamp|submitted at|date/i.test(String(r.label || ""))
    );
    if (!hasTs) {
      normalizedRows.push({ label: "Timestamp (PKT)", value: getSafeTimestampPkt() });
    }
  }

  const rowsHtml =
    normalizedRows.length > 0
      ? `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px; border:1px solid #e2e8f0; border-radius:10px; border-collapse:separate; border-spacing:0; overflow:hidden; background:#ffffff;">
        ${normalizedRows
          .map((r, idx) => {
            const borderBottom =
              idx === normalizedRows.length - 1 ? "none" : "1px solid #e2e8f0";
            const rowBg = idx % 2 === 0 ? "#f8fafc" : "#ffffff";
            return `
            <tr style="background:${rowBg};">
              <td style="padding:10px 14px; border-bottom:${borderBottom}; color:#475569; font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; width:38%; vertical-align:top;">${escapeHtml(r.label)}</td>
              <td style="padding:10px 14px; border-bottom:${borderBottom}; color:#0d1526; font-size:13px; font-weight:500; word-break:break-word; vertical-align:top; font-family:${r.mono ? "'Courier New', Courier, monospace" : "Arial, Helvetica, sans-serif"};">${escapeHtml(r.value ?? "—")}</td>
            </tr>`;
          })
          .join("")}
      </table>`
      : "";

  let ctaHtml = "";
  let directLinkHtml = "";
  const directLinks = [];
  if (ctaLabel && ctaUrl) {
    const resolvedUrl = sanitizeActionUrl(ctaUrl, baseUrl);
    const safeUrl = escapeHtml(resolvedUrl);
    directLinks.push(
      `${escapeHtml(ctaLabel.replace(/\s*→$/, ""))}: <a href="${safeUrl}" style="color:#0f3d6e; text-decoration:underline;">${safeUrl}</a>`
    );

    let secondaryBtnCell = "";
    if (secondaryCtaLabel && secondaryCtaUrl) {
      const resolvedSecondary = sanitizeActionUrl(secondaryCtaUrl, baseUrl);
      const safeSecondaryUrl = escapeHtml(resolvedSecondary);
      secondaryBtnCell = `
          <td style="width:10px;">&nbsp;</td>
          <td align="center" style="background:#ffffff; border:1px solid #cbd5e1; border-radius:7px;">
            <a href="${safeSecondaryUrl}" style="display:inline-block; padding:12px 20px; font-size:13px; font-weight:700; color:#0d1526; text-decoration:none; letter-spacing:0.02em;">${escapeHtml(secondaryCtaLabel)}</a>
          </td>`;
      directLinks.push(
        `${escapeHtml(secondaryCtaLabel.replace(/\s*→$/, ""))}: <a href="${safeSecondaryUrl}" style="color:#0f3d6e; text-decoration:underline;">${safeSecondaryUrl}</a>`
      );
    }

    ctaHtml = `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;">
        <tr>
          <td align="center" style="background:#0d1526; border:1px solid #D4AF37; border-radius:7px;">
            <a href="${safeUrl}" style="display:inline-block; padding:12px 24px; font-size:13px; font-weight:700; color:#D4AF37; text-decoration:none; letter-spacing:0.03em;">${escapeHtml(ctaLabel)}</a>
          </td>${secondaryBtnCell}
        </tr>
      </table>`;
    directLinkHtml = `<p style="margin:0 0 14px; font-size:11px; line-height:1.6; color:#64748b; word-break:break-all;">${directLinks.join("<br>")}</p>`;
  }

  const safeNoteHtml = note
    ? `<p style="margin:0; font-size:12px; line-height:1.6; color:#475569; padding-top:14px; border-top:1px solid #e2e8f0;">${escapeHtml(note)}</p>`
    : "";

  const defaultFooter = `This is an automated security notification from ${currentSiteName}. Never share your passwords or one-time verification codes with anyone — our staff will never ask for them.`;
  const safeFooter = escapeHtml(footerText || defaultFooter);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${safeHeading}</title>
</head>
<body style="margin:0; padding:0; background:#f1f5f9; font-family:Arial, Helvetica, sans-serif; color:#0d1526; -webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5f9; padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:620px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden; box-shadow:0 6px 24px rgba(13,21,38,0.08);">
          <!-- Obsidian Header Bar -->
          <tr>
            <td style="background:#0d1526; padding:20px 26px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="background:#D4AF37; color:#0d1526; font-weight:800; font-size:13px; width:30px; height:30px; border-radius:6px; text-align:center; vertical-align:middle; letter-spacing:0.04em;">${safeShortName}</td>
                        <td style="padding-left:10px; vertical-align:middle;">
                          <div style="font-size:14px; font-weight:800; color:#f8fafc; letter-spacing:0.08em; text-transform:uppercase;">${safeSiteName}</div>
                          <div style="font-size:10px; letter-spacing:0.14em; text-transform:uppercase; color:#D4AF37; font-weight:700; margin-top:2px;">${safeEyebrow}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <h1 style="margin:16px 0 0; color:#ffffff; font-size:21px; line-height:1.3; font-weight:700;">${safeHeading}</h1>
            </td>
          </tr>
          <!-- Champagne Gold Accent Strip -->
          <tr>
            <td style="height:3px; line-height:3px; font-size:3px; background:#D4AF37;">&nbsp;</td>
          </tr>
          <!-- Crisp Content Card -->
          <tr>
            <td style="padding:24px 26px; background:#ffffff; color:#0d1526;">
              ${safeGreetingHtml}
              ${safeIntroHtml}
              ${highlightHtml}
              ${bodyHtml || ""}
              ${rowsHtml}
              ${ctaHtml}
              ${directLinkHtml}
              ${safeNoteHtml}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="background:#f8fafc; padding:16px 26px; border-top:1px solid #e2e8f0; text-align:center;">
              <p style="margin:0 0 6px; font-size:11px; line-height:1.55; color:#64748b;">${safeFooter}</p>
              <p style="margin:0; font-size:11px; color:#94a3b8;">&copy; ${new Date().getFullYear()} ${safeSiteName}. All rights reserved. Trading leveraged CFDs involves risk of loss.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendEmail({ to, subject, html, text }) {
  try {
    const apiKey = String(process.env.BREVO_API_KEY || "").trim();
    const senderEmail = String(process.env.EMAIL_USER || "").trim();
    const recipient = String(to || "").trim();

    if (!apiKey || !senderEmail) {
      throw new Error(
        "Email service is not configured (missing BREVO_API_KEY or EMAIL_USER)."
      );
    }
    if (!EMAIL_REGEX.test(recipient)) {
      throw new Error(`Invalid recipient email address: "${recipient}"`);
    }

    const senderName =
      getSiteName() ||
      senderEmail.split("@")[0] ||
      "Portal Security";

    const cleanSubject = String(subject || "").replace(/[\r\n]+/g, " ").trim();
    const cleanText =
      typeof text === "string" && text.trim()
        ? text.trim()
        : htmlToPlainText(String(html || ""));

    const payload = {
      sender: {
        name: senderName,
        email: senderEmail,
      },
      to: [{ email: recipient }],
      subject: cleanSubject,
      htmlContent: html,
      textContent: cleanText || cleanSubject,
    };

    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const rawText = await response.text();
    let data = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (_parseErr) {
      data = { raw: rawText };
    }

    if (!response.ok) {
      console.error(
        `Brevo email error (HTTP ${response.status}) to=${recipient} subject="${subject}":`,
        JSON.stringify(data)
      );
      const err = new Error(
        `Email could not be sent (HTTP ${response.status}): ${JSON.stringify(data)}`
      );
      err.status = response.status;
      err.brevoResponse = data;
      throw err;
    }

    console.log(`Email sent successfully to=${recipient} messageId=${data.messageId || "ok"}`);
    return data;
  } catch (error) {
    console.error("Email service error:", error && error.message ? error.message : error);
    throw error;
  }
}

async function resolveAdminRecipients() {
  const envRaw = String(process.env.ADMIN_NOTIFY_EMAIL || "").trim();
  const recipients = new Set();

  if (envRaw) {
    envRaw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => EMAIL_REGEX.test(entry))
      .forEach((entry) => recipients.add(entry));
  }

  if (recipients.size === 0) {
    const User = require("../models/user");
    const admins = await User.find({ role: "admin", status: { $ne: "suspended" } })
      .select("email")
      .lean();
    admins.forEach((admin) => {
      const email = String(admin?.email || "").trim().toLowerCase();
      if (EMAIL_REGEX.test(email)) {
        recipients.add(email);
      }
    });
  }

  return Array.from(recipients);
}

async function sendAdminAlertEmail({
  subject,
  heading,
  eyebrow = "Admin Alert",
  intro = "A new client submission requires attention in the Admin Portal.",
  highlightLabel = "",
  highlightValue = "",
  highlightSubtext = "",
  highlightTone = "gold",
  rows = [],
  ctaLabel = "Review in Admin Portal →",
  actionPath = "/admin/portal",
  secondaryCtaLabel = "",
  secondaryActionPath = "",
  baseUrl = "",
}) {
  try {
    const recipients = await resolveAdminRecipients();
    if (recipients.length === 0) {
      console.warn("Admin alert email skipped: no active admin recipients found.");
      return { sent: false, count: 0, failed: 0, reason: "no_recipients", errors: [] };
    }

    const currentSiteName = getSiteName();
    const safeSubject = String(subject || `Admin Alert — ${currentSiteName}`)
      .replace(/[\r\n]+/g, " ")
      .trim()
      .slice(0, 180);

    const html = buildInstitutionalEmail({
      eyebrow,
      heading: heading || "New Client Submission",
      intro,
      highlightLabel,
      highlightValue,
      highlightSubtext,
      highlightTone,
      rows,
      ctaLabel,
      ctaUrl: actionPath,
      secondaryCtaLabel,
      secondaryCtaUrl: secondaryActionPath,
      baseUrl,
      footerText: `Internal ${currentSiteName} operations alert. Do not forward client details externally.`,
    });

    const results = await Promise.allSettled(
      recipients.map((to) => sendEmail({ to, subject: safeSubject, html }))
    );

    const sentCount = results.filter((r) => r.status === "fulfilled").length;
    const errors = results
      .map((r, idx) =>
        r.status === "rejected"
          ? `${recipients[idx]}: ${r.reason && r.reason.message ? r.reason.message : String(r.reason)}`
          : null
      )
      .filter(Boolean);
    const failedCount = errors.length;
    if (failedCount > 0) {
      console.error(
        `Admin alert email partial/total failure (${failedCount}/${results.length} failed): ${errors.join(" | ")}`
      );
    }

    return { sent: sentCount > 0, count: sentCount, failed: failedCount, errors };
  } catch (error) {
    console.error("sendAdminAlertEmail error:", error.message);
    return { sent: false, count: 0, failed: 1, error: error.message, errors: [error.message] };
  }
}

/**
 * Email #1: Returns a complete HTML string (without plaintext passwords) for client MT5 password reset initiation.
 */
function buildMt5PasswordResetAlertEmail({
  fullName = "Trader",
  loginNumber = "",
  serverName = "",
  passwordTypeLabel = "Master",
  resetAtText = "",
  ctaUrl = "",
  supportUrl = "/portal/settings",
  baseUrl = "",
} = {}) {
  const safeType = passwordTypeLabel === "Investor" ? "Investor" : "Master";
  const safeLogin = String(loginNumber || "").trim();
  const safeServer = String(serverName || "—").trim();
  const safeResetAt = String(resetAtText || "").trim() || getSafeTimestampPkt();
  const safeCtaUrl =
    ctaUrl || `/portal/accounts#item-${encodeURIComponent(safeLogin)}`;
  const safeSupportUrl = String(supportUrl || "/portal/settings").trim() || "/portal/settings";

  const securityCalloutHtml = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
      <tr>
        <td style="background:#fef9ee; border:1px solid #f0d78c; border-left:4px solid #D4AF37; border-radius:8px; padding:14px 16px;">
          <div style="font-size:12px; font-weight:700; color:#8a6d1c; margin-bottom:4px;">Didn't request this reset?</div>
          <div style="font-size:13px; line-height:1.55; color:#334155;">If you did not initiate this change, please contact our support team immediately so we can secure your account.</div>
        </td>
      </tr>
    </table>`;

  return buildInstitutionalEmail({
    eyebrow: "Account Notification",
    heading: `MT5 ${safeType} Password Reset Initiated`,
    greeting: `Hello ${fullName},`,
    intro: `Your MT5 ${safeType} Password reset was initiated on ${safeResetAt}. Your new credential is ready inside your encrypted Client Portal and is currently being synced with the MT5 trading server.`,
    bodyHtml: securityCalloutHtml,
    rows: [
      { label: "MT5 Login", value: safeLogin || "—", mono: true },
      { label: "Server Name", value: safeServer },
      { label: "Password Type", value: `${safeType} Password` },
      { label: "Initiated (PKT)", value: safeResetAt, mono: true },
      { label: "Server Sync Status", value: "Syncing with MT5 Server" },
    ],
    ctaLabel: "View New Credential in Portal",
    ctaUrl: safeCtaUrl,
    secondaryCtaLabel: "Contact Support",
    secondaryCtaUrl: safeSupportUrl,
    baseUrl,
    note: "For your protection, trading passwords are never included in emails. We will send a follow-up confirmation once the live MT5 server sync is complete.",
  });
}

/**
 * Email #2: Returns a complete HTML string confirming MT5 server sync is complete ("MT5 Account Ready").
 */
function buildMt5AccountSyncedEmail({
  fullName = "Trader",
  loginNumber = "",
  serverName = "",
  syncedAtText = "",
  ctaUrl = "",
  baseUrl = "",
} = {}) {
  const safeLogin = String(loginNumber || "").trim();
  const safeServer = String(serverName || "—").trim();
  const safeSyncedAt = String(syncedAtText || "").trim() || getSafeTimestampPkt();
  const safeCtaUrl =
    ctaUrl || `/portal/accounts#item-${encodeURIComponent(safeLogin)}`;

  return buildInstitutionalEmail({
    eyebrow: "MT5 Server Sync Complete",
    heading: "MT5 Account Ready",
    greeting: `Hello ${fullName},`,
    intro: `MT5 Account Ready: Your MT5 Login ${safeLogin} password has been synced to the live trading server on ${safeSyncedAt}. You can now log into MetaTrader 5.`,
    highlightLabel: "Sync Status",
    highlightValue: "Ready to Trade",
    highlightSubtext: `MT5 Login ${safeLogin} is synced on ${safeServer}`,
    highlightTone: "success",
    rows: [
      { label: "MT5 Login", value: safeLogin || "—", mono: true },
      { label: "Server Name", value: safeServer },
      { label: "Synced At (PKT)", value: safeSyncedAt, mono: true },
      { label: "Account Status", value: "Synced & Ready" },
    ],
    ctaLabel: "Open MT5 Accounts",
    ctaUrl: safeCtaUrl,
    baseUrl,
    note: "Open My MT5 Accounts inside your encrypted Client Portal whenever you need to view or copy your current credentials.",
  });
}

/**
 * Returns a complete HTML string confirming a withdrawal request has been received (pending review).
 * Contains zero sensitive IP or fraud diagnostics.
 */
function buildWithdrawalSubmittedEmail({
  fullName = "Trader",
  referenceId = "",
  loginNumber = "",
  method = "",
  amount = 0,
  maskedDestination = "",
  submittedAtPkt = "",
  baseUrl = "",
} = {}) {
  const safeRef = String(referenceId || "—").trim();
  const safeLogin = String(loginNumber || "—").trim();
  const safeMethod = String(method || "—").replace(/_/g, " ").trim();
  const safeAmount = `$${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const safeDest = String(maskedDestination || "—").trim();
  const safeTime = String(submittedAtPkt || "").trim() || getSafeTimestampPkt();
  const ctaUrl = safeRef && safeRef !== "—"
    ? `/portal/history#item-${encodeURIComponent(safeRef)}`
    : "/portal/history";

  return buildInstitutionalEmail({
    eyebrow: "Withdrawal Receipt",
    heading: "Withdrawal Request Received (Pending)",
    greeting: `Hello ${fullName},`,
    intro: `We have received your withdrawal request (${safeRef}). The requested amount has been temporarily reserved from your MT5 available balance while our finance team reviews and processes it.`,
    highlightLabel: "Requested Amount",
    highlightValue: safeAmount,
    highlightSubtext: `Reference ${safeRef} · Pending Admin Review`,
    highlightTone: "gold",
    rows: [
      { label: "Reference ID", value: safeRef, mono: true },
      { label: "MT5 Account", value: safeLogin, mono: true },
      { label: "Method", value: safeMethod },
      { label: "Amount (USD)", value: safeAmount, mono: true },
      { label: "Destination (Masked)", value: safeDest, mono: true },
      { label: "Submitted (PKT)", value: safeTime, mono: true },
      { label: "Status", value: "Pending Review" },
    ],
    ctaLabel: "Track in Transaction History",
    ctaUrl,
    baseUrl,
    note: "You will receive another email as soon as your withdrawal is approved or updated. If you did not authorize this request, please contact support immediately.",
  });
}

/**
 * Builds the MT5 Account Assigned email with credentials rendered inside the
 * structured bordered key-value table box (border: 1px solid #e2e8f0; border-radius: 10px;).
 */
function buildMt5AccountAssignedEmail({
  eyebrow = "MT5 Account Assigned",
  heading = "Your New MT5 Account Is Ready",
  fullName = "Trader",
  intro = "Your MetaTrader 5 trading account has been assigned and is ready to trade. Your credentials are included below and securely accessible inside your Client Portal.",
  highlightLabel = "MT5 Login",
  highlightValue = "",
  highlightSubtext = "",
  highlightTone = "success",
  clientUid = "",
  account = null,
  masterPassword = "",
  investorPassword = "",
  statusLabel = "Assigned & Ready",
  extraRows = [],
  ctaLabel = "Open MT5 Accounts →",
  ctaUrl = "",
  baseUrl = "",
  note = "For security, store your passwords safely and update them after your first login.",
} = {}) {
  const safeLogin = account ? String(account.loginNumber || "—").trim() : "";
  const safeServer = account ? String(account.serverName || "—").trim() : "";
  const safeSpec = account
    ? [
        String(account.accountType || "").trim(),
        String(account.leverage || "").trim(),
        String(account.currency || "").trim(),
      ]
        .filter(Boolean)
        .join(" · ") || "—"
    : "";

  const rows = [];
  if (clientUid) {
    rows.push({ label: "Client UID", value: String(clientUid), mono: true });
  }
  if (account) {
    rows.push(
      { label: "Login", value: safeLogin || "—", mono: true },
      { label: "Master Password", value: String(masterPassword || "—"), mono: true },
      { label: "Investor Password", value: String(investorPassword || "—"), mono: true },
      { label: "Server", value: safeServer || "—" },
      { label: "Type / Leverage / Currency", value: safeSpec }
    );
  }
  if (Array.isArray(extraRows) && extraRows.length > 0) {
    extraRows.forEach((r) => {
      if (r && r.label !== undefined) rows.push(r);
    });
  }
  rows.push({ label: "Status", value: String(statusLabel || "Assigned & Ready") });

  const resolvedCtaUrl =
    ctaUrl ||
    (safeLogin && safeLogin !== "—"
      ? `/portal/accounts#item-${encodeURIComponent(safeLogin)}`
      : "/portal/accounts");

  return buildInstitutionalEmail({
    eyebrow,
    heading,
    greeting: `Hello ${fullName},`,
    intro,
    highlightLabel,
    highlightValue: highlightValue || safeLogin,
    highlightSubtext:
      highlightSubtext || (safeServer && safeServer !== "—" ? `Server: ${safeServer}` : ""),
    highlightTone,
    rows,
    ctaLabel,
    ctaUrl: resolvedCtaUrl,
    baseUrl,
    note,
  });
}

module.exports = {
  setBrandConfig,
  getSiteName,
  getSiteShortName,
  get SITE_NAME() {
    return getSiteName();
  },
  get SITE_SHORT_NAME() {
    return getSiteShortName();
  },
  escapeHtml,
  htmlToPlainText,
  buildInstitutionalEmail,
  buildMt5AccountAssignedEmail,
  buildMt5PasswordResetAlertEmail,
  buildMt5AccountSyncedEmail,
  buildWithdrawalSubmittedEmail,
  sendEmail,
  sendAdminAlertEmail,
};