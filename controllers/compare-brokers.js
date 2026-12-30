const Broker = require("../models/Admin/broker.js");
const {
  cleanOptionalText,
  escapeRegexLiteral,
} = require("../utils/inputSanitizer");

const ALLOWED_SORTS = {
  newest: { createdAt: -1 },
  rating: { brokerRating: -1 },
  deposit: { brokerMinDeposit: 1 },
  spread: { brokerMinSpread: 1 },
};

const COMPARE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const COMPARE_LEVERAGE_RE = /^1:[1-9]\d{0,4}$/;
const COMPARE_DEPOSIT_RE = /^\$[1-9]\d{0,6}$/;

function buildSortOption(rawSort) {
  const sortKey = typeof rawSort === "string" ? rawSort : "";
  return ALLOWED_SORTS[sortKey] || { createdAt: -1 };
}

function applySearchFilter(baseQuery, rawQuery) {
  const safeSearch = cleanOptionalText(rawQuery, 80, false);
  if (safeSearch) {
    const safePattern = new RegExp(escapeRegexLiteral(safeSearch), "i");
    return { ...baseQuery, brokerName: { $regex: safePattern } };
  }
  return baseQuery;
}

/**
 * Render the main Compare Brokers page
 * URL example:
 * /compare-brokers
 */
exports.compareBrokersPageController = async (req, res, next) => {
  try {
    const query = applySearchFilter({}, req.query.q);
    const brokers = await Broker.find(query)
      .sort(buildSortOption(req.query.sort))
      .lean();

    res.render("compare-brokers", {
      editAddBroker: brokers,
      currentPage: "compare-brokers",
      title: "Compare Brokers",
      isLoggedIn: req.isLoggedIn,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Compare brokers by data tag
 *
 * URL example:
 * /compare-brokers/data-tags/mt4
 */
exports.dataTagsCompareBrokersPageController = async (req, res, next) => {
  try {
    const rawTag = cleanOptionalText(req.params?.h, 48, false);
    if (!COMPARE_TAG_RE.test(rawTag)) {
      return res.redirect("/compare-brokers");
    }
    const h = rawTag;

    const title = h
      .split("-")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");

    const query = applySearchFilter({ brokerDataTags: h }, req.query.q);
    const brokers = await Broker.find(query)
      .sort(buildSortOption(req.query.sort))
      .lean();

    res.render("compare-brokers", {
      editAddBroker: brokers,
      currentPage: h,
      title: `Brokers with ${title}`,
      isLoggedIn: req.isLoggedIn,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Compare brokers by maximum leverage
 *
 * URL example:
 * /compare-brokers/max-leverage/1:500
 */
exports.leverageCompareBrokersPageController = async (req, res, next) => {
  try {
    const a = cleanOptionalText(req.params?.a, 12, false);
    if (!COMPARE_LEVERAGE_RE.test(a)) {
      return res.redirect("/compare-brokers");
    }

    const leverageParts = a.split(":");
    const urlLeverage = Number(leverageParts[1]);

    if (!Number.isSafeInteger(urlLeverage) || urlLeverage < 1 || urlLeverage > 10000) {
      return res.redirect("/compare-brokers");
    }

    const query = applySearchFilter(
      {
        $expr: {
          $lte: [
            {
              $toInt: {
                $arrayElemAt: [
                  {
                    $split: ["$brokerLeverage", ":"],
                  },
                  1,
                ],
              },
            },
            urlLeverage,
          ],
        },
      },
      req.query.q
    );

    const brokers = await Broker.find(query)
      .sort(buildSortOption(req.query.sort))
      .lean();

    res.render("compare-brokers", {
      editAddBroker: brokers,
      currentPage: a,
      title: `Brokers Max Leverage up to ${urlLeverage}`,
      isLoggedIn: req.isLoggedIn,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Compare brokers by minimum deposit
 *
 * URL example:
 * /compare-brokers/min-deposit/$100
 */
exports.depositCompareBrokersPageController = async (req, res, next) => {
  try {
    const a = cleanOptionalText(req.params?.a, 12, false);
    if (!COMPARE_DEPOSIT_RE.test(a)) {
      return res.redirect("/compare-brokers");
    }

    const urlDeposit = Number(a.slice(1));

    if (!Number.isSafeInteger(urlDeposit) || urlDeposit < 1 || urlDeposit > 1000000) {
      return res.redirect("/compare-brokers");
    }

    const query = applySearchFilter(
      {
        brokerMinDeposit: {
          $lte: urlDeposit,
        },
      },
      req.query.q
    );

    const brokers = await Broker.find(query)
      .sort(buildSortOption(req.query.sort))
      .lean();

    res.render("compare-brokers", {
      editAddBroker: brokers,
      currentPage: a,
      title: `${urlDeposit} Min Deposit Brokers`,
      isLoggedIn: req.isLoggedIn,
    });
  } catch (error) {
    next(error);
  }
};
