"use strict";

const THEME_STORAGE_KEY = "ztc-theme";

const DARK_THEME_VARS = {
  // Subpages
  "--pages-bg": "#080c12",
  "--pages-bg2": "#0e1420",
  "--pages-bg3": "#141c2e",
  "--pages-bg4": "#1a2338",
  "--pages-border": "rgba(255,255,255,0.07)",
  "--pages-text": "#f0f4ff",
  "--pages-text2": "#8a9bc0",
  "--pages-text3": "#5a6b8a",
  "--pages-card-bg": "rgba(20,28,46,0.8)",
  "--pages-nav-bg": "rgba(8,12,18,0.92)",
  "--pages-input-bg": "#0e1420",

  // Core & Home
  "--ink": "#0a0e0d",
  "--ink2": "#111918",
  "--ink3": "#182120",
  "--sage": "#2a4a45",
  "--sage2": "#3a6b63",
  "--teal": "#c8a84b",
  "--teal2": "#13e0b8",
  "--gold": "#c8a84b",
  "--gold2": "#e6c96a",
  "--text1": "#f5e0a0",
  "--text2": "#e6c96a",
  "--text3": "#13e0b8",
  "--cream": "#fff",
  "--mist": "#9eb5b1",
  "--mist2": "#6e8e8a",
  "--white": "#fafaf8",
  "--up": "#22c98e",
  "--dn": "#e85858",
  "--logo-text-clr": "#e6c96a",
  "--blue-to-yellow": "#e6c96a",
  "--lightBlue-to-yellow": "#e6c96a",
  "--blue-to-teal12": "#13e0b8",
  "--blue-to-teal1": "#1bb89a",
  "--darkBlue-to-sage2": "#3a6b63",
  "--darkBlue-to-teal12": "#13e0b8",
  "--sage2-to-teal2": "#13e0b8",
  "--white-to-ink3": "#182120",
  "--ink3-to-ink2": "rgba(42, 74, 69, .3)",
  "--mist-to-cream2": "#e8e2d5",

  // Surfaces
  "--surface-card": "rgba(17, 25, 24, .8)",
  "--surface-hover": "rgba(200, 168, 75, .08)",
  "--fb-item-hover": "rgba(255, 255, 255, .03)",
  "--surface-row-hover": "rgba(255, 255, 255, .04)",
  "--surface-tool-hover": "rgba(42, 74, 69, .2)",
  "--surface-plat-hl": "linear-gradient(145deg, var(--ink3), rgba(42, 74, 69, .25))",

  // Borders
  "--border-subtle": "rgba(200, 168, 75, .08)",
  "--border-medium": "rgba(200, 168, 75, 0.4)",
  "--border-strong": "rgba(200, 168, 75, .3)",
  "--border-gold-medium": "rgba(200, 168, 75, .35)",
  "--border-card": "rgba(200, 168, 75, .18)",
  "--border-header": "rgba(200, 168, 75, .1)",
  "--border-header-solid": "rgba(200, 168, 75, .1)",

  // Shadows & Buttons
  "--shadow-header": "rgba(200, 168, 75, .3)",
  "--cursor-hover-solid": "rgba(200, 168, 75, 0.6)",
  "--card-bg": "#182120",
  "--shadow-bk-hover": "0 18px 60px rgba(0, 0, 0, .4)",
  "--shadow-chart": "0 24px 80px rgba(0, 0, 0, .6), inset 0 1px 0 rgba(255, 255, 255, .05)",
  "--shadow-chip": "0 8px 32px rgba(0, 0, 0, .4)",
  "--shadow-perf": "0 20px 60px rgba(0, 0, 0, .3)",
  "--shadow-btt": "0 6px 22px rgba(200, 168, 75, .4)",
  "--shadow-btn-main": "0 8px 32px rgba(27, 184, 154, .35)",
  "--shadow-btn-main-hover": "0 14px 40px rgba(27, 184, 154, .55)",
  "--shadow-btn-cta-hover": "0 8px 28px rgba(27, 184, 154, .45)",
  "--shadow-emblem": "0 4px 24px rgba(200, 168, 75, .2)",
  "--shadow-why": "0 12px 40px rgba(0, 0, 0, .3)",
  "--btn-text": "#fafaf8",

  // Header, Preloader & Hero
  "--preloader-bg": "#0a0e0d",
  "--preloader-track": "#1f2d2b",
  "--header-bg": "rgba(10, 14, 13, .7)",
  "--header-bg-solid": "rgba(10, 14, 13, .97)",
  "--mobnav-bg": "rgba(11, 17, 16, .98)",
  "--hero-grid": "rgba(200, 168, 75, .035)",
  "--hero-grad1": "rgba(42, 74, 69, .5)",
  "--hero-grad2": "rgba(200, 168, 75, .07)",
  "--hero-grad3": "rgba(27, 184, 154, .06)",
  "--hero-label-bg": "rgba(27, 184, 154, .1)",
  "--hero-label-border": "rgba(27, 184, 154, .25)",
  "--kpi-bg": "rgba(255, 255, 255, .04)",
  "--kpi-border": "rgba(255, 255, 255, .08)",
  "--cc-stat-bg": "rgba(255, 255, 255, .03)",
  "--chip-bg": "rgba(17, 25, 24, .92)",
  "--chip-border": "rgba(200, 168, 75, .2)",
  "--fb-ico-bg": "linear-gradient(145deg, rgba(42, 74, 69, .8), rgba(42, 74, 69, .3))",
  "--fb-ico-border": "rgba(200, 168, 75, .15)",
  "--perf-track": "rgba(255, 255, 255, .06)",
  "--stats-bg": "linear-gradient(135deg, #2a4a45 0%, #182120 50%, #2a4a45 100%)",
  "--stats-border": "rgba(200, 168, 75, .12)",
  "--stat-num-color": "#e6c96a",
  "--stat-lbl-color": "#6e8e8a",

  // Sections & Cards
  "--bfil-bg": "#182120",
  "--bfil-border": "rgba(255, 255, 255, .08)",
  "--bfil-on-bg": "rgba(27, 184, 154, .12)",
  "--bfil-on-border": "rgba(27, 184, 154, .3)",
  "--bk-bg": "#111918",
  "--bk-border": "rgba(255, 255, 255, .07)",
  "--bk-border-star": "rgba(200, 168, 75, .25)",
  "--bk-border-hover": "rgba(200, 168, 75, .25)",
  "--bk-chip-bg": "rgba(200, 168, 75, .08)",
  "--bk-chip-border": "rgba(200, 168, 75, .15)",
  "--wc-ico-t-bg": "rgba(27, 184, 154, .12)",
  "--wc-ico-t-border": "rgba(27, 184, 154, .2)",
  "--mkt-head-bg": "rgba(200, 168, 75, .05)",
  "--mkt-head-border": "rgba(255, 255, 255, .06)",
  "--mkt-row-border": "rgba(255, 255, 255, .04)",
  "--sent-track-bg": "rgba(232, 88, 88, .2)",
  "--sent-fill-end": "rgba(34, 201, 142, .6)",
  "--art-border": "rgba(255, 255, 255, .07)",
  "--art-border-hover": "rgba(200, 168, 75, .25)",
  "--art-shadow-hover": "0 18px 55px rgba(0, 0, 0, .35)",
  "--art-cat-bg": "rgba(27, 184, 154, .1)",
  "--art-cat-border": "rgba(27, 184, 154, .2)",
  "--art-cat-color": "#13e0b8",
  "--art-bg-1": "linear-gradient(145deg, #0c2822, #1a5e50, rgba(200, 168, 75, .12))",
  "--art-bg-2": "linear-gradient(145deg, #1a0c22, #4a1a5e, rgba(200, 168, 75, .08))",
  "--art-bg-3": "linear-gradient(145deg, #220c0c, #5e1a1a, rgba(200, 168, 75, .08))",
  "--art-bg-4": "linear-gradient(145deg, #0c1a22, #1a3a5e, rgba(27, 184, 154, .1))",
  "--edu-border": "rgba(255, 255, 255, .07)",
  "--edu-border-hover": "rgba(200, 168, 75, .22)",
  "--edu-num-color": "rgba(200, 168, 75, .05)",
  "--edu-b-bg": "rgba(34, 201, 142, .1)",
  "--edu-b-border": "rgba(34, 201, 142, .2)",
  "--edu-i-bg": "rgba(200, 168, 75, .1)",
  "--edu-i-border": "rgba(200, 168, 75, .2)",
  "--edu-a-bg": "rgba(232, 88, 88, .1)",
  "--edu-a-border": "rgba(232, 88, 88, .2)",
  "--tool-border": "rgba(255, 255, 255, .07)",
  "--tool-border-hover": "rgba(27, 184, 154, .25)",
  "--tool-ico-bg": "rgba(42, 74, 69, .5)",
  "--tool-ico-border": "rgba(200, 168, 75, .12)",
  "--plat-border": "rgba(255, 255, 255, .07)",
  "--plat-border-hover": "rgba(200, 168, 75, .22)",
  "--plat-badge-bg": "linear-gradient(135deg, var(--gold), var(--gold2))",
  "--plat-badge-text": "var(--ink)",
  "--ib-bg": "linear-gradient(145deg, var(--sage) 0%, var(--ink3) 55%, var(--ink2) 100%)",
  "--ib-panel-bg": "rgba(0, 0, 0, .25)",
  "--ib-panel-border": "rgba(200, 168, 75, .2)",
  "--ib-tier-border": "rgba(200, 168, 75, .08)",
  "--test-border": "rgba(255, 255, 255, .07)",
  "--test-border-hover": "rgba(200, 168, 75, .2)",
  "--faq-border": "rgba(255, 255, 255, .07)",
  "--faq-open-border": "rgba(200, 168, 75, .25)",
  "--faq-tog-bg": "rgba(200, 168, 75, .1)",
  "--faq-tog-border": "rgba(200, 168, 75, .2)",
  "--faq-tog-color": "#e6c96a",
  "--faq-tog-open-bg": "rgba(200, 168, 75, .15)",
  "--cta-bg": "linear-gradient(145deg, var(--sage) 0%, var(--ink3) 40%, var(--sage2) 100%)",
  "--cta-grid": "rgba(200, 168, 75, .04)",
  "--cta-orb": "rgba(27, 184, 154, .1)",
  "--cta-text": "#f0ebe0",
  "--cta-sub": "#9eb5b1",
  "--cta-btn-main-bg": "linear-gradient(135deg, var(--blue-to-teal12), var(--darkBlue-to-sage2))",
  "--cta-btn-main-hover-bg": "linear-gradient(135deg, var(--blue-to-teal12), var(--darkBlue-to-sage2))",
  "--cta-btn-main-text": "#fafaf8",
  "--cta-btn-main-shadow": "0 8px 32px rgba(27, 184, 154, .35)",
  "--cta-btn-main-hover-shadow": "0 14px 40px rgba(27, 184, 154, .55)",
  "--cta-btn-out-border": "rgba(255, 255, 255, .18)",
  "--cta-btn-out-bg": "transparent",
  "--cta-btn-out-hover-bg": "rgba(200, 168, 75, .05)",
  "--cta-btn-out-hover-border": "#e6c96a",
  "--ft-social-bg": "#182120",
  "--ft-social-border": "rgba(255, 255, 255, .08)",
  "--ft-social-hover-bg": "rgba(200, 168, 75, .1)",
  "--ft-social-hover-border": "rgba(200, 168, 75, .3)",
  "--risk-bg": "rgba(0, 0, 0, .3)",
  "--risk-border": "rgba(200, 168, 75, .06)",
  "--risk-text": "rgba(110, 142, 138, .7)",
  "--hero-out-border": "rgba(255, 255, 255, .18)",
  "--hero-out-bg": "transparent",
  "--hero-out-hover-border": "#e6c96a",
  "--hero-out-hover-color": "#e6c96a",
  "--hero-out-hover-bg": "rgba(200, 168, 75, .05)",
};

