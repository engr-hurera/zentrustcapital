const mongoose = require("mongoose");
const Broker = require("../../models/Admin/broker.js");
const { toSlug } = require("../../helpers/slugmaker.js");
const {
  sanitizeStrictText,
  cleanOptionalText,
  escapeRegexLiteral,
  validateObjectIdStrict,
  validateSlugStrict,
  validateHttpsUrlStrict,
  validateSafeMediaUrl,
  validateSubIdParamStrict,
} = require("../../utils/inputSanitizer.js");

function escapeRegex(text = "") {
  return escapeRegexLiteral(text);
}

function toTagArray(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  const cleaned = list
    .map((tag) => cleanOptionalText(tag, 40, false))
    .filter(Boolean);
  return [...new Set(cleaned)].slice(0, 16);
}

function parseOptionalNumber(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

const ALLOWED_STATUSES = ["active", "paused", "draft"];
const ALLOWED_COMMISSION_MODELS = ["cpa", "ib", "hybrid", "none"];

function buildBrokerPayload(body = {}) {
  const brokerName = cleanOptionalText(body.brokerName, 120, false);
  const rawSlug = cleanOptionalText(body.brokerSlug, 120, false);
  const brokerSlug = rawSlug ? toSlug(rawSlug) : toSlug(brokerName);
  const status = ALLOWED_STATUSES.includes(body.status) ? body.status : "active";
  const commissionModel = ALLOWED_COMMISSION_MODELS.includes(body.commissionModel)
    ? body.commissionModel
    : "ib";

  return {
    brokerDataTags: toTagArray(body.brokerDataTags),
    brokerName,
    brokerSlug,
    status,
    brokerPick: cleanOptionalText(body.brokerPick, 120, false),
    brokerLogo: cleanOptionalText(body.brokerLogo, 1024, false),
    brokerHeading: cleanOptionalText(body.brokerHeading, 200, false),
    DeatiledBrokerDescription: cleanOptionalText(
      body.DeatiledBrokerDescription,
      10000,
      true
    ),
    brokerRating: parseOptionalNumber(body.brokerRating),
    brokerTags: toTagArray(body.brokerTags),
    brokerFoundYear: cleanOptionalText(body.brokerFoundYear, 16, false),
    brokerLeverage: cleanOptionalText(body.brokerLeverage, 32, false),
    brokerMinDeposit: parseOptionalNumber(body.brokerMinDeposit),
    brokerMinSpread: parseOptionalNumber(body.brokerMinSpread),
    commissionLot: parseOptionalNumber(body.commissionLot),
    welcomeBonus: parseOptionalNumber(body.welcomeBonus),
    riskDisclaimer: cleanOptionalText(body.riskDisclaimer, 2000, true),
    referralUrl: cleanOptionalText(body.referralUrl, 2048, false),
    subIdParam: cleanOptionalText(body.subIdParam, 64, false),
    ibPartnerCode: cleanOptionalText(body.ibPartnerCode, 120, false),
    commissionModel,
    internalNotes: cleanOptionalText(body.internalNotes, 3000, true),
  };
}

function buildBrokerErrorDraft(body = {}, payload = {}, brokerId = null) {
  const pickRaw = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined
      ? String(body[key])
      : fallback;

  return {
    ...payload,
    ...(brokerId ? { _id: brokerId } : {}),
    brokerSlug: pickRaw("brokerSlug", payload.brokerSlug),
    brokerRating:
      Number.isNaN(payload.brokerRating) ? pickRaw("brokerRating", "") : payload.brokerRating,
    brokerMinDeposit:
      Number.isNaN(payload.brokerMinDeposit)
        ? pickRaw("brokerMinDeposit", "")
        : payload.brokerMinDeposit,
    brokerMinSpread:
      Number.isNaN(payload.brokerMinSpread)
        ? pickRaw("brokerMinSpread", "")
        : payload.brokerMinSpread,
    commissionLot:
      Number.isNaN(payload.commissionLot) ? pickRaw("commissionLot", "") : payload.commissionLot,
    welcomeBonus:
      Number.isNaN(payload.welcomeBonus) ? pickRaw("welcomeBonus", "") : payload.welcomeBonus,
  };
}

function validateBrokerPayload(payload) {
  const fieldErrors = {};

  const nameCheck = sanitizeStrictText(payload.brokerName, {
    min: 1,
    max: 120,
    allowNewlines: false,
    rejectMarkup: true,
  });
  if (!nameCheck.valid) {
    fieldErrors.brokerName = "Broker name is required (max 120 characters).";
  }

  if (payload.brokerSlug) {
    const slugCheck = validateSlugStrict(payload.brokerSlug);
    if (!slugCheck.valid) {
      fieldErrors.brokerSlug =
        "Broker slug may only contain lowercase letters, numbers, and hyphens.";
    } else {
      payload.brokerSlug = slugCheck.value;
    }
  }

  if (payload.brokerLogo) {
    const logoCheck = validateSafeMediaUrl(payload.brokerLogo);
    if (!logoCheck.valid) {
      fieldErrors.brokerLogo =
        "Broker logo must be a valid local path or public https:// URL.";
    } else {
      payload.brokerLogo = logoCheck.value;
    }
  }

  if (payload.referralUrl) {
    const refCheck = validateHttpsUrlStrict(payload.referralUrl);
    if (!refCheck.valid) {
      fieldErrors.referralUrl =
        refCheck.reason || "Referral URL must be a valid public https:// URL.";
    } else {
      payload.referralUrl = refCheck.value;
    }
  }

  if (payload.subIdParam) {
    const subCheck = validateSubIdParamStrict(payload.subIdParam);
    if (!subCheck.valid) {
      fieldErrors.subIdParam = subCheck.reason;
    } else {
      payload.subIdParam = subCheck.value;
    }
  }

  if (
    payload.brokerRating !== null &&
    (Number.isNaN(payload.brokerRating) ||
      payload.brokerRating < 0 ||
      payload.brokerRating > 5)
  ) {
    fieldErrors.brokerRating = "Broker rating must be a number between 0 and 5.";
  }

  const nonNegativeFields = [
    ["brokerMinDeposit", "Minimum deposit", payload.brokerMinDeposit],
    ["brokerMinSpread", "Minimum spread", payload.brokerMinSpread],
    ["commissionLot", "Commission/Lot", payload.commissionLot],
    ["welcomeBonus", "Welcome bonus", payload.welcomeBonus],
  ];

  for (const [key, label, val] of nonNegativeFields) {
    if (val !== null && (Number.isNaN(val) || val < 0)) {
      fieldErrors[key] = `${label} must be 0 or greater.`;
    }
  }

  return fieldErrors;
}

function renderBrokerForm(res, req, options = {}) {
  const isEditing = Boolean(options.editing);

  return res.status(options.statusCode || 200).render("admin/addEditBroker", {
    currentPage: "admin-brokers",
    portalRole: "admin",
    title: isEditing ? "Edit Broker" : "Add Broker",
    editing: isEditing,
    editAddBroker: options.editAddBroker || null,
    error: options.error || null,
    fieldErrors: options.fieldErrors || {},
    isLoggedIn: req.session ? req.session.isLoggedIn : req.isLoggedIn,
  });
}

// ============================================================
// ADD BROKER - GET
// ============================================================

exports.getAddBrokerController = (req, res, next) => {
  try {
    return renderBrokerForm(res, req, { editing: false });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// ADD BROKER - POST
// ============================================================

exports.postAddBrokerController = async (req, res, next) => {
  try {
    const payload = buildBrokerPayload(req.body);
    const fieldErrors = validateBrokerPayload(payload);

    if (Object.keys(fieldErrors).length > 0) {
      return renderBrokerForm(res, req, {
        statusCode: 422,
        editing: false,
        fieldErrors,
        editAddBroker: buildBrokerErrorDraft(req.body, payload),
      });
    }

    const existingBroker = await Broker.findOne({
      brokerName: {
        $regex: `^${escapeRegex(payload.brokerName)}$`,
        $options: "i",
      },
    }).lean();

    if (existingBroker) {
      return renderBrokerForm(res, req, {
        statusCode: 422,
        editing: false,
        fieldErrors: { brokerName: "A broker with this name already exists." },
        editAddBroker: buildBrokerErrorDraft(req.body, payload),
      });
    }

    if (payload.brokerSlug) {
      const existingSlug = await Broker.findOne({
        brokerSlug: payload.brokerSlug,
      }).lean();
      if (existingSlug) {
        return renderBrokerForm(res, req, {
          statusCode: 422,
          editing: false,
          fieldErrors: { brokerSlug: "A broker with this slug already exists." },
          editAddBroker: buildBrokerErrorDraft(req.body, payload),
        });
      }
    }

    await Broker.create(payload);
    return res.redirect("/admin/brokers");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// DELETE BROKER
// ============================================================

exports.postDeleteBrokerController = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.h);
    if (!idCheck.valid) {
      return res.status(400).send("Invalid broker ID.");
    }
    const brokerId = idCheck.value;

    const deletedBroker = await Broker.findByIdAndDelete(brokerId);

    if (!deletedBroker) {
      return res.status(404).send("Broker not found.");
    }

    return res.redirect("/admin/brokers");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// EDIT BROKER - GET
// ============================================================

exports.getEditBrokerController = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.params?.h);
    if (!idCheck.valid) {
      return res.status(400).send("Invalid broker ID.");
    }
    const brokerId = idCheck.value;

    const broker = await Broker.findById(brokerId)
      .select("+referralUrl +subIdParam +ibPartnerCode +commissionModel +internalNotes")
      .lean();

    if (!broker) {
      return res.status(404).send("Broker not found.");
    }

    return renderBrokerForm(res, req, {
      editing: true,
      editAddBroker: broker,
    });
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// EDIT BROKER - POST
// ============================================================

exports.postEditBrokerController = async (req, res, next) => {
  try {
    const idCheck = validateObjectIdStrict(req.body?.brokerId);
    if (!idCheck.valid) {
      return res.status(400).send("Invalid broker ID.");
    }
    const brokerId = idCheck.value;

    const payload = buildBrokerPayload(req.body);
    const fieldErrors = validateBrokerPayload(payload);

    if (Object.keys(fieldErrors).length > 0) {
      return renderBrokerForm(res, req, {
        statusCode: 422,
        editing: true,
        fieldErrors,
        editAddBroker: buildBrokerErrorDraft(req.body, payload, brokerId),
      });
    }

    const duplicateBroker = await Broker.findOne({
      _id: { $ne: brokerId },
      brokerName: {
        $regex: `^${escapeRegex(payload.brokerName)}$`,
        $options: "i",
      },
    }).lean();

    if (duplicateBroker) {
      return renderBrokerForm(res, req, {
        statusCode: 422,
        editing: true,
        fieldErrors: { brokerName: "Another broker with this name already exists." },
        editAddBroker: buildBrokerErrorDraft(req.body, payload, brokerId),
      });
    }

    if (payload.brokerSlug) {
      const duplicateSlug = await Broker.findOne({
        _id: { $ne: brokerId },
        brokerSlug: payload.brokerSlug,
      }).lean();
      if (duplicateSlug) {
        return renderBrokerForm(res, req, {
          statusCode: 422,
          editing: true,
          fieldErrors: { brokerSlug: "Another broker with this slug already exists." },
          editAddBroker: buildBrokerErrorDraft(req.body, payload, brokerId),
        });
      }
    }

    const updatedBroker = await Broker.findByIdAndUpdate(brokerId, payload, {
      new: true,
      runValidators: true,
    });

    if (!updatedBroker) {
      return res.status(404).send("Broker not found.");
    }

    return res.redirect("/admin/brokers");
  } catch (error) {
    return next(error);
  }
};