const crypto = require("crypto");
const mongoose = require("mongoose");
const XLSX = require("xlsx");
const Mt5Account = require("../models/Mt5Account");
const { encryptPassword, decryptPassword } = require("../utils/mt5Crypto");
const { formatPortalDateTime } = require("../middleware/portalContext");

function safeDecryptPassword(encPayload) {
  if (!encPayload || typeof encPayload !== "object") return "";
  try {
    return decryptPassword(encPayload);
  } catch {
    return "";
  }
}

function formatPasswordSourceLabel(resetAt) {
  if (!resetAt) return "Original · Imported";
  const formatted = formatPortalDateTime(resetAt);
  if (!formatted || formatted === "—") return "Original · Imported";
  return `Reset · ${formatted}`;
}

const UPPER_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER_CHARS = "abcdefghijkmnopqrstuvwxyz";
const DIGIT_CHARS = "23456789";
const SYMBOL_CHARS = "@#$%";
const ALL_MT5_CHARS = UPPER_CHARS + LOWER_CHARS + DIGIT_CHARS + SYMBOL_CHARS;
const MAX_ACCOUNTS_PER_USER = 3;

function pickRandomChar(alphabet) {
  return alphabet[crypto.randomInt(0, alphabet.length)];
}

/**
 * Generates a cryptographically strong MT5-compatible password mixing
 * uppercase, lowercase, digits, and safe symbols (@#$%).
 */
function generateStrongMt5Password(length = 12) {
  const safeLen = Math.max(12, Math.min(24, Number(length) || 12));
  const chars = [
    pickRandomChar(UPPER_CHARS),
    pickRandomChar(LOWER_CHARS),
    pickRandomChar(DIGIT_CHARS),
    pickRandomChar(SYMBOL_CHARS),
  ];

  while (chars.length < safeLen) {
    chars.push(pickRandomChar(ALL_MT5_CHARS));
  }

  // Fisher-Yates shuffle using crypto.randomInt
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join("");
}

function normalizeHeader(header) {
  return String(header || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function resolveColumnValue(rowMap, aliases) {
  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(rowMap, alias)) {
      const value = rowMap[alias];
      return value === undefined || value === null ? "" : String(value).trim();
    }
  }
  return "";
}

function hasAnyAlias(headersSet, aliases) {
  return aliases.some((alias) => headersSet.has(alias));
}

