const express = require("express");
const { isAuthenticated, isRole } = require("../middleware/authMiddleware");
const {
  privateUpload,
  screenshotUpload,
  excelUpload,
  SCREENSHOT_ERROR_MSG,
} = require("../middleware/privateUpload");
const {
  authLimiter,
  resendOtpLimiter,
  revealSecretLimiter,
  supportChatSendLimiter,
  supportChatPollLimiter,
  supportTypingLimiter,
} = require("../middleware/rateLimiters");
const { attachPortalContext } = require("../middleware/portalContext");
const portalController = require("../controllers/portalKycMt5Controller");
const financeController = require("../controllers/portalFinanceController");
const settingsController = require("../controllers/portalSettingsController");
const educationPortalController = require("../controllers/portalEducationController");
const supportController = require("../controllers/portalSupportController");

const handleScreenshotUpload = (req, res, next) => {
  const ct = String(req.headers?.["content-type"] || "").toLowerCase();
  if (!ct.includes("multipart/form-data")) {
    return next();
  }
  const middleware = screenshotUpload.single("attachment");
  middleware(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? SCREENSHOT_ERROR_MSG
        : err.message || SCREENSHOT_ERROR_MSG;
    const accept = String(req.headers?.accept || "").toLowerCase();
    const xrw = String(req.headers?.["x-requested-with"] || "").toLowerCase();
    const isJson =
      accept.includes("application/json") ||
      xrw === "fetch" ||
      xrw === "xmlhttprequest" ||
      String(req.originalUrl || "").includes("/api/");
    if (isJson) {
      return res.status(400).json({ success: false, message });
    }
    const base = req.originalUrl && req.originalUrl.startsWith("/admin/")
      ? "/admin/support"
      : "/portal/support";
    return res.redirect(`${base}?error=${encodeURIComponent(message)}`);
  });
};

const portalRouter = express.Router();

const handleKycUploads = (req, res, next) => {
  const middleware = privateUpload.fields([
    { name: "frontImage", maxCount: 1 },
    { name: "backImage", maxCount: 1 },
    { name: "selfieImage", maxCount: 1 },
    { name: "addressProof", maxCount: 1 },
  ]);

  middleware(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Each KYC file must be 5MB or smaller."
        : err.message || "Invalid KYC file upload.";
    return res.redirect(
      `/portal/kyc?error=${encodeURIComponent(message)}`
    );
  });
};

const handleAdditionalKycUploads = (req, res, next) => {
  const middleware = privateUpload.fields([
    { name: "selfieImage", maxCount: 1 },
    { name: "addressProof", maxCount: 1 },
  ]);

  middleware(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Each KYC file must be 5MB or smaller."
        : err.message || "Invalid KYC file upload.";
    return res.redirect(
      `/portal/kyc?error=${encodeURIComponent(message)}`
    );
  });
};

const handleDepositScreenshot = (req, res, next) => {
  const middleware = privateUpload.single("screenshot");

  middleware(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Screenshot must be 5MB or smaller."
        : err.message || "Invalid screenshot upload.";
    return res.redirect(
      `/portal/deposit?error=${encodeURIComponent(message)}`
    );
  });
};

const handleExcelUpload = (req, res, next) => {
  const middleware = excelUpload.single("sheetFile");

  middleware(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Spreadsheet file must be 2MB or smaller."
        : err.message || "Invalid spreadsheet upload.";
    return res.redirect(
      `/admin/mt5-pool?error=${encodeURIComponent(message)}`
    );
  });
};

// ============================================================
// CLIENT PORTAL ROUTES
// ============================================================

portalRouter.get(
  "/portal/dashboard",
  isAuthenticated,
  attachPortalContext,
  financeController.getClientDashboard
);
portalRouter.get(
  "/portal/notifications/:id/open",
  isAuthenticated,
  financeController.getOpenNotification
);
portalRouter.post(
  "/portal/notifications/read-all",
  isAuthenticated,
  financeController.postMarkNotificationsRead
);

