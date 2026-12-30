/* ────── CURSOR (Desktop / hover devices only) */
const cursor = document.getElementById("cursor");
const ring = document.getElementById("cursor-ring");

if (cursor && ring && window.matchMedia("(hover: hover)").matches) {
  let mx = 0;
  let my = 0;
  let rx = 0;
  let ry = 0;

  document.addEventListener("mousemove", (e) => {
    mx = e.clientX;
    my = e.clientY;
    cursor.style.left = mx + "px";
    cursor.style.top = my + "px";
  });

  function animateRing() {
    rx += (mx - rx) * 0.15;
    ry += (my - ry) * 0.15;
    ring.style.left = rx + "px";
    ring.style.top = ry + "px";
    requestAnimationFrame(animateRing);
  }
  requestAnimationFrame(animateRing);

  document
    .querySelectorAll(
      "a,button,.bk-card,.art-card,.why-card,.edu-card,.tool-card,.test-card"
    )
    .forEach((el) => {
      el.addEventListener("mouseenter", () => {
        ring.style.transform = "translate(-50%,-50%) scale(1.6)";
        ring.style.borderColor = "var(--cursor-hover-solid)";
      });
      el.addEventListener("mouseleave", () => {
        ring.style.transform = "translate(-50%,-50%) scale(1)";
        ring.style.borderColor = "var(--border-medium)";
      });
    });
}

/* ────── DRAGGABLE WHATSAPP BUTTON */
const whatsAppBtn = document.querySelector(".whatsApp");
const enterTagBtn = document.querySelector(".enterTagBtn");

if (whatsAppBtn && enterTagBtn) {
  function handleMove(e) {
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const offsetX = clientX - whatsAppBtn.clientWidth / 1.5;
    const offsetY = clientY - whatsAppBtn.clientHeight / 1.5;

    const maxX = window.innerWidth - whatsAppBtn.clientWidth;
    const maxY = window.innerHeight - whatsAppBtn.clientHeight;

    const finalX = Math.min(Math.max(0, offsetX), maxX);
    const finalY = Math.min(Math.max(0, offsetY), maxY);

    whatsAppBtn.style.top = finalY + "px";
    whatsAppBtn.style.left = finalX + "px";
    enterTagBtn.style.pointerEvents = "none";

    if (e.type === "touchmove") {
      e.preventDefault();
    }
  }

  function stopDrag() {
    window.removeEventListener("mousemove", handleMove);
    window.removeEventListener("touchmove", handleMove);
    window.removeEventListener("mouseup", stopDrag);
    window.removeEventListener("touchend", stopDrag);
    enterTagBtn.style.pointerEvents = "auto";
  }

  function startDrag() {
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("touchmove", handleMove, { passive: false });
    window.addEventListener("mouseup", stopDrag);
    window.addEventListener("touchend", stopDrag);
  }

  whatsAppBtn.addEventListener("mousedown", startDrag);
  whatsAppBtn.addEventListener("touchstart", startDrag, { passive: false });
}

/* ────── PRELOADER */
window.addEventListener("load", () => {
  const preloader = document.getElementById("preloader");
  if (preloader) {
    preloader.classList.add("gone");
  }
});

/* ────── HEADER SCROLL & BACK TO TOP */
const hdr = document.getElementById("hdr");
const bttBtn = document.getElementById("btt");

if (bttBtn) {
  bttBtn.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

window.addEventListener("scroll", () => {
  if (hdr) {
    hdr.classList.toggle("solid", window.scrollY > 50);
  }

  const heightAdd = document.querySelectorAll("header,.ticker-wrap,.hero");
  let totHeight = 0;
  heightAdd.forEach((el) => {
    totHeight += el.clientHeight;
  });
  const triggerY = Math.max(300, totHeight / 2);

  if (window.scrollY > triggerY) {
    if (whatsAppBtn) whatsAppBtn.classList.add("moveLeft");
    if (bttBtn) bttBtn.classList.add("show");
  } else {
    if (whatsAppBtn) {
      whatsAppBtn.classList.remove("moveLeft");
      whatsAppBtn.style.left = "";
      whatsAppBtn.style.top = "";
    }
    if (bttBtn) bttBtn.classList.remove("show");
  }

  revealAll();
  animCounters();
  animPerfBars();
});

/* ────── MOBILE MENU */
const mobNav = document.getElementById("mobNav");

document.querySelectorAll(".hbg").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (mobNav) mobNav.classList.toggle("open");
  });
});

document.querySelectorAll(".mob-link").forEach((link) => {
  link.addEventListener("click", () => {
    if (mobNav) mobNav.classList.remove("open");
  });
});

