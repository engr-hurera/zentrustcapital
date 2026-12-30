document.addEventListener("DOMContentLoaded", () => {
  const STORAGE_KEY = "ztc_cookie_prefs";

  const banner = document.getElementById("cookie-banner");
  const prefsSection = document.getElementById("cookie-preferences");
  const analyticsToggle = document.getElementById("analytics-toggle");
  const marketingToggle = document.getElementById("marketing-toggle");
  const functionalToggle = document.getElementById("functional-toggle");
  const saveBtn = document.getElementById("saveCookiePrefsBtn");
  const manageBtn = document.getElementById("manageCookiesBtn");
  const acceptAllBtn = document.getElementById("acceptAllCookiesBtn");
  const statusEl = document.getElementById("cookie-save-status");

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function persistPrefs(prefs) {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          necessary: true,
          analytics: Boolean(prefs.analytics),
          marketing: Boolean(prefs.marketing),
          functional: Boolean(prefs.functional),
          updatedAt: new Date().toISOString(),
        })
      );
    } catch {
      // Ignore storage quota/access errors
    }
  }

  function showStatus(text) {
    if (!statusEl) return;
    statusEl.textContent = text;
    setTimeout(() => {
      if (statusEl.textContent === text) {
        statusEl.textContent = "";
      }
    }, 3000);
  }

  const saved = loadPrefs();
  if (saved) {
    if (analyticsToggle && typeof saved.analytics === "boolean") {
      analyticsToggle.checked = saved.analytics;
    }
    if (marketingToggle && typeof saved.marketing === "boolean") {
      marketingToggle.checked = saved.marketing;
    }
    if (functionalToggle && typeof saved.functional === "boolean") {
      functionalToggle.checked = saved.functional;
    }
    if (banner) {
      banner.style.display = "none";
    }
  }

  if (manageBtn) {
    manageBtn.addEventListener("click", () => {
      if (prefsSection) {
        prefsSection.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      if (analyticsToggle) {
        setTimeout(() => analyticsToggle.focus({ preventScroll: true }), 250);
      }
    });
  }

  if (acceptAllBtn) {
    acceptAllBtn.addEventListener("click", () => {
      if (analyticsToggle) analyticsToggle.checked = true;
      if (marketingToggle) marketingToggle.checked = true;
      if (functionalToggle) functionalToggle.checked = true;
      persistPrefs({ analytics: true, marketing: true, functional: true });
      if (banner) banner.style.display = "none";
      showStatus("All cookie preferences accepted.");
    });
  }

  if (saveBtn) {
    saveBtn.addEventListener("click", () => {
      persistPrefs({
        analytics: analyticsToggle ? analyticsToggle.checked : false,
        marketing: marketingToggle ? marketingToggle.checked : false,
        functional: functionalToggle ? functionalToggle.checked : false,
      });
      if (banner) banner.style.display = "none";
      showStatus("Cookie preferences saved.");
    });
  }
});