portalRouter.get(
  "/portal/kyc",
  isAuthenticated,
  attachPortalContext,
  portalController.getKycPage
);
portalRouter.post(
  "/portal/kyc",
  isAuthenticated,
  attachPortalContext,
  handleKycUploads,
  portalController.postKycSubmission
);
portalRouter.post(
  "/portal/kyc/additional-docs",
  isAuthenticated,
  attachPortalContext,
  handleAdditionalKycUploads,
  portalController.postAdditionalKycDocs
);

portalRouter.get(
  "/portal/accounts",
  isAuthenticated,
  attachPortalContext,
  portalController.getClientAccounts
);
portalRouter.post(
  "/portal/accounts/open-additional",
  isAuthenticated,
  authLimiter,
  portalController.postOpenAdditionalAccount
);
portalRouter.post(
  "/portal/accounts/:id/reveal",
  isAuthenticated,
  revealSecretLimiter,
  portalController.postRevealAccountPasswords
);
portalRouter.post(
  "/portal/accounts/:id/reset-password",
  isAuthenticated,
  authLimiter,
  portalController.postResetAccountPassword
);
portalRouter.post(
  "/portal/accounts/:id/reset-request",
  isAuthenticated,
  attachPortalContext,
  portalController.postPasswordResetRequest
);

portalRouter.get(
  "/portal/deposit",
  isAuthenticated,
  attachPortalContext,
  financeController.getDepositPage
);
portalRouter.post(
  "/portal/deposit",
  isAuthenticated,
  attachPortalContext,
  handleDepositScreenshot,
  financeController.postDepositRequest
);

portalRouter.get(
  "/portal/withdraw",
  isAuthenticated,
  attachPortalContext,
  financeController.getWithdrawPage
);
portalRouter.post(
  "/portal/withdraw/send-otp",
  isAuthenticated,
  resendOtpLimiter,
  financeController.postSendWithdrawalOtp
);
portalRouter.post(
  "/portal/withdraw",
  isAuthenticated,
  attachPortalContext,
  financeController.postWithdrawRequest
);

portalRouter.get(
  "/portal/transfer",
  isAuthenticated,
  attachPortalContext,
  financeController.getTransferPage
);
portalRouter.post(
  "/portal/transfer",
  isAuthenticated,
  attachPortalContext,
  financeController.postTransferRequest
);

portalRouter.get(
  "/portal/history",
  isAuthenticated,
  attachPortalContext,
  financeController.getClientHistory
);

portalRouter.get("/portal/signals", attachPortalContext, financeController.getClientSignals);
portalRouter.get(
  "/portal/api/signals/live",
  isAuthenticated,
  financeController.getLiveSignalsApi
);
portalRouter.get(
  "/portal/api/live-state",
  isAuthenticated,
  financeController.getLiveStateApi
);
portalRouter.get(
  "/portal/education",
  isAuthenticated,
  attachPortalContext,
  educationPortalController.getPortalEducation
);
portalRouter.get(
  "/portal/education/:slug",
  isAuthenticated,
  attachPortalContext,
  educationPortalController.getPortalEducationDetail
);

portalRouter.get(
  "/portal/copy-trading",
  isAuthenticated,
  attachPortalContext,
  financeController.getCopyTradingPage
);
portalRouter.post(
  "/portal/copy-trading",
  isAuthenticated,
  attachPortalContext,
  financeController.postCopySubscription
);

portalRouter.get(
  "/portal/settings",
  isAuthenticated,
  attachPortalContext,
  settingsController.getSettingsPage
);
portalRouter.post(
  "/portal/settings/profile",
  isAuthenticated,
  attachPortalContext,
  settingsController.postUpdateProfile
);
portalRouter.post(
  "/portal/settings/password",
  isAuthenticated,
  authLimiter,
  attachPortalContext,
  settingsController.postChangePassword
);
portalRouter.post(
  "/portal/settings/email-request",
  isAuthenticated,
  resendOtpLimiter,
  attachPortalContext,
  settingsController.postEmailChangeRequest
);
portalRouter.post(
  "/portal/settings/email-verify",
  isAuthenticated,
  authLimiter,
  attachPortalContext,
  settingsController.postEmailChangeVerify
);
portalRouter.post(
  "/portal/settings/change-request",
  isAuthenticated,
  resendOtpLimiter,
  attachPortalContext,
  settingsController.postRequestDetailChange
);

