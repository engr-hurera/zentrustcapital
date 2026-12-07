const mongoose = require("mongoose");
const Broker = require("../../models/Admin/broker.js");

function escapeRegex(text = "") {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toTagArray(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return [...new Set(list.map((tag) => String(tag).trim()).filter(Boolean))];
}

function parseOptionalNumber(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

function buildBrokerPayload(body = {}) {
  return {
    brokerDataTags: toTagArray(body.brokerDataTags),
    brokerName: String(body.brokerName || "").trim(),
    brokerPick: String(body.brokerPick || "").trim(),
    brokerLogo: String(body.brokerLogo || "").trim(),
    brokerHeading: String(body.brokerHeading || "").trim(),
    DeatiledBrokerDescription: String(
      body.DeatiledBrokerDescription || ""
    ).trim(),
    brokerRating: parseOptionalNumber(body.brokerRating),
    brokerTags: toTagArray(body.brokerTags),
    brokerFoundYear: String(body.brokerFoundYear || "").trim(),
    brokerLeverage: String(body.brokerLeverage || "").trim(),
    brokerMinDeposit: parseOptionalNumber(body.brokerMinDeposit),
    brokerMinSpread: parseOptionalNumber(body.brokerMinSpread),
    commissionLot: parseOptionalNumber(body.commissionLot),
    welcomeBonus: parseOptionalNumber(body.welcomeBonus),
  };
}

function validateBrokerPayload(payload) {
  if (!payload.brokerName) {
    return "Broker name is required.";
  }

  if (
    payload.brokerRating !== null &&
    (Number.isNaN(payload.brokerRating) ||
      payload.brokerRating < 0 ||
      payload.brokerRating > 5)
  ) {
    return "Broker rating must be a number between 0 and 5.";
  }

  const nonNegativeFields = [
    ["Minimum deposit", payload.brokerMinDeposit],
    ["Minimum spread", payload.brokerMinSpread],
    ["Commission/Lot", payload.commissionLot],
    ["Welcome bonus", payload.welcomeBonus],
  ];

  for (const [label, val] of nonNegativeFields) {
    if (val !== null && (Number.isNaN(val) || val < 0)) {
      return `${label} must be 0 or greater.`;
    }
  }

  return null;
}

function renderBrokerForm(res, req, options = {}) {
  const isEditing = Boolean(options.editing);

  return res.status(options.statusCode || 200).render("admin/addEditBroker", {
    currentPage: isEditing ? "edit-broker" : "addEditBroker",
    title: isEditing ? "Edit Broker" : "Add Broker",
    editing: isEditing,
    editAddBroker: options.editAddBroker || null,
    error: options.error || null,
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
    const validationError = validateBrokerPayload(payload);

    if (validationError) {
      return renderBrokerForm(res, req, {
        statusCode: 400,
        editing: false,
        error: validationError,
        editAddBroker: payload,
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
        statusCode: 400,
        editing: false,
        error: "A broker with this name already exists.",
        editAddBroker: payload,
      });
    }

    await Broker.create(payload);
    return res.redirect("/brokers");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// DELETE BROKER
// ============================================================

exports.postDeleteBrokerController = async (req, res, next) => {
  try {
    const brokerId = req.params.h;

    if (!mongoose.isValidObjectId(brokerId)) {
      return res.status(400).send("Invalid broker ID.");
    }

    const deletedBroker = await Broker.findByIdAndDelete(brokerId);

    if (!deletedBroker) {
      return res.status(404).send("Broker not found.");
    }

    return res.redirect("/brokers");
  } catch (error) {
    return next(error);
  }
};

// ============================================================
// EDIT BROKER - GET
// ============================================================

exports.getEditBrokerController = async (req, res, next) => {
  try {
    const brokerId = req.params.h;
    const isEditing = req.query.editing === "true";

    if (!isEditing) {
      return res.redirect("/brokers");
    }

    if (!mongoose.isValidObjectId(brokerId)) {
      return res.status(400).send("Invalid broker ID.");
    }

    const broker = await Broker.findById(brokerId).lean();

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
    const { brokerId } = req.body;

    if (!mongoose.isValidObjectId(brokerId)) {
      return res.status(400).send("Invalid broker ID.");
    }

    const payload = buildBrokerPayload(req.body);
    const validationError = validateBrokerPayload(payload);

    if (validationError) {
      return renderBrokerForm(res, req, {
        statusCode: 400,
        editing: true,
        error: validationError,
        editAddBroker: { ...payload, _id: brokerId },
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
        statusCode: 400,
        editing: true,
        error: "Another broker with this name already exists.",
        editAddBroker: { ...payload, _id: brokerId },
      });
    }

    const updatedBroker = await Broker.findByIdAndUpdate(brokerId, payload, {
      new: true,
      runValidators: true,
    });

    if (!updatedBroker) {
      return res.status(404).send("Broker not found.");
    }

    return res.redirect("/brokers");
  } catch (error) {
    return next(error);
  }
};