function toSafeNumber(value, fallback = 0) {
  if (value === "") return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

const COLUMN_ALIASES = {
  login: ["login", "loginnumber", "accountnumber", "mt5login"],
  masterPassword: ["masterpassword", "masterpass", "password"],
  investorPassword: ["investorpassword", "investorpass", "readonlypassword"],
  serverName: ["servername", "server", "mt5server"],
  accountType: ["accounttype", "type"],
  leverage: ["leverage"],
  currency: ["currency"],
  balance: ["balance"],
  equity: ["equity"],
};

/**
 * Parses an Excel/CSV buffer, encrypts both MT5 passwords, and inserts non-duplicates.
 * @param {Buffer} buffer
 * @returns {Promise<{ importedCount: number, skippedCount: number, errors: string[] }>}
 */
async function importAccountsFromSheet(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      importedCount: 0,
      skippedCount: 0,
      errors: ["Uploaded spreadsheet is empty."],
    };
  }

  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  } catch {
    return {
      importedCount: 0,
      skippedCount: 0,
      errors: ["Could not parse spreadsheet. Please upload a valid .xlsx, .xls, or .csv file."],
    };
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return {
      importedCount: 0,
      skippedCount: 0,
      errors: ["Spreadsheet does not contain any sheets."],
    };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });

  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return {
      importedCount: 0,
      skippedCount: 0,
      errors: ["Spreadsheet contains no data rows."],
    };
  }

  const headerSet = new Set(
    Object.keys(rawRows[0] || {}).map((key) => normalizeHeader(key))
  );

  const missingHeaders = [];
  if (!hasAnyAlias(headerSet, COLUMN_ALIASES.login)) missingHeaders.push("Login");
  if (!hasAnyAlias(headerSet, COLUMN_ALIASES.masterPassword)) {
    missingHeaders.push("MasterPassword");
  }
  if (!hasAnyAlias(headerSet, COLUMN_ALIASES.investorPassword)) {
    missingHeaders.push("InvestorPassword");
  }
  if (!hasAnyAlias(headerSet, COLUMN_ALIASES.serverName)) {
    missingHeaders.push("ServerName");
  }

  if (missingHeaders.length > 0) {
    return {
      importedCount: 0,
      skippedCount: 0,
      errors: [`Missing required column(s): ${missingHeaders.join(", ")}`],
    };
  }

  let importedCount = 0;
  let skippedCount = 0;
  const errors = [];

  // Fail early if MT5_ENCRYPTION_KEY is missing/invalid before processing rows
  encryptPassword("key-check");

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNumber = i + 2; // 1-indexed header + row offset
    const normalizedRow = {};
    for (const [key, val] of Object.entries(rawRows[i] || {})) {
      normalizedRow[normalizeHeader(key)] = val;
    }

    const loginNumber = resolveColumnValue(normalizedRow, COLUMN_ALIASES.login);
    const masterPassword = resolveColumnValue(
      normalizedRow,
      COLUMN_ALIASES.masterPassword
    );
    const investorPassword = resolveColumnValue(
      normalizedRow,
      COLUMN_ALIASES.investorPassword
    );
    const serverName = resolveColumnValue(
      normalizedRow,
      COLUMN_ALIASES.serverName
    );

    if (!loginNumber && !masterPassword && !investorPassword && !serverName) {
      continue;
    }

    if (!loginNumber || !masterPassword || !investorPassword || !serverName) {
      skippedCount += 1;
      errors.push(
        `Row ${rowNumber}: missing Login, MasterPassword, InvestorPassword, or ServerName.`
      );
      continue;
    }

    try {
      const existing = await Mt5Account.exists({ loginNumber });
      if (existing) {
        skippedCount += 1;
        continue;
      }

      const accountType =
        resolveColumnValue(normalizedRow, COLUMN_ALIASES.accountType) ||
        "Standard";
      const leverage =
        resolveColumnValue(normalizedRow, COLUMN_ALIASES.leverage) || "1:100";
      const currency =
        resolveColumnValue(normalizedRow, COLUMN_ALIASES.currency) || "USD";
      const balance = toSafeNumber(
        resolveColumnValue(normalizedRow, COLUMN_ALIASES.balance),
        0
      );
      const equity = toSafeNumber(
        resolveColumnValue(normalizedRow, COLUMN_ALIASES.equity),
        balance
      );

      await Mt5Account.create({
        loginNumber,
        masterPasswordEnc: encryptPassword(masterPassword),
        investorPasswordEnc: encryptPassword(investorPassword),
        serverName,
        accountType,
        leverage,
        currency,
        balance,
        equity,
        status: "available",
      });

      importedCount += 1;
    } catch (error) {
      skippedCount += 1;
      if (error && error.code === 11000) {
        continue;
      }
      errors.push(`Row ${rowNumber} (${loginNumber}): ${error.message}`);
    }
  }

  return { importedCount, skippedCount, errors };
}

async function rollbackClaimedAccounts(accountIds) {
  if (!Array.isArray(accountIds) || accountIds.length === 0) return;
  await Mt5Account.updateMany(
    { _id: { $in: accountIds } },
    {
      $set: {
        status: "available",
        assignedTo: null,
        assignedAt: null,
        assignedSource: "",
        assignedByAdminName: "",
      },
    }
  );
}

function getAccountAvailableBalance(account) {
  const balance = Number(account?.balance || 0);
  const reserved = Number(account?.reservedBalance || 0);
  return Math.max(0, Math.round((balance - reserved) * 100) / 100);
}