portalRouter.get(
  "/portal/security-alerts",
  isAuthenticated,
  attachPortalContext,
  settingsController.getClientSecurityAlerts
);
portalRouter.post(
  "/portal/security-alerts/mark-read",
  isAuthenticated,
  attachPortalContext,
  settingsController.postMarkSecurityAlertsRead
);

portalRouter.get(
  "/portal/support",
  isAuthenticated,
  attachPortalContext,
  supportController.getClientSupport
);
portalRouter.post(
  "/portal/support",
  isAuthenticated,
  handleScreenshotUpload,
  attachPortalContext,
  supportController.postCreateTicket
);
portalRouter.get(
  "/portal/api/widget-chat",
  isAuthenticated,
  isRole("user"),
  supportChatPollLimiter,
  supportController.getWidgetChat
);
portalRouter.post(
  "/portal/api/widget-chat/send",
  isAuthenticated,
  isRole("user"),
  supportChatSendLimiter,
  handleScreenshotUpload,
  supportController.postWidgetChatSend
);
portalRouter.get(
  "/portal/support/:id/messages",
  isAuthenticated,
  isRole("user"),
  supportChatPollLimiter,
  supportController.getClientTicketMessages
);
portalRouter.post(
  "/portal/support/:id/typing",
  isAuthenticated,
  isRole("user"),
  supportTypingLimiter,
  supportController.postClientTyping
);
portalRouter.post(
  "/portal/support/:id/reply",
  isAuthenticated,
  isRole("user"),
  supportChatSendLimiter,
  handleScreenshotUpload,
  attachPortalContext,
  supportController.postClientReplyTicket
);
portalRouter.post(
  "/portal/support/:id/resolve",
  isAuthenticated,
  isRole("user"),
  attachPortalContext,
  supportController.postClientResolveTicket
);
portalRouter.get(
  "/portal/support/attachment/:ticketId/:filename",
  isAuthenticated,
  supportController.getClientTicketAttachment
);

// ============================================================
// ADMIN PORTAL ROUTES
// ============================================================

portalRouter.get(
  "/admin/portal",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminPortalDashboard
);

portalRouter.get(
  "/admin/clients",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminClients
);
portalRouter.get(
  "/admin/clients/:id",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminClientDetail
);
portalRouter.post(
  "/admin/clients/:id/update",
  isAuthenticated,
  isRole("admin"),
  financeController.postAdminUpdateClient
);
portalRouter.post(
  "/admin/clients/:id/toggle-status",
  isAuthenticated,
  isRole("admin"),
  financeController.postAdminToggleClientStatus
);
portalRouter.post(
  "/admin/change-requests/:id/approve",
  isAuthenticated,
  isRole("admin"),
  financeController.postApproveChangeRequest
);
portalRouter.post(
  "/admin/change-requests/:id/reject",
  isAuthenticated,
  isRole("admin"),
  financeController.postRejectChangeRequest
);

portalRouter.get(
  "/admin/settings",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  settingsController.getSettingsPage
);
portalRouter.post(
  "/admin/settings/profile",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  settingsController.postUpdateProfile
);
portalRouter.post(
  "/admin/settings/password",
  isAuthenticated,
  isRole("admin"),
  authLimiter,
  attachPortalContext,
  settingsController.postChangePassword
);
portalRouter.post(
  "/admin/settings/email-request",
  isAuthenticated,
  isRole("admin"),
  resendOtpLimiter,
  attachPortalContext,
  settingsController.postEmailChangeRequest
);
portalRouter.post(
  "/admin/settings/email-verify",
  isAuthenticated,
  isRole("admin"),
  authLimiter,
  attachPortalContext,
  settingsController.postEmailChangeVerify
);
portalRouter.post(
  "/admin/settings/market-api",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  settingsController.postUpdateMarketApi
);

