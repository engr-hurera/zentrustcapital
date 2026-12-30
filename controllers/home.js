const Broker = require("../models/Admin/broker.js");

const ALLOWED_SORTS = {
  newest: { createdAt: -1 },
  rating: { brokerRating: -1 },
  deposit: { brokerMinDeposit: 1 },
  spread: { brokerMinSpread: 1 },
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ============================================================
// ALL BROKERS
// ============================================================

exports.homePageController = async (req, res, next) => {
  try {
    const query = {};
    if (typeof req.query.q === "string" && req.query.q.trim()) {
      const safePattern = new RegExp(escapeRegex(req.query.q.trim()), "i");
      query.brokerName = { $regex: safePattern };
    }

    const sortKey = typeof req.query.sort === "string" ? req.query.sort : "";
    const sortOption = ALLOWED_SORTS[sortKey] || { createdAt: -1 };

    const brokers = await Broker.find(query).sort(sortOption);

    res.render("index", {
      editAddBroker: brokers,
      currentPage: "home",
      title: "ZEN TRUST CAPITAL",
      isLoggedIn: req.isLoggedIn,
    });
  } catch (error) {
    next(error);
  }
};