function summarizeAccountFunds(accounts = []) {
  let totalBalanceCents = 0;
  let totalReservedCents = 0;
  let totalAvailableCents = 0;
  let totalEquityCents = 0;

  for (const acc of accounts) {
    const balCents = Math.round(Number(acc?.balance || 0) * 100);
    const resCents = Math.round(Number(acc?.reservedBalance || 0) * 100);
    const availCents = Math.max(0, balCents - resCents);
    const eqCents = Math.round(Number(acc?.equity || 0) * 100);
    totalBalanceCents += balCents;
    totalReservedCents += resCents;
    totalAvailableCents += availCents;
    totalEquityCents += eqCents;
  }

  return {
    totalBalance: totalBalanceCents / 100,
    totalReserved: totalReservedCents / 100,
    totalAvailable: totalAvailableCents / 100,
    totalEquity: totalEquityCents / 100,
  };
}

function serializeAccountMetadata(doc) {
  const balance = Math.round(Number(doc.balance || 0) * 100) / 100;
  const reservedBalance = Math.max(0, Math.round(Number(doc.reservedBalance || 0) * 100) / 100);
  const equity = Math.round(Number(doc.equity || 0) * 100) / 100;

  return {
    _id: doc._id,
    loginNumber: doc.loginNumber,
    serverName: doc.serverName,
    accountType: doc.accountType,
    leverage: doc.leverage,
    currency: doc.currency,
    status: doc.status,
    assignedAt: doc.assignedAt,
    assignedSource: doc.assignedSource || "",
    assignedByAdminName: doc.assignedByAdminName || "",
    balance,
    reservedBalance,
    availableBalance: getAccountAvailableBalance({ balance, reservedBalance }),
    equity,
    passwordResetRequested: doc.passwordResetRequested,
    passwordResetRequestedAt: doc.passwordResetRequestedAt || null,
    passwordResetType: doc.passwordResetType || "",
    masterSyncPending: Boolean(doc.masterSyncPending),
    investorSyncPending: Boolean(doc.investorSyncPending),
    masterPasswordResetAt: doc.masterPasswordResetAt || null,
    investorPasswordResetAt: doc.investorPasswordResetAt || null,
    masterSourceLabel: formatPasswordSourceLabel(doc.masterPasswordResetAt),
    investorSourceLabel: formatPasswordSourceLabel(doc.investorPasswordResetAt),
  };
}

function serializeDecryptedAccount(doc) {
  return {
    ...serializeAccountMetadata(doc),
    masterPassword: decryptPassword(doc.masterPasswordEnc),
    investorPassword: decryptPassword(doc.investorPasswordEnc),
  };
}

/**
 * Atomically claims 2 available MT5 accounts for a user.
 * Rolls back any claimed account if fewer than 2 exist or decryption fails.
 */
async function assignTwoAccountsToUser(userId) {
  if (!mongoose.isValidObjectId(userId)) {
    throw new Error("Invalid user ID.");
  }

  const now = new Date();
  const claimed = [];

  try {
    for (let slot = 0; slot < 2; slot += 1) {
      const account = await Mt5Account.findOneAndUpdate(
        { status: "available" },
        {
          $set: {
            status: "assigned",
            assignedTo: userId,
            assignedAt: now,
          },
        },
        {
          new: true,
          sort: { createdAt: 1 },
        }
      ).select("+masterPasswordEnc +investorPasswordEnc");

      if (!account) {
        await rollbackClaimedAccounts(claimed.map((a) => a._id));
        const err = new Error(
          "Insufficient available MT5 accounts in pool (need at least 2)"
        );
        err.status = 409;
        throw err;
      }

      claimed.push(account);
    }

    return claimed.map((doc) => serializeDecryptedAccount(doc));
  } catch (error) {
    if (claimed.length > 0) {
      await rollbackClaimedAccounts(claimed.map((a) => a._id));
    }
    throw error;
  }
}

/**
 * Atomically claims 1 available MT5 account for a user.
 * Rolls back if decryption fails.
 */
