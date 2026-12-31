const KycSubmission = require("../models/KycSubmission");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const User = require("../models/user");
const {
  buildInstitutionalEmail,
  sendEmail,
} = require("./emailServices");
const {
  createSafeClientSecurityEvent,
} = require("./clientSecurityEventService");

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const MAX_REMINDER_COUNT = 4; // 1 initial request + up to 3 automated 12h reminders

const DOC_LABELS = {
  selfie: "Selfie Holding ID",
  address: "Proof of Address",
};

let schedulerTimer = null;
let isRunning = false;

async function resolveSystemActorId(submission) {
  if (submission && submission.reviewedBy) {
    return submission.reviewedBy;
  }
  const activeAdmin = await User.findOne({ role: "admin", status: "active" })
    .select("_id")
    .lean();
  if (activeAdmin && activeAdmin._id) {
    return activeAdmin._id;
  }
  return submission && submission.user ? submission.user._id || submission.user : null;
}

async function runKycAutoRemindersOnce() {
  if (isRunning) {
    return { skipped: true, processed: 0, sent: 0 };
  }
  isRunning = true;

  let processed = 0;
  let sent = 0;

  try {
    const cutoff = new Date(Date.now() - TWELVE_HOURS_MS);
    const dueSubmissions = await KycSubmission.find({
      autoReminderEnabled: true,
      $or: [
        { status: { $ne: "rejected" } },
        { "rejectedDocs.0": { $exists: true } },
      ],
      additionalDocsRequested: true,
      "requestedDocs.0": { $exists: true },
      reminderCount: { $lt: MAX_REMINDER_COUNT },
      lastReminderSentAt: { $lte: cutoff },
    }).populate("user", "fullName email clientUid");

    for (const submission of dueSubmissions) {
      processed += 1;
      try {
        const missingDocs = (Array.isArray(submission.requestedDocs)
          ? submission.requestedDocs
          : []
        ).filter((docKey) => {
          if (docKey === "selfie") return !submission.selfieImageFile;
          if (docKey === "address") return !submission.addressProofFile;
          return false;
        });

        if (missingDocs.length === 0) {
          submission.additionalDocsRequested = false;
          submission.requestedDocs = [];
          submission.additionalDocsNote = "";
          submission.autoReminderEnabled = false;
          await submission.save();
          continue;
        }

        const missingLabels = missingDocs.map((k) => DOC_LABELS[k]);
        const missingSummary = missingLabels.join(" and ");
        const targetUser = submission.user || null;

        if (targetUser && targetUser.email) {
          try {
            await sendEmail({
              to: targetUser.email,
              subject: "Reminder: Please Complete Your KYC Verification",
              html: buildInstitutionalEmail({
                eyebrow: "Compliance Reminder",
                heading: "Please Complete Your KYC Verification",
                greeting: `Hello ${targetUser.fullName || "Client"},`,
                intro: `This is an automated reminder that our compliance team still needs the following document(s) to complete your verification: ${missingSummary}.`,
                rows: [
                  { label: "Client UID", value: targetUser.clientUid || "—", mono: true },
                  { label: "Requested Document(s)", value: missingSummary },
                  { label: "Current KYC Status", value: String(submission.status || "pending").toUpperCase() },
                ],
                ctaLabel: "Upload Requested Documents →",
                ctaUrl: "/portal/kyc",
                note: "Your existing ID Front/Back and current status remain unchanged until you upload the requested document(s).",
              }),
            });
          } catch (emailErr) {
            console.error(
              "[KYC Auto-Reminder Email Error]",
              emailErr?.message || emailErr,
              emailErr?.brevoResponse ? JSON.stringify(emailErr.brevoResponse) : ""
            );
          }
        }

        if (targetUser && targetUser._id) {
          await Promise.all([
            Notification.create({
              user: targetUser._id,
              title: "KYC Verification Reminder",
              message: `Please complete your KYC verification by uploading your ${missingSummary} on your KYC page.`,
              type: "kyc",
              link: "/portal/kyc",
            }).catch((err) => {
              console.error("[KYC Auto-Reminder Notification Error]", err.message);
            }),
            createSafeClientSecurityEvent({
              user: targetUser._id,
              severity: "warning",
              title: "Please complete your KYC verification",
              message: `Automated reminder: our compliance team is waiting for your ${missingSummary}.`,
              learningTip: "Upload only the requested document(s) directly inside /portal/kyc.",
            }),
          ]);
        }

        const nextCount = Number(submission.reminderCount || 0) + 1;
        submission.requestedDocs = missingDocs;
        submission.additionalDocsNote = `Compliance requested ${missingSummary}.`;
        submission.lastReminderSentAt = new Date();
        submission.reminderCount = nextCount;
        if (nextCount >= MAX_REMINDER_COUNT) {
          submission.autoReminderEnabled = false;
        }
        await submission.save();

        const actorId = await resolveSystemActorId(submission);
        if (actorId) {
          await AuditLog.create({
            actor: actorId,
            action: "SYSTEM_KYC_AUTO_REMINDER",
            targetType: "KycSubmission",
            targetId: String(submission._id),
            details: `Sent automated 12h KYC reminder #${nextCount} for ${missingSummary} to user ${targetUser?._id || "unknown"}.`,
          }).catch((err) => {
            console.error("[KYC Auto-Reminder AuditLog Error]", err.message);
          });
        }

        sent += 1;
      } catch (itemErr) {
        console.error(
          "[KYC Auto-Reminder Item Error]",
          String(submission._id),
          itemErr?.message || itemErr
        );
      }
    }

    return { skipped: false, processed, sent };
  } finally {
    isRunning = false;
  }
}

function startKycReminderScheduler() {
  if (schedulerTimer) {
    return schedulerTimer;
  }

  schedulerTimer = setInterval(() => {
    void runKycAutoRemindersOnce();
  }, CHECK_INTERVAL_MS);

  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }

  console.log("⏰ KYC 12-hour auto-reminder scheduler started (15m polling interval).");
  return schedulerTimer;
}

module.exports = {
  startKycReminderScheduler,
  runKycAutoRemindersOnce,
};
