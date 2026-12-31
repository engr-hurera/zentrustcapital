document.addEventListener("DOMContentLoaded", () => {
  const MASK = "••••••••••••";
  const AUTO_MASK_MS = 20000;
  const maskTimers = new Map();

  function applySourceBadge(el, label) {
    if (!el || typeof label !== "string" || !label.trim()) return;
    const clean = label.trim();
    el.textContent = clean;
    el.classList.toggle("ps-source-badge--reset", clean.startsWith("Reset"));
  }

  async function fetchAccountSecrets(accountId) {
    const res = await fetch(
      `/portal/accounts/${encodeURIComponent(accountId)}/reveal`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: "{}",
        credentials: "same-origin",
        cache: "no-store",
      }
    );

    if (!res.ok) {
      const err = new Error(
        res.status === 429 ? "Rate limited" : "Failed to load credentials."
      );
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    return {
      masterPassword:
        typeof data.masterPassword === "string" ? data.masterPassword : "",
      investorPassword:
        typeof data.investorPassword === "string" ? data.investorPassword : "",
      masterSourceLabel:
        typeof data.masterSourceLabel === "string" ? data.masterSourceLabel : "",
      investorSourceLabel:
        typeof data.investorSourceLabel === "string" ? data.investorSourceLabel : "",
    };
  }

  function maskField(targetEl, btn) {
    const targetId = targetEl.id;
    const activeTimer = maskTimers.get(targetId);
    if (activeTimer) {
      clearTimeout(activeTimer);
      maskTimers.delete(targetId);
    }
    targetEl.textContent = MASK;
    btn.textContent = "Show";
    btn.setAttribute("aria-pressed", "false");
  }

  document.querySelectorAll(".js-toggle-secret").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetId = btn.dataset.target;
      const sourceTargetId = btn.dataset.sourceTarget;
      const accountId = btn.dataset.accountId;
      const field = btn.dataset.field;
      const targetEl = targetId ? document.getElementById(targetId) : null;
      const sourceEl = sourceTargetId ? document.getElementById(sourceTargetId) : null;
      if (!targetEl || !accountId || !field) return;

      const isHidden = targetEl.textContent === MASK;
      if (!isHidden) {
        maskField(targetEl, btn);
        return;
      }

      btn.disabled = true;
      btn.textContent = "Loading…";

      try {
        const secrets = await fetchAccountSecrets(accountId);
        const value =
          field === "investorPassword"
            ? secrets.investorPassword
            : secrets.masterPassword;
        const sourceLabel =
          field === "investorPassword"
            ? secrets.investorSourceLabel
            : secrets.masterSourceLabel;

        applySourceBadge(sourceEl, sourceLabel);
        targetEl.textContent = value || "Not set";
        btn.textContent = "Hide";
        btn.setAttribute("aria-pressed", "true");

        const existingTimer = maskTimers.get(targetId);
        if (existingTimer) clearTimeout(existingTimer);

        const timer = setTimeout(() => {
          maskField(targetEl, btn);
        }, AUTO_MASK_MS);
        maskTimers.set(targetId, timer);
      } catch (err) {
        targetEl.textContent = MASK;
        btn.textContent = err && err.status === 429 ? "Try later" : "Error";
        btn.setAttribute("aria-pressed", "false");
        setTimeout(() => {
          if (targetEl.textContent === MASK) {
            btn.textContent = "Show";
          }
        }, 1800);
      } finally {
        btn.disabled = false;
      }
    });
  });

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }

    return new Promise((resolve, reject) => {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        textarea.remove();
        resolve();
      } catch (err) {
        textarea.remove();
        reject(err);
      }
    });
  }

  document.querySelectorAll(".js-copy-secret").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.dataset.accountId;
      const field = btn.dataset.field;
      const sourceTargetId = btn.dataset.sourceTarget;
      const sourceEl = sourceTargetId ? document.getElementById(sourceTargetId) : null;
      if (!accountId || !field) return;

      const originalLabel = btn.textContent;
      btn.disabled = true;

      try {
        const secrets = await fetchAccountSecrets(accountId);
        const value =
          field === "investorPassword"
            ? secrets.investorPassword
            : secrets.masterPassword;
        const sourceLabel =
          field === "investorPassword"
            ? secrets.investorSourceLabel
            : secrets.masterSourceLabel;

        applySourceBadge(sourceEl, sourceLabel);

        if (!value) {
          btn.textContent = "Not set";
          setTimeout(() => {
            btn.textContent = originalLabel;
          }, 1800);
          return;
        }

        await copyText(value);
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = originalLabel;
        }, 1800);
      } catch (err) {
        btn.textContent = err && err.status === 429 ? "Try later" : "Copy failed";
        setTimeout(() => {
          btn.textContent = originalLabel;
        }, 1800);
      } finally {
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll(".js-copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      let value = btn.dataset.copy;
      if (!value && btn.dataset.copyTarget) {
        const el = document.getElementById(btn.dataset.copyTarget);
        value = el ? el.textContent.trim() : "";
      }
      if (!value) return;

      const originalLabel = btn.textContent;
      try {
        await copyText(value);
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = originalLabel;
        }, 1800);
      } catch {
        btn.textContent = "Copy failed";
        setTimeout(() => {
          btn.textContent = originalLabel;
        }, 1800);
      }
    });
  });

  // Admin MT5 Pool: Reveal / Hide / Copy Passwords (20s auto-mask)
  const adminMaskTimers = new Map();

  async function fetchAdminAccountSecrets(accountId) {
    const res = await fetch(
      `/admin/mt5-pool/${encodeURIComponent(accountId)}/reveal`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: "{}",
        credentials: "same-origin",
        cache: "no-store",
      }
    );

    if (!res.ok) {
      const err = new Error(
        res.status === 429 ? "Rate limited" : "Failed to load credentials."
      );
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    return {
      masterPassword:
        typeof data.masterPassword === "string" ? data.masterPassword : "",
      investorPassword:
        typeof data.investorPassword === "string" ? data.investorPassword : "",
      previousMasterPassword:
        typeof data.previousMasterPassword === "string" ? data.previousMasterPassword : "",
      previousInvestorPassword:
        typeof data.previousInvestorPassword === "string" ? data.previousInvestorPassword : "",
      masterSourceLabel:
        typeof data.masterSourceLabel === "string" ? data.masterSourceLabel : "",
      investorSourceLabel:
        typeof data.investorSourceLabel === "string" ? data.investorSourceLabel : "",
    };
  }

  function hideAdminDrawer(accountId) {
    const timer = adminMaskTimers.get(accountId);
    if (timer) {
      clearTimeout(timer);
      adminMaskTimers.delete(accountId);
    }
    const drawer = document.getElementById(`admin-secrets-${accountId}`);
    const masterEl = document.getElementById(`admin-master-pw-${accountId}`);
    const investorEl = document.getElementById(`admin-investor-pw-${accountId}`);
    const masterPrevRow = document.getElementById(`admin-master-prev-row-${accountId}`);
    const masterPrevEl = document.getElementById(`admin-master-prev-pw-${accountId}`);
    const investorPrevRow = document.getElementById(`admin-investor-prev-row-${accountId}`);
    const investorPrevEl = document.getElementById(`admin-investor-prev-pw-${accountId}`);
    const btn = document.querySelector(`.js-admin-reveal-btn[data-account-id="${accountId}"]`);
    if (masterEl) masterEl.textContent = MASK;
    if (investorEl) investorEl.textContent = MASK;
    if (masterPrevEl) masterPrevEl.textContent = MASK;
    if (investorPrevEl) investorPrevEl.textContent = MASK;
    if (masterPrevRow) masterPrevRow.hidden = true;
    if (investorPrevRow) investorPrevRow.hidden = true;
    if (drawer) drawer.hidden = true;
    if (btn) {
      btn.textContent = "Reveal Passwords";
      btn.setAttribute("aria-expanded", "false");
    }
  }

  async function openAdminDrawer(accountId, btn, options) {
    if (!accountId) return;
    const opts = options || {};
    const drawer = document.getElementById(`admin-secrets-${accountId}`);
    const masterEl = document.getElementById(`admin-master-pw-${accountId}`);
    const investorEl = document.getElementById(`admin-investor-pw-${accountId}`);
    const masterLabelEl = document.getElementById(`admin-master-label-${accountId}`);
    const investorLabelEl = document.getElementById(`admin-investor-label-${accountId}`);
    const masterPrevRow = document.getElementById(`admin-master-prev-row-${accountId}`);
    const masterPrevEl = document.getElementById(`admin-master-prev-pw-${accountId}`);
    const investorPrevRow = document.getElementById(`admin-investor-prev-row-${accountId}`);
    const investorPrevEl = document.getElementById(`admin-investor-prev-pw-${accountId}`);
    const masterSourceEl = document.getElementById(`admin-master-source-${accountId}`);
    const investorSourceEl = document.getElementById(`admin-investor-source-${accountId}`);
    if (!drawer || !masterEl || !investorEl) return;

    if (!drawer.hidden && !opts.forceOpen) {
      hideAdminDrawer(accountId);
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = "Loading…";
    }

    try {
      const secrets = await fetchAdminAccountSecrets(accountId);
      masterEl.textContent = secrets.masterPassword || "Not set";
      investorEl.textContent = secrets.investorPassword || "Not set";
      if (masterPrevRow && masterPrevEl) {
        if (secrets.previousMasterPassword) {
          masterPrevEl.textContent = secrets.previousMasterPassword;
          masterPrevRow.hidden = false;
          if (masterLabelEl) masterLabelEl.textContent = "Master · Current (New)";
        } else {
          masterPrevEl.textContent = MASK;
          masterPrevRow.hidden = true;
        }
      }
      if (investorPrevRow && investorPrevEl) {
        if (secrets.previousInvestorPassword) {
          investorPrevEl.textContent = secrets.previousInvestorPassword;
          investorPrevRow.hidden = false;
          if (investorLabelEl) investorLabelEl.textContent = "Investor · Current (New)";
        } else {
          investorPrevEl.textContent = MASK;
          investorPrevRow.hidden = true;
        }
      }
      applySourceBadge(masterSourceEl, secrets.masterSourceLabel);
      applySourceBadge(investorSourceEl, secrets.investorSourceLabel);
      drawer.hidden = false;
      if (btn) {
        btn.textContent = "Hide Passwords";
        btn.setAttribute("aria-expanded", "true");
      }

      const existingTimer = adminMaskTimers.get(accountId);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        hideAdminDrawer(accountId);
      }, AUTO_MASK_MS);
      adminMaskTimers.set(accountId, timer);
    } catch (err) {
      hideAdminDrawer(accountId);
      if (btn) {
        btn.textContent = err && err.status === 429 ? "Try later" : "Reveal Failed";
        setTimeout(() => {
          if (drawer.hidden) btn.textContent = "Reveal Passwords";
        }, 1800);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  document.querySelectorAll(".js-admin-reveal-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openAdminDrawer(btn.dataset.accountId, btn, { forceOpen: false });
    });
  });

  const mt5TabBar = document.querySelector(".js-mt5-pool-tabs");
  const mt5TabPanels = Array.from(document.querySelectorAll(".js-mt5-tab-panel[data-mt5-panel]"));

  function activateMt5PoolTab(tabKey, updateHash) {
    if (!mt5TabBar || !mt5TabPanels.length) return false;
    const validBtn = mt5TabBar.querySelector(`[data-mt5-tab="${tabKey}"]`);
    if (!validBtn) return false;

    mt5TabBar.querySelectorAll("[data-mt5-tab]").forEach((btn) => {
      const isActive = btn.getAttribute("data-mt5-tab") === tabKey;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });

    mt5TabPanels.forEach((panel) => {
      const show = panel.getAttribute("data-mt5-panel") === tabKey;
      panel.hidden = !show;
      if (show) {
        panel.removeAttribute("hidden");
      } else {
        panel.setAttribute("hidden", "");
      }
    });

    if (updateHash && window.history && typeof window.history.replaceState === "function") {
      window.history.replaceState(null, "", `#tab-${tabKey}`);
    }
    return true;
  }

  function syncMt5TabFromHash() {
    if (!mt5TabBar || !mt5TabPanels.length) return;
    const rawHash = window.location.hash || "";
    const tabMatch = rawHash.match(/^#tab-([a-z0-9-]+)$/i);
    if (tabMatch && activateMt5PoolTab(tabMatch[1], false)) {
      return;
    }
    if (/^#item-[A-Za-z0-9_-]+$/.test(rawHash)) {
      const target = document.getElementById(rawHash.slice(1));
      const hostPanel = target && target.closest(".js-mt5-tab-panel[data-mt5-panel]");
      if (hostPanel) {
        activateMt5PoolTab(hostPanel.getAttribute("data-mt5-panel"), false);
        return;
      }
    }
    const defaultTab = mt5TabBar.getAttribute("data-default-tab") || "assigned";
    if (!activateMt5PoolTab(defaultTab, false)) {
      activateMt5PoolTab("assigned", false);
    }
  }

  if (mt5TabBar && mt5TabPanels.length) {
    mt5TabBar.querySelectorAll("[data-mt5-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activateMt5PoolTab(btn.getAttribute("data-mt5-tab"), true);
      });
    });
    syncMt5TabFromHash();
    window.addEventListener("hashchange", syncMt5TabFromHash);
  }

  const queueHighlightTimers = new Map();
  document.addEventListener("click", (event) => {
    const queueBtn = event.target.closest(".js-queue-reveal-btn");
    if (!queueBtn) return;
    const accountId = queueBtn.dataset.accountId || "";
    const login = queueBtn.dataset.login || "";
    const row = login ? document.getElementById(`item-${login}`) : null;
    if (row) {
      const hostPanel = row.closest(".js-mt5-tab-panel[data-mt5-panel]");
      if (hostPanel) {
        activateMt5PoolTab(hostPanel.getAttribute("data-mt5-panel"), true);
      }
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.classList.remove("ps-row-highlight");
      // Force reflow so rapid repeat clicks replay the highlight pulse.
      void row.offsetWidth;
      row.classList.add("ps-row-highlight");
      const prevTimer = queueHighlightTimers.get(login);
      if (prevTimer) clearTimeout(prevTimer);
      const t = setTimeout(() => {
        row.classList.remove("ps-row-highlight");
        queueHighlightTimers.delete(login);
      }, 2800);
      queueHighlightTimers.set(login, t);
    }
    const tableRevealBtn = accountId
      ? document.querySelector(`.js-admin-reveal-btn[data-account-id="${accountId}"]`)
      : null;
    openAdminDrawer(accountId, tableRevealBtn, { forceOpen: true });
  });

  document.querySelectorAll(".js-admin-copy-secret").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const accountId = btn.dataset.accountId;
      const field = btn.dataset.field;
      if (!accountId || !field) return;

      const targetEl = document.getElementById(
        field === "investorPassword"
          ? `admin-investor-pw-${accountId}`
          : `admin-master-pw-${accountId}`
      );
      const sourceEl = document.getElementById(
        field === "investorPassword"
          ? `admin-investor-source-${accountId}`
          : `admin-master-source-${accountId}`
      );
      const originalLabel = btn.textContent;
      btn.disabled = true;

      try {
        let value =
          targetEl &&
          targetEl.textContent &&
          targetEl.textContent !== MASK &&
          targetEl.textContent !== "Not set"
            ? targetEl.textContent
            : "";
        if (!value) {
          const secrets = await fetchAdminAccountSecrets(accountId);
          applySourceBadge(sourceEl, field === "investorPassword" ? secrets.investorSourceLabel : secrets.masterSourceLabel);
          value =
            field === "investorPassword"
              ? secrets.investorPassword
              : secrets.masterPassword;
        }
        if (!value) {
          btn.textContent = "Not set";
          setTimeout(() => {
            btn.textContent = originalLabel;
          }, 1800);
          return;
        }

        await copyText(value);
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = originalLabel;
        }, 1800);
      } catch (err) {
        btn.textContent = err && err.status === 429 ? "Try later" : "Copy failed";
        setTimeout(() => {
          btn.textContent = originalLabel;
        }, 1800);
      } finally {
        btn.disabled = false;
      }
    });
  });

  // Admin MT5 Balance Sync Modal with Deposit Ledger (zero innerHTML)
  function getSyncModal() {
    return document.getElementById("syncBalanceModal");
  }

  function readSyncAccountsMap() {
    const syncDataEl = document.getElementById("mt5SyncAccountsData");
    if (!syncDataEl) return {};
    try {
      const parsed = JSON.parse(syncDataEl.textContent || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function formatUsd(val) {
    const num = Number(val || 0);
    return (
      "$" +
      (Number.isFinite(num) ? num : 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }

  let activeSyncAccount = null;

  function parseUsdToCents(raw) {
    const clean = String(raw || "").trim().replace(/[$,\s]/g, "");
    if (!clean) return null;
    if (!/^\d+(?:\.\d{0,2})?$/.test(clean)) return null;
    const parts = clean.split(".");
    const whole = Number(parts[0] || "0");
    const frac = (parts[1] || "").padEnd(2, "0").slice(0, 2);
    const cents = whole * 100 + Number(frac);
    if (!Number.isSafeInteger(cents) || cents < 0 || cents > 1000000000) return null;
    return cents;
  }

  function formatCentsUsd(cents) {
    const safe = Number.isFinite(cents) ? cents : 0;
    return formatUsd(safe / 100);
  }

  function updateSyncModalUi() {
    if (!activeSyncAccount) return;
    const modeSelect = document.getElementById("syncActionMode");
    const matchBox = document.getElementById("syncMatchEquity");
    const balLabel = document.getElementById("syncNewBalanceLabel");
    const balInput = document.getElementById("syncNewBalance");
    const eqInput = document.getElementById("syncNewEquity");
    const previewBox = document.getElementById("syncPreviewBox");
    const prevCurrBal = document.getElementById("syncPreviewCurrBal");
    const prevNewBal = document.getElementById("syncPreviewNewBal");
    const prevCurrEq = document.getElementById("syncPreviewCurrEq");
    const prevNewEq = document.getElementById("syncPreviewNewEq");
    const prevWarn = document.getElementById("syncPreviewWarn");
    const modeNote = document.getElementById("syncModeNote");
    const modeNoteText = document.getElementById("syncModeNoteText");
    const submitBtn = document.getElementById("syncSubmitBtn");

    const mode =
      modeSelect && (modeSelect.value === "add_profit" || modeSelect.value === "forfeit_deduct")
        ? modeSelect.value
        : "set_exact";
    const matchEquity = Boolean(matchBox && matchBox.checked);

    if (balLabel) {
      balLabel.textContent =
        mode === "add_profit"
          ? "Profit Amount to Add (USD)"
          : mode === "forfeit_deduct"
            ? "Amount to Forfeit / Deduct (USD)"
            : "New MT5 Balance (USD)";
    }

    const currBalCents = Math.round(Number(activeSyncAccount.balance || 0) * 100);
    const currEqCents = Math.round(Number(activeSyncAccount.equity || 0) * 100);
    const inputCents = balInput ? parseUsdToCents(balInput.value) : null;
    const eqInputCents = eqInput ? parseUsdToCents(eqInput.value) : null;

    let nextBalCents = currBalCents;
    let nextEqCents = currEqCents;
    let warnMsg = "";

    if (mode === "set_exact") {
      nextBalCents = inputCents !== null ? inputCents : currBalCents;
      nextEqCents = matchEquity
        ? nextBalCents
        : (eqInputCents !== null ? eqInputCents : currEqCents);
      if (eqInput) {
        eqInput.readOnly = matchEquity;
        eqInput.classList.toggle("is-synced-readonly", matchEquity);
        if (matchEquity && inputCents !== null) {
          eqInput.value = (nextEqCents / 100).toFixed(2);
        }
      }
    } else if (mode === "add_profit") {
      const addCents = inputCents !== null ? inputCents : 0;
      nextBalCents = currBalCents + addCents;
      nextEqCents = matchEquity ? nextBalCents : currEqCents + addCents;
      if (nextBalCents > 1000000000 || nextEqCents > 1000000000) {
        warnMsg = "Resulting amount exceeds the $10,000,000.00 safety limit.";
      }
      if (eqInput) {
        eqInput.readOnly = true;
        eqInput.classList.add("is-synced-readonly");
        eqInput.value = (Math.min(nextEqCents, 1000000000) / 100).toFixed(2);
      }
    } else {
      const deductCents = inputCents !== null ? inputCents : 0;
      if (deductCents > currBalCents) {
        warnMsg = `Cannot forfeit more than the current balance (${formatCentsUsd(currBalCents)}).`;
        nextBalCents = 0;
        nextEqCents = matchEquity ? 0 : Math.max(0, currEqCents - deductCents);
      } else {
        nextBalCents = currBalCents - deductCents;
        nextEqCents = matchEquity ? nextBalCents : Math.max(0, currEqCents - deductCents);
      }
      if (eqInput) {
        eqInput.readOnly = true;
        eqInput.classList.add("is-synced-readonly");
        eqInput.value = (nextEqCents / 100).toFixed(2);
      }
    }

    if (prevCurrBal) prevCurrBal.textContent = formatCentsUsd(currBalCents);
    if (prevNewBal) prevNewBal.textContent = formatCentsUsd(nextBalCents);
    if (prevCurrEq) prevCurrEq.textContent = formatCentsUsd(currEqCents);
    if (prevNewEq) prevNewEq.textContent = formatCentsUsd(nextEqCents);
    if (prevWarn) {
      prevWarn.textContent = warnMsg;
      prevWarn.hidden = !warnMsg;
    }
    if (previewBox) {
      previewBox.classList.toggle("is-forfeit", mode === "forfeit_deduct");
      previewBox.classList.toggle("is-profit", mode === "add_profit");
      previewBox.classList.toggle("is-over", Boolean(warnMsg));
    }

    if (modeNote) {
      modeNote.classList.toggle("ps-sync-silent-note--warn", mode === "forfeit_deduct");
    }
    if (modeNoteText) {
      if (mode === "forfeit_deduct") {
        modeNoteText.textContent =
          "Compliance Deduction: Records an ADMIN_MT5_BALANCE_FORFEIT audit log and sends an in-app portal notification to the client with your reason.";
      } else if (mode === "add_profit") {
        modeNoteText.textContent =
          "Silent Profit Credit: Adds the entered USD amount onto Balance & Equity and records an AuditLog entry without sending an email or bell notification.";
      } else {
        modeNoteText.textContent =
          "Silent Sync: Updates portal Balance & Equity and records an AuditLog entry without sending an email or bell notification to the client.";
      }
    }
    if (submitBtn) {
      submitBtn.textContent =
        mode === "forfeit_deduct"
          ? "Forfeit & Notify Client"
          : mode === "add_profit"
            ? "Add Profit Silently"
            : "Save Silent Sync";
    }
  }

  function closeSyncModal() {
    const syncModal = getSyncModal();
    if (!syncModal) return;
    syncModal.classList.remove("open", "is-open");
    syncModal.style.display = "none";
    syncModal.hidden = true;
    syncModal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("ps-modal-open");
    activeSyncAccount = null;
  }

  function openSyncModal(accountId, preserveErrors = false) {
    const syncModal = getSyncModal();
    if (!syncModal || !accountId) return;
    const syncAccountsMap = readSyncAccountsMap();
    const acc = syncAccountsMap[String(accountId)];
    if (!acc) return;
    activeSyncAccount = acc;

    const form = document.getElementById("syncBalanceForm");
    const loginEl = document.getElementById("syncModalLogin");
    const serverEl = document.getElementById("syncModalServer");
    const clientEl = document.getElementById("syncModalClient");
    const currBalEl = document.getElementById("syncModalCurrBalance");
    const currEqEl = document.getElementById("syncModalCurrEquity");
    const approvedTotalEl = document.getElementById("syncModalApprovedTotal");
    const approvedWithdrawalsEl = document.getElementById("syncModalApprovedWithdrawals");
    const pendingSumEl = document.getElementById("syncModalPendingSummary");
    const emptyEl = document.getElementById("syncModalLedgerEmpty");
    const wrapEl = document.getElementById("syncModalLedgerWrap");
    const tbody = document.getElementById("syncModalLedgerBody");
    const modeSelect = document.getElementById("syncActionMode");
    const matchBox = document.getElementById("syncMatchEquity");
    const balInput = document.getElementById("syncNewBalance");
    const eqInput = document.getElementById("syncNewEquity");
    const reasonInput = document.getElementById("syncReason");

    if (form) {
      form.action = `/admin/mt5-pool/${encodeURIComponent(acc.id)}/sync-balance`;
      if (!preserveErrors) {
        form.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
        form.querySelectorAll(".field-error").forEach((el) => el.remove());
      }
    }
    if (loginEl) loginEl.textContent = acc.loginNumber || "—";
    if (serverEl) serverEl.textContent = acc.serverName || "—";
    if (clientEl) clientEl.textContent = acc.clientLabel || "—";
    if (currBalEl) currBalEl.textContent = formatUsd(acc.balance);
    if (currEqEl) currEqEl.textContent = formatUsd(acc.equity);
    if (approvedTotalEl) approvedTotalEl.textContent = formatUsd(acc.totalApprovedDeposits);
    if (approvedWithdrawalsEl) approvedWithdrawalsEl.textContent = formatUsd(acc.totalApprovedWithdrawals);
    if (pendingSumEl) {
      const pCount = Number(acc.pendingDepositsCount || 0);
      pendingSumEl.textContent = `${pCount} (${formatUsd(acc.pendingDepositsTotal)})`;
    }

    const history = Array.isArray(acc.depositHistory) ? acc.depositHistory : [];
    if (tbody) {
      tbody.replaceChildren();
      if (history.length === 0) {
        if (emptyEl) emptyEl.hidden = false;
        if (wrapEl) wrapEl.hidden = true;
      } else {
        if (emptyEl) emptyEl.hidden = true;
        if (wrapEl) wrapEl.hidden = false;

        history.forEach((dep) => {
          const tr = document.createElement("tr");

          const tdRef = document.createElement("td");
          tdRef.className = "ps-mono";
          const strongRef = document.createElement("strong");
          strongRef.textContent = dep.referenceId || "—";
          tdRef.appendChild(strongRef);
          if (dep.txId) {
            const txDiv = document.createElement("div");
            txDiv.className = "ps-ledger-txid";
            txDiv.textContent = dep.txId;
            tdRef.appendChild(txDiv);
          }

          const tdMethod = document.createElement("td");
          tdMethod.textContent = dep.method || "—";

          const tdAmt = document.createElement("td");
          tdAmt.className = "ps-mono";
          tdAmt.textContent = formatUsd(dep.amount);

          const tdStatus = document.createElement("td");
          const pill = document.createElement("span");
          const rawStatus = String(dep.status || "pending")
            .toLowerCase()
            .replace(/[^a-z_]/g, "");
          pill.className = `status-pill status-${rawStatus || "pending"}`;
          pill.textContent = rawStatus || "pending";
          tdStatus.appendChild(pill);

          const tdDate = document.createElement("td");
          tdDate.className = "ps-mono ps-time-cell";
          tdDate.textContent = dep.createdAtText || "—";

          tr.appendChild(tdRef);
          tr.appendChild(tdMethod);
          tr.appendChild(tdAmt);
          tr.appendChild(tdStatus);
          tr.appendChild(tdDate);
          tbody.appendChild(tr);
        });
      }
    }

    if (!preserveErrors) {
      if (modeSelect) modeSelect.value = "set_exact";
      if (matchBox) matchBox.checked = true;
      if (balInput) balInput.value = Number(acc.balance || 0).toFixed(2);
      if (eqInput) eqInput.value = Number(acc.balance || 0).toFixed(2);
      if (reasonInput) reasonInput.value = "";
    }

    updateSyncModalUi();

    syncModal.hidden = false;
    syncModal.style.display = "flex";
    syncModal.classList.add("open", "is-open");
    syncModal.setAttribute("aria-hidden", "false");
    document.body.classList.add("ps-modal-open");
    const focusTarget =
      (preserveErrors && syncModal.querySelector(".is-invalid")) || balInput;
    if (focusTarget) {
      setTimeout(() => focusTarget.focus(), 40);
    }
  }

  const syncModeSelectEl = document.getElementById("syncActionMode");
  const syncMatchBoxEl = document.getElementById("syncMatchEquity");
  const syncBalInputEl = document.getElementById("syncNewBalance");
  const syncEqInputEl = document.getElementById("syncNewEquity");
  if (syncModeSelectEl) {
    syncModeSelectEl.addEventListener("change", () => {
      if (!activeSyncAccount) return;
      if (syncModeSelectEl.value === "set_exact" && syncBalInputEl) {
        syncBalInputEl.value = Number(activeSyncAccount.balance || 0).toFixed(2);
      } else if (syncBalInputEl) {
        syncBalInputEl.value = "";
      }
      updateSyncModalUi();
    });
  }
  if (syncMatchBoxEl) {
    syncMatchBoxEl.addEventListener("change", updateSyncModalUi);
  }
  if (syncBalInputEl) {
    syncBalInputEl.addEventListener("input", updateSyncModalUi);
  }
  if (syncEqInputEl) {
    syncEqInputEl.addEventListener("input", updateSyncModalUi);
  }

  const autoSyncModal = getSyncModal();
  if (autoSyncModal && autoSyncModal.dataset.autoOpenAccountId) {
    openSyncModal(autoSyncModal.dataset.autoOpenAccountId, true);
  }

  document.addEventListener("click", (e) => {
    const trigger = e.target.closest(".js-open-sync-modal, [data-sync-account]");
    if (trigger) {
      e.preventDefault();
      const accountId = trigger.dataset.accountId || trigger.dataset.syncAccount;
      openSyncModal(accountId);
      return;
    }

    const syncModal = getSyncModal();
    if (!syncModal) return;
    if (
      e.target === syncModal ||
      e.target.closest("#syncBalanceCloseBtn") ||
      e.target.closest("#syncBalanceCancelBtn")
    ) {
      closeSyncModal();
    }
  });

  document.addEventListener("keydown", (e) => {
    const syncModal = getSyncModal();
    if (
      e.key === "Escape" &&
      syncModal &&
      (syncModal.classList.contains("open") || syncModal.classList.contains("is-open"))
    ) {
      closeSyncModal();
    }
  });

  const clientAssignForm = document.getElementById("clientAssignMt5Form");
  const clientAssignSelect = document.getElementById("clientAssignMt5Select");
  if (clientAssignForm && clientAssignSelect) {
    const syncClientAssignAction = () => {
      const selectedId = String(clientAssignSelect.value || "").trim();
      if (/^[a-f0-9]{24}$/i.test(selectedId)) {
        clientAssignForm.action = `/admin/mt5-pool/${encodeURIComponent(selectedId)}/assign`;
      }
    };
    clientAssignSelect.addEventListener("change", syncClientAssignAction);
    syncClientAssignAction();
  }

  // Admin MT5 Assign Lookup Modal (Client Eligibility & Financial Biodata — Zero Passwords, Zero innerHTML)
  function getAssignModal() {
    return document.getElementById("assignMt5Modal");
  }

  function readAssignClients() {
    const el = document.getElementById("assignMt5ClientsData");
    if (!el) return [];
    try {
      const parsed = JSON.parse(el.textContent || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  let assignClientsList = readAssignClients();
  let selectedAssignClient = null;
  let assignActiveAccountId = "";

  function closeAssignModal() {
    const modal = getAssignModal();
    if (!modal) return;
    modal.classList.remove("open", "is-open");
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("ps-modal-open");
  }

  function renderAssignBiodata(client) {
    selectedAssignClient = client || null;
    const card = document.getElementById("assignBiodataCard");
    const userIdInput = document.getElementById("assignSelectedUserId");
    const submitBtn = document.getElementById("assignMt5SubmitBtn");
    const limitWarn = document.getElementById("bioLimitWarn");
    if (!card || !userIdInput || !submitBtn) return;

    if (!client) {
      card.hidden = true;
      userIdInput.value = "";
      submitBtn.disabled = true;
      submitBtn.textContent = "Assign Account & Email Client";
      if (limitWarn) limitWarn.hidden = true;
      return;
    }

    card.hidden = false;
    userIdInput.value = client.id || "";

    const setText = (id, text) => {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    };

    const maxAcc = Number(client.maxAccounts || 3);
    const assignedAccounts = Array.isArray(client.assignedAccounts)
      ? client.assignedAccounts
      : [];
    const assignedCount = assignedAccounts.length;
    const atLimit = assignedCount >= maxAcc;

    setText("bioFullName", client.fullName || "Client");
    setText("bioClientUid", `UID: ${client.clientUid || "Pending"}`);
    setText("bioKycBadge", `KYC: ${String(client.kycStatus || "APPROVED").toUpperCase()}`);
    setText("bioStatusBadge", String(client.status || "ACTIVE").toUpperCase());
    setText("bioEmail", client.email || "—");
    const verEl = document.getElementById("bioEmailVerified");
    if (verEl) verEl.hidden = !client.emailVerified;
    setText("bioPhone", client.phone || "—");
    setText("bioCountry", client.country || "—");
    setText(
      "bioSlotUsage",
      atLimit
        ? `${assignedCount}/${maxAcc} Limit Reached`
        : `${assignedCount}/${maxAcc} Accounts`
    );
    const slotEl = document.getElementById("bioSlotUsage");
    if (slotEl) slotEl.classList.toggle("is-limit-hit", atLimit);

    setText("bioTotalDeposits", formatUsd(client.totalApprovedDeposits));
    setText("bioTotalWithdrawals", formatUsd(client.totalApprovedWithdrawals));
    setText("bioPendingCount", String(Number(client.pendingRequestsCount || 0)));

    const accEmpty = document.getElementById("bioAccountsEmpty");
    const accWrap = document.getElementById("bioAccountsWrap");
    const accBody = document.getElementById("bioAccountsBody");
    if (accBody) {
      while (accBody.firstChild) accBody.removeChild(accBody.firstChild);
      assignedAccounts.forEach((acc) => {
        const tr = document.createElement("tr");
        const tdLogin = document.createElement("td");
        tdLogin.className = "ps-mono";
        tdLogin.textContent = String(acc.loginNumber || "—");
        const tdType = document.createElement("td");
        tdType.textContent = String(acc.accountType || "Standard");
        const tdBal = document.createElement("td");
        tdBal.className = "ps-mono";
        tdBal.textContent = formatUsd(acc.balance);
        const tdAt = document.createElement("td");
        tdAt.className = "ps-mono";
        tdAt.textContent = String(acc.assignedAtText || "—");
        tr.append(tdLogin, tdType, tdBal, tdAt);
        accBody.appendChild(tr);
      });
    }
    if (accEmpty) accEmpty.hidden = assignedCount > 0;
    if (accWrap) accWrap.hidden = assignedCount === 0;

    if (limitWarn) limitWarn.hidden = !atLimit;
    submitBtn.disabled = atLimit || !assignActiveAccountId;
    submitBtn.textContent = atLimit
      ? "3/3 Limit Reached"
      : "Assign Account & Email Client";
  }

  function renderAssignClientResults(query) {
    const listEl = document.getElementById("assignClientResults");
    const emptyEl = document.getElementById("assignClientEmpty");
    if (!listEl) return;

    const q = String(query || "").trim().toLowerCase();
    const filtered = assignClientsList.filter((cl) => {
      if (!q) return true;
      return (
        String(cl.fullName || "").toLowerCase().includes(q) ||
        String(cl.clientUid || "").toLowerCase().includes(q) ||
        String(cl.email || "").toLowerCase().includes(q)
      );
    });

    while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
    filtered.slice(0, 40).forEach((cl) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ps-assign-result-row";
      btn.setAttribute("role", "option");
      const isSelected = selectedAssignClient && selectedAssignClient.id === cl.id;
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected) btn.classList.add("is-selected");

      const left = document.createElement("div");
      left.className = "ps-assign-result-main";
      const nameEl = document.createElement("strong");
      nameEl.textContent = cl.fullName || "Client";
      const subEl = document.createElement("span");
      subEl.className = "ps-assign-result-sub ps-mono";
      subEl.textContent = `${cl.clientUid ? "UID " + cl.clientUid + " · " : ""}${cl.email || ""}`;
      left.append(nameEl, subEl);

      const maxAcc = Number(cl.maxAccounts || 3);
      const count = Number(cl.assignedCount || 0);
      const badge = document.createElement("span");
      badge.className =
        count >= maxAcc
          ? "status-pill status-rejected"
          : "status-pill status-approved";
      badge.textContent =
        count >= maxAcc ? `${count}/${maxAcc} Full` : `${count}/${maxAcc}`;

      btn.append(left, badge);
      btn.addEventListener("click", () => {
        renderAssignBiodata(cl);
        renderAssignClientResults(
          document.getElementById("assignClientSearch")?.value || ""
        );
      });
      listEl.appendChild(btn);
    });

    if (emptyEl) emptyEl.hidden = filtered.length > 0;
  }

  function openAssignModal(trigger) {
    const modal = getAssignModal();
    if (!modal || !trigger) return;
    assignClientsList = readAssignClients();
    assignActiveAccountId = String(trigger.dataset.accountId || "").trim();
    if (!/^[a-f0-9]{24}$/i.test(assignActiveAccountId)) return;

    const form = document.getElementById("assignMt5Form");
    if (form) {
      form.action = `/admin/mt5-pool/${encodeURIComponent(assignActiveAccountId)}/assign`;
    }

    const setText = (id, text) => {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    };
    setText("assignModalLogin", trigger.dataset.login || "—");
    setText("assignModalServer", trigger.dataset.server || "—");
    setText("assignModalSpec", trigger.dataset.spec || "—");

    const searchInput = document.getElementById("assignClientSearch");
    if (searchInput) searchInput.value = "";
    renderAssignBiodata(null);
    renderAssignClientResults("");

    modal.classList.add("open", "is-open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("ps-modal-open");
    if (searchInput) {
      setTimeout(() => searchInput.focus(), 40);
    }
  }

  const assignSearchInput = document.getElementById("assignClientSearch");
  if (assignSearchInput) {
    assignSearchInput.addEventListener("input", () => {
      renderAssignClientResults(assignSearchInput.value);
    });
  }

  const assignMt5Form = document.getElementById("assignMt5Form");
  if (assignMt5Form) {
    assignMt5Form.addEventListener("submit", (e) => {
      if (
        !selectedAssignClient ||
        Number(selectedAssignClient.assignedCount || 0) >=
          Number(selectedAssignClient.maxAccounts || 3)
      ) {
        e.preventDefault();
      }
    });
  }

  document.addEventListener("click", (e) => {
    const assignTrigger = e.target.closest(".js-open-assign-modal");
    if (assignTrigger) {
      e.preventDefault();
      openAssignModal(assignTrigger);
      return;
    }
    const modal = getAssignModal();
    if (!modal) return;
    if (
      e.target === modal ||
      e.target.closest("#assignMt5CloseBtn") ||
      e.target.closest("#assignMt5CancelBtn")
    ) {
      closeAssignModal();
    }
  });

  document.addEventListener("keydown", (e) => {
    const modal = getAssignModal();
    if (
      e.key === "Escape" &&
      modal &&
      (modal.classList.contains("open") || modal.classList.contains("is-open"))
    ) {
      closeAssignModal();
    }
  });

  window.addEventListener("pagehide", () => {
    maskTimers.forEach((timer) => clearTimeout(timer));
    maskTimers.clear();
    document.querySelectorAll(".js-toggle-secret").forEach((btn) => {
      const targetId = btn.dataset.target;
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (targetEl) targetEl.textContent = MASK;
      btn.textContent = "Show";
      btn.setAttribute("aria-pressed", "false");
    });

    adminMaskTimers.forEach((timer) => clearTimeout(timer));
    adminMaskTimers.clear();
    document.querySelectorAll(".js-admin-reveal-btn").forEach((btn) => {
      if (btn.dataset.accountId) hideAdminDrawer(btn.dataset.accountId);
    });
  });
});