/* ────── TICKER */
const ti = document.getElementById("tickerInner");
if (ti) {
  const ticks = [
    { p: "EUR/USD", v: "1.08472", c: "+0.38%", u: true },
    { p: "GBP/USD", v: "1.26814", c: "+0.22%", u: true },
    { p: "USD/JPY", v: "149.853", c: "-0.15%", u: false },
    { p: "AUD/USD", v: "0.64718", c: "+0.11%", u: true },
    { p: "USD/CAD", v: "1.35241", c: "-0.08%", u: false },
    { p: "NZD/USD", v: "0.59836", c: "+0.05%", u: true },
    { p: "USD/CHF", v: "0.89742", c: "-0.12%", u: false },
    { p: "EUR/GBP", v: "0.85534", c: "+0.09%", u: true },
    { p: "XAU/USD", v: "2341.50", c: "+0.62%", u: true },
    { p: "BTC/USD", v: "67,432", c: "+2.14%", u: true },
    { p: "US30", v: "39,842", c: "-0.34%", u: false },
    { p: "NASDAQ", v: "17,924", c: "+0.71%", u: true },
  ];

  ti.innerHTML = [...ticks, ...ticks]
    .map(
      (t) => `
    <div class="ticker-item">
      <span class="tp">${t.p}</span>
      <span class="tv">${t.v}</span>
      <span class="tc ${t.u ? "u" : "d"}">${t.c}</span>
      <div class="t-div"></div>
    </div>`
    )
    .join("");
}

/* ────── HERO PRICE FLICKER */
const heroPriceEl = document.getElementById("heroPrice");
if (heroPriceEl) {
  setInterval(() => {
    const base = 1.084;
    const v = (base + Math.random() * 0.002).toFixed(5);
    heroPriceEl.textContent = v;
    heroPriceEl.style.color = "var(--teal2)";
    setTimeout(() => {
      heroPriceEl.style.color = "";
    }, 400);
  }, 2200);
}

/* ────── MARKET */
const mktRows = document.getElementById("mktRows");
if (mktRows) {
  const mktData = [
    { p: "EUR/USD", f: "🇪🇺🇺🇸", bid: "1.08468", ask: "1.08475", c: "+0.38", u: true, spd: "0.7" },
    { p: "GBP/USD", f: "🇬🇧🇺🇸", bid: "1.26809", ask: "1.26820", c: "+0.22", u: true, spd: "1.1" },
    { p: "USD/JPY", f: "🇺🇸🇯🇵", bid: "149.848", ask: "149.859", c: "-0.15", u: false, spd: "0.9" },
    { p: "AUD/USD", f: "🇦🇺🇺🇸", bid: "0.64712", ask: "0.64724", c: "+0.11", u: true, spd: "1.2" },
    { p: "USD/CAD", f: "🇺🇸🇨🇦", bid: "1.35236", ask: "1.35248", c: "-0.08", u: false, spd: "1.4" },
    { p: "EUR/GBP", f: "🇪🇺🇬🇧", bid: "0.85528", ask: "0.85540", c: "+0.09", u: true, spd: "1.2" },
    { p: "XAU/USD", f: "🥇💵", bid: "2340.80", ask: "2342.20", c: "+0.62", u: true, spd: "1.4" },
    { p: "US30", f: "🇺🇸📊", bid: "39835", ask: "39848", c: "-0.34", u: false, spd: "2.0" },
  ];

  mktRows.innerHTML = mktData
    .map(
      (m) => `
    <div class="mkt-row">
      <div><div class="mkt-pair">${m.p}</div><div class="mkt-flag">${m.f}</div></div>
      <div class="mkt-price">${m.bid}</div>
      <div class="mkt-price">${m.ask}</div>
      <div class="mkt-change ${m.u ? "u" : "d"}">${m.u ? "▲" : "▼"} ${m.c}%</div>
      <div class="mkt-spread">${m.spd}</div>
    </div>`
    )
    .join("");

  setInterval(() => {
    document.querySelectorAll(".mkt-row").forEach((row) => {
      const c = row.querySelector(".mkt-change");
      if (c && Math.random() > 0.75) {
        const u = Math.random() > 0.5;
        c.className = `mkt-change ${u ? "u" : "d"}`;
        c.textContent = `${u ? "▲" : "▼"} ${(Math.random() * 0.5).toFixed(2)}%`;
      }
    });
  }, 2500);
}

const sentRows = document.getElementById("sentRows");
if (sentRows) {
  const sents = [
    { p: "EUR/USD", b: 68 },
    { p: "GBP/USD", b: 58 },
    { p: "USD/JPY", b: 38 },
    { p: "XAU/USD", b: 75 },
    { p: "BTC/USD", b: 81 },
  ];

  sentRows.innerHTML = sents
    .map(
      (s) => `
    <div class="sent-row">
      <span class="sent-pair">${s.p}</span>
      <div class="sent-track"><div class="sent-fill" style="width:${s.b}%"></div></div>
      <span class="sent-pct">${s.b}%</span>
    </div>`
    )
    .join("");
}