async function assignSingleAccountToUser(userId, overrides = {}) {
  if (!mongoose.isValidObjectId(userId)) {
    throw new Error("Invalid user ID.");
  }

  const allowedSources = ["", "kyc_auto", "client_self", "admin_manual"];
  const safeSource =
    typeof overrides.assignedSource === "string" &&
    allowedSources.includes(overrides.assignedSource.trim())
      ? overrides.assignedSource.trim()
      : "";
  const safeAdminName =
    typeof overrides.assignedByAdminName === "string"
      ? overrides.assignedByAdminName.trim().slice(0, 120)
      : "";

  const now = new Date();
  const setPayload = {
    status: "assigned",
    assignedTo: userId,
    assignedAt: now,
    assignedSource: safeSource,
    assignedByAdminName: safeAdminName,
  };
  if (typeof overrides.accountType === "string" && overrides.accountType.trim()) {
    setPayload.accountType = overrides.accountType.trim();
  }
  if (typeof overrides.leverage === "string" && overrides.leverage.trim()) {
    setPayload.leverage = overrides.leverage.trim();
  }
  if (typeof overrides.currency === "string" && overrides.currency.trim()) {
    setPayload.currency = overrides.currency.trim();
  }

  const account = await Mt5Account.findOneAndUpdate(
    { status: "available" },
    { $set: setPayload },
    {
      new: true,
      sort: { createdAt: 1 },
    }
  ).select("+masterPasswordEnc +investorPasswordEnc");

  if (!account) {
    const err = new Error(
      "Insufficient available MT5 accounts in pool (need at least 1)"
    );
    err.status = 409;
    throw err;
  }

  try {
    return serializeDecryptedAccount(account);
  } catch (error) {
    await rollbackClaimedAccounts([account._id]);
    throw error;
  }
}

/**
 * Generates and encrypts a fresh MT5 password for an owned assigned account,
 * flagging it for Admin MT5 Manager synchronization.
 */
async function resetUserAccountPassword(userId, accountId, field = "master") {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(accountId)) {
    return null;
  }
  const safeField = field === "investor" ? "investor" : "master";
  const encKey =
    safeField === "investor" ? "investorPasswordEnc" : "masterPasswordEnc";
  const prevEncKey =
    safeField === "investor"
      ? "previousInvestorPasswordEnc"
      : "previousMasterPasswordEnc";

  const account = await Mt5Account.findOne({
    _id: accountId,
    assignedTo: userId,
    status: "assigned",
  }).select(
    "+masterPasswordEnc +investorPasswordEnc +previousMasterPasswordEnc +previousInvestorPasswordEnc"
  );

  if (!account) {
    return null;
  }

  const currentEnc = account[encKey];
  const previousPassword = safeDecryptPassword(currentEnc);

  // Preserve the old encrypted password so Admin can verify Previous vs. New
  if (
    currentEnc &&
    typeof currentEnc === "object" &&
    currentEnc.iv &&
    currentEnc.authTag &&
    currentEnc.encryptedData
  ) {
    account[prevEncKey] = {
      iv: currentEnc.iv,
      authTag: currentEnc.authTag,
      encryptedData: currentEnc.encryptedData,
    };
    account.markModified(prevEncKey);
  }

  // Generate a guaranteed-different 12-character password using crypto.randomInt
  let newPassword = generateStrongMt5Password(12);
  let attempts = 0;
  while (previousPassword && newPassword === previousPassword && attempts < 10) {
    newPassword = generateStrongMt5Password(12);
    attempts += 1;
  }
  if (previousPassword && newPassword === previousPassword) {
    throw new Error("Could not generate a distinct new MT5 password.");
  }

  const encrypted = encryptPassword(newPassword);
  const resetAt = new Date();
  account[encKey] = {
    iv: encrypted.iv,
    authTag: encrypted.authTag,
    encryptedData: encrypted.encryptedData,
  };
  account.markModified(encKey);
  account.passwordResetRequested = true;
  account.passwordResetRequestedAt = resetAt;
  account.passwordResetType = safeField;
  if (safeField === "investor") {
    account.investorSyncPending = true;
    account.investorPasswordResetAt = resetAt;
  } else {
    account.masterSyncPending = true;
    account.masterPasswordResetAt = resetAt;
  }
  await account.save();

  // Verify persisted ciphertext round-trips to the exact password emailed to the client
  const verified = decryptPassword(account[encKey]);
  if (verified !== newPassword) {
    throw new Error("MT5 password encryption verification failed after save.");
  }
  if (previousPassword && verified === previousPassword) {
    throw new Error("MT5 password did not change after reset.");
  }

  return {
    account: serializeAccountMetadata(account),
    newPassword,
    previousPassword,
    field: safeField,
    resetAt,
  };
}

