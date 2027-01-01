"use strict";

(function () {
  const sidebar = document.getElementById("portalSidebar");
  const backdrop = document.getElementById("portalSidebarBackdrop");
  const toggleBtn = document.getElementById("portalSidebarToggle");
  const closeBtn = document.getElementById("portalSidebarClose");

  const notifToggle = document.getElementById("portalNotifToggle");
  const notifPanel = document.getElementById("portalNotifPanel");

  function setSidebarOpen(isOpen) {
    if (!sidebar || !backdrop) return;
    sidebar.classList.toggle("open", isOpen);
    backdrop.classList.toggle("open", isOpen);
    document.body.style.overflow = isOpen ? "hidden" : "";
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(isOpen));
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const open = sidebar && sidebar.classList.contains("open");
      setSidebarOpen(!open);
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener("click", () => setSidebarOpen(false));
  }

  if (backdrop) {
    backdrop.addEventListener("click", () => setSidebarOpen(false));
  }

  if (notifToggle && notifPanel) {
    notifToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !notifPanel.classList.contains("open");
      notifPanel.classList.toggle("open", willOpen);
      notifToggle.setAttribute("aria-expanded", String(willOpen));
    });

    document.addEventListener("click", (e) => {
      if (
        notifPanel.classList.contains("open") &&
        !notifPanel.contains(e.target) &&
        !notifToggle.contains(e.target)
      ) {
        notifPanel.classList.remove("open");
        notifToggle.setAttribute("aria-expanded", "false");
      }
    });
  }

  // ------------------------------------------------------------
  // 1. SMOOTH SCROLL TO EDIT FORM (e.g. /admin/education?edit=...)
  // ------------------------------------------------------------
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has("edit")) {
      const eduCard = document.getElementById("eduFormCard");
      if (eduCard) {
        setTimeout(() => {
          eduCard.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 60);
      }
    }
  } catch (_err) {
    // Ignore URL parsing errors
  }

  // ------------------------------------------------------------
  // 2. BRANDED CONFIRMATION MODAL FOR form[data-confirm]
  // ------------------------------------------------------------
  const confirmModal = document.getElementById("portalConfirmModal");
  const confirmTitle = document.getElementById("portalConfirmTitle");
  const confirmMessage = document.getElementById("portalConfirmMessage");
  const confirmCancelBtn = document.getElementById("portalConfirmCancel");
  const confirmOkBtn = document.getElementById("portalConfirmOk");
  let pendingConfirmForm = null;
  let pendingConfirmSubmitter = null;

  function closeConfirmModal() {
    if (!confirmModal) return;
    confirmModal.classList.remove("open");
    confirmModal.setAttribute("aria-hidden", "true");
    pendingConfirmForm = null;
    pendingConfirmSubmitter = null;
  }

  function openConfirmModal(form, submitter) {
    if (!confirmModal || !confirmMessage || !confirmTitle || !confirmOkBtn) {
      return false;
    }
    pendingConfirmForm = form;
    pendingConfirmSubmitter = submitter || null;
    confirmTitle.textContent = form.getAttribute("data-confirm-title") || "Confirm Deletion";
    confirmMessage.textContent =
      form.getAttribute("data-confirm") ||
      "Are you sure you want to proceed? This action cannot be undone.";
    confirmOkBtn.textContent = form.getAttribute("data-confirm-btn") || "Yes, Delete";
    confirmModal.classList.add("open");
    confirmModal.setAttribute("aria-hidden", "false");
    confirmCancelBtn.focus();
    return true;
  }

  function findSubmitButton(form, submitter) {
    if (submitter && submitter instanceof HTMLButtonElement && form.contains(submitter)) {
      return submitter;
    }
    return form.querySelector('button[type="submit"], button:not([type])');
  }

  function applySubmitSpinner(form, submitter) {
    if (!(form instanceof HTMLFormElement)) return false;
    if (form.dataset.submitting === "1") return false;
    if (form.getAttribute("target") === "_blank") return true;
    const method = (form.getAttribute("method") || "GET").toLowerCase();
    if (method === "dialog") return true;

    const btn = findSubmitButton(form, submitter);
    form.dataset.submitting = "1";

    if (btn) {
      const enctype = (form.getAttribute("enctype") || form.enctype || "").toLowerCase();
      const labelText = enctype === "multipart/form-data" ? "Uploading..." : "Processing...";

      if (!btn.dataset.origHtmlSaved) {
        btn.dataset.origHtmlSaved = "1";
        btn._origNodes = Array.from(btn.childNodes).map((n) => n.cloneNode(true));
      }

      const spinner = document.createElement("span");
      spinner.className = "btn-spinner";
      spinner.setAttribute("aria-hidden", "true");

      if (btn.classList.contains("ps-logout-btn")) {
        btn.replaceChildren(spinner);
      } else {
        const textNode = document.createTextNode(labelText);
        btn.replaceChildren(spinner, textNode);
      }
      btn.classList.add("is-loading");
      btn.setAttribute("aria-busy", "true");

      // Defer disabling so the clicked submitter's name/value still posts cleanly
      setTimeout(() => {
        if (form.dataset.submitting === "1") {
          btn.disabled = true;
        }
      }, 0);
    }
    return true;
  }

  window.addEventListener("pageshow", () => {
    document.querySelectorAll('form[data-submitting="1"]').forEach((form) => {
      delete form.dataset.submitting;
      form.querySelectorAll("button.is-loading").forEach((btn) => {
        btn.disabled = false;
        btn.classList.remove("is-loading");
        btn.removeAttribute("aria-busy");
        if (Array.isArray(btn._origNodes)) {
          btn.replaceChildren(...btn._origNodes.map((n) => n.cloneNode(true)));
        }
      });
    });
  });

  if (confirmModal) {
    document.addEventListener("submit", (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (e.defaultPrevented) return;

      if (form.hasAttribute("data-confirm")) {
        if (form.dataset.confirmedOnce === "1") {
          delete form.dataset.confirmedOnce;
          if (!applySubmitSpinner(form, e.submitter)) {
            e.preventDefault();
          }
          return;
        }
        e.preventDefault();
        openConfirmModal(form, e.submitter);
        return;
      }

      if (!applySubmitSpinner(form, e.submitter)) {
        e.preventDefault();
      }
    });

    if (confirmCancelBtn) {
      confirmCancelBtn.addEventListener("click", closeConfirmModal);
    }

    if (confirmOkBtn) {
      confirmOkBtn.addEventListener("click", () => {
        if (!pendingConfirmForm) return;
        const formToSubmit = pendingConfirmForm;
        const submitter = pendingConfirmSubmitter;
        formToSubmit.dataset.confirmedOnce = "1";
        closeConfirmModal();
        applySubmitSpinner(formToSubmit, submitter);
        formToSubmit.submit();
      });
    }

    confirmModal.addEventListener("click", (e) => {
      if (e.target === confirmModal) closeConfirmModal();
    });
  } else {
    document.addEventListener("submit", (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement) || e.defaultPrevented) return;
      if (!applySubmitSpinner(form, e.submitter)) {
        e.preventDefault();
      }
    });
  }

  // ------------------------------------------------------------
  // 3. HIGH-ALERT LIVE SIGNAL POPUP + NOTIFICATION BELL SYNC
  // ------------------------------------------------------------
  const signalModal = document.getElementById("liveSignalAlertModal");
  const signalCloseBtn = document.getElementById("liveSignalCloseBtn");
  const signalAckBtn = document.getElementById("liveSignalAckBtn");
  const signalDirEl = document.getElementById("liveSignalDirection");
  const signalTitleEl = document.getElementById("liveSignalModalTitle");
  const signalTfEl = document.getElementById("liveSignalTimeframe");
  const signalTimestampEl = document.getElementById("liveSignalTimestamp");
  const signalEntryEl = document.getElementById("liveSignalEntry");
  const signalSlEl = document.getElementById("liveSignalSl");
  const signalTpEl = document.getElementById("liveSignalTp");
  const signalNotesEl = document.getElementById("liveSignalNotes");

  const SEEN_KEY = "ztc_seen_signal_ids_v1";
  const POLL_INTERVAL_MS = 3000;
  const FRESH_SIGNAL_MAX_AGE_MS = 10 * 60 * 1000;
  const isClientPortalPage = window.location.pathname.startsWith("/portal");

  function closeSignalModal() {
    if (!signalModal) return;
    signalModal.classList.remove("open");
    signalModal.setAttribute("aria-hidden", "true");
  }

  function playSignalChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.25);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(1174.66, now + 0.2);
      gain2.gain.setValueAtTime(0.001, now + 0.2);
      gain2.gain.exponentialRampToValueAtTime(0.16, now + 0.22);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.2);
      osc2.stop(now + 0.52);

      setTimeout(() => {
        try {
          ctx.close();
        } catch (_e) {
          // ignore close error
        }
      }, 700);
    } catch (_err) {
      // Autoplay policies or unsupported browsers are safely ignored
    }
  }

  function readSeenIds() {
    try {
      const raw = localStorage.getItem(SEEN_KEY);
      if (raw === null) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch (_err) {
      return new Set();
    }
  }

  function writeSeenIds(idSet) {
    try {
      const arr = Array.from(idSet).slice(-150);
      localStorage.setItem(SEEN_KEY, JSON.stringify(arr));
    } catch (_err) {
      // ignore quota/private-mode storage errors
    }
  }

  const CLIENT_NOTIF_FALLBACKS = {
    deposit: "/portal/history",
    withdrawal: "/portal/history",
    transfer: "/portal/history",
    kyc: "/portal/accounts",
    mt5: "/portal/accounts",
    signal: "/portal/signals",
    copy: "/portal/copy-trading",
    profile: "/portal/settings",
    security: "/portal/settings",
  };

  const ADMIN_NOTIF_FALLBACKS = {
    deposit: "/admin/deposits",
    withdrawal: "/admin/withdrawals",
    transfer: "/admin/transfers",
    kyc: "/admin/kyc-requests",
    mt5: "/admin/mt5-pool",
    copy: "/admin/copy-trading",
    profile: "/admin/clients",
    security: "/admin/settings",
  };

  const TX_REF_IN_MESSAGE_REGEX = /\b((?:DEP|WDR|TRF)-[A-Za-z0-9-]+)\b/i;

  function appendRefAnchor(href, message) {
    if (!href || href.includes("#item-")) return href;
    const msg = typeof message === "string" ? message : "";
    const match = msg.match(TX_REF_IN_MESSAGE_REGEX);
    if (!match || !match[1]) return href;
    const baseHref = href.split("#")[0];
    return `${baseHref}#item-${match[1]}`;
  }

  function resolveNotificationHref(note, isAdmin) {
    const rawLink = note && typeof note.link === "string" ? note.link.trim() : "";
    const isLoopHome = rawLink === "/portal/dashboard" || rawLink === "/admin/portal";
    let href = "";
    if (rawLink && /^\/(?!\/)/.test(rawLink) && !isLoopHome) {
      href = rawLink;
    } else {
      const type = note && typeof note.type === "string" ? note.type.trim().toLowerCase() : "";
      if (isAdmin) {
        href = ADMIN_NOTIF_FALLBACKS[type] || "/admin/deposits";
      } else {
        href = CLIENT_NOTIF_FALLBACKS[type] || "/portal/history";
      }
    }
    return appendRefAnchor(href, note && note.message);
  }

  const portalDtFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Karachi",
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  function formatPortalDateTime(value) {
    const d = value instanceof Date ? value : new Date(value || Date.now());
    if (Number.isNaN(d.getTime())) return "";
    const parts = {};
    portalDtFormatter.formatToParts(d).forEach((p) => {
      parts[p.type] = p.value;
    });
    const period = (parts.dayPeriod || "").toUpperCase();
    return `${parts.month} ${parts.day}, ${parts.year} \u00b7 ${parts.hour}:${parts.minute} ${period} PKT`.trim();
  }

  function prependBellNotification(sig) {
    if (!notifToggle || !notifPanel) return;

    let badge = notifToggle.querySelector(".ps-badge");
    const currentText = badge ? badge.textContent.trim() : "0";
    const parsedCount = parseInt(currentText, 10);
    const nextCount = Number.isFinite(parsedCount) ? parsedCount + 1 : 1;

    if (!badge) {
      badge = document.createElement("span");
      badge.className = "ps-badge";
      notifToggle.appendChild(badge);
    }
    badge.textContent = nextCount > 99 ? "99+" : String(nextCount);

    const headSpan = notifPanel.querySelector(".ps-notif-head span");
    if (headSpan) {
      headSpan.textContent = `Notifications (${nextCount} unread)`;
    }

    const list = notifPanel.querySelector(".ps-notif-list");
    if (!list) return;

    const empty = list.querySelector(".ps-notif-empty");
    if (empty) empty.remove();

    const item = document.createElement("a");
    item.href = resolveNotificationHref({ type: "signal", link: "" }, false);
    item.className = "ps-notif-item unread";

    const titleEl = document.createElement("div");
    titleEl.className = "ps-notif-title";
    titleEl.textContent = `LIVE SIGNAL: ${sig.direction} ${sig.symbol}`;

    const msgEl = document.createElement("div");
    msgEl.className = "ps-notif-msg";
    msgEl.textContent = `Entry: ${sig.entryPrice} | SL: ${sig.stopLoss} | TP: ${sig.takeProfit}`;

    const timeEl = document.createElement("div");
    timeEl.className = "ps-notif-time ps-mono";
    timeEl.textContent =
      (sig && typeof sig.createdAtFormatted === "string" && sig.createdAtFormatted.trim()) ||
      formatPortalDateTime(sig.createdAt || Date.now());

    item.appendChild(titleEl);
    item.appendChild(msgEl);
    item.appendChild(timeEl);
    list.prepend(item);
  }

  function openSignalModal(sig) {
    if (!signalModal) return;
    const isSell = String(sig.direction || "").toUpperCase() === "SELL";

    if (signalDirEl) {
      signalDirEl.textContent = isSell ? "SELL" : "BUY";
      signalDirEl.classList.toggle("ps-sig-dir--sell", isSell);
      signalDirEl.classList.toggle("ps-sig-dir--buy", !isSell);
    }
    if (signalTitleEl) signalTitleEl.textContent = String(sig.symbol || "");
    if (signalTfEl) signalTfEl.textContent = String(sig.timeframe || "H1");
    if (signalTimestampEl) {
      const formattedTs =
        (sig && typeof sig.createdAtFormatted === "string" && sig.createdAtFormatted.trim()) ||
        formatPortalDateTime(sig.createdAt || Date.now());
      signalTimestampEl.textContent = formattedTs ? `Generated: ${formattedTs}` : "Generated: —";
    }
    if (signalEntryEl) signalEntryEl.textContent = String(sig.entryPrice || "—");
    if (signalSlEl) signalSlEl.textContent = String(sig.stopLoss || "—");
    if (signalTpEl) signalTpEl.textContent = String(sig.takeProfit || "—");

    if (signalNotesEl) {
      const noteText = String(sig.notes || "").trim();
      signalNotesEl.textContent = noteText;
      signalNotesEl.hidden = !noteText;
    }

    signalModal.classList.add("open");
    signalModal.setAttribute("aria-hidden", "false");
    playSignalChime();
  }

  if (signalModal) {
    if (signalCloseBtn) signalCloseBtn.addEventListener("click", closeSignalModal);
    if (signalAckBtn) signalAckBtn.addEventListener("click", closeSignalModal);
    signalModal.addEventListener("click", (e) => {
      if (e.target === signalModal) closeSignalModal();
    });

    const copyButtons = signalModal.querySelectorAll(".ps-copy-btn[data-copy-target]");
    copyButtons.forEach((btn) => {
      btn.addEventListener("click", async () => {
        const targetId = btn.getAttribute("data-copy-target");
        const targetEl = targetId ? document.getElementById(targetId) : null;
        const val = targetEl ? targetEl.textContent.trim() : "";
        if (!val || val === "—") return;

        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(val);
          }
          if (btn.dataset.copyBusy === "1") return;
          btn.dataset.copyBusy = "1";
          const savedNodes = Array.from(btn.childNodes).map((n) => n.cloneNode(true));
          btn.textContent = "Copied";
          setTimeout(() => {
            btn.replaceChildren(...savedNodes);
            delete btn.dataset.copyBusy;
          }, 1400);
        } catch (_err) {
          // ignore clipboard permission errors
        }
      });
    });
  }

  function isFreshSignal(sig) {
    if (!sig || !sig.createdAt) return false;
    const createdMs = new Date(sig.createdAt).getTime();
    if (!Number.isFinite(createdMs)) return false;
    return Date.now() - createdMs <= FRESH_SIGNAL_MAX_AGE_MS;
  }

  async function pollLiveSignals() {
    if (!isClientPortalPage || !signalModal) return;
    try {
      const res = await fetch("/portal/api/signals/live", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;

      const data = await res.json();
      if (!data || !Array.isArray(data.signals)) return;

      let seenIds = readSeenIds();
      if (seenIds === null) {
        // First visit: silently record existing signals so historical records don't spam modals
        const initialSet = new Set(data.signals.map((s) => String(s.id)));
        writeSeenIds(initialSet);
        return;
      }

      // Silently mark stale (> 10 min old) unseen signals so they never trigger false popups
      const staleUnseen = data.signals.filter(
        (s) => s && s.id && !seenIds.has(String(s.id)) && !isFreshSignal(s)
      );
      if (staleUnseen.length > 0) {
        staleUnseen.forEach((s) => seenIds.add(String(s.id)));
        writeSeenIds(seenIds);
      }

      const freshActive = data.signals.filter(
        (s) =>
          s &&
          s.id &&
          s.status === "active" &&
          !seenIds.has(String(s.id)) &&
          isFreshSignal(s)
      );
      if (freshActive.length === 0) return;

      // Re-read storage immediately before writing to reduce cross-tab double triggers
      seenIds = readSeenIds() || new Set();
      const stillFresh = freshActive.filter(
        (s) => !seenIds.has(String(s.id)) && isFreshSignal(s)
      );
      if (stillFresh.length === 0) return;

      stillFresh.forEach((s) => seenIds.add(String(s.id)));
      writeSeenIds(seenIds);

      // Update Notification Bell for every new fresh signal, pop modal for the newest
      stillFresh
        .slice()
        .reverse()
        .forEach((s) => prependBellNotification(s));
      openSignalModal(stillFresh[0]);
    } catch (_err) {
      // Transient network errors are ignored until next poll cycle
    }
  }

  if (isClientPortalPage && signalModal) {
    pollLiveSignals();
    setInterval(pollLiveSignals, POLL_INTERVAL_MS);
  }

  // ------------------------------------------------------------
  // 4. IN-PAGE PROOF & KYC DOCUMENT VIEWER MODAL
  // ------------------------------------------------------------
  const proofModal = document.getElementById("proofViewerModal");
  const proofTitleEl = document.getElementById("proofViewerTitle");
  const proofImageEl = document.getElementById("proofViewerImage");
  const proofPdfEl = document.getElementById("proofViewerPdf");
  const proofErrorEl = document.getElementById("proofViewerError");
  const proofFallbackLink = document.getElementById("proofViewerFallbackLink");
  const proofCloseBtn = document.getElementById("proofViewerCloseBtn");
  const proofDoneBtn = document.getElementById("proofViewerDoneBtn");

  function isSafeInternalUrl(url) {
    return typeof url === "string" && /^\/(?!\/)/.test(url.trim());
  }

  function closeProofModal() {
    if (!proofModal) return;
    proofModal.classList.remove("open");
    proofModal.setAttribute("aria-hidden", "true");
    if (proofImageEl) {
      proofImageEl.hidden = true;
      proofImageEl.removeAttribute("src");
    }
    if (proofPdfEl) {
      proofPdfEl.hidden = true;
      proofPdfEl.removeAttribute("src");
    }
    if (proofErrorEl) proofErrorEl.hidden = true;
    if (proofFallbackLink) {
      proofFallbackLink.hidden = true;
      proofFallbackLink.setAttribute("href", "#");
    }
  }

  function openProofModal(url, title) {
    if (!proofModal || !isSafeInternalUrl(url)) return;
    const cleanUrl = url.trim();
    const pathOnly = cleanUrl.split("?")[0].split("#")[0].toLowerCase();
    const isPdf = pathOnly.endsWith(".pdf");

    if (proofTitleEl) {
      proofTitleEl.textContent = String(title || "Document Preview").trim() || "Document Preview";
    }
    if (proofErrorEl) proofErrorEl.hidden = true;

    if (isPdf) {
      if (proofImageEl) {
        proofImageEl.hidden = true;
        proofImageEl.removeAttribute("src");
      }
      if (proofPdfEl) {
        proofPdfEl.src = cleanUrl;
        proofPdfEl.hidden = false;
      }
      if (proofFallbackLink) {
        proofFallbackLink.href = cleanUrl;
        proofFallbackLink.hidden = false;
      }
    } else {
      if (proofPdfEl) {
        proofPdfEl.hidden = true;
        proofPdfEl.removeAttribute("src");
      }
      if (proofFallbackLink) {
        proofFallbackLink.hidden = true;
        proofFallbackLink.setAttribute("href", "#");
      }
      if (proofImageEl) {
        proofImageEl.hidden = false;
        proofImageEl.alt = String(title || "Document preview");
        proofImageEl.src = cleanUrl;
      }
    }

    proofModal.classList.add("open");
    proofModal.setAttribute("aria-hidden", "false");
    if (proofCloseBtn) proofCloseBtn.focus();
  }

  if (proofModal) {
    if (proofCloseBtn) proofCloseBtn.addEventListener("click", closeProofModal);
    if (proofDoneBtn) proofDoneBtn.addEventListener("click", closeProofModal);
    proofModal.addEventListener("click", (e) => {
      if (e.target === proofModal) closeProofModal();
    });
    if (proofImageEl) {
      proofImageEl.addEventListener("error", () => {
        if (!proofImageEl.getAttribute("src")) return;
        proofImageEl.hidden = true;
        if (proofErrorEl) proofErrorEl.hidden = false;
      });
    }

    document.addEventListener("click", (e) => {
      const trigger = e.target.closest(".js-proof-preview");
      if (!trigger) return;
      const url = trigger.getAttribute("data-proof-url") || trigger.getAttribute("href") || "";
      if (!isSafeInternalUrl(url)) return;
      e.preventDefault();
      const title = trigger.getAttribute("data-proof-title") || "Document Preview";
      openProofModal(url, title);
    });
  }

  // ------------------------------------------------------------
  // 5. CALM CORNER TOASTS, ZERO-REPLAY URL CLEANUP & ROW FOCUS
  // ------------------------------------------------------------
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
    } catch (_err) {
      // Ignore history API errors
    }
    return hadTransient;
  }

  function dismissElement(el) {
    if (!el || el.classList.contains("is-dismissing")) return;
    el.classList.add("is-dismissing");
    setTimeout(() => {
      el.remove();
    }, 280);
  }

  function attachCloseButton(el, onDismiss) {
    if (!el || el.querySelector(".ps-alert-close")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ps-alert-close";
    btn.setAttribute("aria-label", "Dismiss message");
    btn.textContent = "\u00d7";
    btn.addEventListener("click", () => {
      dismissElement(el);
      if (typeof onDismiss === "function") onDismiss();
    });
    el.appendChild(btn);
  }

  function getToastStack() {
    let stack = document.getElementById("psToastStack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "psToastStack";
      stack.className = "ps-toast-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }

  const TOAST_DEDUPE_MS = 10000;
  const recentCornerToasts =
    window.__cmRecentToasts instanceof Map ? window.__cmRecentToasts : new Map();
  window.__cmRecentToasts = recentCornerToasts;

  function extractTicketCode(text) {
    const m = String(text || "").match(/\b(?:TKT|CM)-\d+\b/i);
    return m ? m[0].toLowerCase() : "";
  }

  function showCornerToast(messageText, variant) {
    const cleanText = String(messageText || "").trim();
    if (!cleanText) return;
    const now = Date.now();
    recentCornerToasts.forEach((ts, k) => {
      if (now - ts > TOAST_DEDUPE_MS) recentCornerToasts.delete(k);
    });
    const exactKey = `${cleanText.toLowerCase()}::`;
    const ticketKey = extractTicketCode(cleanText) ? `ticket::${extractTicketCode(cleanText)}` : "";
    if (recentCornerToasts.has(exactKey) || (ticketKey && recentCornerToasts.has(ticketKey))) {
      return;
    }
    recentCornerToasts.set(exactKey, now);
    if (ticketKey) recentCornerToasts.set(ticketKey, now);

    const stack = getToastStack();
    const toast = document.createElement("div");
    const isErr = variant === "error";
    const isOk = variant === "success";
    const isInfo = variant === "info";
    toast.className = `ps-toast ${
      isErr ? "ps-toast--error" : isOk ? "ps-toast--success" : isInfo ? "ps-toast--info" : ""
    }`;
    toast.setAttribute("role", isErr ? "alert" : "status");
    toast.textContent = cleanText;

    let timer = null;
    const startTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => dismissElement(toast), 4000);
    };
    const stopTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    attachCloseButton(toast, stopTimer);
    toast.addEventListener("mouseenter", stopTimer);
    toast.addEventListener("mouseleave", startTimer);

    stack.appendChild(toast);
    startTimer();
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
        // Ignore scroll/focus fallback errors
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
    const container =
      el.closest(".form-group, .field-group, .ps-form-field, td") || el.parentElement;
    if (!container) return;
    const errs = container.querySelectorAll(".field-error");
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

  function processPortalAlerts(fromBackForward) {
    const hadTransientQuery = stripTransientParams();
    const navType = getNavType();
    const isReloadOrBack = fromBackForward || navType === "reload" || navType === "back_forward";
    const seen = readSeenToasts();
    const hasInlineErrors = Boolean(
      document.querySelector(".is-invalid, .field-error")
    );

    const portalAlerts = Array.from(document.querySelectorAll(".portal-alert"));
    portalAlerts.forEach((alertEl) => {
      if (alertEl.hasAttribute("data-static")) return;
      const isErr = alertEl.classList.contains("portal-alert--error");
      const isOk = alertEl.classList.contains("portal-alert--success");
      const isTransientInfo =
        alertEl.classList.contains("portal-alert--info") &&
        alertEl.getAttribute("data-transient") === "1";

      // Floating toasts are strictly for success/info notifications — never validation errors
      if (isErr) {
        if (hasInlineErrors) {
          alertEl.remove();
        }
        return;
      }

      if (isOk || isTransientInfo) {
        const variant = isOk ? "success" : "info";
        const msgText = alertEl.textContent.trim();
        alertEl.remove();
        if (!msgText) return;
        const hash = hashToastKey(variant, msgText);
        if ((hadTransientQuery || isReloadOrBack) && seen[hash]) {
          return;
        }
        markToastSeen(hash);
        seen[hash] = Date.now();
        showCornerToast(msgText, variant);
      }
    });

    if (hasInlineErrors) {
      focusFirstInvalidField();
    }
  }

  processPortalAlerts(false);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      const stack = document.getElementById("psToastStack");
      if (stack) stack.remove();
      processPortalAlerts(true);
    } else {
      stripTransientParams();
    }
  });

  // Calm single-pass highlight for #item-<ref> deep links
  function focusHashItem() {
    const rawHash = window.location.hash || "";
    if (!/^#item-[A-Za-z0-9_-]+$/.test(rawHash)) return;
    const target = document.getElementById(rawHash.slice(1));
    if (!target) return;

    target.classList.remove("ps-row-focus");
    void target.offsetWidth;
    target.classList.add("ps-row-focus");
    setTimeout(() => {
      try {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (_e) {
        // Ignore smooth scroll fallback errors
      }
    }, 60);
  }

  focusHashItem();
  window.addEventListener("hashchange", focusHashItem);

  // Smooth auto-scroll & single-pass gold focus highlight on Deposit Step 2
  let depositFocusTimer = null;
  function focusDepositStep2() {
    const path = (window.location.pathname || "").replace(/\/+$/, "");
    if (path !== "/portal/deposit") return;
    const params = new URLSearchParams(window.location.search || "");
    const hasMethod = Boolean((params.get("method") || "").trim());
    const hasStep2Hash = window.location.hash === "#deposit-step-2";
    if (!hasMethod && !hasStep2Hash) return;

    const step2El = document.getElementById("deposit-step-2");
    if (!step2El) return;

    step2El.classList.remove("ps-row-focus");
    void step2El.offsetWidth;
    step2El.classList.add("ps-row-focus");

    if (depositFocusTimer) clearTimeout(depositFocusTimer);
    depositFocusTimer = setTimeout(() => {
      step2El.classList.remove("ps-row-focus");
      depositFocusTimer = null;
    }, 1600);

    setTimeout(() => {
      try {
        step2El.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (_e) {
        // Ignore smooth scroll fallback errors
      }
    }, 80);
  }

  focusDepositStep2();
  window.addEventListener("hashchange", focusDepositStep2);

  // ------------------------------------------------------------
  // 6. DETAIL CHANGE REQUEST: STRUCTURED TRADING PREFERENCES UI
  // ------------------------------------------------------------
  const changeReqField = document.getElementById("changeReqField");
  const changeReqTextGroup = document.getElementById("changeReqTextGroup");
  const changeReqValue = document.getElementById("changeReqValue");
  const changeReqPrefsGroup = document.getElementById("changeReqPrefsGroup");
  const changeReqAccountType = document.getElementById("changeReqAccountType");
  const changeReqLeverage = document.getElementById("changeReqLeverage");
  const changeReqCurrency = document.getElementById("changeReqCurrency");

  function syncChangeRequestInputs() {
    if (!changeReqField || !changeReqTextGroup || !changeReqPrefsGroup) return;
    const isPrefs = changeReqField.value === "tradingPreferences";

    changeReqTextGroup.hidden = isPrefs;
    changeReqPrefsGroup.hidden = !isPrefs;

    if (changeReqValue) {
      changeReqValue.disabled = isPrefs;
      changeReqValue.required = !isPrefs;
    }

    [changeReqAccountType, changeReqLeverage, changeReqCurrency].forEach((sel) => {
      if (!sel) return;
      sel.disabled = !isPrefs;
      sel.required = isPrefs;
    });
  }

  if (changeReqField) {
    changeReqField.addEventListener("change", syncChangeRequestInputs);
    syncChangeRequestInputs();
    window.addEventListener("pageshow", syncChangeRequestInputs);
  }

  // ------------------------------------------------------------
  // 7. WITHDRAWAL EMAIL OTP SENDER (60s COOLDOWN, CSP-SAFE)
  // ------------------------------------------------------------
  const sendWithdrawOtpBtn = document.getElementById("sendWithdrawOtpBtn");
  const withdrawOtpStatus = document.getElementById("withdrawOtpStatus");
  let otpCooldownTimer = null;

  function getOtpFieldErrorEl() {
    const group = sendWithdrawOtpBtn && sendWithdrawOtpBtn.closest(".ps-otp-group");
    if (!group) return null;
    return group.querySelector('small.field-error[data-field="withdrawalOtp"]');
  }

  function setOtpStatus(msg, variant) {
    const group = sendWithdrawOtpBtn && sendWithdrawOtpBtn.closest(".ps-otp-group");
    const otpInput = group ? group.querySelector("#withdrawalOtp") : null;
    let fieldErrEl = getOtpFieldErrorEl();

    if (variant === "error") {
      // Reuse the single <small class="field-error" data-field="withdrawalOtp"> line (zero duplicates)
      if (!fieldErrEl && group && withdrawOtpStatus) {
        fieldErrEl = document.createElement("small");
        fieldErrEl.className = "field-error";
        fieldErrEl.setAttribute("data-field", "withdrawalOtp");
        group.insertBefore(fieldErrEl, withdrawOtpStatus);
      }
      if (fieldErrEl) {
        fieldErrEl.textContent = msg;
        fieldErrEl.hidden = false;
      }
      if (otpInput) {
        otpInput.classList.add("is-invalid");
        otpInput.setAttribute("aria-invalid", "true");
      }
      if (withdrawOtpStatus) {
        withdrawOtpStatus.hidden = true;
        withdrawOtpStatus.classList.remove("is-error", "is-success");
      }
      return;
    }

    if (fieldErrEl) {
      fieldErrEl.remove();
    }
    if (otpInput && variant === "success") {
      otpInput.classList.remove("is-invalid");
      otpInput.setAttribute("aria-invalid", "false");
    }
    if (!withdrawOtpStatus) return;
    withdrawOtpStatus.hidden = false;
    withdrawOtpStatus.textContent = msg;
    withdrawOtpStatus.classList.remove("is-error", "is-success");
    if (variant === "success") withdrawOtpStatus.classList.add("is-success");
  }

  function formatOtpCountdown(seconds) {
    const sec = Math.max(0, Math.floor(seconds));
    if (sec >= 60) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `${m}m ${String(s).padStart(2, "0")}s`;
    }
    return `${sec}s`;
  }

  function startOtpCooldown(seconds, locked) {
    if (!sendWithdrawOtpBtn) return;
    if (otpCooldownTimer) clearInterval(otpCooldownTimer);
    let remaining = Math.max(1, parseInt(seconds, 10) || 60);
    const labelPrefix = locked ? "Locked" : "Resend OTP";
    sendWithdrawOtpBtn.disabled = true;
    sendWithdrawOtpBtn.textContent = `${labelPrefix} (${formatOtpCountdown(remaining)})`;

    otpCooldownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(otpCooldownTimer);
        otpCooldownTimer = null;
        sendWithdrawOtpBtn.disabled = false;
        sendWithdrawOtpBtn.textContent = locked ? "Send OTP to Email" : "Resend OTP";
      } else {
        sendWithdrawOtpBtn.textContent = `${labelPrefix} (${formatOtpCountdown(remaining)})`;
      }
    }, 1000);
  }

  function setExactFieldError(fieldEl, msg) {
    if (!fieldEl) return;
    fieldEl.classList.add("is-invalid");
    fieldEl.setAttribute("aria-invalid", "true");
    const group = fieldEl.closest(".form-group") || fieldEl.parentElement;
    if (!group) return;
    const fieldName = fieldEl.getAttribute("name") || fieldEl.id || "";
    let errEl = fieldName
      ? group.querySelector(`small.field-error[data-field="${fieldName}"]`)
      : group.querySelector("small.field-error");
    if (!errEl) {
      errEl = document.createElement("small");
      errEl.className = "field-error";
      if (fieldName) errEl.setAttribute("data-field", fieldName);
      group.appendChild(errEl);
    }
    errEl.textContent = msg;
    errEl.hidden = false;
  }

  function clearExactFieldError(fieldEl) {
    if (!fieldEl) return;
    fieldEl.classList.remove("is-invalid");
    fieldEl.removeAttribute("aria-invalid");
    const group = fieldEl.closest(".form-group") || fieldEl.parentElement;
    if (!group) return;
    const fieldName = fieldEl.getAttribute("name") || fieldEl.id || "";
    const errEl = fieldName
      ? group.querySelector(`small.field-error[data-field="${fieldName}"]`)
      : group.querySelector("small.field-error");
    if (errEl) errEl.remove();
  }

  if (sendWithdrawOtpBtn) {
    const initialLockSec = parseInt(sendWithdrawOtpBtn.dataset.lockedSeconds || "0", 10);
    if (initialLockSec > 0) {
      startOtpCooldown(initialLockSec, true);
    }

    sendWithdrawOtpBtn.addEventListener("click", async () => {
      const form = sendWithdrawOtpBtn.closest("form");
      if (!form) return;

      const sourceEl = form.querySelector("#sourceMt5Login");
      const methodEl = form.querySelector("#method");
      const amountEl = form.querySelector("#amount");
      const walletEl = form.querySelector("#walletOrBankDetails");

      const sourceMt5Login = (sourceEl?.value || "").trim();
      const method = (methodEl?.value || "").trim();
      const amount = (amountEl?.value || "").trim();
      const walletOrBankDetails = (walletEl?.value || "").trim();

      [sourceEl, methodEl, amountEl, walletEl].forEach((el) => clearExactFieldError(el));

      let firstInvalid = null;
      const markInvalid = (el, message) => {
        setExactFieldError(el, message);
        if (!firstInvalid && el) firstInvalid = el;
      };

      if (!sourceMt5Login) {
        markInvalid(sourceEl, "Please select your source MT5 account.");
      }
      if (!method) {
        markInvalid(methodEl, "Please select a withdrawal method.");
      }
      const amountNum = Number(amount);
      if (!amount) {
        markInvalid(amountEl, "Please enter a withdrawal amount in USD.");
      } else if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isFinite(amountNum) || amountNum < 1 || amountNum > 1000000) {
        markInvalid(amountEl, "Enter a valid amount between $1.00 and $1,000,000.00.");
      }
      if (!walletOrBankDetails) {
        markInvalid(walletEl, "Please enter your destination wallet address or bank wire details.");
      }

      if (firstInvalid) {
        // Clear any stale OTP error so validation errors sit strictly under their own fields
        const otpErr = getOtpFieldErrorEl();
        if (otpErr) otpErr.remove();
        const otpInput = form.querySelector("#withdrawalOtp");
        if (otpInput) {
          otpInput.classList.remove("is-invalid");
          otpInput.setAttribute("aria-invalid", "false");
        }
        try {
          firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
          firstInvalid.focus({ preventScroll: true });
        } catch (_e) {
          // ignore focus fallback errors
        }
        return;
      }

      sendWithdrawOtpBtn.disabled = true;
      sendWithdrawOtpBtn.textContent = "Sending...";
      setOtpStatus("Sending verification code to your registered email...", "");

      try {
        const res = await fetch("/portal/withdraw/send-otp", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            sourceMt5Login,
            method,
            amount,
            walletOrBankDetails,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          if (data.fieldErrors && typeof data.fieldErrors === "object") {
            const fieldMap = {
              sourceMt5Login: sourceEl,
              method: methodEl,
              amount: amountEl,
              walletOrBankDetails: walletEl,
            };
            let matchedAny = false;
            Object.entries(data.fieldErrors).forEach(([key, msg]) => {
              if (fieldMap[key] && msg) {
                markInvalid(fieldMap[key], String(msg));
                matchedAny = true;
              }
            });
            if (matchedAny) {
              if (firstInvalid) {
                try {
                  firstInvalid.focus({ preventScroll: true });
                } catch (_e) {
                  // ignore
                }
              }
              setOtpStatus(
                "Enter your account, method, amount, and destination above, then request a 6-digit code.",
                ""
              );
              sendWithdrawOtpBtn.disabled = false;
              sendWithdrawOtpBtn.textContent = "Send OTP to Email";
              return;
            }
          }

          setOtpStatus(data.message || "Could not send OTP. Please check your details.", "error");
          if (res.status === 429 && data.retryAfter) {
            startOtpCooldown(data.retryAfter, Boolean(data.locked));
          } else {
            sendWithdrawOtpBtn.disabled = false;
            sendWithdrawOtpBtn.textContent = "Send OTP to Email";
          }
          return;
        }

        setOtpStatus(
          data.message || "Verification code sent. Please check your email inbox.",
          "success"
        );
        const otpInput = form.querySelector("#withdrawalOtp");
        if (otpInput) otpInput.focus();
        startOtpCooldown(data.cooldownSeconds || 60, false);
      } catch (_err) {
        setOtpStatus("Network error while sending OTP. Please try again.", "error");
        sendWithdrawOtpBtn.disabled = false;
        sendWithdrawOtpBtn.textContent = "Send OTP to Email";
      }
    });
  }

  // ------------------------------------------------------------
  // 8. DRAGGABLE WHATSAPP LAUNCHER (PRESERVED HAND-BUILT BEHAVIOR)
  // ------------------------------------------------------------
  const whatsAppBtn = document.querySelector(".whatsApp");
  const enterTagBtn = document.querySelector(".enterTagBtn");

  if (whatsAppBtn && enterTagBtn) {
    let moved = false;

    function handleMove(e) {
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const offsetX = clientX - whatsAppBtn.clientWidth / 1.5;
      const offsetY = clientY - whatsAppBtn.clientHeight / 1.5;

      const maxX = window.innerWidth - whatsAppBtn.clientWidth;
      const maxY = window.innerHeight - whatsAppBtn.clientHeight;

      const finalX = Math.min(Math.max(0, offsetX), maxX);
      const finalY = Math.min(Math.max(0, offsetY), maxY);

      moved = true;
      whatsAppBtn.style.top = finalY + "px";
      whatsAppBtn.style.left = finalX + "px";
      whatsAppBtn.style.right = "auto";
      whatsAppBtn.style.bottom = "auto";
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
      setTimeout(() => {
        enterTagBtn.style.pointerEvents = "auto";
        moved = false;
      }, 0);
    }

    function startDrag() {
      moved = false;
      window.addEventListener("mousemove", handleMove);
      window.addEventListener("touchmove", handleMove, { passive: false });
      window.addEventListener("mouseup", stopDrag);
      window.addEventListener("touchend", stopDrag);
    }

    whatsAppBtn.addEventListener("mousedown", startDrag);
    whatsAppBtn.addEventListener("touchstart", startDrag, { passive: false });
    enterTagBtn.addEventListener("click", (e) => {
      if (moved) e.preventDefault();
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setSidebarOpen(false);
      closeConfirmModal();
      closeSignalModal();
      closeProofModal();
      if (notifPanel && notifPanel.classList.contains("open")) {
        notifPanel.classList.remove("open");
        if (notifToggle) notifToggle.setAttribute("aria-expanded", "false");
      }
    }
  });

  // ------------------------------------------------------------
  // 9. GLOBAL REAL-TIME INPUT MASKS (BEFOREINPUT / INPUT / PASTE)
  // ------------------------------------------------------------
  const INVISIBLE_UNICODE_RE = /[\u0000-\u001F\u007F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
  const NAME_FORBIDDEN_RE = /[0-9<>{}$;=]/g;

  function stripInvisibleKeepNewlines(value) {
    return String(value || "").replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "");
  }

  function allowWireSpacesFor(el) {
    if (!el || el.getAttribute("data-allow-wire-spaces") !== "1") return false;
    const form = el.closest("form");
    const methodEl = form ? form.querySelector("#method") : null;
    return Boolean(methodEl && String(methodEl.value || "").toUpperCase() === "WIRE");
  }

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

  function sanitizeWalletValue(raw, allowSpaces) {
    if (allowSpaces) {
      return stripInvisibleKeepNewlines(raw);
    }
    return String(raw || "").replace(INVISIBLE_UNICODE_RE, "").replace(/\s+/g, "");
  }

  function applyMaskToElement(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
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
      next = sanitizeWalletValue(original, allowWireSpacesFor(el));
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
        // Ignore selectionRange errors on unsupported input types
      }
    }
  }

  document.addEventListener("beforeinput", (e) => {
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
        if (candidate.indexOf(".", dotIdx + 1) !== -1) {
          e.preventDefault();
          return;
        }
        if (candidate.slice(dotIdx + 1).length > maxDecimals) {
          e.preventDefault();
          return;
        }
      }
    } else if (el.classList.contains("js-digits-only")) {
      if (/\D/.test(data)) {
        e.preventDefault();
      }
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
        if (before.trim().length > 0 || (after.includes("+")) || (data.indexOf("+") !== data.lastIndexOf("+"))) {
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
      const allowSpaces = allowWireSpacesFor(el);
      if (!allowSpaces && (/\s/.test(data) || INVISIBLE_UNICODE_RE.test(data))) {
        INVISIBLE_UNICODE_RE.lastIndex = 0;
        e.preventDefault();
      } else {
        INVISIBLE_UNICODE_RE.lastIndex = 0;
      }
    }
  });

  document.addEventListener("input", (e) => applyMaskToElement(e.target));
  document.addEventListener("paste", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (
      !el.classList.contains("js-decimal-input") &&
      !el.classList.contains("js-digits-only") &&
      !el.classList.contains("js-phone-input") &&
      !el.classList.contains("js-name-input") &&
      !el.classList.contains("js-wallet-input")
    ) {
      return;
    }
    setTimeout(() => applyMaskToElement(el), 0);
  });

  document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "method") {
      const form = e.target.closest("form");
      const walletEl = form ? form.querySelector("#walletOrBankDetails") : null;
      if (walletEl) applyMaskToElement(walletEl);
    }
  });

  // ------------------------------------------------------------
  // 10. UNIFIED REAL-TIME LIVE SYNC (NOTIFICATIONS, BADGES, STATUS)
  // ------------------------------------------------------------
  const currentPath = (window.location.pathname || "").replace(/\/+$/, "") || "/";
  const isPortalArea = currentPath.startsWith("/portal") || currentPath.startsWith("/admin");
  const isAdminArea =
    (document.body && document.body.getAttribute("data-portal-role") === "admin") ||
    currentPath.startsWith("/admin");
  const LIVE_SYNC_EXCLUDED = new Set(["/portal/support", "/admin/support"]);
  const isSupportPath =
    LIVE_SYNC_EXCLUDED.has(currentPath) ||
    currentPath.startsWith("/portal/support/") ||
    currentPath.startsWith("/admin/support/");
  const shouldAutoSyncPage = isPortalArea && !isSupportPath;

  let liveStateInFlight = false;
  let liveStateInitialized = false;
  let knownNotifIds = new Set();
  let lastPageSignature = null;
  let pendingReloadReason = "";
  let liveReloadTimer = null;

  function isUserBusy() {
    const activeModal = document.querySelector(
      ".ps-modal.open, .ps-modal.is-open, .ps-modal-backdrop.open, .ps-modal-backdrop.is-open, dialog[open], #syncBalanceModal.open, #syncBalanceModal.is-open, #assignMt5Modal.open, #assignMt5Modal.is-open, #portalConfirmModal.open, #proofViewerModal.open, #liveSignalAlertModal.open"
    );
    if (activeModal) return true;
    const active = document.activeElement;
    if (!active) return false;
    const tag = (active.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      const type = (active.getAttribute("type") || "").toLowerCase();
      if (type !== "button" && type !== "submit") return true;
    }
    if (active.isContentEditable) return true;
    return false;
  }

  let pendingAutoReload = false;
  let previousBadgeCounts = null;

  const BADGE_INCREASE_LABELS = {
    deposits: { text: "New Deposit Request", variant: "info" },
    withdrawals: { text: "New Withdrawal Request", variant: "info" },
    transfers: { text: "New Internal Transfer", variant: "info" },
    kyc: { text: "New KYC Verification Request", variant: "info" },
    mt5Syncs: { text: "MT5 Password Sync Required", variant: "info" },
    changeRequests: { text: "New Profile Change Request", variant: "info" },
    securityAlerts: { text: "New Security Alert", variant: "error" },
    openTickets: { text: "New Support Message", variant: "info" },
    unreadSecurityEvents: { text: "New Security Alert", variant: "error" },
    unreadTickets: { text: "New Support Message", variant: "success" },
    mt5SyncPendingCount: { text: "MT5 Password Sync Pending", variant: "info" },
    kycPendingCount: { text: "KYC Verification Pending", variant: "info" },
    activeSignalsCount: { text: "New Trading Signal Posted", variant: "success" },
  };

  function showLiveSyncBanner(text, autoReload) {
    let banner = document.getElementById("psLiveSyncBanner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "psLiveSyncBanner";
      banner.className = "ps-live-sync-banner";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      document.body.appendChild(banner);
    }

    banner.replaceChildren();
    const dot = document.createElement("span");
    dot.className = "ps-live-sync-dot";
    dot.setAttribute("aria-hidden", "true");
    const msg = document.createElement("span");
    msg.textContent = text;
    banner.appendChild(dot);
    banner.appendChild(msg);

    if (!autoReload) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ps-live-sync-btn";
      btn.textContent = "Refresh Now";
      btn.addEventListener("click", () => window.location.reload());
      banner.appendChild(btn);
    }
    banner.classList.add("is-visible");
  }

  function triggerLivePageRefresh(reason) {
    if (!shouldAutoSyncPage) return;
    if (liveReloadTimer) return;
    const chatDrawerOpen = Boolean(
      document.querySelector("#cmLiveChatDrawer:not([hidden]), #cmAdminChatDrawer:not([hidden])")
    );
    if (isUserBusy() || chatDrawerOpen) {
      pendingAutoReload = true;
      pendingReloadReason = reason || "Status updated";
      showLiveSyncBanner(`${pendingReloadReason} — will refresh automatically when done`, false);
      return;
    }
    pendingAutoReload = false;
    pendingReloadReason = "";
    showLiveSyncBanner(`${reason || "Status updated"} — Syncing...`, true);
    liveReloadTimer = setTimeout(() => {
      window.location.reload();
    }, 350);
  }

  function flushPendingReloadIfIdle() {
    if (!pendingAutoReload || !shouldAutoSyncPage || liveReloadTimer) return;
    setTimeout(() => {
      if (pendingAutoReload && !isUserBusy() && !liveReloadTimer) {
        triggerLivePageRefresh(pendingReloadReason || "Status updated");
      }
    }, 120);
  }

  function updateBellFromLiveState(unreadCount, notifications) {
    if (!notifToggle || !notifPanel) return;
    const count = Math.max(0, Number(unreadCount || 0));

    let badge = notifToggle.querySelector(".ps-badge");
    if (count > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "ps-badge";
        notifToggle.appendChild(badge);
      }
      badge.textContent = count > 99 ? "99+" : String(count);
    } else if (badge) {
      badge.remove();
    }

    const headSpan = notifPanel.querySelector(".ps-notif-head span");
    if (headSpan) {
      headSpan.textContent = `Notifications (${count} unread)`;
    }

    const list = notifPanel.querySelector(".ps-notif-list");
    if (!list || !Array.isArray(notifications)) return;

    const frag = document.createDocumentFragment();
    if (notifications.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ps-notif-empty";
      empty.textContent = "You are all caught up.";
      frag.appendChild(empty);
    } else {
      notifications.slice(0, 8).forEach((n) => {
        const a = document.createElement("a");
        const safeOpen =
          typeof n.openHref === "string" && /^\/(?!\/)/.test(n.openHref)
            ? n.openHref
            : typeof n.href === "string" && /^\/(?!\/)/.test(n.href)
            ? n.href
            : isAdminArea
            ? "/admin/deposits"
            : "/portal/history";
        a.href = safeOpen;
        a.className = `ps-notif-item${n.isRead ? "" : " unread"}`;

        const titleEl = document.createElement("div");
        titleEl.className = "ps-notif-title";
        titleEl.textContent = String(n.title || "Notification");

        const msgEl = document.createElement("div");
        msgEl.className = "ps-notif-msg";
        msgEl.textContent = String(n.message || "");

        a.appendChild(titleEl);
        a.appendChild(msgEl);

        if (n.createdAtFormatted) {
          const timeEl = document.createElement("div");
          timeEl.className = "ps-notif-time ps-mono";
          timeEl.textContent = String(n.createdAtFormatted);
          a.appendChild(timeEl);
        }
        frag.appendChild(a);
      });
    }
    list.replaceChildren(frag);
  }

  function updateAdminSidebarBadges(badges) {
    if (!badges || typeof badges !== "object") return;
    document
      .querySelectorAll(".ps-nav-badge[data-live-badge], .ps-nav-badge[data-badge-key]")
      .forEach((el) => {
        const key = el.getAttribute("data-live-badge") || el.getAttribute("data-badge-key");
        if (!key || !Object.prototype.hasOwnProperty.call(badges, key)) return;
        const num = Math.max(0, Number(badges[key] || 0));
        if (num > 0) {
          el.textContent = num > 99 ? "99+" : String(num);
          el.hidden = false;
          el.removeAttribute("hidden");
        } else {
          el.textContent = "0";
          el.hidden = true;
          el.setAttribute("hidden", "");
        }
      });

    if (Object.prototype.hasOwnProperty.call(badges, "hasNewSignals")) {
      const showNew = Boolean(
        badges.hasNewSignals && Number(badges.activeSignalsCount || 0) > 0
      );
      document.querySelectorAll("[data-live-new-signals]").forEach((el) => {
        el.hidden = !showNew;
        if (showNew) {
          el.removeAttribute("hidden");
        } else {
          el.setAttribute("hidden", "");
        }
      });
    }
  }

  function classifyNotificationToastVariant(note) {
    const text = `${note.title || ""} ${note.message || ""}`.toLowerCase();
    if (/reject|declin|block|lock|fail|alert|security|reset/.test(text)) {
      return /reset/.test(text) ? "info" : "error";
    }
    if (/approv|verif|complet|assign|sync/.test(text)) {
      return "success";
    }
    return "info";
  }

  async function pollLiveState() {
    if (!isPortalArea || document.hidden || liveStateInFlight) return;
    liveStateInFlight = true;
    try {
      const res = await fetch(`/portal/api/live-state?_t=${Date.now()}`, {
        method: "GET",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Cache-Control": "no-cache",
        },
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.success) return;

      const notifications = Array.isArray(data.latestNotifications)
        ? data.latestNotifications
        : [];
      updateBellFromLiveState(data.unreadNotificationsCount, notifications);

      const activeBadges =
        data.role === "admin" && data.adminBadges
          ? data.adminBadges
          : data.clientBadges || null;
      if (activeBadges) {
        updateAdminSidebarBadges(activeBadges);
      }

      const assignedLoginsSig = Array.isArray(data.assignedLogins)
        ? data.assignedLogins.join(",")
        : "";

      const nextSignature =
        typeof data.stateSignature === "string" && data.stateSignature.length > 0
          ? data.stateSignature
          : data.role === "admin" && data.adminBadges
            ? [
                data.adminBadges.deposits,
                data.adminBadges.withdrawals,
                data.adminBadges.transfers,
                data.adminBadges.kyc,
                data.adminBadges.mt5Syncs,
                data.adminBadges.changeRequests,
                data.adminBadges.securityAlerts,
                data.adminBadges.contactMessages || 0,
                data.latestAssignedLogin || "",
              ].join("|")
            : [
                data.kycStatus || "",
                data.accountStatus || "",
                assignedLoginsSig,
                data.mt5SyncSignature || "",
                Number(data.totalAvailableBalance || 0).toFixed(2),
                Number(data.pendingDeposits || 0),
                Number(data.pendingWithdrawals || 0),
                Number(data.pendingTransfers || 0),
                Number(data.clientBadges?.unreadSecurityEvents || 0),
                String(data.latestSignalId || ""),
              ].join("|");

      if (!liveStateInitialized) {
        notifications.forEach((n) => {
          if (n && n.id) knownNotifIds.add(String(n.id));
        });
        if (activeBadges) previousBadgeCounts = { ...activeBadges };
        lastPageSignature = nextSignature;
        liveStateInitialized = true;
        return;
      }

      const brandNewUnread = notifications.filter(
        (n) => n && n.id && !n.isRead && !knownNotifIds.has(String(n.id))
      );
      notifications.forEach((n) => {
        if (n && n.id) knownNotifIds.add(String(n.id));
      });
      if (knownNotifIds.size > 100) {
        knownNotifIds = new Set(Array.from(knownNotifIds).slice(-60));
      }

      function isSupportNotif(n) {
        if (!n) return false;
        const type = String(n.type || "").toLowerCase();
        const href = String(n.href || "").toLowerCase();
        const title = String(n.title || "");
        return (
          type === "support" ||
          href.includes("/portal/support") ||
          href.includes("/admin/support") ||
          /live chat|support reply|support ticket/i.test(title)
        );
      }

      function isSupportChatOpenForNotif(n) {
        if (document.hidden === true) return false;
        const state = window.__cmChatActiveState || {};
        const combined = `${n ? n.title || "" : ""} ${n ? n.message || "" : ""} ${n ? n.href || "" : ""}`;
        const codeMatch = combined.match(/\b(?:TKT|CM)-\d+\b/i);
        const notifCode = codeMatch ? codeMatch[0].toUpperCase() : "";

        if (isAdminArea) {
          const aDrawer = document.getElementById("cmAdminChatDrawer");
          const aConv = document.getElementById("cmAdminChatConvView");
          if (aDrawer && !aDrawer.hidden && aConv && !aConv.hidden) {
            const activeCode = String(state.adminTicketCode || "").toUpperCase();
            if (!notifCode || !activeCode || notifCode === activeCode) return true;
          }
          if (isSupportPath) {
            const deskCode = String(state.adminDeskTicketCode || "").toUpperCase();
            if (!notifCode || !deskCode || notifCode === deskCode) return true;
          }
          return false;
        }

        const cDrawer = document.getElementById("cmLiveChatDrawer");
        if (cDrawer && !cDrawer.hidden) return true;
        if (isSupportPath) return true;
        return false;
      }

      let toasted = false;
      brandNewUnread.slice(0, 3).reverse().forEach((n) => {
        if (isSupportNotif(n) && isSupportChatOpenForNotif(n)) {
          const markUrl =
            n.openHref || `/portal/notifications/${encodeURIComponent(String(n.id))}/open`;
          fetch(markUrl, {
            method: "GET",
            credentials: "same-origin",
            redirect: "manual",
          }).catch(() => {});
          return;
        }
        const label = n.title ? `${n.title}` : "New notification received";
        showCornerToast(label, classifyNotificationToastVariant(n));
        toasted = true;
      });

      if (!toasted && activeBadges && previousBadgeCounts) {
        const chatOpenGeneric = isSupportChatOpenForNotif(null);
        for (const [k, meta] of Object.entries(BADGE_INCREASE_LABELS)) {
          if ((k === "openTickets" || k === "unreadTickets") && chatOpenGeneric) continue;
          const prev = Number(previousBadgeCounts[k] || 0);
          const curr = Number(activeBadges[k] || 0);
          if (curr > prev) {
            showCornerToast(meta.text, meta.variant);
            break;
          }
        }
      }
      if (activeBadges) previousBadgeCounts = { ...activeBadges };

      if (lastPageSignature !== null && nextSignature !== lastPageSignature) {
        lastPageSignature = nextSignature;
        triggerLivePageRefresh("Live update detected");
      } else if (pendingAutoReload && !isUserBusy()) {
        triggerLivePageRefresh(pendingReloadReason || "Live update detected");
      }
    } catch (_err) {
      // Transient network errors are ignored until next poll cycle
    } finally {
      liveStateInFlight = false;
    }
  }

  // ============================================================
  // INTERNAL TRANSFER: AUTO-EXCLUDE SOURCE ACCOUNT FROM DEST
  // ============================================================
  function initTransferAccountExclusion() {
    const fromSelect = document.getElementById("fromMt5Login");
    const toSelect = document.getElementById("toMt5Login");
    if (!fromSelect || !toSelect) return;

    const syncDestinationOptions = (autoPickNext) => {
      const fromVal = String(fromSelect.value || "").trim();
      const opts = Array.from(toSelect.options);
      let firstValidOpt = null;

      opts.forEach((opt) => {
        const val = String(opt.value || "").trim();
        if (!val) {
          opt.disabled = false;
          opt.hidden = false;
          return;
        }
        const isSameAsFrom = Boolean(fromVal) && val === fromVal;
        opt.disabled = isSameAsFrom;
        opt.hidden = isSameAsFrom;
        if (!isSameAsFrom && !firstValidOpt) {
          firstValidOpt = opt;
        }
      });

      const currentTo = String(toSelect.value || "").trim();
      const invalidCurrent =
        Boolean(fromVal) && currentTo === fromVal;

      if (invalidCurrent || (autoPickNext && fromVal && !currentTo && firstValidOpt)) {
        toSelect.value = firstValidOpt ? firstValidOpt.value : "";
      }
    };

    fromSelect.addEventListener("change", () => syncDestinationOptions(true));
    toSelect.addEventListener("change", () => syncDestinationOptions(false));
    syncDestinationOptions(false);
  }

  // ============================================================
  // REUSABLE INSTANT SECTION SEARCH + FILTER TAB PILLS
  // ============================================================
  function initSectionSearch() {
    const boundInputs = new Set();

    function createFilterController({ target, input, countEl, tabsEl }) {
      const isTable = target.tagName && target.tagName.toUpperCase() === "TABLE";
      const listHost = isTable ? target.querySelector("tbody") || target : target;
      const pills = tabsEl
        ? Array.from(tabsEl.querySelectorAll("[data-filter-status]"))
        : [];
      const defaultStatus = tabsEl
        ? String(tabsEl.getAttribute("data-default-status") || "all").trim().toLowerCase()
        : "all";
      let activeStatus = defaultStatus || "all";

      const getItems = () => {
        if (isTable) {
          return Array.from(listHost.querySelectorAll(":scope > tr")).filter(
            (row) => !row.classList.contains("js-search-empty-row")
          );
        }
        return Array.from(listHost.children).filter(
          (el) => !el.classList.contains("js-search-empty-msg")
        );
      };

      const itemMatchesStatus = (item, status) => {
        if (!status || status === "all") return true;
        const allowed = status
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const itemStatus = String(item.getAttribute("data-status") || "")
          .trim()
          .toLowerCase();
        return allowed.includes(itemStatus);
      };

      const ensureEmptyEl = () => {
        if (isTable) {
          let emptyRow = listHost.querySelector(":scope > tr.js-search-empty-row");
          if (!emptyRow) {
            emptyRow = document.createElement("tr");
            emptyRow.className = "js-search-empty-row";
            emptyRow.hidden = true;
            const td = document.createElement("td");
            const colCount = target.querySelectorAll("thead th").length || 1;
            td.setAttribute("colspan", String(colCount));
            td.className = "ps-search-empty-cell";
            td.textContent = "No matching records";
            emptyRow.appendChild(td);
            listHost.appendChild(emptyRow);
          }
          return emptyRow;
        }
        let emptyDiv = listHost.querySelector(":scope > .js-search-empty-msg");
        if (!emptyDiv) {
          emptyDiv = document.createElement("div");
          emptyDiv.className = "js-search-empty-msg ps-search-empty-card";
          emptyDiv.hidden = true;
          emptyDiv.textContent = "No matching records";
          listHost.appendChild(emptyDiv);
        }
        return emptyDiv;
      };

      const updatePillCounts = (items) => {
        if (!pills.length) return;
        pills.forEach((pill) => {
          const st = String(pill.getAttribute("data-filter-status") || "all")
            .trim()
            .toLowerCase();
          const isActive = st === activeStatus;
          pill.classList.toggle("is-active", isActive);
          pill.setAttribute("aria-selected", isActive ? "true" : "false");
          const badge = pill.querySelector(".ps-filter-pill-count");
          if (badge) {
            const totalForStatus = items.filter((it) => itemMatchesStatus(it, st)).length;
            badge.textContent = String(totalForStatus);
          }
        });
      };

      const applyFilter = () => {
        const query = input ? String(input.value || "").trim().toLowerCase() : "";
        const items = getItems();
        let tabTotal = 0;
        let visibleCount = 0;

        items.forEach((item) => {
          const statusOk = itemMatchesStatus(item, activeStatus);
          if (statusOk) tabTotal += 1;

          let queryOk = true;
          if (query && statusOk) {
            const haystack = (
              item.getAttribute("data-search-text") || item.textContent || ""
            )
              .replace(/\s+/g, " ")
              .toLowerCase();
            queryOk = haystack.includes(query);
          }

          const show = statusOk && queryOk;
          item.hidden = !show;
          if (show) {
            item.removeAttribute("hidden");
            visibleCount += 1;
          } else {
            item.setAttribute("hidden", "");
          }
        });

        updatePillCounts(items);

        const emptyEl = ensureEmptyEl();
        const showEmpty = visibleCount === 0 && (items.length > 0 || activeStatus !== "all" || Boolean(query));
        if (showEmpty) {
          const msg = query
            ? "No matching records in this tab"
            : activeStatus === "all"
              ? "No records found."
              : `No ${activeStatus} records.`;
          const cell = emptyEl.querySelector("td") || emptyEl;
          cell.textContent = msg;
          emptyEl.hidden = false;
          emptyEl.removeAttribute("hidden");
        } else {
          emptyEl.hidden = true;
          emptyEl.setAttribute("hidden", "");
        }

        if (countEl) {
          countEl.textContent = query
            ? `${visibleCount} / ${tabTotal}`
            : String(tabTotal);
        }
      };

      if (pills.length) {
        pills.forEach((pill) => {
          pill.addEventListener("click", () => {
            activeStatus = String(pill.getAttribute("data-filter-status") || "all")
              .trim()
              .toLowerCase();
            applyFilter();
          });
        });
      }

      if (input) {
        boundInputs.add(input);
        input.addEventListener("input", applyFilter);
        input.addEventListener("search", applyFilter);
        input.addEventListener("keydown", (e) => {
          if (e.key === "Escape" && input.value) {
            e.stopPropagation();
            input.value = "";
            applyFilter();
          }
        });
      }

      if (tabsEl || (input && input.value)) {
        applyFilter();
      }
    }

    // 1. Initialize unified filter-tab + scoped-search groups
    document.querySelectorAll(".js-filter-tabs[data-target-table]").forEach((tabsEl) => {
      const targetSel = tabsEl.getAttribute("data-target-table");
      const target = targetSel ? document.querySelector(targetSel) : null;
      if (!target) return;
      const searchSel = tabsEl.getAttribute("data-search-input");
      const input = searchSel ? document.querySelector(searchSel) : null;
      const countSel = tabsEl.getAttribute("data-count-target");
      const countEl = countSel ? document.querySelector(countSel) : null;
      createFilterController({ target, input, countEl, tabsEl });
    });

    // 2. Initialize standalone .js-section-search inputs not already bound to tabs
    document.querySelectorAll("input.js-section-search[data-target-table]").forEach((input) => {
      if (boundInputs.has(input)) return;
      const targetSel = input.getAttribute("data-target-table");
      const target = targetSel ? document.querySelector(targetSel) : null;
      if (!target) return;
      const countSel = input.getAttribute("data-count-target");
      const countEl = countSel ? document.querySelector(countSel) : null;
      createFilterController({ target, input, countEl, tabsEl: null });
    });
  }

  initTransferAccountExclusion();
  initSectionSearch();

  if (isPortalArea) {
    pollLiveState();
    setInterval(pollLiveState, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pollLiveState();
    });
    window.addEventListener("focus", () => {
      if (!document.hidden) pollLiveState();
    });
    document.addEventListener("focusout", flushPendingReloadIfIdle);
    document.addEventListener("click", flushPendingReloadIfIdle);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") flushPendingReloadIfIdle();
    });
  }
})();