const sessRows = document.getElementById("sessRows");
if (sessRows) {
  const sess = [
    { n: "Sydney", t: "22:00–07:00", live: false },
    { n: "Tokyo", t: "00:00–09:00", live: true },
    { n: "London", t: "08:00–17:00", live: true },
    { n: "New York", t: "13:00–22:00", live: false },
  ];

  sessRows.innerHTML = sess
    .map(
      (s) => `
    <div class="sess-row">
      <span class="sess-name">${s.n}</span>
      <span class="sess-time">${s.t} UTC</span>
      <div class="sess-dot ${s.live ? "live" : "off"}"></div>
    </div>`
    )
    .join("");
}

/* ────── ARTICLES */
const artGrid = document.getElementById("artGrid");
if (artGrid) {
  const arts = [
    {
      cat: "Strategy",
      title: "5 Proven Forex Trading Strategies for 2025",
      exc: "Master the techniques professional traders use to consistently profit in volatile markets.",
      date: "Mar 15, 2025",
      bg: "art-bg-1",
      ico: "📊",
      big: true,
    },
    {
      cat: "Analysis",
      title: "Understanding Technical Analysis",
      exc: "Read charts like a professional trader.",
      date: "Mar 12, 2025",
      bg: "art-bg-2",
      ico: "📈",
      big: false,
    },
    {
      cat: "Risk",
      title: "Risk Management Every Trader Must Know",
      exc: "Protect your capital with these rules.",
      date: "Mar 10, 2025",
      bg: "art-bg-3",
      ico: "🛡️",
      big: false,
    },
    {
      cat: "Psychology",
      title: "Mastering Trading Psychology",
      exc: "Overcome fear and greed in trading.",
      date: "Mar 8, 2025",
      bg: "art-bg-4",
      ico: "🧠",
      big: false,
    },
  ];

  artGrid.innerHTML = arts
    .map(
      (a, i) => `
    <div class="art-card ${a.big ? "big" : ""} sr" style="transition-delay:${i * 0.1}s">
      <div class="art-thumb ${a.bg}" style="font-size:${a.big ? "5rem" : "3rem"}">${a.ico}</div>
      <div class="art-body">
        <span class="art-cat">${a.cat}</span>
        <div class="art-title">${a.title}</div>
        ${a.big ? `<div class="art-excerpt">${a.exc}</div>` : ""}
        <div class="art-foot">
          <span class="art-date">📅 ${a.date}</span>
          <a href="/articles" class="art-more">Read More →</a>
        </div>
      </div>
    </div>`
    )
    .join("");
}

/* ────── EDUCATION */
const eduGrid = document.getElementById("eduGrid");
if (eduGrid) {
  const courses = [
    {
      n: "01",
      ico: "📚",
      t: "Forex Fundamentals",
      d: "Learn the basics of foreign exchange, how currency pairs work, and how to place your first trade safely.",
      lv: "b",
      lvt: "Beginner",
      dl: 0.1,
    },
    {
      n: "02",
      ico: "📉",
      t: "Technical Analysis",
      d: "Candlestick patterns, support & resistance, moving averages, RSI, MACD and advanced chart patterns.",
      lv: "i",
      lvt: "Intermediate",
      dl: 0.2,
    },
    {
      n: "03",
      ico: "💹",
      t: "Fundamental Analysis",
      d: "Economic indicators, central bank policies, and how global news events move the currency markets.",
      lv: "i",
      lvt: "Intermediate",
      dl: 0.15,
    },
    {
      n: "04",
      ico: "⚖️",
      t: "Risk & Money Management",
      d: "Position sizing, stop losses, risk/reward ratios, and portfolio diversification principles.",
      lv: "b",
      lvt: "Beginner",
      dl: 0.1,
    },
    {
      n: "05",
      ico: "🤖",
      t: "Algorithmic Trading & EAs",
      d: "Build automated trading systems using MetaTrader Expert Advisors and Python-based trading bots.",
      lv: "a",
      lvt: "Advanced",
      dl: 0.25,
    },
    {
      n: "06",
      ico: "🧠",
      t: "Trading Psychology",
      d: "Overcome fear, greed, and emotional trading. Develop the mental discipline for long-term profitability.",
      lv: "i",
      lvt: "Intermediate",
      dl: 0.3,
    },
  ];

  eduGrid.innerHTML = courses
    .map(
      (c) => `
    <div class="edu-card sr" data-num="${c.n}" style="transition-delay:${c.dl}s">
      <div class="edu-ico">${c.ico}</div>
      <h3>${c.t}</h3>
      <p>${c.d}</p>
      <span class="edu-badge ${c.lv}">${c.lvt}</span>
    </div>`
    )
    .join("");
}