/**
 * Returns assigned MT5 account metadata strictly without decrypted passwords.
 */
async function getUserAccountsMetadata(userId) {
  if (!mongoose.isValidObjectId(userId)) {
    return [];
  }

  const accounts = await Mt5Account.find({
    assignedTo: userId,
    status: "assigned",
  })
    .select(
      "loginNumber serverName accountType leverage currency status assignedAt assignedSource assignedByAdminName balance reservedBalance equity passwordResetRequested passwordResetRequestedAt passwordResetType masterSyncPending investorSyncPending masterPasswordResetAt investorPasswordResetAt"
    )
    .sort({ assignedAt: 1, createdAt: 1 })
    .lean();

  return accounts.map((doc) => serializeAccountMetadata(doc));
}

/**
 * Decrypts MT5 passwords on demand strictly for the owning user.
 */
async function revealUserAccountPasswords(userId, accountId) {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(accountId)) {
    return null;
  }

  const account = await Mt5Account.findOne({
    _id: accountId,
    assignedTo: userId,
    status: "assigned",
  }).select("+masterPasswordEnc +investorPasswordEnc");

  if (!account) {
    return null;
  }

  return {
    _id: account._id,
    loginNumber: account.loginNumber,
    serverName: account.serverName,
    masterPassword: safeDecryptPassword(account.masterPasswordEnc),
    investorPassword: safeDecryptPassword(account.investorPasswordEnc),
    masterPasswordResetAt: account.masterPasswordResetAt || null,
    investorPasswordResetAt: account.investorPasswordResetAt || null,
    masterSourceLabel: formatPasswordSourceLabel(account.masterPasswordResetAt),
    investorSourceLabel: formatPasswordSourceLabel(account.investorPasswordResetAt),
  };
}

/**
 * Decrypts MT5 passwords on demand strictly for authenticated Admin operations.
 */
async function revealAdminAccountPasswords(accountId) {
  if (!mongoose.isValidObjectId(accountId)) {
    return null;
  }

  const account = await Mt5Account.findById(accountId).select(
    "+masterPasswordEnc +investorPasswordEnc +previousMasterPasswordEnc +previousInvestorPasswordEnc"
  );

  if (!account) {
    return null;
  }

  return {
    _id: account._id,
    loginNumber: account.loginNumber,
    serverName: account.serverName,
    masterPassword: safeDecryptPassword(account.masterPasswordEnc),
    investorPassword: safeDecryptPassword(account.investorPasswordEnc),
    previousMasterPassword: safeDecryptPassword(account.previousMasterPasswordEnc),
    previousInvestorPassword: safeDecryptPassword(account.previousInvestorPasswordEnc),
    masterPasswordResetAt: account.masterPasswordResetAt || null,
    investorPasswordResetAt: account.investorPasswordResetAt || null,
    masterSourceLabel: formatPasswordSourceLabel(account.masterPasswordResetAt),
    investorSourceLabel: formatPasswordSourceLabel(account.investorPasswordResetAt),
  };
}

/**
 * Returns assigned MT5 accounts with decrypted passwords strictly for the owner.
 */
async function getUserAccountsDecrypted(userId) {
  if (!mongoose.isValidObjectId(userId)) {
    return [];
  }

  const accounts = await Mt5Account.find({
    assignedTo: userId,
    status: "assigned",
  })
    .select("+masterPasswordEnc +investorPasswordEnc")
    .sort({ assignedAt: 1, createdAt: 1 });

  return accounts.map((doc) => serializeDecryptedAccount(doc));
}

module.exports = {
  MAX_ACCOUNTS_PER_USER,
  generateStrongMt5Password,
  importAccountsFromSheet,
  assignSingleAccountToUser,
  assignTwoAccountsToUser,
  resetUserAccountPassword,
  getUserAccountsMetadata,
  revealUserAccountPasswords,
  revealAdminAccountPasswords,
  formatPasswordSourceLabel,
  getUserAccountsDecrypted,
  rollbackClaimedAccounts,
  getAccountAvailableBalance,
  summarizeAccountFunds,
};
