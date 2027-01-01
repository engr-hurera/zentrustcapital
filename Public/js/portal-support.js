(function () {
  "use strict";

  if (window.__cmSupportWidgetInit) return;
  window.__cmSupportWidgetInit = true;

  const CHAT_POLL_MS = 1500;
  const THREADS_POLL_OPEN_MS = 4000;
  const THREADS_POLL_BG_MS = 6000;
  const TYPING_PING_INTERVAL_MS = 2500;
  const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
  const ALLOWED_SCREENSHOT_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
  const ALLOWED_SCREENSHOT_EXT_RE = /\.(png|jpe?g|webp)$/i;
  const SCREENSHOT_ERR_MSG = "Only PNG, JPG, or WEBP screenshots up to 5MB are allowed.";
  const MUTE_KEY = "cm_chat_muted_v1";

  // ============================================================
  // SHARED HELPERS (STRICTLY XSS-SAFE, ZERO innerHTML)
  // ============================================================

  function isMuted() {
    try {
      return window.localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      return false;
    }
  }

  function setMuted(val) {
    try {
      window.localStorage.setItem(MUTE_KEY, val ? "1" : "0");
    } catch {
      // ignore storage restrictions
    }
    syncMuteButtons();
  }

  function syncMuteButtons() {
    const muted = isMuted();
    document.querySelectorAll(".js-chat-mute-toggle").forEach((btn) => {
      btn.setAttribute("aria-pressed", muted ? "true" : "false");
      btn.setAttribute("title", muted ? "Unmute notification chime" : "Mute notification chime");
      const icon = btn.querySelector("i");
      if (icon) {
        icon.className = muted ? "fa fa-volume-off" : "fa fa-volume-up";
      }
      btn.classList.toggle("is-muted", muted);
    });
  }

  let _audioCtx = null;
  function playChatChime() {
    if (isMuted()) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!_audioCtx) _audioCtx = new AudioCtx();
      if (_audioCtx.state === "suspended") {
        _audioCtx.resume().catch(() => {});
      }
      const now = _audioCtx.currentTime;
      const osc = _audioCtx.createOscillator();
      const gain = _audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(784, now);
      osc.frequency.exponentialRampToValueAtTime(1046, now + 0.11);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain);
      gain.connect(_audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    } catch {
      // browser autoplay policy may suppress audio until interaction
    }
  }

  const TOAST_DEDUPE_MS = 10000;
  const recentToasts =
    window.__cmRecentToasts instanceof Map ? window.__cmRecentToasts : new Map();
  window.__cmRecentToasts = recentToasts;

  const chatActiveState = window.__cmChatActiveState || {
    clientDrawerOpen: false,
    clientTicketId: "",
    clientTicketCode: "",
    adminDrawerOpen: false,
    adminConvOpen: false,
    adminTicketId: "",
    adminTicketCode: "",
    adminDeskOpen: false,
    adminDeskTicketId: "",
    adminDeskTicketCode: "",
  };
  window.__cmChatActiveState = chatActiveState;

  function pruneRecentToasts(now) {
    recentToasts.forEach((ts, key) => {
      if (now - ts > TOAST_DEDUPE_MS) recentToasts.delete(key);
    });
  }

  function markOrCheckToastDuplicate(title, body, ticketCode) {
    const now = Date.now();
    pruneRecentToasts(now);
    const normTitle = String(title || "").trim().toLowerCase();
    const normBody = String(body || "").trim().toLowerCase();
    const normCode = String(ticketCode || "").trim().toLowerCase();
    const exactKey = `${normTitle}::${normBody}`;
    const codeKey = normCode ? `ticket::${normCode}` : "";
    if (recentToasts.has(exactKey)) return true;
    if (codeKey && recentToasts.has(codeKey)) return true;
    recentToasts.set(exactKey, now);
    if (codeKey) recentToasts.set(codeKey, now);
    return false;
  }

  function isTicketCurrentlyOpenOnScreen({ ticketId, ticketCode, viewerRole }) {
    if (document.hidden === true) return false;
    const tid = String(ticketId || "").trim();
    const tcode = String(ticketCode || "").trim().toUpperCase();

    if (viewerRole === "user") {
      const cDrawer = document.getElementById("cmLiveChatDrawer");
      if (cDrawer && !cDrawer.hidden) {
        const curId = String(chatActiveState.clientTicketId || "").trim();
        const curCode = String(chatActiveState.clientTicketCode || "").trim().toUpperCase();
        if ((!tid && !tcode) || (tid && curId && tid === curId) || (tcode && curCode && tcode === curCode)) {
          return true;
        }
      }
      if (tid) {
        const openCards = document.querySelectorAll("details.ps-ticket-card[open]");
        for (const card of openCards) {
          if (card.getAttribute("data-ticket-id") === tid) return true;
        }
      }
      return false;
    }

    if (viewerRole === "admin") {
      const aDrawer = document.getElementById("cmAdminChatDrawer");
      const aConv = document.getElementById("cmAdminChatConvView");
      if (aDrawer && !aDrawer.hidden && aConv && !aConv.hidden) {
        const curId = String(chatActiveState.adminTicketId || "").trim();
        const curCode = String(chatActiveState.adminTicketCode || "").trim().toUpperCase();
        if ((tid && curId && tid === curId) || (tcode && curCode && tcode === curCode)) {
          return true;
        }
      }
      if (chatActiveState.adminDeskOpen) {
        const curId = String(chatActiveState.adminDeskTicketId || "").trim();
        const curCode = String(chatActiveState.adminDeskTicketCode || "").trim().toUpperCase();
        if ((tid && curId && tid === curId) || (tcode && curCode && tcode === curCode)) {
          return true;
        }
      }
    }
    return false;
  }

  function shouldNotifyForTicket({ ticketId, ticketCode, senderRole, viewerRole }) {
    if (senderRole && viewerRole && String(senderRole) === String(viewerRole)) {
      return false;
    }
    if (document.hidden === true) return true;
    return !isTicketCurrentlyOpenOnScreen({ ticketId, ticketCode, viewerRole });
  }

  function getOrCreateToastStack() {
    let stack = document.getElementById("cmChatToastStack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "cmChatToastStack";
      stack.className = "cm-chat-toast-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }

  function showChatToast(title, body, opts) {
    const cleanTitle = String(title || "New message").trim();
    const cleanBody = String(body || "").slice(0, 96).trim();
    const ticketCode = (opts && opts.ticketCode) || "";
    if (!(opts && opts.skipDedupe)) {
      if (markOrCheckToastDuplicate(cleanTitle, cleanBody, ticketCode)) return false;
    }

    const stack = getOrCreateToastStack();
    const toast = document.createElement("div");
    toast.className = "cm-chat-toast";
    toast.setAttribute("role", "status");

    const titleEl = document.createElement("strong");
    titleEl.textContent = cleanTitle;
    const bodyEl = document.createElement("span");
    bodyEl.textContent = cleanBody;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cm-chat-toast-close";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => toast.remove());

    const textWrap = document.createElement("div");
    textWrap.className = "cm-chat-toast-text";
    textWrap.append(titleEl, bodyEl);
    toast.append(textWrap, closeBtn);
    stack.appendChild(toast);

    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 4500);
    return true;
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".js-chat-mute-toggle");
    if (!btn) return;
    e.preventDefault();
    setMuted(!isMuted());
  });
  syncMuteButtons();

  function validateScreenshotFile(file) {
    if (!file) return { valid: true, file: null };
    const mime = String(file.type || "").toLowerCase();
    const name = String(file.name || "");
    if (!ALLOWED_SCREENSHOT_MIMES.has(mime) || !ALLOWED_SCREENSHOT_EXT_RE.test(name)) {
      return { valid: false, error: SCREENSHOT_ERR_MSG };
    }
    if (typeof file.size !== "number" || file.size <= 0 || file.size > MAX_SCREENSHOT_BYTES) {
      return { valid: false, error: SCREENSHOT_ERR_MSG };
    }
    return { valid: true, file };
  }

  function scrollToBottom(el, smooth) {
    if (!el) return;
    try {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
    } catch {
      el.scrollTop = el.scrollHeight;
    }
  }

  function isNearBottom(el, px) {
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < (px || 120);
  }

  function isSafeInternalUrl(url) {
    return typeof url === "string" && /^\/(?!\/)/.test(url.trim());
  }

  function buildMessageBubble(msg, viewerRole, ticketCode, compact) {
    const isMine = msg.senderRole === viewerRole;
    const bubble = document.createElement("div");
    if (compact) {
      bubble.className = "cm-chat-msg " + (isMine ? "is-mine" : "is-theirs");
      if (msg.id) bubble.setAttribute("data-wmsg-id", String(msg.id));
      if (msg.tempId) bubble.setAttribute("data-wmsg-temp", String(msg.tempId));
    } else {
      bubble.className =
        "ps-msg-bubble ps-chat-bubble " +
        (isMine ? "ps-chat-bubble--mine" : "ps-chat-bubble--theirs") +
        (msg.senderRole === "admin" ? " ps-msg-bubble--admin" : " ps-msg-bubble--user");
      if (msg.id) bubble.setAttribute("data-msg-id", String(msg.id));
    }

    const meta = document.createElement("div");
    meta.className = compact ? "cm-chat-msg-meta" : "ps-msg-meta";

    const nameEl = document.createElement("strong");
    if (isMine) {
      nameEl.textContent = viewerRole === "admin" ? `${msg.senderName || "Support"} (You)` : "You";
    } else if (msg.senderRole === "admin") {
      nameEl.textContent = compact
        ? String(msg.senderName || "Support Team")
        : `${msg.senderName || "Support Team"} · Support Team`;
    } else {
      nameEl.textContent = String(msg.senderName || "Client");
    }

    const timeEl = document.createElement("span");
    if (!compact) timeEl.className = "ps-mono ps-time-cell";
    timeEl.textContent = String(msg.createdAtFormatted || "Just now");

    const metaRight = document.createElement("span");
    metaRight.className = "ps-msg-meta-right";
    metaRight.appendChild(timeEl);

    if (msg.id) {
      const replySender = isMine
        ? (viewerRole === "admin" ? `${msg.senderName || "Support"} (You)` : "You")
        : (msg.senderRole === "admin" ? String(msg.senderName || "Support Team") : String(msg.senderName || "Client"));
      const rawSnippet = String(msg.body || (msg.attachmentUrl ? "Screenshot attachment" : ""))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      const replyBtn = document.createElement("button");
      replyBtn.type = "button";
      replyBtn.className = "cm-reply-btn js-reply-msg";
      replyBtn.setAttribute("data-reply-id", String(msg.id));
      replyBtn.setAttribute("data-reply-sender", replySender);
      replyBtn.setAttribute("data-reply-snippet", rawSnippet);
      replyBtn.setAttribute("aria-label", "Reply to this message");
      replyBtn.setAttribute("title", "Reply to this message");
      replyBtn.textContent = "↩";
      metaRight.appendChild(replyBtn);
    }

    meta.append(nameEl, metaRight);
    bubble.appendChild(meta);

    if (msg.replyTo && (msg.replyTo.snippet || msg.replyTo.senderName)) {
      const quoteEl = document.createElement("div");
      quoteEl.className = "cm-msg-quote";
      const qSender = document.createElement("strong");
      qSender.textContent = String(msg.replyTo.senderName || "Message");
      const qText = document.createElement("span");
      qText.textContent = String(msg.replyTo.snippet || "Attachment");
      quoteEl.append(qSender, qText);
      bubble.appendChild(quoteEl);
    }

    const bodyText = String(msg.body || "");
    if (bodyText) {
      const textEl = document.createElement("p");
      textEl.className = compact ? "cm-chat-msg-text" : "ps-msg-text";
      textEl.textContent = bodyText;
      bubble.appendChild(textEl);
    }

    if (msg.attachmentUrl && isSafeInternalUrl(msg.attachmentUrl)) {
      const attWrap = document.createElement("div");
      attWrap.className = compact ? "cm-chat-msg-att" : "ps-msg-att";
      const isImg =
        msg.attachmentIsImage === true ||
        /\.(png|jpe?g|webp)(\?|$)/i.test(String(msg.attachmentUrl));
      const link = document.createElement("a");
      link.href = msg.attachmentUrl;
      link.className = isImg ? "cm-chat-thumb-link js-proof-preview" : "ps-doc-chip js-proof-preview";
      link.setAttribute("data-proof-url", msg.attachmentUrl);
      link.setAttribute(
        "data-proof-title",
        `${isImg ? "Screenshot" : "Attachment"} — ${ticketCode || "Support"}`
      );
      if (isImg) {
        const img = document.createElement("img");
        img.src = msg.attachmentUrl;
        img.alt = "Screenshot attachment";
        img.className = "cm-chat-thumb";
        img.loading = "lazy";
        link.appendChild(img);
      } else {
        link.textContent = "View Attachment";
      }
      attWrap.appendChild(link);
      bubble.appendChild(attWrap);
    }

    return bubble;
  }

  function makeTypingSender(getUrl) {
    let lastPing = 0;
    return function ping() {
      const url = typeof getUrl === "function" ? getUrl() : getUrl;
      if (!url) return;
      const now = Date.now();
      if (now - lastPing < TYPING_PING_INTERVAL_MS) return;
      lastPing = now;
      fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "X-Requested-With": "fetch" },
      }).catch(() => {});
    };
  }

  function bindScreenshotPicker({ fileInput, attachBtn, chipEl, nameEl, removeBtn, onError }) {
    function clearSelection() {
      if (fileInput) fileInput.value = "";
      if (chipEl) chipEl.hidden = true;
      if (nameEl) nameEl.textContent = "";
    }
    if (attachBtn && fileInput) {
      attachBtn.addEventListener("click", () => fileInput.click());
    }
    if (removeBtn) {
      removeBtn.addEventListener("click", () => {
        clearSelection();
        if (onError) onError("");
      });
    }
    if (fileInput) {
      fileInput.addEventListener("change", () => {
        const picked = fileInput.files && fileInput.files[0];
        if (!picked) {
          clearSelection();
          return;
        }
        const check = validateScreenshotFile(picked);
        if (!check.valid) {
          clearSelection();
          if (onError) onError(check.error);
          return;
        }
        if (onError) onError("");
        if (nameEl) nameEl.textContent = picked.name;
        if (chipEl) chipEl.hidden = false;
      });
    }
    return { clearSelection };
  }

  function createReplyController({ barEl, senderEl, snippetEl, cancelBtn, hiddenInput, inputEl }) {
    let current = null;
    function clear() {
      current = null;
      if (hiddenInput) hiddenInput.value = "";
      if (senderEl) senderEl.textContent = "Replying to";
      if (snippetEl) snippetEl.textContent = "";
      if (barEl) barEl.hidden = true;
    }
    function setReply(payload) {
      const id = payload && payload.id ? String(payload.id).trim() : "";
      if (!id) {
        clear();
        return;
      }
      const senderName = String((payload && payload.senderName) || "Message").trim().slice(0, 80);
      const snippet = String((payload && payload.snippet) || "Attachment")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      current = { id, senderName, snippet };
      if (hiddenInput) hiddenInput.value = id;
      if (senderEl) senderEl.textContent = `Replying to ${senderName}`;
      if (snippetEl) snippetEl.textContent = `"${snippet}"`;
      if (barEl) barEl.hidden = false;
      if (inputEl && typeof inputEl.focus === "function") inputEl.focus();
    }
    if (cancelBtn) {
      cancelBtn.addEventListener("click", (e) => {
        e.preventDefault();
        clear();
      });
    }
    return {
      setReply,
      clear,
      getId: () => (current ? current.id : ""),
      getState: () => (current ? { ...current } : null),
    };
  }

  function bindReplyDelegation(containerEl, replyCtrl) {
    if (!containerEl || !replyCtrl) return;
    containerEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".js-reply-msg");
      if (!btn || !containerEl.contains(btn)) return;
      e.preventDefault();
      replyCtrl.setReply({
        id: btn.getAttribute("data-reply-id") || "",
        senderName: btn.getAttribute("data-reply-sender") || "Message",
        snippet: btn.getAttribute("data-reply-snippet") || "Attachment",
      });
    });
  }

  // Global pre-validation for standard file inputs (.js-screenshot-input)
  document.querySelectorAll(".js-screenshot-input").forEach((inp) => {
    inp.addEventListener("change", () => {
      const picked = inp.files && inp.files[0];
      const form = inp.closest("form");
      let errEl = form ? form.querySelector(".js-ticket-file-error, .js-chat-error") : null;
      if (!picked) {
        if (errEl) {
          errEl.textContent = "";
          errEl.hidden = true;
        }
        return;
      }
      const check = validateScreenshotFile(picked);
      if (!check.valid) {
        inp.value = "";
        if (!errEl && form) {
          errEl = document.createElement("div");
          errEl.className = "cm-chat-error js-chat-error";
          errEl.setAttribute("role", "alert");
          form.appendChild(errEl);
        }
        if (errEl) {
          errEl.textContent = check.error;
          errEl.hidden = false;
        }
      } else if (errEl) {
        errEl.textContent = "";
        errEl.hidden = true;
      }
    });
  });

  function applyStatusPill(pillEl, status) {
    if (!pillEl || !status) return;
    pillEl.textContent = status === "resolved" ? "RESOLVED" : status;
    pillEl.classList.remove("status-approved", "status-pending", "status-disabled", "status-resolved");
    pillEl.classList.add(
      status === "resolved"
        ? "status-resolved"
        : status === "answered"
          ? "status-approved"
          : status === "closed"
            ? "status-disabled"
            : "status-pending"
    );
  }

  // ============================================================
  // 1. CLIENT SUPPORT DESK (/portal/support)
  // ============================================================
  const clientDeskRoot = document.querySelector('[data-support-role="user"]');
  if (clientDeskRoot) {
    const inFlight = new Set();

    function showInlineError(form, text) {
      let errEl = form.querySelector(".js-chat-error");
      if (!text) {
        if (errEl) {
          errEl.textContent = "";
          errEl.hidden = true;
        }
        return;
      }
      if (!errEl) {
        errEl = document.createElement("div");
        errEl.className = "ps-chat-error js-chat-error";
        errEl.setAttribute("role", "alert");
        form.appendChild(errEl);
      }
      errEl.textContent = text;
      errEl.hidden = false;
    }

    function appendIfMissing(card, msg) {
      const threadEl = card.querySelector(".js-chat-thread");
      if (!threadEl || !msg) return false;
      if (msg.id) {
        const exists = Array.from(threadEl.querySelectorAll("[data-msg-id]")).some(
          (n) => n.getAttribute("data-msg-id") === String(msg.id)
        );
        if (exists) return false;
      }
      const ticketCode = card.getAttribute("data-ticket-code") || "";
      threadEl.appendChild(buildMessageBubble(msg, "user", ticketCode, false));
      return true;
    }

    async function pollClientCard(card, initial) {
      if (document.hidden || !card || !card.open) return;
      const ticketId = card.getAttribute("data-ticket-id") || "";
      const url = card.getAttribute("data-messages-url") || "";
      if (!ticketId || !url || inFlight.has(ticketId)) return;

      inFlight.add(ticketId);
      try {
        const res = await fetch(url, {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.success || !Array.isArray(data.messages)) return;

        const dot = card.querySelector(".js-peer-dot");
        const pres = card.querySelector(".js-peer-presence");
        if (dot) dot.classList.toggle("is-online", Boolean(data.peerOnline));
        if (pres) {
          pres.textContent = data.peerOnline
            ? "Support Online"
            : String(data.peerLastSeenFormatted || "Offline");
        }
        const typingEl = card.querySelector(".js-chat-typing");
        if (typingEl) typingEl.hidden = !data.peerTyping;

        const threadEl = card.querySelector(".js-chat-thread");
        const nearBot = isNearBottom(threadEl, 120);
        let addedIncoming = null;
        let added = false;
        data.messages.forEach((m) => {
          if (appendIfMissing(card, m)) {
            added = true;
            if (!initial && m.senderRole === "admin") addedIncoming = m;
          }
        });
        if (data.status) {
          applyStatusPill(card.querySelector(".js-ticket-status-pill"), data.status);
          if (data.status === "closed") {
            const form = card.querySelector(".js-chat-reply-form");
            if (form) form.hidden = true;
          }
        }
        if (added && nearBot) scrollToBottom(threadEl, true);
        if (
          addedIncoming &&
          shouldNotifyForTicket({
            ticketId,
            ticketCode: card.getAttribute("data-ticket-code") || "",
            senderRole: addedIncoming.senderRole,
            viewerRole: "user",
          })
        ) {
          if (
            showChatToast("Support Reply", addedIncoming.body || "New screenshot received", {
              ticketCode: card.getAttribute("data-ticket-code") || "",
            })
          ) {
            playChatChime();
          }
        }
      } catch {
        // retry on next interval
      } finally {
        inFlight.delete(ticketId);
      }
    }

    document.querySelectorAll("details.ps-ticket-card").forEach((card) => {
      const ticketId = card.getAttribute("data-ticket-id") || "";
      const threadEl = card.querySelector(".js-chat-thread");
      if (card.open) {
        scrollToBottom(threadEl, false);
        void pollClientCard(card, true);
      }
      card.addEventListener("toggle", () => {
        if (card.open) {
          scrollToBottom(threadEl, false);
          void pollClientCard(card, true);
        }
      });

      const form = card.querySelector(".js-chat-reply-form");
      if (!form) return;
      const textarea = form.querySelector(".js-chat-input");
      const fileInput = form.querySelector('input[type="file"]');
      const submitBtn = form.querySelector('button[type="submit"]');
      const replyCtrl = createReplyController({
        barEl: form.querySelector(".js-chat-reply-bar"),
        senderEl: form.querySelector(".js-chat-reply-sender"),
        snippetEl: form.querySelector(".js-chat-reply-snippet"),
        cancelBtn: form.querySelector(".js-chat-reply-cancel"),
        hiddenInput: form.querySelector(".js-reply-to-id"),
        inputEl: textarea,
      });
      bindReplyDelegation(threadEl, replyCtrl);
      const pingTyping = makeTypingSender(
        ticketId ? `/portal/support/${encodeURIComponent(ticketId)}/typing` : ""
      );

      if (textarea) {
        textarea.addEventListener("input", () => {
          if (String(textarea.value || "").trim()) pingTyping();
        });
        textarea.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            if (typeof form.requestSubmit === "function") form.requestSubmit();
            else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
          }
        });
      }

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const bodyText = textarea ? String(textarea.value || "").trim() : "";
        const pickedFile = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (pickedFile) {
          const check = validateScreenshotFile(pickedFile);
          if (!check.valid) {
            fileInput.value = "";
            showInlineError(form, check.error);
            return;
          }
        }
        if (!bodyText && !pickedFile) {
          showInlineError(form, "Please type a message or attach a screenshot.");
          if (textarea) textarea.focus();
          return;
        }
        showInlineError(form, "");
        const origText = submitBtn ? submitBtn.textContent : "";
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Sending…";
        }
        try {
          const fd = new FormData(form);
          const res = await fetch(form.action, {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json", "X-Requested-With": "fetch" },
            body: fd,
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success || !data.message) {
            showInlineError(form, (data && data.message) || "Unable to send reply.");
            return;
          }
          appendIfMissing(card, data.message);
          if (data.status) applyStatusPill(card.querySelector(".js-ticket-status-pill"), data.status);
          scrollToBottom(threadEl, true);
          if (textarea) {
            textarea.value = "";
            textarea.focus();
          }
          if (fileInput) fileInput.value = "";
          replyCtrl.clear();
        } catch {
          showInlineError(form, "Network error while sending. Please try again.");
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = origText;
          }
        }
      });
    });

    setInterval(() => {
      if (document.hidden) return;
      document.querySelectorAll("details.ps-ticket-card[open]").forEach((card) => {
        void pollClientCard(card, false);
      });
    }, CHAT_POLL_MS);
  }

  // ============================================================
  // 2. ADMIN TWO-PANE SPLIT INBOX (/admin/support)
  // ============================================================
  const splitInbox = document.getElementById("adminSplitInbox");
  if (splitInbox) {
    const threadListEl = document.getElementById("inboxThreadList");
    const searchInput = document.getElementById("inboxSearchInput");
    const filterTabs = Array.from(splitInbox.querySelectorAll("[data-inbox-filter]"));
    const mainPane = document.getElementById("inboxMainPane");
    const msgThreadEl = document.getElementById("inboxMessageThread");
    const peerDot = document.getElementById("inboxPeerDot");
    const peerNameEl = document.getElementById("inboxPeerName");
    const peerUidEl = document.getElementById("inboxPeerUid");
    const peerPresEl = document.getElementById("inboxPeerPresence");
    const ticketCodeEl = document.getElementById("inboxTicketCode");
    const statusPillEl = document.getElementById("inboxStatusPill");
    const subjectEl = document.getElementById("inboxSubject");
    const inspectBtn = document.getElementById("inboxInspectClientBtn");
    const resolveForm = document.getElementById("inboxResolveForm");
    const closeForm = document.getElementById("inboxCloseForm");
    const typingBar = document.getElementById("inboxTypingBar");
    const errorBar = document.getElementById("inboxErrorBar");
    const replyForm = document.getElementById("inboxReplyForm");
    const replyInput = document.getElementById("inboxReplyInput");
    const sendBtn = document.getElementById("inboxSendBtn");
    const fileInput = document.getElementById("inboxFileInput");
    const attachBtn = document.getElementById("inboxAttachBtn");
    const fileChip = document.getElementById("inboxFileChip");
    const fileNameEl = document.getElementById("inboxFileName");
    const fileRemoveBtn = document.getElementById("inboxFileRemove");
    const inboxReplyCtrl = createReplyController({
      barEl: document.getElementById("inboxReplyBar"),
      senderEl: document.getElementById("inboxReplySender"),
      snippetEl: document.getElementById("inboxReplySnippet"),
      cancelBtn: document.getElementById("inboxReplyCancel"),
      hiddenInput: document.getElementById("inboxReplyToId"),
      inputEl: replyInput,
    });
    bindReplyDelegation(msgThreadEl, inboxReplyCtrl);

    let activeFilter = splitInbox.getAttribute("data-default-filter") || "all";
    let activeTicketId = splitInbox.getAttribute("data-initial-ticket-id") || "";
    let activeTicketCode = ticketCodeEl ? ticketCodeEl.textContent : "";
    let threadsCache = [];
    let isPollingActive = false;
    let isPollingThreads = false;
    const knownMsgCountByTicket = new Map();

    function showInboxError(msg) {
      if (!errorBar) return;
      if (!msg) {
        errorBar.hidden = true;
        errorBar.textContent = "";
        return;
      }
      errorBar.textContent = String(msg);
      errorBar.hidden = false;
    }

    const inboxPicker = bindScreenshotPicker({
      fileInput,
      attachBtn,
      chipEl: fileChip,
      nameEl: fileNameEl,
      removeBtn: fileRemoveBtn,
      onError: showInboxError,
    });

    const pingAdminTyping = makeTypingSender(() =>
      activeTicketId ? `/admin/support/${encodeURIComponent(activeTicketId)}/typing` : ""
    );

    function renderThreadList() {
      if (!threadListEl) return;
      const query = String((searchInput && searchInput.value) || "").trim().toLowerCase();
      const filtered = threadsCache.filter((t) => {
        if (activeFilter !== "all" && t.status !== activeFilter) return false;
        if (!query) return true;
        return (
          String(t.clientName || "").toLowerCase().includes(query) ||
          String(t.clientUid || "").toLowerCase().includes(query) ||
          String(t.ticketCode || "").toLowerCase().includes(query) ||
          String(t.subject || "").toLowerCase().includes(query)
        );
      });

      threadListEl.textContent = "";
      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "ps-inbox-empty-list";
        empty.textContent = "No conversations match this filter.";
        threadListEl.appendChild(empty);
        return;
      }

      filtered.forEach((t) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className =
          "ps-inbox-thread-item" +
          (t.id === activeTicketId ? " is-active" : "") +
          (t.unreadByAdmin ? " is-unread" : "");
        btn.setAttribute("data-ticket-id", t.id);

        const top = document.createElement("div");
        top.className = "ps-inbox-item-top";
        const nameWrap = document.createElement("span");
        nameWrap.className = "ps-inbox-item-name";
        const dot = document.createElement("span");
        dot.className = "cm-presence-dot" + (t.clientOnline ? " is-online" : "");
        const nm = document.createElement("span");
        nm.textContent = t.clientName || "Client";
        nameWrap.append(dot, nm);
        top.appendChild(nameWrap);

        if (t.unreadByAdmin) {
          const pill = document.createElement("span");
          pill.className = "ps-inbox-unread-pill";
          const uc = Number(t.unreadCount || 0);
          pill.textContent = uc > 0 ? (uc > 99 ? "99+" : String(uc)) : "NEW";
          top.appendChild(pill);
        }

        const meta = document.createElement("div");
        meta.className = "ps-inbox-item-meta";
        const uid = document.createElement("span");
        uid.className = "ps-mono";
        uid.textContent = t.clientUid ? `UID ${t.clientUid}` : t.ticketCode;
        const st = document.createElement("span");
        st.className = `ps-inbox-status-dot ps-inbox-status-dot--${t.status}`;
        st.textContent = t.status;
        meta.append(uid, st);

        const prev = document.createElement("div");
        prev.className = "ps-inbox-item-preview" + (t.clientTyping ? " is-typing" : "");
        prev.textContent = t.clientTyping ? "Client is typing…" : t.preview || "No messages yet";

        const time = document.createElement("div");
        time.className = "ps-inbox-item-time ps-mono";
        time.textContent = t.lastMessageFormatted || "—";

        btn.append(top, meta, prev, time);
        btn.addEventListener("click", () => selectTicket(t.id, t));
        threadListEl.appendChild(btn);
      });
    }

    function updateTabCounts(counts) {
      if (!counts) return;
      ["open", "answered", "resolved", "all"].forEach((key) => {
        const el = splitInbox.querySelector(`[data-count-key="${key}"]`);
        if (el && typeof counts[key] === "number") el.textContent = String(counts[key]);
      });
    }

    function populateActiveHeader(meta) {
      if (peerDot) peerDot.classList.toggle("is-online", Boolean(meta.peerOnline));
      if (peerNameEl) peerNameEl.textContent = String(meta.clientName || "Client");
      if (peerUidEl) peerUidEl.textContent = meta.clientUid ? `UID ${meta.clientUid}` : "";
      if (ticketCodeEl) ticketCodeEl.textContent = String(meta.ticketCode || "");
      if (subjectEl) subjectEl.textContent = String(meta.subject || "Support");
      if (peerPresEl) {
        peerPresEl.textContent = meta.peerOnline
          ? "Online"
          : String(meta.peerLastSeenFormatted || "Offline");
        peerPresEl.classList.toggle("is-online", Boolean(meta.peerOnline));
      }
      applyStatusPill(statusPillEl, meta.status);
      if (inspectBtn) {
        if (meta.clientId) {
          inspectBtn.href = `/admin/clients/${encodeURIComponent(meta.clientId)}`;
          inspectBtn.hidden = false;
        } else {
          inspectBtn.hidden = true;
        }
      }
      if (resolveForm) {
        resolveForm.action = `/admin/support/${encodeURIComponent(meta.ticketId || activeTicketId)}/resolve`;
        resolveForm.hidden = meta.status === "resolved" || meta.status === "closed";
      }
      if (closeForm) {
        closeForm.action = `/admin/support/${encodeURIComponent(meta.ticketId || activeTicketId)}/close`;
        closeForm.hidden = meta.status === "closed";
      }
      if (replyForm) {
        replyForm.action = `/admin/support/${encodeURIComponent(meta.ticketId || activeTicketId)}/reply`;
      }
    }

    function renderAllMessages(messages, ticketCode) {
      if (!msgThreadEl) return;
      msgThreadEl.textContent = "";
      messages.forEach((m) => {
        msgThreadEl.appendChild(buildMessageBubble(m, "admin", ticketCode, false));
      });
      scrollToBottom(msgThreadEl, false);
    }

    async function loadActiveTicket(ticketId, replaceAll, notifyOnNew) {
      if (!ticketId || isPollingActive) return;
      isPollingActive = true;
      try {
        const res = await fetch(`/admin/support/${encodeURIComponent(ticketId)}/messages`, {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.success || ticketId !== activeTicketId) return;

        activeTicketCode = data.ticketCode || activeTicketCode;
        populateActiveHeader(data);
        if (typingBar) typingBar.hidden = !data.peerTyping;

        if (replaceAll) {
          renderAllMessages(data.messages || [], activeTicketCode);
        } else if (msgThreadEl) {
          const nearBot = isNearBottom(msgThreadEl, 120);
          let incoming = null;
          let added = false;
          (data.messages || []).forEach((m) => {
            const exists = m.id
              ? Array.from(msgThreadEl.querySelectorAll("[data-msg-id]")).some(
                  (el) => el.getAttribute("data-msg-id") === String(m.id)
                )
              : false;
            if (!exists) {
              msgThreadEl.appendChild(buildMessageBubble(m, "admin", activeTicketCode, false));
              added = true;
              if (notifyOnNew && m.senderRole === "user") incoming = m;
            }
          });
          if (added && nearBot) scrollToBottom(msgThreadEl, true);
          if (
            incoming &&
            shouldNotifyForTicket({
              ticketId,
              ticketCode: activeTicketCode,
              senderRole: incoming.senderRole,
              viewerRole: "admin",
            })
          ) {
            if (
              showChatToast(
                `${data.clientName || "Client"} · ${activeTicketCode}`,
                incoming.body || "New screenshot received",
                { ticketCode: activeTicketCode }
              )
            ) {
              playChatChime();
            }
          }
        }
        knownMsgCountByTicket.set(ticketId, (data.messages || []).length);
      } catch {
        // retry silently
      } finally {
        isPollingActive = false;
      }
    }

    function selectTicket(ticketId, metaHint) {
      if (!ticketId) return;
      activeTicketId = ticketId;
      chatActiveState.adminDeskOpen = true;
      chatActiveState.adminDeskTicketId = ticketId;
      showInboxError("");
      inboxPicker.clearSelection();
      inboxReplyCtrl.clear();
      if (metaHint) {
        metaHint.unreadByAdmin = false;
        activeTicketCode = metaHint.ticketCode || "";
        chatActiveState.adminDeskTicketCode = activeTicketCode;
        populateActiveHeader({
          ticketId,
          ticketCode: metaHint.ticketCode,
          subject: metaHint.subject,
          status: metaHint.status,
          clientId: metaHint.clientId,
          clientName: metaHint.clientName,
          clientUid: metaHint.clientUid,
          peerOnline: metaHint.clientOnline,
          peerLastSeenFormatted: metaHint.clientLastSeenFormatted,
        });
      }
      renderThreadList();
      if (mainPane) mainPane.classList.add("is-mobile-open");
      void loadActiveTicket(ticketId, true, false);
    }

    async function fetchThreads(initial) {
      if (document.hidden || isPollingThreads) return;
      isPollingThreads = true;
      try {
        const res = await fetch("/admin/api/support/threads", {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.success || !Array.isArray(data.threads)) return;

        if (!initial) {
          data.threads.forEach((t) => {
            const prev = knownMsgCountByTicket.get(t.id);
            if (
              typeof prev === "number" &&
              t.messageCount > prev &&
              t.unreadByAdmin &&
              shouldNotifyForTicket({
                ticketId: t.id,
                ticketCode: t.ticketCode,
                senderRole: "user",
                viewerRole: "admin",
              })
            ) {
              if (
                showChatToast(`${t.clientName} (${t.ticketCode})`, t.preview || "New message", {
                  ticketCode: t.ticketCode,
                })
              ) {
                playChatChime();
              }
            }
          });
        }
        data.threads.forEach((t) => {
          knownMsgCountByTicket.set(t.id, t.messageCount);
        });

        threadsCache = data.threads;
        updateTabCounts(data.counts);
        renderThreadList();
      } catch {
        // retry silently
      } finally {
        isPollingThreads = false;
      }
    }

    filterTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        activeFilter = tab.getAttribute("data-inbox-filter") || "all";
        filterTabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", active ? "true" : "false");
        });
        renderThreadList();
      });
    });

    if (searchInput) {
      searchInput.addEventListener("input", renderThreadList);
    }

    // Bind initial SSR buttons before first poll replaces them
    if (threadListEl) {
      threadListEl.querySelectorAll(".ps-inbox-thread-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tid = btn.getAttribute("data-ticket-id") || "";
          selectTicket(tid, {
            ticketCode: btn.getAttribute("data-ticket-code") || "",
            status: btn.getAttribute("data-status") || "open",
            clientName: btn.getAttribute("data-client-name") || "",
            clientUid: btn.getAttribute("data-client-uid") || "",
            clientId: btn.getAttribute("data-client-id") || "",
            clientOnline: btn.getAttribute("data-client-online") === "1",
            clientLastSeenFormatted: btn.getAttribute("data-client-last-seen") || "Offline",
            subject: btn.getAttribute("data-subject") || "",
          });
        });
      });
    }

    if (replyInput && replyForm) {
      replyInput.addEventListener("input", () => {
        if (String(replyInput.value || "").trim()) pingAdminTyping();
      });
      replyInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (typeof replyForm.requestSubmit === "function") replyForm.requestSubmit();
          else replyForm.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
        }
      });

      replyForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!activeTicketId) return;
        const bodyText = String(replyInput.value || "").trim();
        const pickedFile = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (pickedFile) {
          const check = validateScreenshotFile(pickedFile);
          if (!check.valid) {
            inboxPicker.clearSelection();
            showInboxError(check.error);
            return;
          }
        }
        if (!bodyText && !pickedFile) {
          showInboxError("Please type a message or attach a screenshot.");
          replyInput.focus();
          return;
        }
        showInboxError("");
        if (sendBtn) sendBtn.disabled = true;
        try {
          const fd = new FormData(replyForm);
          const res = await fetch(replyForm.action, {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json", "X-Requested-With": "fetch" },
            body: fd,
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success || !data.message) {
            showInboxError((data && data.message) || "Unable to send reply.");
            return;
          }
          if (msgThreadEl) {
            msgThreadEl.appendChild(
              buildMessageBubble(data.message, "admin", activeTicketCode, false)
            );
            scrollToBottom(msgThreadEl, true);
          }
          if (data.status) applyStatusPill(statusPillEl, data.status);
          replyInput.value = "";
          inboxPicker.clearSelection();
          inboxReplyCtrl.clear();
          replyInput.focus();
          void fetchThreads(true);
        } catch {
          showInboxError("Network error while sending reply.");
        } finally {
          if (sendBtn) sendBtn.disabled = false;
        }
      });
    }

    [resolveForm, closeForm].forEach((actForm) => {
      if (!actForm) return;
      actForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await fetch(actForm.action, {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json", "X-Requested-With": "fetch" },
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data && data.success) {
            applyStatusPill(statusPillEl, data.status);
            if (resolveForm) {
              resolveForm.hidden = data.status === "resolved" || data.status === "closed";
            }
            if (closeForm) {
              closeForm.hidden = data.status === "closed";
            }
            showChatToast(`Ticket ${activeTicketCode}`, `Marked as ${data.status}.`);
            void fetchThreads(true);
          }
        } catch {
          showInboxError("Unable to update ticket status right now.");
        }
      });
    });

    chatActiveState.adminDeskOpen = true;
    chatActiveState.adminDeskTicketId = activeTicketId;
    chatActiveState.adminDeskTicketCode = activeTicketCode;
    if (msgThreadEl) scrollToBottom(msgThreadEl, false);
    void fetchThreads(true);
    if (activeTicketId) void loadActiveTicket(activeTicketId, false, false);

    setInterval(() => {
      if (!document.hidden && activeTicketId) {
        void loadActiveTicket(activeTicketId, false, true);
      }
    }, CHAT_POLL_MS);

    setInterval(() => {
      if (!document.hidden) void fetchThreads(false);
    }, THREADS_POLL_OPEN_MS);
  }

  // ============================================================
  // 3. FLOATING CLIENT LIVE CHAT WIDGET (PUBLIC + CLIENT PORTAL)
  // ============================================================
  const widget = document.getElementById("cmLiveChatWidget");
  if (widget) {
    const isAuth = widget.getAttribute("data-chat-auth") === "1";
    const fab = document.getElementById("cmLiveChatFab");
    const pill = document.getElementById("cmLiveChatPill");
    const drawer = document.getElementById("cmLiveChatDrawer");
    const closeBtn = document.getElementById("cmLiveChatClose");
    const threadEl = document.getElementById("cmLiveChatThread");
    const errorEl = document.getElementById("cmLiveChatError");
    const form = document.getElementById("cmLiveChatForm");
    const input = document.getElementById("cmLiveChatInput");
    const sendBtn = document.getElementById("cmLiveChatSend");
    const subEl = document.getElementById("cmLiveChatSub");
    const presDot = document.getElementById("cmLiveChatPresenceDot");
    const typingEl = document.getElementById("cmLiveChatTyping");
    const fileInput = document.getElementById("cmLiveChatFile");
    const attachBtn = document.getElementById("cmLiveChatAttachBtn");
    const fileChip = document.getElementById("cmLiveChatFileChip");
    const fileNameEl = document.getElementById("cmLiveChatFileName");
    const fileRemoveBtn = document.getElementById("cmLiveChatFileRemove");
    const widgetReplyCtrl = createReplyController({
      barEl: document.getElementById("cmLiveChatReplyBar"),
      senderEl: document.getElementById("cmLiveChatReplySender"),
      snippetEl: document.getElementById("cmLiveChatReplySnippet"),
      cancelBtn: document.getElementById("cmLiveChatReplyCancel"),
      hiddenInput: document.getElementById("cmLiveChatReplyId"),
      inputEl: input,
    });
    bindReplyDelegation(threadEl, widgetReplyCtrl);

    let isOpen = false;
    let pollTimer = null;
    let isPolling = false;
    let initialLoadDone = false;
    let activeTicketId = "";
    let activeTicketCode = "";
    let tempCounter = 0;

    function showWidgetError(msg) {
      if (!errorEl) return;
      if (!msg) {
        errorEl.hidden = true;
        errorEl.textContent = "";
        return;
      }
      errorEl.textContent = String(msg);
      errorEl.hidden = false;
    }

    const widgetPicker = bindScreenshotPicker({
      fileInput,
      attachBtn,
      chipEl: fileChip,
      nameEl: fileNameEl,
      removeBtn: fileRemoveBtn,
      onError: showWidgetError,
    });

    const pingClientTyping = makeTypingSender(() =>
      activeTicketId ? `/portal/support/${encodeURIComponent(activeTicketId)}/typing` : ""
    );

    function appendWidgetMsg(msg) {
      if (!threadEl || !msg) return false;
      if (msg.id) {
        const exists = Array.from(threadEl.querySelectorAll("[data-wmsg-id]")).some(
          (el) => el.getAttribute("data-wmsg-id") === String(msg.id)
        );
        if (exists) return false;
      }
      threadEl.appendChild(buildMessageBubble(msg, "user", activeTicketCode, true));
      return true;
    }

    async function fetchWidgetThread() {
      if (!isAuth || !isOpen || document.hidden || isPolling) return;
      isPolling = true;
      try {
        const res = await fetch("/portal/api/widget-chat", {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.success || !Array.isArray(data.messages)) return;

        if (data.ticketId) {
          activeTicketId = data.ticketId;
          chatActiveState.clientTicketId = data.ticketId;
        }
        if (data.ticketCode) {
          activeTicketCode = data.ticketCode;
          chatActiveState.clientTicketCode = data.ticketCode;
        }
        if (presDot) presDot.classList.toggle("is-online", Boolean(data.peerOnline));
        if (subEl) {
          const presenceText = data.peerOnline
            ? "Online"
            : String(data.peerLastSeenFormatted || "Offline");
          subEl.textContent = activeTicketCode
            ? `${presenceText} · ${activeTicketCode}`
            : presenceText;
        }
        if (typingEl) typingEl.hidden = !data.peerTyping;

        const nearBot = isNearBottom(threadEl, 100);
        let added = false;
        let incoming = null;
        data.messages.forEach((m) => {
          if (appendWidgetMsg(m)) {
            added = true;
            if (initialLoadDone && m.senderRole === "admin") incoming = m;
          }
        });
        initialLoadDone = true;
        if (added && nearBot) scrollToBottom(threadEl, true);
        if (
          incoming &&
          shouldNotifyForTicket({
            ticketId: activeTicketId,
            ticketCode: activeTicketCode,
            senderRole: incoming.senderRole,
            viewerRole: "user",
          })
        ) {
          if (
            showChatToast("Support Team", incoming.body || "New screenshot received", {
              ticketCode: activeTicketCode,
            })
          ) {
            playChatChime();
          }
        }
      } catch {
        // retry silently
      } finally {
        isPolling = false;
      }
    }

    function startPolling() {
      if (!isAuth || pollTimer) return;
      void fetchWidgetThread();
      pollTimer = setInterval(() => void fetchWidgetThread(), CHAT_POLL_MS);
    }

    function stopPolling() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }

    const guestForm = document.getElementById("cmGuestInquiryForm");
    const guestNameInput = document.getElementById("cmGuestName");
    const guestEmailInput = document.getElementById("cmGuestEmail");
    const guestMessageInput = document.getElementById("cmGuestMessage");
    const guestSubmitBtn = document.getElementById("cmGuestSubmitBtn");
    const guestFormError = document.getElementById("cmGuestFormError");
    const guestSuccessCard = document.getElementById("cmGuestSuccessCard");

    function setOpen(next) {
      isOpen = Boolean(next);
      chatActiveState.clientDrawerOpen = isOpen;
      widget.classList.toggle("is-open", isOpen);
      if (drawer) drawer.hidden = !isOpen;
      if (fab) fab.setAttribute("aria-expanded", isOpen ? "true" : "false");
      if (pill) pill.setAttribute("aria-expanded", isOpen ? "true" : "false");
      if (isOpen) {
        showWidgetError("");
        if (isAuth) {
          startPolling();
          scrollToBottom(threadEl, false);
          if (input) setTimeout(() => input.focus(), 40);
        } else if (guestForm && !guestForm.hidden && guestNameInput) {
          setTimeout(() => guestNameInput.focus(), 40);
        }
      } else {
        stopPolling();
      }
    }

    if (fab) fab.addEventListener("click", () => setOpen(!isOpen));
    if (pill) pill.addEventListener("click", () => setOpen(!isOpen));
    if (closeBtn) closeBtn.addEventListener("click", () => setOpen(false));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen) setOpen(false);
    });

    if (!isAuth && guestForm && guestNameInput && guestEmailInput && guestMessageInput) {
      const guestErrorEls = {
        fullName: document.getElementById("cmGuestNameError"),
        email: document.getElementById("cmGuestEmailError"),
        message: document.getElementById("cmGuestMessageError"),
      };
      const guestInputs = {
        fullName: guestNameInput,
        email: guestEmailInput,
        message: guestMessageInput,
      };
      const GUEST_NAME_DISALLOWED_RE = /[^\p{L}\p{M} .'-]/gu;
      const GUEST_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

      function setGuestFieldError(field, msg) {
        const el = guestErrorEls[field];
        const inp = guestInputs[field];
        if (el) {
          if (msg) {
            el.textContent = String(msg);
            el.hidden = false;
          } else {
            el.textContent = "";
            el.hidden = true;
          }
        }
        if (inp) {
          inp.classList.toggle("is-invalid", Boolean(msg));
          if (msg) inp.setAttribute("aria-invalid", "true");
          else inp.removeAttribute("aria-invalid");
        }
      }

      function clearGuestFieldErrors() {
        setGuestFieldError("fullName", "");
        setGuestFieldError("email", "");
        setGuestFieldError("message", "");
        if (guestFormError) {
          guestFormError.textContent = "";
          guestFormError.hidden = true;
        }
      }

      function showGuestFormAlert(msg) {
        if (!guestFormError) return;
        if (!msg) {
          guestFormError.textContent = "";
          guestFormError.hidden = true;
          return;
        }
        guestFormError.textContent = String(msg);
        guestFormError.hidden = false;
      }

      function renderGuestSuccess(referenceCode, email) {
        if (!guestSuccessCard) return;
        while (guestSuccessCard.firstChild) {
          guestSuccessCard.removeChild(guestSuccessCard.firstChild);
        }

        const iconWrap = document.createElement("div");
        iconWrap.className = "cm-chat-guest-success-icon";
        iconWrap.setAttribute("aria-hidden", "true");
        const icon = document.createElement("i");
        icon.className = "fa fa-check-circle";
        iconWrap.appendChild(icon);

        const title = document.createElement("div");
        title.className = "cm-chat-guest-success-title";
        title.textContent = "Inquiry Received";

        const body = document.createElement("p");
        body.className = "cm-chat-guest-success-copy";
        body.textContent = `Thank you! Reference #${referenceCode} received. We will contact you at ${email} shortly.`;

        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "cm-chat-btn-secondary cm-chat-guest-another";
        resetBtn.textContent = "Send Another Message";
        resetBtn.addEventListener("click", () => {
          guestSuccessCard.hidden = true;
          guestForm.hidden = false;
          guestForm.reset();
          clearGuestFieldErrors();
          guestNameInput.focus();
        });

        guestSuccessCard.appendChild(iconWrap);
        guestSuccessCard.appendChild(title);
        guestSuccessCard.appendChild(body);
        guestSuccessCard.appendChild(resetBtn);
        guestForm.hidden = true;
        guestSuccessCard.hidden = false;
      }

      guestNameInput.addEventListener("input", () => {
        const cleaned = String(guestNameInput.value || "")
          .replace(GUEST_NAME_DISALLOWED_RE, "")
          .replace(/^\s+/, "")
          .replace(/\s{2,}/g, " ")
          .slice(0, 80);
        if (guestNameInput.value !== cleaned) {
          guestNameInput.value = cleaned;
        }
        setGuestFieldError("fullName", "");
        showGuestFormAlert("");
      });

      guestEmailInput.addEventListener("input", () => {
        const cleaned = String(guestEmailInput.value || "").replace(/\s+/g, "").slice(0, 254);
        if (guestEmailInput.value !== cleaned) {
          guestEmailInput.value = cleaned;
        }
        setGuestFieldError("email", "");
        showGuestFormAlert("");
      });

      guestMessageInput.addEventListener("input", () => {
        if (guestMessageInput.value.length > 1000) {
          guestMessageInput.value = guestMessageInput.value.slice(0, 1000);
        }
        setGuestFieldError("message", "");
        showGuestFormAlert("");
      });

      guestForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearGuestFieldErrors();

        const fullName = String(guestNameInput.value || "").trim();
        const email = String(guestEmailInput.value || "").trim();
        const message = String(guestMessageInput.value || "").trim();

        let hasClientError = false;
        if (fullName.length < 2 || fullName.length > 80) {
          setGuestFieldError("fullName", "Please enter your name (2–80 letters).");
          hasClientError = true;
        }
        if (!GUEST_EMAIL_RE.test(email) || email.length > 254) {
          setGuestFieldError("email", "Please enter a valid email address.");
          hasClientError = true;
        }
        if (message.length < 5 || message.length > 1000) {
          setGuestFieldError("message", "Please enter a brief message (5–1000 characters).");
          hasClientError = true;
        }
        if (hasClientError) {
          const firstInvalid = [guestNameInput, guestEmailInput, guestMessageInput].find((el) =>
            el.classList.contains("is-invalid")
          );
          if (firstInvalid) firstInvalid.focus();
          return;
        }

        const originalBtnText = guestSubmitBtn ? guestSubmitBtn.textContent : "Send to Support";
        if (guestSubmitBtn) {
          guestSubmitBtn.disabled = true;
          guestSubmitBtn.textContent = "Sending…";
        }

        try {
          const res = await fetch("/contact", {
            method: "POST",
            credentials: "same-origin",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-Requested-With": "fetch",
            },
            body: JSON.stringify({
              fullName,
              email,
              message,
              source: "live_chat_widget",
            }),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success) {
            const errs = data && data.fieldErrors ? data.fieldErrors : null;
            if (errs && typeof errs === "object") {
              if (errs.fullName || errs.name) setGuestFieldError("fullName", errs.fullName || errs.name);
              if (errs.email) setGuestFieldError("email", errs.email);
              if (errs.message) setGuestFieldError("message", errs.message);
            }
            showGuestFormAlert(
              (data && data.message) ||
                "Please check your details and try again."
            );
            return;
          }

          renderGuestSuccess(String(data.referenceCode || "RECEIVED"), email);
        } catch {
          showGuestFormAlert("Network error. Please try again in a moment.");
        } finally {
          if (guestSubmitBtn) {
            guestSubmitBtn.disabled = false;
            guestSubmitBtn.textContent = originalBtnText;
          }
        }
      });
    }

    if (isAuth && form && input) {
      input.addEventListener("input", () => {
        if (String(input.value || "").trim()) pingClientTyping();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (typeof form.requestSubmit === "function") form.requestSubmit();
          else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
        }
      });

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const bodyText = String(input.value || "").trim();
        const pickedFile = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (pickedFile) {
          const check = validateScreenshotFile(pickedFile);
          if (!check.valid) {
            widgetPicker.clearSelection();
            showWidgetError(check.error);
            return;
          }
        }
        if (!bodyText && !pickedFile) {
          showWidgetError("Please type a message or attach a screenshot.");
          input.focus();
          return;
        }
        showWidgetError("");
        const replyState = widgetReplyCtrl.getState();
        const replyToMessageId = replyState ? replyState.id : "";
        const tempId = `tmp-${Date.now()}-${++tempCounter}`;
        const optimistic = buildMessageBubble(
          {
            tempId,
            senderRole: "user",
            senderName: "You",
            body: bodyText || "Uploading screenshot…",
            replyTo: replyState ? { senderName: replyState.senderName, snippet: replyState.snippet } : null,
            createdAtFormatted: "Sending…",
          },
          "user",
          activeTicketCode,
          true
        );
        threadEl.appendChild(optimistic);
        scrollToBottom(threadEl, true);

        input.value = "";
        widgetReplyCtrl.clear();
        input.focus();
        if (sendBtn) sendBtn.disabled = true;

        try {
          let fetchOpts;
          if (pickedFile) {
            const fd = new FormData();
            if (bodyText) fd.append("body", bodyText);
            if (replyToMessageId) fd.append("replyToMessageId", replyToMessageId);
            fd.append("attachment", pickedFile);
            fetchOpts = {
              method: "POST",
              credentials: "same-origin",
              headers: { Accept: "application/json", "X-Requested-With": "fetch" },
              body: fd,
            };
          } else {
            const payload = { body: bodyText };
            if (replyToMessageId) payload.replyToMessageId = replyToMessageId;
            fetchOpts = {
              method: "POST",
              credentials: "same-origin",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
                "X-Requested-With": "fetch",
              },
              body: JSON.stringify(payload),
            };
          }

          const res = await fetch("/portal/api/widget-chat/send", fetchOpts);
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success || !data.message) {
            optimistic.remove();
            input.value = bodyText;
            if (replyState) widgetReplyCtrl.setReply(replyState);
            showWidgetError((data && data.message) || "Could not send message.");
            return;
          }
          if (data.ticketId) activeTicketId = data.ticketId;
          if (data.ticketCode) activeTicketCode = data.ticketCode;
          widgetPicker.clearSelection();
          optimistic.remove();
          appendWidgetMsg(data.message);
          scrollToBottom(threadEl, true);
        } catch {
          optimistic.remove();
          input.value = bodyText;
          if (replyState) widgetReplyCtrl.setReply(replyState);
          showWidgetError("Network error. Please try again.");
        } finally {
          if (sendBtn) sendBtn.disabled = false;
        }
      });
    }
  }

  // ============================================================
  // 4. FLOATING ADMIN QUICK-CHAT DRAWER (/admin/*)
  // ============================================================
  const adminWidget = document.getElementById("cmAdminChatWidget");
  if (adminWidget) {
    const fab = document.getElementById("cmAdminChatFab");
    const badgeEl = document.getElementById("cmAdminChatBadge");
    const drawer = document.getElementById("cmAdminChatDrawer");
    const closeBtn = document.getElementById("cmAdminChatClose");
    const backBtn = document.getElementById("cmAdminChatBack");
    const titleEl = document.getElementById("cmAdminChatTitle");
    const subEl = document.getElementById("cmAdminChatSub");
    const presDot = document.getElementById("cmAdminChatPresenceDot");
    const listView = document.getElementById("cmAdminChatListView");
    const convView = document.getElementById("cmAdminChatConvView");
    const searchInput = document.getElementById("cmAdminChatSearch");
    const listEl = document.getElementById("cmAdminChatThreadList");
    const inspectLink = document.getElementById("cmAdminChatInspectLink");
    const threadEl = document.getElementById("cmAdminChatThread");
    const typingEl = document.getElementById("cmAdminChatTyping");
    const errorEl = document.getElementById("cmAdminChatError");
    const form = document.getElementById("cmAdminChatForm");
    const input = document.getElementById("cmAdminChatInput");
    const sendBtn = document.getElementById("cmAdminChatSend");
    const fileInput = document.getElementById("cmAdminChatFile");
    const attachBtn = document.getElementById("cmAdminChatAttachBtn");
    const fileChip = document.getElementById("cmAdminChatFileChip");
    const fileNameEl = document.getElementById("cmAdminChatFileName");
    const fileRemoveBtn = document.getElementById("cmAdminChatFileRemove");
    const adminReplyCtrl = createReplyController({
      barEl: document.getElementById("cmAdminChatReplyBar"),
      senderEl: document.getElementById("cmAdminChatReplySender"),
      snippetEl: document.getElementById("cmAdminChatReplySnippet"),
      cancelBtn: document.getElementById("cmAdminChatReplyCancel"),
      hiddenInput: document.getElementById("cmAdminChatReplyId"),
      inputEl: input,
    });
    bindReplyDelegation(threadEl, adminReplyCtrl);

    let isOpen = false;
    let activeTicketId = "";
    let activeTicketCode = "";
    let threads = [];
    let isPollingThreads = false;
    let isPollingConv = false;
    let convTimer = null;
    let knownUnreadTotal = null;
    const knownCounts = new Map();

    function showAdminErr(msg) {
      if (!errorEl) return;
      if (!msg) {
        errorEl.hidden = true;
        errorEl.textContent = "";
        return;
      }
      errorEl.textContent = String(msg);
      errorEl.hidden = false;
    }

    const adminPicker = bindScreenshotPicker({
      fileInput,
      attachBtn,
      chipEl: fileChip,
      nameEl: fileNameEl,
      removeBtn: fileRemoveBtn,
      onError: showAdminErr,
    });

    const pingAdminQuickTyping = makeTypingSender(() =>
      activeTicketId ? `/admin/support/${encodeURIComponent(activeTicketId)}/typing` : ""
    );

    function updateBadge(count) {
      if (!badgeEl) return;
      const n = Math.max(0, Number(count || 0));
      badgeEl.textContent = n > 99 ? "99+" : String(n);
      badgeEl.hidden = n <= 0;
    }

    function renderQuickThreads() {
      if (!listEl) return;
      const q = String((searchInput && searchInput.value) || "").trim().toLowerCase();
      const filtered = threads.filter((t) => {
        if (!q) return true;
        return (
          String(t.clientName || "").toLowerCase().includes(q) ||
          String(t.clientUid || "").toLowerCase().includes(q) ||
          String(t.ticketCode || "").toLowerCase().includes(q)
        );
      });
      listEl.textContent = "";
      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "cm-admin-empty";
        empty.textContent = "No client conversations found.";
        listEl.appendChild(empty);
        return;
      }
      filtered.forEach((t) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "cm-admin-thread-row" + (t.unreadByAdmin ? " is-unread" : "");

        const top = document.createElement("div");
        top.className = "cm-admin-row-top";
        const nmWrap = document.createElement("span");
        nmWrap.className = "cm-admin-row-name";
        const dot = document.createElement("span");
        dot.className = "cm-presence-dot" + (t.clientOnline ? " is-online" : "");
        const nm = document.createElement("span");
        nm.textContent = t.clientName || "Client";
        nmWrap.append(dot, nm);
        top.appendChild(nmWrap);
        if (t.unreadByAdmin) {
          const pill = document.createElement("span");
          pill.className = "ps-inbox-unread-pill";
          const uc = Number(t.unreadCount || 0);
          pill.textContent = uc > 0 ? (uc > 99 ? "99+" : String(uc)) : "NEW";
          top.appendChild(pill);
        }

        const prev = document.createElement("div");
        prev.className = "cm-admin-row-prev" + (t.clientTyping ? " is-typing" : "");
        prev.textContent = t.clientTyping ? "Client is typing…" : t.preview || "No messages yet";

        const meta = document.createElement("div");
        meta.className = "cm-admin-row-meta";
        meta.textContent = `${t.clientUid ? `UID ${t.clientUid} · ` : ""}${t.ticketCode}`;

        row.append(top, prev, meta);
        row.addEventListener("click", () => openConversation(t));
        listEl.appendChild(row);
      });
    }

    function showListView() {
      activeTicketId = "";
      activeTicketCode = "";
      chatActiveState.adminConvOpen = false;
      chatActiveState.adminTicketId = "";
      chatActiveState.adminTicketCode = "";
      stopConvPolling();
      showAdminErr("");
      adminPicker.clearSelection();
      adminReplyCtrl.clear();
      if (backBtn) backBtn.hidden = true;
      if (presDot) presDot.hidden = true;
      if (titleEl) titleEl.textContent = "Admin Quick-Chat";
      if (subEl) subEl.textContent = "Active client conversations";
      if (listView) listView.hidden = false;
      if (convView) convView.hidden = true;
      renderQuickThreads();
    }

    function openConversation(t) {
      activeTicketId = t.id;
      activeTicketCode = t.ticketCode || "";
      chatActiveState.adminConvOpen = true;
      chatActiveState.adminTicketId = activeTicketId;
      chatActiveState.adminTicketCode = activeTicketCode;
      t.unreadByAdmin = false;
      showAdminErr("");
      adminPicker.clearSelection();
      adminReplyCtrl.clear();
      if (backBtn) backBtn.hidden = false;
      if (presDot) {
        presDot.hidden = false;
        presDot.classList.toggle("is-online", Boolean(t.clientOnline));
      }
      if (titleEl) titleEl.textContent = t.clientName || "Client";
      if (subEl) {
        subEl.textContent = t.clientOnline
          ? `Online · ${activeTicketCode}`
          : `${t.clientLastSeenFormatted || "Offline"} · ${activeTicketCode}`;
      }
      if (inspectLink) {
        if (t.clientId) {
          inspectLink.href = `/admin/clients/${encodeURIComponent(t.clientId)}`;
          inspectLink.hidden = false;
        } else {
          inspectLink.hidden = true;
        }
      }
      if (listView) listView.hidden = true;
      if (convView) convView.hidden = false;
      if (threadEl) threadEl.textContent = "";
      void fetchConvMessages(true);
      startConvPolling();
      if (input) setTimeout(() => input.focus(), 40);
    }

    async function fetchConvMessages(replaceAll) {
      if (!isOpen || !activeTicketId || document.hidden || isPollingConv) return;
      const tid = activeTicketId;
      isPollingConv = true;
      try {
        const res = await fetch(`/admin/support/${encodeURIComponent(tid)}/messages`, {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.success || tid !== activeTicketId) return;

        if (presDot) presDot.classList.toggle("is-online", Boolean(data.peerOnline));
        if (subEl) {
          subEl.textContent = data.peerOnline
            ? `Online · ${data.ticketCode}`
            : `${data.peerLastSeenFormatted || "Offline"} · ${data.ticketCode}`;
        }
        if (typingEl) typingEl.hidden = !data.peerTyping;

        if (replaceAll && threadEl) {
          threadEl.textContent = "";
          (data.messages || []).forEach((m) => {
            threadEl.appendChild(buildMessageBubble(m, "admin", data.ticketCode, true));
          });
          scrollToBottom(threadEl, false);
        } else if (threadEl) {
          const nearBot = isNearBottom(threadEl, 100);
          let incoming = null;
          let added = false;
          (data.messages || []).forEach((m) => {
            const exists = m.id
              ? Array.from(threadEl.querySelectorAll("[data-wmsg-id]")).some(
                  (el) => el.getAttribute("data-wmsg-id") === String(m.id)
                )
              : false;
            if (!exists) {
              threadEl.appendChild(buildMessageBubble(m, "admin", data.ticketCode, true));
              added = true;
              if (m.senderRole === "user") incoming = m;
            }
          });
          if (added && nearBot) scrollToBottom(threadEl, true);
          if (
            incoming &&
            shouldNotifyForTicket({
              ticketId: tid,
              ticketCode: data.ticketCode,
              senderRole: incoming.senderRole,
              viewerRole: "admin",
            })
          ) {
            if (
              showChatToast(
                data.clientName || "Client",
                incoming.body || "New screenshot received",
                { ticketCode: data.ticketCode }
              )
            ) {
              playChatChime();
            }
          }
        }
        knownCounts.set(tid, (data.messages || []).length);
      } catch {
        // retry silently
      } finally {
        isPollingConv = false;
      }
    }

    function startConvPolling() {
      stopConvPolling();
      convTimer = setInterval(() => void fetchConvMessages(false), CHAT_POLL_MS);
    }

    function stopConvPolling() {
      if (convTimer) {
        clearInterval(convTimer);
        convTimer = null;
      }
    }

    async function fetchAdminThreads(initial) {
      if (document.hidden || isPollingThreads) return;
      isPollingThreads = true;
      try {
        const res = await fetch("/admin/api/support/threads", {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.success || !Array.isArray(data.threads)) return;

        const nextUnread = Number(data.unreadTotal || 0);
        if (!initial && knownUnreadTotal !== null && nextUnread > knownUnreadTotal) {
          const newest = data.threads.find((t) => t.unreadByAdmin);
          if (
            newest &&
            shouldNotifyForTicket({
              ticketId: newest.id,
              ticketCode: newest.ticketCode,
              senderRole: "user",
              viewerRole: "admin",
            })
          ) {
            if (
              showChatToast(
                `${newest.clientName} · ${newest.ticketCode}`,
                newest.preview || "New message",
                { ticketCode: newest.ticketCode }
              )
            ) {
              playChatChime();
            }
          }
        }
        knownUnreadTotal = nextUnread;
        updateBadge(nextUnread);
        threads = data.threads;
        if (isOpen && !activeTicketId) renderQuickThreads();
      } catch {
        // retry silently
      } finally {
        isPollingThreads = false;
      }
    }

    function setAdminOpen(next) {
      isOpen = Boolean(next);
      chatActiveState.adminDrawerOpen = isOpen;
      adminWidget.classList.toggle("is-open", isOpen);
      if (drawer) drawer.hidden = !isOpen;
      if (fab) fab.setAttribute("aria-expanded", isOpen ? "true" : "false");
      if (isOpen) {
        void fetchAdminThreads(true);
        if (!activeTicketId) renderQuickThreads();
      } else {
        stopConvPolling();
      }
    }

    if (fab) fab.addEventListener("click", () => setAdminOpen(!isOpen));
    if (closeBtn) closeBtn.addEventListener("click", () => setAdminOpen(false));
    if (backBtn) backBtn.addEventListener("click", showListView);
    if (searchInput) searchInput.addEventListener("input", renderQuickThreads);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen) setAdminOpen(false);
    });

    if (form && input) {
      input.addEventListener("input", () => {
        if (String(input.value || "").trim()) pingAdminQuickTyping();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (typeof form.requestSubmit === "function") form.requestSubmit();
          else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
        }
      });
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!activeTicketId) return;
        const bodyText = String(input.value || "").trim();
        const pickedFile = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (pickedFile) {
          const check = validateScreenshotFile(pickedFile);
          if (!check.valid) {
            adminPicker.clearSelection();
            showAdminErr(check.error);
            return;
          }
        }
        if (!bodyText && !pickedFile) {
          showAdminErr("Please type a reply or attach a screenshot.");
          input.focus();
          return;
        }
        showAdminErr("");
        if (sendBtn) sendBtn.disabled = true;
        try {
          const replyToMessageId = adminReplyCtrl.getId();
          const fd = new FormData();
          if (bodyText) fd.append("body", bodyText);
          if (replyToMessageId) fd.append("replyToMessageId", replyToMessageId);
          if (pickedFile) fd.append("attachment", pickedFile);
          const res = await fetch(`/admin/support/${encodeURIComponent(activeTicketId)}/reply`, {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json", "X-Requested-With": "fetch" },
            body: fd,
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success || !data.message) {
            showAdminErr((data && data.message) || "Unable to send reply.");
            return;
          }
          if (threadEl) {
            threadEl.appendChild(
              buildMessageBubble(data.message, "admin", activeTicketCode, true)
            );
            scrollToBottom(threadEl, true);
          }
          input.value = "";
          adminPicker.clearSelection();
          adminReplyCtrl.clear();
          input.focus();
          void fetchAdminThreads(true);
        } catch {
          showAdminErr("Network error while sending reply.");
        } finally {
          if (sendBtn) sendBtn.disabled = false;
        }
      });
    }

    void fetchAdminThreads(true);
    setInterval(() => {
      if (!document.hidden) void fetchAdminThreads(false);
    }, THREADS_POLL_BG_MS);
  }
})();