/* ────── TOOLS */
const toolsGrid = document.getElementById("toolsGrid");
if (toolsGrid) {
  const tools = [
    { ico: "🧮", n: "Pip Calculator", d: "Calculate exact pip value for any pair and lot size instantly." },
    { ico: "📊", n: "Position Size Calc", d: "Ideal position size based on account balance and risk %." },
    { ico: "💱", n: "Currency Converter", d: "Convert between 170+ currencies with real-time rates." },
    { ico: "📅", n: "Economic Calendar", d: "Stay ahead of market-moving events and central bank decisions." },
    { ico: "📈", n: "Live Charts", d: "Advanced TradingView charts with 100+ indicators built in." },
    { ico: "🎯", n: "Profit Calculator", d: "Calculate potential profit & loss before entering any trade." },
    { ico: "📰", n: "Market News", d: "Real-time Forex news from trusted global sources." },
    { ico: "⚡", n: "Spread Comparison", d: "Compare live spreads across all partner brokers instantly." },
  ];

  toolsGrid.innerHTML = tools
    .map(
      (t, i) => `
    <div class="tool-card sr" style="transition-delay:${i * 0.05}s">
      <div class="tool-ico">${t.ico}</div>
      <h4>${t.n}</h4>
      <p>${t.d}</p>
    </div>`
    )
    .join("");
}

/* ────── PLATFORMS */
const platGrid = document.getElementById("platGrid");
if (platGrid) {
  const plats = [
    {
      ico: "🖥️",
      n: "MetaTrader 4/5",
      d: "The world's most popular platform, packed with professional tools and expert advisors.",
      feats: [
        "Advanced charting — 100+ indicators",
        "Expert Advisor (EA) support",
        "One-click trading",
        "Strategy backtester",
      ],
      hl: false,
    },
    {
      ico: "📱",
      n: "ZEN Mobile App",
      d: "Trade on the go with our award-winning app. Available for iOS and Android.",
      feats: [
        "Push notifications & alerts",
        "Biometric login security",
        "Full charting suite",
        "Instant deposits & withdrawals",
      ],
      hl: true,
      badge: "POPULAR",
    },
    {
      ico: "🌐",
      n: "WebTrader",
      d: "Trade directly from your browser with no downloads. Powerful and instant.",
      feats: [
        "Zero installation needed",
        "Cross-browser compatible",
        "Cloud-synced settings",
        "Advanced order types",
      ],
      hl: false,
    },
  ];

  platGrid.innerHTML = plats
    .map(
      (p, i) => `
    <div class="plat-card ${p.hl ? "hl" : ""} sr" style="transition-delay:${i * 0.15}s">
      ${p.badge ? `<div class="plat-badge">${p.badge}</div>` : ""}
      <div class="plat-ico">${p.ico}</div>
      <h3>${p.n}</h3>
      <p>${p.d}</p>
      <ul class="plat-feats">${p.feats.map((f) => `<li>${f}</li>`).join("")}</ul>
      <button type="button" class="btn-plat">Download / Launch →</button>
    </div>`
    )
    .join("");
}

/* ────── PERF BARS */
const perfContainer = document.getElementById("perfContainer");
if (perfContainer) {
  const perfData = [
    { p: "EUR/USD", pct: 78 },
    { p: "GBP/JPY", pct: 65 },
    { p: "XAU/USD", pct: 83 },
    { p: "USD/CAD", pct: 56 },
    { p: "BTC/USD", pct: 91 },
  ];

  perfContainer.innerHTML = perfData
    .map(
      (p) => `
    <div class="perf-row">
      <span class="perf-p">${p.p}</span>
      <div class="perf-bar-bg"><div class="perf-bar-fill" style="width:0" data-w="${p.pct}%"></div></div>
      <span class="perf-pct">${p.pct}%</span>
    </div>`
    )
    .join("");
}

function animPerfBars() {
  document.querySelectorAll(".perf-bar-fill[data-w]").forEach((b) => {
    if (!b.animated) {
      const r = b.getBoundingClientRect();
      if (r.top < window.innerHeight) {
        b.animated = true;
        b.style.width = b.dataset.w;
      }
    }
  });
}

/* ────── TESTIMONIALS */
const testGrid = document.getElementById("testGrid");
if (testGrid) {
  const tests = [
    {
      stars: "★★★★★",
      q: "ZEN TRUST CAPITAL completely changed how I trade. Found my perfect broker in minutes and have been making consistent profits since. Highly recommend.",
      n: "Ahmed Raza",
      l: "Lahore, Pakistan",
      i: "AR",
    },
    {
      stars: "★★★★★",
      q: "The education section is incredible. As a total beginner I learned everything from scratch. The risk management course alone saved my account multiple times.",
      n: "Fatima Khan",
      l: "Karachi, Pakistan",
      i: "FK",
    },
    {
      stars: "★★★★★",
      q: "Best IB program I've seen. Great commissions, fast payouts, and a very helpful affiliate team. Earning steady passive income every single month.",
      n: "Muhammad Ali",
      l: "Islamabad, Pakistan",
      i: "MA",
    },
    {
      stars: "★★★★☆",
      q: "Their market analysis and trading signals are consistently accurate. I follow the EUR/USD analysis every morning before opening positions.",
      n: "Sara Malik",
      l: "Faisalabad, Pakistan",
      i: "SM",
    },
    {
      stars: "★★★★★",
      q: "24/7 support is fantastic — any issue resolved within minutes. The broker comparison tool helped me switch to a much better broker with lower spreads.",
      n: "Usman Tariq",
      l: "Multan, Pakistan",
      i: "UT",
    },
    {
      stars: "★★★★★",
      q: "Been trading 3 years and ZEN TRUST CAPITAL is my daily resource. The market insights have genuinely improved my trading decisions and profitability.",
      n: "Zainab Hussain",
      l: "Rawalpindi, Pakistan",
      i: "ZH",
    },
  ];

  testGrid.innerHTML = tests
    .map(
      (t, i) => `
    <div class="test-card sr" style="transition-delay:${i * 0.1}s">
      <div class="test-stars">${t.stars}</div>
      <div class="test-q">${t.q}</div>
      <div class="test-auth">
        <div class="test-av">${t.i}</div>
        <div><div class="test-name">${t.n}</div><div class="test-loc">📍 ${t.l}</div></div>
      </div>
    </div>`
    )
    .join("");
}

