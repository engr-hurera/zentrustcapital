const crypto = require("crypto");
const Broker = require("../models/Admin/broker.js");
const BrokerClick = require("../models/Admin/brokerClick.js");
const {
  cleanOptionalText,
  escapeRegexLiteral,
  validateSlugStrict,
  validateObjectIdStrict,
  validateHttpsUrlStrict,
  validateSubIdParamStrict,
} = require("../utils/inputSanitizer");

const ALLOWED_SORTS = {
  newest: { createdAt: -1 },
  rating: { brokerRating: -1 },
  deposit: { brokerMinDeposit: 1 },
  spread: { brokerMinSpread: 1 },
};

const ACTIVE_BROKER_FILTER = {
  $or: [{ status: "active" }, { status: { $exists: false } }],
};

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|facebookexternalhit|bingpreview|twitterbot|linkedinbot|whatsapp|telegrambot|lighthouse|headless|curl|wget|python-requests|go-http-client|uptime/i;

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSortOption(rawSort) {
  const sortKey = typeof rawSort === "string" ? rawSort : "";
  return ALLOWED_SORTS[sortKey] || { createdAt: -1 };
}

function getPickWeight(pick) {
  const normalized = String(pick || "").trim().toUpperCase();
  if (normalized === "TOP PICK") return 3;
  if (normalized === "EDITOR'S PICK" || normalized === "EDITOR’S PICK") {
    return 2;
  }
  return 1;
}

function decorateAndSortBrokers(brokers) {
  return brokers
    .map((broker) => ({
      ...broker,
      id: String(broker._id),
      goSlug: broker.brokerSlug || String(broker._id),
    }))
    .sort((a, b) => getPickWeight(b.brokerPick) - getPickWeight(a.brokerPick));
}

function buildActiveQuery(extraConditions = [], rawSearch) {
  const clauses = [ACTIVE_BROKER_FILTER, ...extraConditions];
  const safeSearch = cleanOptionalText(rawSearch, 80, false);

  if (safeSearch) {
    const safePattern = new RegExp(escapeRegexLiteral(safeSearch), "i");
    clauses.push({ brokerName: { $regex: safePattern } });
  }

  return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

// ============================================================
// ALL BROKERS
// ============================================================

exports.brokerPageController = async (req, res, next) => {
  try {
    const query = buildActiveQuery([], req.query.q);
    const rawBrokers = await Broker.find(query)
      .sort(buildSortOption(req.query.sort))
      .lean();

    const brokers = decorateAndSortBrokers(rawBrokers);

    const noticeMessage =
      req.query.notice === "broker_not_found"
        ? "The requested broker link is no longer active. Please choose a broker below."
        : null;

    res.render("brokers", {
      editAddBroker: brokers,
      currentPage: "brokers",
      title: "Top Brokers",
      isLoggedIn: req.isLoggedIn,
      noticeMessage,
    });
  } catch (error) {
    next(error);
  }
};

// ============================================================
// REGULATED / TAGGED BROKERS
// ============================================================

exports.regulatedBrokerPageController = async (req, res, next) => {
  try {
    const rawTags = cleanOptionalText(req.params.j, 120, false);
    const requiredTags = rawTags
      .split("-")
      .map((tag) => tag.trim())
      .filter((tag) => /^[A-Za-z0-9]{1,32}$/.test(tag))
      .slice(0, 8);

    if (requiredTags.length === 0) {
      return res.status(400).render("error404", {
        currentPage: "pagenotfound",
        title: "Invalid Broker Filter",
        isLoggedIn: req.isLoggedIn,
      });
    }

    const tagPatterns = requiredTags.map(
      (tag) => new RegExp(`^${escapeRegexLiteral(tag)}$`, "i")
    );
    const query = buildActiveQuery(
      [{ brokerTags: { $in: tagPatterns } }],
      req.query.q
    );

    const rawBrokers = await Broker.find(query)
      .sort(buildSortOption(req.query.sort))
      .lean();

    const brokers = decorateAndSortBrokers(rawBrokers);

    const noticeMessage =
      req.query.notice === "broker_not_found"
        ? "The requested broker link is no longer active. Please choose a broker below."
        : null;

    res.render("brokers", {
      editAddBroker: brokers,
      currentPage: "regulatedBrokers",
      title: "Regulated Brokers " + requiredTags.join(", "),
      isLoggedIn: req.isLoggedIn,
      noticeMessage,
    });
  } catch (error) {
    next(error);
  }
};

// ============================================================
// TRACKED AFFILIATE REDIRECT (/go/:slug)
// ============================================================

exports.redirectBrokerController = async (req, res, next) => {
  res.set("Cache-Control", "no-store");

  try {
    const slugCheck = validateSlugStrict(req.params.slug);
    const idCheck = validateObjectIdStrict(req.params.slug);

    if (!slugCheck.valid && !idCheck.valid) {
      return res.redirect(302, "/brokers?notice=broker_not_found");
    }

    const rawSlug = slugCheck.valid ? slugCheck.value : idCheck.value.toLowerCase();
    const slugLookup = idCheck.valid
      ? { $or: [{ brokerSlug: rawSlug }, { _id: idCheck.value }] }
      : { brokerSlug: slugCheck.value };

    const broker = await Broker.findOne({
      $and: [ACTIVE_BROKER_FILTER, slugLookup],
    })
      .select("+referralUrl +subIdParam")
      .lean();

    if (!broker) {
      return res.redirect(302, "/brokers?notice=broker_not_found");
    }

    let destinationUrl = null;
    if (broker.referralUrl) {
      const urlCheck = validateHttpsUrlStrict(broker.referralUrl);
      if (urlCheck.valid) {
        destinationUrl = new URL(urlCheck.value);
      }
    }

    // Never silently loop back to /brokers when partner referralUrl is not yet configured
    if (!destinationUrl) {
      const brokerLabel = String(broker.brokerName || rawSlug).trim().slice(0, 80);
      const portalTarget = `/portal/accounts?notice=broker_referral_pending&broker=${encodeURIComponent(brokerLabel)}`;
      const isAuthed = Boolean(req.session?.isLoggedIn && req.session?.user?.id);

      if (isAuthed) {
        return res.redirect(302, portalTarget);
      }

      if (req.session) {
        req.session.returnTo = portalTarget;
        return req.session.save(() => res.redirect(302, "/login?notice=broker_account_setup"));
      }

      return res.redirect(302, "/login?notice=broker_account_setup");
    }

    const userAgent = String(req.get("user-agent") || "").slice(0, 500);
    const isBot = BOT_UA_PATTERN.test(userAgent);

    if (!isBot) {
      const clickId = crypto.randomUUID();
      const subIdCheck = validateSubIdParamStrict(broker.subIdParam);
      if (subIdCheck.valid) {
        destinationUrl.searchParams.set(subIdCheck.value, clickId);
      }

      const source = cleanOptionalText(req.query.src, 64, false) || "direct";
      const referrer = cleanOptionalText(req.get("referer"), 500, false);

      try {
        await Promise.all([
          BrokerClick.create({
            clickId,
            broker: broker._id,
            brokerSlug: broker.brokerSlug || String(broker._id),
            source,
            referrer,
            userAgent,
          }),
          Broker.updateOne({ _id: broker._id }, { $inc: { clickCount: 1 } }),
        ]);
      } catch (logErr) {
        console.error("Failed to record broker click:", logErr.message);
      }
    }

    return res.redirect(302, destinationUrl.toString());
  } catch (error) {
    return next(error);
  }
};