portalRouter.get(
  "/admin/brokers",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.getAdminPortalBrokers
);
portalRouter.get(
  "/admin/brokers/:id/preview",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.getAdminBrokerPreview
);
portalRouter.get(
  "/admin/articles",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.getAdminPortalArticles
);
portalRouter.get(
  "/admin/articles/:slug/preview",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.getAdminArticlePreview
);
portalRouter.get(
  "/admin/education",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.getAdminEducation
);
portalRouter.get(
  "/admin/education/:slug/preview",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.getAdminEducationPreview
);
portalRouter.post(
  "/admin/education",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.postCreateEducation
);
portalRouter.post(
  "/admin/education/:id/update",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  educationPortalController.postUpdateEducation
);
portalRouter.post(
  "/admin/education/:id/delete",
  isAuthenticated,
  isRole("admin"),
  educationPortalController.postDeleteEducation
);

portalRouter.get(
  "/admin/deposit-settings",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminDepositSettings
);
portalRouter.post(
  "/admin/deposit-settings",
  isAuthenticated,
  isRole("admin"),
  financeController.postAdminDepositSettings
);

portalRouter.get(
  "/admin/deposits",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminDeposits
);
portalRouter.post(
  "/admin/deposits/:id/approve",
  isAuthenticated,
  isRole("admin"),
  financeController.postApproveDeposit
);
portalRouter.post(
  "/admin/deposits/:id/reject",
  isAuthenticated,
  isRole("admin"),
  financeController.postRejectDeposit
);

portalRouter.get(
  "/admin/withdrawals",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminWithdrawals
);
portalRouter.post(
  "/admin/withdrawals/:id/approve",
  isAuthenticated,
  isRole("admin"),
  financeController.postApproveWithdrawal
);
portalRouter.post(
  "/admin/withdrawals/:id/reject",
  isAuthenticated,
  isRole("admin"),
  financeController.postRejectWithdrawal
);

portalRouter.get(
  "/admin/transfers",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminTransfers
);
portalRouter.post(
  "/admin/transfers/:id/approve",
  isAuthenticated,
  isRole("admin"),
  financeController.postApproveTransfer
);
portalRouter.post(
  "/admin/transfers/:id/block",
  isAuthenticated,
  isRole("admin"),
  financeController.postBlockTransfer
);

portalRouter.get(
  "/admin/signals",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminSignals
);
portalRouter.post(
  "/admin/signals",
  isAuthenticated,
  isRole("admin"),
  financeController.postCreateSignal
);
portalRouter.post(
  "/admin/signals/:id/status",
  isAuthenticated,
  isRole("admin"),
  financeController.postUpdateSignalStatus
);
portalRouter.post(
  "/admin/signals/:id/delete",
  isAuthenticated,
  isRole("admin"),
  financeController.postDeleteSignal
);

portalRouter.get(
  "/admin/copy-trading",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminCopyTrading
);
portalRouter.post(
  "/admin/copy-trading/masters",
  isAuthenticated,
  isRole("admin"),
  financeController.postCreateMasterTrader
);
portalRouter.post(
  "/admin/copy-trading/masters/:id/toggle",
  isAuthenticated,
  isRole("admin"),
  financeController.postToggleMasterTrader
);

portalRouter.get(
  "/admin/mt5-pool",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  portalController.getMt5Pool
);
portalRouter.post(
  "/admin/mt5-pool/upload",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  handleExcelUpload,
  portalController.postMt5PoolUpload
);
portalRouter.post(
  "/admin/mt5-pool/:id/status",
  isAuthenticated,
  isRole("admin"),
  portalController.postMt5ToggleStatus
);
portalRouter.post(
  "/admin/mt5-pool/:id/reveal",
  isAuthenticated,
  isRole("admin"),
  revealSecretLimiter,
  portalController.postAdminRevealAccountPasswords
);
portalRouter.post(
  "/admin/mt5-pool/:id/clear-reset",
  isAuthenticated,
  isRole("admin"),
  portalController.postMt5ClearReset
);
portalRouter.post(
  "/admin/mt5-pool/:id/sync-balance",
  isAuthenticated,
  isRole("admin"),
  portalController.postAdminSyncMt5Balance
);
portalRouter.post(
  "/admin/mt5-pool/:id/assign",
  isAuthenticated,
  isRole("admin"),
  portalController.postAdminAssignMt5Account
);
portalRouter.post(
  "/admin/mt5-pool/:id/unassign",
  isAuthenticated,
  isRole("admin"),
  portalController.postAdminUnassignMt5Account
);
portalRouter.post(
  "/admin/mt5-pool/:id/leverage",
  isAuthenticated,
  isRole("admin"),
  portalController.postAdminUpdateMt5Leverage
);