/* ────── FAQ (CSP-safe event delegation, no inline onclick) */
const faqGrid = document.getElementById("faqGrid");
if (faqGrid) {
  const faqs = [
    {
      q: "What is Forex trading and how does it work?",
      a: "Forex (Foreign Exchange) trading involves buying one currency while simultaneously selling another. Currencies trade in pairs (e.g., EUR/USD). The market operates 24/5 and is the world's largest financial market with over $7 trillion in daily volume.",
    },
    {
      q: "How do I choose the right Forex broker?",
      a: "Consider regulation (FCA, CySEC, ASIC), spreads, leverage, minimum deposit, trading platforms, and customer support quality. Our broker reviews cover all these aspects thoroughly with independent testing.",
    },
    {
      q: "What is leverage and how much should I use?",
      a: "Leverage lets you control larger positions with a smaller deposit. While 1:500+ can amplify profits, it also amplifies losses significantly. Beginners should start at 1:10 to 1:50 until developing a consistently profitable strategy.",
    },
    {
      q: "Is Forex trading halal (permissible in Islam)?",
      a: "Many brokers offer swap-free (Islamic) accounts for Muslim traders. These accounts don't charge overnight interest (swap fees), making them compliant with Islamic finance principles. We highlight Islamic account availability in all our reviews.",
    },
    {
      q: "How much money do I need to start trading?",
      a: "Some brokers allow you to start with as little as $1. However, we recommend starting with $100–$500 for meaningful position sizes and proper risk management. Always practice on a demo account first before risking real money.",
    },
    {
      q: "What are the best currency pairs for beginners?",
      a: "Major pairs like EUR/USD, GBP/USD, and USD/JPY are ideal for beginners due to high liquidity, tight spreads, and abundant educational content. Avoid exotic pairs initially as they have higher spreads and unpredictable volatility.",
    },
    {
      q: "How does the ZEN TRUST CAPITAL IB program work?",
      a: "Register as an IB partner, receive your unique referral link, and earn commissions for every lot traded by clients you refer. Commissions range from $5 to $15 per lot depending on your tier level. Payouts are processed instantly.",
    },
    {
      q: "Are my funds safe with your partner brokers?",
      a: "All brokers on our platform are regulated by top-tier authorities (FCA, CySEC, ASIC). Regulated brokers are required to keep client funds in segregated bank accounts, protecting them from company insolvency.",
    },
  ];

  faqGrid.innerHTML = faqs
    .map(
      (f) => `
    <div class="faq-item">
      <div class="faq-q"><span>${f.q}</span><div class="faq-tog">+</div></div>
      <div class="faq-a">${f.a}</div>
    </div>`
    )
    .join("");

  faqGrid.addEventListener("click", (e) => {
    const item = e.target.closest(".faq-item");
    if (!item) return;

    const isOpen = item.classList.contains("open");
    faqGrid.querySelectorAll(".faq-item.open").forEach((openEl) => {
      openEl.classList.remove("open");
      const ans = openEl.querySelector(".faq-a");
      if (ans) ans.classList.remove("open");
    });

    if (!isOpen) {
      item.classList.add("open");
      const ans = item.querySelector(".faq-a");
      if (ans) ans.classList.add("open");
    }
  });
}

/* ────── SCROLL REVEAL */
function revealAll() {
  document.querySelectorAll(".sr,.sr-l,.sr-r").forEach((el) => {
    if (el.getBoundingClientRect().top < window.innerHeight * 0.9) {
      el.classList.add("in");
    }
  });
}
revealAll();

/* ────── COUNTERS */
let countered = false;

function animCounters() {
  if (countered) return;
  const els = document.querySelectorAll("[data-target]");
  els.forEach((el) => {
    if (el.getBoundingClientRect().top < window.innerHeight) {
      countered = true;
      els.forEach((counter) => {
        const target = +counter.dataset.target;
        const suf = counter.dataset.suffix || "";
        let cur = 0;
        const step = target / 60;
        const t = setInterval(() => {
          cur = Math.min(cur + step, target);
          counter.textContent =
            (target >= 10000
              ? Math.round(cur).toLocaleString()
              : Math.round(cur)) + suf;
          if (cur >= target) clearInterval(t);
        }, 25);
      });
    }
  });
}

