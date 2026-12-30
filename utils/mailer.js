const {
  getSiteName,
  buildInstitutionalEmail,
  sendEmail,
} = require("../services/emailServices");

// ============================================================
// SEND EMAIL VERIFICATION OTP
// ============================================================

exports.sendVerificationEmail = async (toEmail, otpCode) => {
  const siteName = getSiteName();
  const html = buildInstitutionalEmail({
    eyebrow: "Email Verification",
    heading: "Verify Your Email Address",
    intro: `Thank you for starting your ${siteName} account setup. Enter the 6-digit verification code below to confirm your email address.`,
    highlightLabel: "One-Time Verification Code",
    highlightValue: String(otpCode || ""),
    highlightSubtext: "Valid for 15 minutes · Single use only",
    rows: [
      { label: "Email Address", value: toEmail },
      { label: "Action", value: "Account Email Verification" },
      { label: "Status", value: "Pending Verification" },
    ],
    note: "If you did not create an account, you can safely ignore this email. Never share verification codes with anyone.",
  });

  return sendEmail({
    to: toEmail,
    subject: `Verify Your ${siteName} Account Email`,
    html,
  });
};

// ============================================================
// SEND PASSWORD RESET EMAIL
// ============================================================

exports.sendPasswordResetEmail = async (toEmail, resetUrl) => {
  const siteName = getSiteName();
  const html = buildInstitutionalEmail({
    eyebrow: "Security Notice",
    heading: "Reset Your Password",
    intro: `We received a request to reset the password for your ${siteName} account. Click the button below to create a new password.`,
    rows: [
      { label: "Account Email", value: toEmail },
      { label: "Action", value: "Password Reset Request" },
      { label: "Expires In", value: "15 Minutes" },
    ],
    ctaLabel: "Reset My Password →",
    ctaUrl: resetUrl,
    note: "If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.",
  });

  return sendEmail({
    to: toEmail,
    subject: `Reset Your ${siteName} Password`,
    html,
  });
};