portalRouter.get(
  "/admin/kyc-requests",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  portalController.getKycRequests
);
portalRouter.post(
  "/admin/kyc-requests/:id/approve",
  isAuthenticated,
  isRole("admin"),
  portalController.postApproveKyc
);
portalRouter.post(
  "/admin/kyc-requests/:id/reject",
  isAuthenticated,
  isRole("admin"),
  portalController.postRejectKyc
);
portalRouter.post(
  "/admin/kyc-requests/:id/reject-docs",
  isAuthenticated,
  isRole("admin"),
  portalController.postRejectSpecificKycDocs
);
portalRouter.post(
  "/admin/kyc-requests/:id/reapprove",
  isAuthenticated,
  isRole("admin"),
  portalController.postReapproveKyc
);
portalRouter.post(
  "/admin/kyc-requests/:id/revoke",
  isAuthenticated,
  isRole("admin"),
  portalController.postRevokeKyc
);
portalRouter.post(
  "/admin/kyc-requests/:id/request-docs",
  isAuthenticated,
  isRole("admin"),
  portalController.postRequestAdditionalKycDocs
);
portalRouter.post(
  "/admin/kyc-requests/:id/send-reminder",
  isAuthenticated,
  isRole("admin"),
  portalController.postSendKycDocReminder
);
portalRouter.post(
  "/admin/kyc-requests/:id/toggle-auto-reminder",
  isAuthenticated,
  isRole("admin"),
  portalController.postToggleKycAutoReminder
);
portalRouter.post(
  "/admin/kyc-requests/:id/send-rejection-reminder",
  isAuthenticated,
  isRole("admin"),
  portalController.postSendKycRejectionReminder
);
portalRouter.post(
  "/admin/kyc-requests/:id/toggle-rejection-auto-reminder",
  isAuthenticated,
  isRole("admin"),
  portalController.postToggleKycRejectionAutoReminder
);

portalRouter.get(
  "/admin/security-alerts",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminSecurityAlerts
);
portalRouter.post(
  "/admin/security-alerts/:id/resolve",
  isAuthenticated,
  isRole("admin"),
  financeController.postResolveSecurityAlert
);

portalRouter.get(
  "/admin/support",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  supportController.getAdminSupport
);
portalRouter.get(
  "/admin/api/support/threads",
  isAuthenticated,
  isRole("admin"),
  supportChatPollLimiter,
  supportController.getAdminSupportThreads
);
portalRouter.get(
  "/admin/support/:id/messages",
  isAuthenticated,
  isRole("admin"),
  supportChatPollLimiter,
  supportController.getAdminTicketMessages
);
portalRouter.post(
  "/admin/support/:id/typing",
  isAuthenticated,
  isRole("admin"),
  supportTypingLimiter,
  supportController.postAdminTyping
);
portalRouter.post(
  "/admin/support/:id/reply",
  isAuthenticated,
  isRole("admin"),
  supportChatSendLimiter,
  handleScreenshotUpload,
  attachPortalContext,
  supportController.postAdminReplyTicket
);
portalRouter.get(
  "/admin/contact-messages",
  isAuthenticated,
  isRole("admin"),
  attachPortalContext,
  financeController.getAdminContactMessages
);
portalRouter.post(
  "/admin/contact-messages/:id/resolve",
  isAuthenticated,
  isRole("admin"),
  financeController.postResolveContactMessage
);

portalRouter.post(
  "/admin/support/:id/resolve",
  isAuthenticated,
  isRole("admin"),
  supportController.postAdminResolveTicket
);
portalRouter.post(
  "/admin/support/:id/close",
  isAuthenticated,
  isRole("admin"),
  supportController.postAdminCloseTicket
);

module.exports = portalRouter;
