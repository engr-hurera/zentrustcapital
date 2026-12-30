const EducationLesson = require("../models/EducationLesson");

const DEFAULT_LESSONS = [
  // 5 Roadmap items matching views/education.ejs
  {
    title: "Forex Basics",
    slug: "roadmap-forex-basics",
    sectionType: "roadmap",
    stepNumber: 1,
    iconEmoji: "📘",
    category: "Forex Basics",
    level: "Beginner",
    lessonCountLabel: "8 lessons · 2 hours",
    summary:
      "Understand currencies, pips, lots, and how the market works. Perfect for absolute beginners.",
    content: [
      "What is the Foreign Exchange Market?",
      "The forex market is the largest financial market in the world, operating 24 hours a day, 5 days a week. Currencies are always traded in pairs such as EUR/USD, GBP/USD, and USD/JPY.",
      "",
      "Core Concepts You Need to Know:",
      "• Base vs. Quote Currency: In EUR/USD, EUR is the base currency and USD is the quote currency. If EUR/USD is 1.0850, 1 Euro equals 1.0850 US Dollars.",
      "• Pips: A pip (percentage in point) is usually the fourth decimal place (0.0001) for most pairs, or the second decimal place (0.01) for JPY pairs.",
      "• Lots: Standard lot = 100,000 units, Mini lot = 10,000 units, Micro lot = 1,000 units.",
      "• Spread: The difference between the Ask (buy) and Bid (sell) price. Tighter spreads reduce trading costs.",
      "",
      "Next Step:",
      "Before placing live orders, practice reading bid/ask quotes and calculating pip values on a demo account until position sizing feels effortless.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 1,
  },
  {
    title: "Technical Analysis",
    slug: "roadmap-technical-analysis",
    sectionType: "roadmap",
    stepNumber: 2,
    iconEmoji: "📊",
    category: "Technical Analysis",
    level: "Intermediate",
    lessonCountLabel: "12 lessons · 4 hours",
    summary:
      "Master charts, candlestick patterns, support/resistance, and key indicators like RSI and MACD.",
    content: [
      "Reading Price Action Clearly",
      "Technical analysis studies historical price movements to identify high-probability setups, key structural zones, and momentum shifts.",
      "",
      "Key Pillars of Chart Analysis:",
      "• Market Structure: Identify higher highs/higher lows (uptrend) and lower highs/lower lows (downtrend).",
      "• Support & Resistance: Mark horizontal zones where price repeatedly reacted, plus dynamic trendlines.",
      "• Candlestick Signals: Focus on rejection wicks, engulfing candles, and inside bars at major levels rather than in mid-range.",
      "• Indicators as Confirmation: Use RSI for momentum divergence and MACD/moving averages to confirm trend direction.",
      "",
      "Practical Tip:",
      "Start from higher timeframes (Daily/H4) to map structure, then refine entries on H1 or M15.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 2,
  },
  {
    title: "Risk Management",
    slug: "roadmap-risk-management",
    sectionType: "roadmap",
    stepNumber: 3,
    iconEmoji: "🛡️",
    category: "Risk Management",
    level: "Intermediate",
    lessonCountLabel: "6 lessons · 1.5 hours",
    summary:
      "The most important skill in trading. Learn position sizing, stop losses, and protecting your capital.",
    content: [
      "Capital Preservation Comes First",
      "Even the strongest trading strategy experiences losing streaks. Disciplined risk management ensures you stay in the market long enough for your edge to play out.",
      "",
      "Non-Negotiable Rules:",
      "• Risk 0.5% to 2% Per Trade: Never risk a large percentage of equity on a single setup.",
      "• Always Use a Hard Stop Loss: Define invalidation before clicking Buy or Sell.",
      "• Position Sizing Formula: Lot Size = (Account Balance × Risk %) ÷ (Stop Loss Pips × Pip Value).",
      "• Aim for Asymmetric Reward: A 1:2 or 1:3 risk-to-reward ratio lets you remain profitable even below a 50% win rate.",
      "",
      "Daily Loss Limit:",
      "Stop trading for the day if you hit a pre-defined drawdown cap (for example, 3% to 4%).",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 3,
  },
  {
    title: "Trading Psychology",
    slug: "roadmap-trading-psychology",
    sectionType: "roadmap",
    stepNumber: 4,
    iconEmoji: "🧠",
    category: "Trading Psychology",
    level: "Advanced",
    lessonCountLabel: "8 lessons · 2.5 hours",
    summary:
      "Control emotions, build discipline, and develop the mindset of consistently profitable traders.",
    content: [
      "Mastering the Mental Game",
      "Most traders fail not because of a lack of chart knowledge, but because emotional decisions sabotage their execution plan.",
      "",
      "Common Psychological Traps:",
      "• FOMO (Fear of Missing Out): Chasing extended candles leads to poor entries and wide stops.",
      "• Revenge Trading: Doubling lot size after a loss to win money back quickly accelerates drawdowns.",
      "• Premature Exits: Closing winners early while letting losers run destroys expectancy.",
      "",
      "Building Consistency:",
      "Keep a structured trading journal logging setup rationale, emotional state, entry/exit screenshots, and rule adherence for every trade.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 4,
  },
  {
    title: "Advanced Strategies",
    slug: "roadmap-advanced-strategies",
    sectionType: "roadmap",
    stepNumber: 5,
    iconEmoji: "⚡",
    category: "Advanced Strategies",
    level: "Advanced",
    lessonCountLabel: "14 lessons · 5 hours",
    summary:
      "Scalping, swing trading, and institutional order flow — the strategies used by pro traders.",
    content: [
      "Developing a Professional Edge",
      "Advanced traders align macro context, liquidity zones, and session volatility to execute repeatable setups.",
      "",
      "Core Playbooks:",
      "• Session Liquidity Sweeps: Watch how London and New York opens sweep Asian session highs/lows before reversing.",
      "• Multi-Timeframe Swing Trading: Combine weekly trend bias with H4 supply/demand pullbacks for wider R-multiples.",
      "• News & Macro Alignment: Track central bank interest rate expectations, CPI, and NFP releases to avoid unexpected slippage.",
      "",
      "Reminder:",
      "Backtest any advanced strategy over at least 100 sample trades before deploying real capital.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 5,
  },

  // 6 Courses matching views/education.ejs
  {
    title: "Forex Basics — Complete Introduction",
    slug: "forex-basics-complete-introduction",
    sectionType: "course",
    stepNumber: 1,
    iconEmoji: "📈",
    category: "Forex Basics",
    level: "Beginner",
    lessonCountLabel: "8 Lessons",
    summary:
      "Everything you need to start: what forex is, how brokers work, and your first trade.",
    content: [
      "Course Overview",
      "Welcome to our complete beginner guide to foreign exchange trading. By the end of this module, you will understand how currency pairs move, how brokers execute orders, and how to place a well-structured trade on MT5.",
      "",
      "Module Outline:",
      "1. Understanding major, minor, and exotic currency pairs.",
      "2. Trading sessions: Sydney, Tokyo, London, and New York overlap.",
      "3. How ECN vs. Standard broker pricing works (spreads, swaps, commissions).",
      "4. Market orders, Buy/Sell Limits, and Buy/Sell Stops explained.",
      "5. Margin, leverage, and avoiding margin calls.",
      "6. Walking through your first demo trade step by step.",
      "",
      "Key Takeaway:",
      "Focus on one or two liquid pairs like EUR/USD or GBP/USD while building foundational habits.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 1,
  },
  {
    title: "Technical Analysis Masterclass",
    slug: "technical-analysis-masterclass",
    sectionType: "course",
    stepNumber: 2,
    iconEmoji: "🕯️",
    category: "Technical Analysis",
    level: "Intermediate",
    lessonCountLabel: "12 Lessons",
    summary:
      "Charts, patterns, RSI, MACD, Fibonacci, and professional charting techniques.",
    content: [
      "Course Overview",
      "Learn how to build clean, objective trading charts without indicator clutter.",
      "",
      "Module Outline:",
      "1. Trend identification and break-of-structure confirmation.",
      "2. Drawing high-timeframe support, resistance, and supply/demand zones.",
      "3. High-probability candlestick patterns in context.",
      "4. Using Fibonacci retracements (0.5, 0.618, 0.786) for pullback timing.",
      "5. RSI divergence and MACD momentum shifts.",
      "6. Putting together a complete pre-session chart checklist.",
      "",
      "Action Item:",
      "Mark key Daily and H4 levels on three pairs before each London session and observe how price behaves around them.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 2,
  },
  {
    title: "Risk Management Fundamentals",
    slug: "risk-management-fundamentals",
    sectionType: "course",
    stepNumber: 3,
    iconEmoji: "🛡️",
    category: "Risk Management",
    level: "Intermediate",
    lessonCountLabel: "6 Lessons",
    summary:
      "Position sizing, risk/reward ratios, drawdown control, and capital preservation.",
    content: [
      "Course Overview",
      "Professional traders manage downside first and let upside take care of itself. This course gives you a concrete framework to protect every dollar of your account.",
      "",
      "Module Outline:",
      "1. Fixed fractional risk vs. fixed lot sizing.",
      "2. Calculating exact lot sizes on forex, gold (XAUUSD), and indices.",
      "3. Understanding correlation risk when holding multiple USD pairs.",
      "4. Partial profit taking, trailing stops, and break-even rules.",
      "5. Recovering safely from drawdowns without over-leveraging.",
      "",
      "Golden Rule:",
      "A 50% drawdown requires a 100% gain just to get back to break-even. Keep losses small and consistent.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 3,
  },
  {
    title: "Trading Psychology & Discipline",
    slug: "trading-psychology-and-discipline",
    sectionType: "course",
    stepNumber: 4,
    iconEmoji: "🧠",
    category: "Trading Psychology",
    level: "Advanced",
    lessonCountLabel: "8 Lessons",
    summary:
      "Fear, greed, revenge trading — master your mind to master the markets.",
    content: [
      "Course Overview",
      "Consistent execution requires treating trading as a probabilistic business rather than a source of excitement.",
      "",
      "Module Outline:",
      "1. Accepting uncertainty and thinking in series of 20+ trades.",
      "2. Eliminating revenge trading and overtrading after losing days.",
      "3. Managing euphoria and risk drift after big winning streaks.",
      "4. Creating a repeatable pre-market routine and post-trade review.",
      "5. How to evaluate yourself on process score instead of daily P&L.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 4,
  },
  {
    title: "Scalping Strategies",
    slug: "scalping-strategies",
    sectionType: "course",
    stepNumber: 5,
    iconEmoji: "⚡",
    category: "Strategies",
    level: "Advanced",
    lessonCountLabel: "10 Lessons",
    summary:
      "Fast in, fast out. Learn the most popular high-frequency trading strategies.",
    content: [
      "Course Overview",
      "Scalping demands low spreads, fast execution, strict stop losses, and sharp focus during high-liquidity market hours.",
      "",
      "Module Outline:",
      "1. Choosing optimal pairs and spreads for M1–M15 execution.",
      "2. London and New York open momentum breakouts.",
      "3. Pullback scalping with exponential moving averages.",
      "4. Hard time-limits and max trades per session rules.",
      "5. Avoiding wide-spread rollover hours and sudden news spikes.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 5,
  },
  {
    title: "Live Trading Webinars Archive",
    slug: "live-trading-webinars-archive",
    sectionType: "course",
    stepNumber: 6,
    iconEmoji: "🎥",
    category: "Webinars",
    level: "All Levels",
    lessonCountLabel: "Video Series",
    summary:
      "Watch our expert traders analyze live markets and share trade setups.",
    content: [
      "Weekly Market Breakdowns & Q&A",
      "Our analysts break down major FX pairs, Gold (XAUUSD), and global macro themes each week.",
      "",
      "What Each Session Covers:",
      "• Higher-timeframe bias and key levels for the week ahead.",
      "• Live trade management and stop-loss placement walkthroughs.",
      "• Reviewing previous week setups — wins, losses, and lessons learned.",
      "• Audience Q&A on broker spreads, MT5 tools, and risk planning.",
      "",
      "Tip:",
      "Admins can attach a verified HTTPS webinar recording link directly from the Education Manager inside the Admin Portal.",
    ].join("\n"),
    videoUrl: "",
    isPublished: true,
    sortOrder: 6,
  },
];

let seedPromise = null;

/**
 * Seeds the 5 roadmap items + 6 courses ONLY when EducationLesson collection is completely empty.
 */
async function seedDefaultLessonsIfEmpty() {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      const existingCount = await EducationLesson.countDocuments();
      if (existingCount > 0) return false;

      await EducationLesson.insertMany(DEFAULT_LESSONS, { ordered: false });
      return true;
    } catch (err) {
      // Ignore duplicate key race if two requests hit cold DB at the exact same moment
      if (err && err.code === 11000) return false;
      console.error("Education seed warning:", err.message);
      return false;
    } finally {
      seedPromise = null;
    }
  })();

  return seedPromise;
}

module.exports = {
  DEFAULT_LESSONS,
  seedDefaultLessonsIfEmpty,
};