/* ────── SITE-WIDE FLOATING TOASTS & ZERO-REPLAY URL CLEANUP */
(function initPublicToasts() {
  const TOAST_STORE_KEY = "ztc_seen_toasts_v1";
  const TRANSIENT_QUERY_KEYS = [
    "error",
    "success",
    "submitted",
    "notice",
    "verified",
    "passwordReset",
    "created",
    "updated",
    "deleted",
    "approved",
    "rejected",
    "blocked",
    "saved",
    "toggled",
    "resetRequested",
    "resetCleared",
    "resetDone",
    "opened",
    "profile",
    "password",
    "email",
    "market",
    "readAll",
    "revoked",
    "emailWarning",
  ];

  function hashToastKey(variant, text) {
    const str = `${window.location.pathname}|${variant}|${text}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function readSeenToasts() {
    try {
      const raw = window.sessionStorage.getItem(TOAST_STORE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_e) {
      return {};
    }
  }

  function markToastSeen(key) {
    try {
      const seen = readSeenToasts();
      seen[key] = Date.now();
      const entries = Object.entries(seen);
      if (entries.length > 40) {
        entries.sort((a, b) => a[1] - b[1]);
        const trimmed = {};
        entries.slice(entries.length - 40).forEach(([k, v]) => {
          trimmed[k] = v;
        });
        window.sessionStorage.setItem(TOAST_STORE_KEY, JSON.stringify(trimmed));
      } else {
        window.sessionStorage.setItem(TOAST_STORE_KEY, JSON.stringify(seen));
      }
    } catch (_e) {
      // Ignore storage quota/privacy mode errors
    }
  }

  function getNavType() {
    try {
      const navEntries =
        window.performance && typeof window.performance.getEntriesByType === "function"
          ? window.performance.getEntriesByType("navigation")
          : [];
      if (navEntries && navEntries[0] && navEntries[0].type) {
        return navEntries[0].type;
      }
    } catch (_e) {
      // Ignore Navigation Timing API errors
    }
    return "navigate";
  }

  function stripTransientParams() {
    let hadTransient = false;
    try {
      const cleanParams = new URLSearchParams(window.location.search);
      const hadResetDone = cleanParams.has("resetDone");
      TRANSIENT_QUERY_KEYS.forEach((key) => {
        if (cleanParams.has(key)) {
          cleanParams.delete(key);
          hadTransient = true;
        }
      });
      if (hadResetDone) {
        if (cleanParams.has("type")) cleanParams.delete("type");
        if (cleanParams.has("login")) cleanParams.delete("login");
      }
      if (hadTransient && window.history && typeof window.history.replaceState === "function") {
        const qs = cleanParams.toString();
        const nextUrl =
          window.location.pathname + (qs ? `?${qs}` : "") + (window.location.hash || "");
        window.history.replaceState({}, document.title, nextUrl);
      }
    } catch (_e) {
      // Ignore history API errors
    }
    return hadTransient;
  }

  function dismissToast(el) {
    if (!el || el.classList.contains("is-dismissing")) return;
    el.classList.add("is-dismissing");
    setTimeout(() => {
      el.remove();
    }, 280);
  }

  function getToastStack() {
    let stack = document.getElementById("ztcToastStack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "ztcToastStack";
      stack.className = "ztc-toast-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }

  function showToast(messageText, variant) {
    const cleanText = String(messageText || "").trim();
    if (!cleanText) return;
    const stack = getToastStack();
    const toast = document.createElement("div");
    const safeVariant =
      variant === "error" || variant === "success" ? variant : "info";
    toast.className = `ztc-toast ztc-toast--${safeVariant}`;
    toast.setAttribute("role", safeVariant === "error" ? "alert" : "status");
    toast.textContent = cleanText;

    let timer = null;
    const startTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => dismissToast(toast), 4000);
    };
    const stopTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ztc-toast-close";
    closeBtn.setAttribute("aria-label", "Dismiss message");
    closeBtn.textContent = "\u00d7";
    closeBtn.addEventListener("click", () => {
      stopTimer();
      dismissToast(toast);
    });
    toast.appendChild(closeBtn);
    toast.addEventListener("mouseenter", stopTimer);
    toast.addEventListener("mouseleave", startTimer);

    stack.appendChild(toast);
    startTimer();
  }

  function detectVariant(el) {
    if (
      el.classList.contains("auth-banner--error") ||
      el.classList.contains("form-alert--error") ||
      el.classList.contains("portal-alert--error") ||
      el.classList.contains("error-message") ||
      (el.classList.contains("message") && !el.classList.contains("success-message"))
    ) {
      return "error";
    }
    if (
      el.classList.contains("auth-banner--success") ||
      el.classList.contains("form-alert--success") ||
      el.classList.contains("portal-alert--success") ||
      el.classList.contains("success-message")
    ) {
      return "success";
    }
    return "info";
  }

  function focusFirstInvalidField() {
    const firstInvalid = document.querySelector(".is-invalid");
    if (!firstInvalid) return;
    setTimeout(() => {
      try {
        firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
        if (typeof firstInvalid.focus === "function") {
          firstInvalid.focus({ preventScroll: true });
        }
      } catch (_e) {
        // Ignore fallback errors
      }
    }, 80);
  }

  function clearFieldErrorFor(el) {
    if (!el || !el.classList) return;
    if (el.classList.contains("is-invalid")) {
      el.classList.remove("is-invalid");
      el.removeAttribute("aria-invalid");
    }
    if (el.classList.contains("input-error")) {
      el.classList.remove("input-error");
    }
    const group =
      el.closest(".form-group, .field-group, .agreement-box, .checkbox-div") ||
      el.parentElement;
    if (!group) return;
    const errs = group.querySelectorAll(".field-error, .error-text");
    if (!errs.length) return;
    if (el.name) {
      let matched = false;
      errs.forEach((errEl) => {
        if (errEl.dataset && errEl.dataset.field === el.name) {
          errEl.remove();
          matched = true;
        }
      });
      if (!matched && errs.length === 1 && !(errs[0].dataset && errs[0].dataset.field)) {
        errs[0].remove();
      }
    } else if (errs.length === 1 && !(errs[0].dataset && errs[0].dataset.field)) {
      errs[0].remove();
    }
  }

  document.addEventListener("input", (e) => clearFieldErrorFor(e.target));
  document.addEventListener("change", (e) => clearFieldErrorFor(e.target));

  function processPageAlerts(fromBackForward) {
    // Portal pages are handled exclusively by portal-shell.js
    if (document.body && document.body.classList.contains("portal-body")) return;

    const hadTransientQuery = stripTransientParams();
    const navType = getNavType();
    const isReloadOrBack =
      fromBackForward || navType === "reload" || navType === "back_forward";
    const seen = readSeenToasts();
    const hasInlineErrors = Boolean(
      document.querySelector(".is-invalid, .field-error, .error-text")
    );

    const selectors = [
      ".auth-banner",
      ".form-alert",
      ".portal-alert--success",
      ".portal-alert--error",
      '.portal-alert--info[data-transient="1"]',
      ".message.error-message",
      ".message.success-message",
      ".message",
      "[data-transient-alert]",
    ].join(", ");

    const alertNodes = Array.from(document.querySelectorAll(selectors));
    const handled = new Set();

    alertNodes.forEach((el) => {
      if (handled.has(el) || el.hasAttribute("data-static")) return;
      handled.add(el);
      const msgText = (el.textContent || "").trim();
      const variant = detectVariant(el);
      if (variant === "error") {
        if (hasInlineErrors) {
          el.remove();
        }
        return;
      }
      el.remove();
      if (!msgText) return;

      const hash = hashToastKey(variant, msgText);
      if ((hadTransientQuery || isReloadOrBack) && seen[hash]) {
        return;
      }
      markToastSeen(hash);
      seen[hash] = Date.now();
      showToast(msgText, variant);
    });

    // Mirror initial server-rendered verify-email messages without deleting nodes verify-email.js toggles
    ["errorMessage", "successMessage"].forEach((id) => {
      const node = document.getElementById(id);
      if (!node || node.classList.contains("hidden")) return;
      const msgText = (node.textContent || "").trim();
      if (!msgText) return;
      const variant = id === "errorMessage" ? "error" : "success";
      if (variant === "error") {
        if (hasInlineErrors) {
          node.classList.add("hidden");
          node.textContent = "";
        }
        return;
      }
      const hash = hashToastKey(variant, msgText);
      if ((hadTransientQuery || isReloadOrBack) && seen[hash]) {
        node.classList.add("hidden");
        node.textContent = "";
        return;
      }
      node.classList.add("hidden");
      node.textContent = "";
      markToastSeen(hash);
      seen[hash] = Date.now();
      showToast(msgText, variant);
    });

    if (hasInlineErrors) {
      focusFirstInvalidField();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => processPageAlerts(false));
  } else {
    processPageAlerts(false);
  }

  window.addEventListener("pageshow", (event) => {
    if (document.body && document.body.classList.contains("portal-body")) return;
    if (event.persisted) {
      const stack = document.getElementById("ztcToastStack");
      if (stack) stack.remove();
      processPageAlerts(true);
    } else {
      stripTransientParams();
    }
  });

  // ------------------------------------------------------------
  // GLOBAL REAL-TIME INPUT MASKS (PUBLIC & AUTH FORMS)
  // ------------------------------------------------------------
  const INVISIBLE_UNICODE_RE = /[\u0000-\u001F\u007F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
  const NAME_FORBIDDEN_RE = /[0-9<>{}$;=]/g;

  function sanitizeDecimalValue(raw, maxDecimals) {
    let cleaned = String(raw || "").replace(/[^0-9.]/g, "");
    const firstDot = cleaned.indexOf(".");
    if (firstDot !== -1) {
      const intPart = cleaned.slice(0, firstDot);
      const fracPart = cleaned.slice(firstDot + 1).replace(/\./g, "").slice(0, maxDecimals);
      cleaned = `${intPart}.${fracPart}`;
    }
    return cleaned;
  }

  function sanitizePhoneValue(raw) {
    const cleaned = String(raw || "").replace(/[^0-9+\-\s()]/g, "");
    const hasLeadingPlus = cleaned.trimStart().startsWith("+");
    const body = cleaned.replace(/\+/g, "");
    return hasLeadingPlus ? `+${body.replace(/^\s+/, "")}` : body;
  }

  function applyPublicMask(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (document.body && document.body.classList.contains("portal-body")) return;
    const maxLen = el.maxLength > 0 ? el.maxLength : 0;
    const original = el.value;
    let next = original;

    if (el.classList.contains("js-decimal-input")) {
      const parsedMaxDec = parseInt(el.getAttribute("data-max-decimals") || "2", 10);
      const maxDecimals = Number.isFinite(parsedMaxDec) && parsedMaxDec >= 0 ? parsedMaxDec : 2;
      next = sanitizeDecimalValue(original, maxDecimals);
    } else if (el.classList.contains("js-digits-only")) {
      next = original.replace(/\D/g, "");
    } else if (el.classList.contains("js-phone-input")) {
      next = sanitizePhoneValue(original);
    } else if (el.classList.contains("js-name-input")) {
      next = original.replace(INVISIBLE_UNICODE_RE, "").replace(NAME_FORBIDDEN_RE, "");
    } else if (el.classList.contains("js-wallet-input")) {
      next = original.replace(INVISIBLE_UNICODE_RE, "").replace(/\s+/g, "");
    } else {
      return;
    }

    if (maxLen > 0 && next.length > maxLen) {
      next = next.slice(0, maxLen);
    }
    if (next !== original) {
      const prevEnd = typeof el.selectionEnd === "number" ? el.selectionEnd : next.length;
      const diff = original.length - next.length;
      el.value = next;
      try {
        const pos = Math.max(0, Math.min(next.length, prevEnd - diff));
        el.setSelectionRange(pos, pos);
      } catch (_e) {
        // Ignore selectionRange errors
      }
    }
  }

  document.addEventListener("beforeinput", (e) => {
    if (document.body && document.body.classList.contains("portal-body")) return;
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (e.inputType && !e.inputType.startsWith("insert")) return;
    const data = e.data;
    if (typeof data !== "string" || !data) return;

    if (el.classList.contains("js-decimal-input")) {
      if (/[^0-9.]/.test(data)) {
        e.preventDefault();
        return;
      }
      const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
      const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
      const candidate = el.value.slice(0, start) + data + el.value.slice(end);
      const parsedMaxDec = parseInt(el.getAttribute("data-max-decimals") || "2", 10);
      const maxDecimals = Number.isFinite(parsedMaxDec) && parsedMaxDec >= 0 ? parsedMaxDec : 2;
      const dotIdx = candidate.indexOf(".");
      if (dotIdx !== -1) {
        if (candidate.indexOf(".", dotIdx + 1) !== -1 || candidate.slice(dotIdx + 1).length > maxDecimals) {
          e.preventDefault();
        }
      }
    } else if (el.classList.contains("js-digits-only")) {
      if (/\D/.test(data)) e.preventDefault();
    } else if (el.classList.contains("js-phone-input")) {
      if (/[^0-9+\-\s()]/.test(data)) {
        e.preventDefault();
        return;
      }
      if (data.includes("+")) {
        const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
        const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
        const before = el.value.slice(0, start);
        const after = el.value.slice(end);
        if (before.trim().length > 0 || after.includes("+") || data.indexOf("+") !== data.lastIndexOf("+")) {
          e.preventDefault();
        }
      }
    } else if (el.classList.contains("js-name-input")) {
      if (/[0-9<>{}$;=]/.test(data) || INVISIBLE_UNICODE_RE.test(data)) {
        INVISIBLE_UNICODE_RE.lastIndex = 0;
        e.preventDefault();
      }
      INVISIBLE_UNICODE_RE.lastIndex = 0;
    } else if (el.classList.contains("js-wallet-input")) {
      if (/\s/.test(data) || INVISIBLE_UNICODE_RE.test(data)) {
        INVISIBLE_UNICODE_RE.lastIndex = 0;
        e.preventDefault();
      }
      INVISIBLE_UNICODE_RE.lastIndex = 0;
    }
  });

  document.addEventListener("input", (e) => applyPublicMask(e.target));
  document.addEventListener("paste", (e) => {
    if (document.body && document.body.classList.contains("portal-body")) return;
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    setTimeout(() => applyPublicMask(el), 0);
  });
})();