let currentTheme = "light";

function applyTheme(theme, persist = false) {
  const isDark = theme === "dark";
  const root = document.documentElement;
  const btt = document.getElementById("btt");
  const cursorEl = document.getElementById("cursor");
  const toggleButtons = document.querySelectorAll(
    "#night-mode, #portalThemeToggle, [data-theme-toggle]"
  );

  currentTheme = isDark ? "dark" : "light";
  root.setAttribute("data-theme", currentTheme);

  if (isDark) {
    Object.entries(DARK_THEME_VARS).forEach(([prop, value]) => {
      root.style.setProperty(prop, value);
    });
  } else {
    Object.keys(DARK_THEME_VARS).forEach((prop) => {
      root.style.removeProperty(prop);
    });
  }

  if (btt) {
    btt.style.background = isDark
      ? "linear-gradient(135deg, #c8a84b, #e6c96a)"
      : "";
  }

  if (cursorEl) {
    cursorEl.style.mixBlendMode = isDark ? "screen" : "";
  }

  toggleButtons.forEach((btn) => {
    btn.setAttribute("data-current-theme", currentTheme);
    btn.setAttribute(
      "aria-label",
      isDark ? "Switch to light mode" : "Switch to dark mode"
    );
    const labelEl = btn.querySelector(".ps-theme-label");
    if (labelEl) {
      labelEl.textContent = isDark ? "Light" : "Dark";
    } else if (btn.classList.contains("ps-theme-btn")) {
      // Never wipe child SVG icons
      return;
    } else {
      btn.textContent = isDark ? "Light ☀️" : "Dark 🌙";
    }
  });

  if (persist) {
    localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
  }
}

function getInitialTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === "dark" || saved === "light") {
    return saved;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyProgressBars() {
  document.querySelectorAll(".tier-fill").forEach((el) => {
    const percent = el.getAttribute("data-progress");
    if (percent !== null) {
      el.style.width = `${percent}%`;
    }
  });
}

// Initialize theme immediately
applyTheme(getInitialTheme(), false);

// Toggle button listeners (supports both public #night-mode and portal SVG button)
function bindThemeToggles() {
  const btns = document.querySelectorAll(
    "#night-mode, #portalThemeToggle, [data-theme-toggle]"
  );
  btns.forEach((btn) => {
    if (btn.dataset.themeBound === "1") return;
    btn.dataset.themeBound = "1";
    btn.addEventListener("click", () => {
      applyTheme(currentTheme === "dark" ? "light" : "dark", true);
    });
  });
}

bindThemeToggles();
document.addEventListener("DOMContentLoaded", bindThemeToggles);

// Follow OS theme changes if user has not manually chosen a theme
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", (e) => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved !== "dark" && saved !== "light") {
      applyTheme(e.matches ? "dark" : "light", false);
    }
  });

document.addEventListener("DOMContentLoaded", applyProgressBars);