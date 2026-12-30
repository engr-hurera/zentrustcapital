const Signal = require("../models/Signal");

exports.signalsPageController = async (req, res, next) => {
  try {
    const isAuthed = Boolean(req.session?.isLoggedIn && req.session?.user?.id);
    if (isAuthed) {
      const isAdmin = req.session?.user?.role === "admin";
      return res.redirect(isAdmin ? "/admin/signals" : "/portal/signals");
    }

    const rawSignals = await Signal.find()
      .sort({ createdAt: -1 })
      .limit(40)
      .lean();

    const publicSignals = rawSignals.map((s) => ({
      _id: s._id,
      symbol: s.symbol,
      direction: s.direction,
      timeframe: s.timeframe,
      status: s.status,
      createdAt: s.createdAt,
    }));

    return res.render("signals", {
      currentPage: "signals",
      title: `Live Signals | ${res.locals.siteName || ""}`.replace(/\s+\|\s*$/, ""),
      signals: publicSignals,
      isLoggedIn: false,
    });
  } catch (err) {
    return next(err);
  }
};
