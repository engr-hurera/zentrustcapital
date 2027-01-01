(function () {
  "use strict";

  if (window.__cmSupportWidgetInit) return;
  window.__cmSupportWidgetInit = true;

  const CHAT_POLL_MS = 1500;
  const pageRoot = document.querySelector("[data-support-role]");
  if (pageRoot) {

  const viewerRole = pageRoot.getAttribute("data-support-role") === "admin" ? "admin" : "user";
  const inFlightThreads = new Set();

  function buildMessageBubble(msg, ticketCode) {
    const isMine = msg.senderRole === viewerRole;
    const bubble = document.createElement("div");
    bubble.className =
      "ps-msg-bubble ps-chat-bubble " +
      (isMine ? "ps-chat-bubble--mine" : "ps-chat-bubble--theirs") +
      (msg.senderRole === "admin" ? " ps-msg-bubble--admin" : " ps-msg-bubble--user");
    if (msg.id) bubble.setAttribute("data-msg-id", String(msg.id));

    const meta = document.createElement("div");
    meta.className = "ps-msg-meta";

    const nameEl = document.createElement("strong");
    if (isMine) {
      nameEl.textContent = viewerRole === "admin" ? `${msg.senderName || "Support Team"} (You)` : "You";
    } else if (msg.senderRole === "admin") {
      nameEl.textContent = `${msg.senderName || "Support Team"} · Support Team`;
    } else {
      nameEl.textContent = msg.senderName || "Client";
    }

    const timeEl = document.createElement("span");
    timeEl.className = "ps-mono ps-time-cell";
    timeEl.textContent = String(msg.createdAtFormatted || "");

    meta.append(nameEl, timeEl);
    bubble.appendChild(meta);

    const textEl = document.createElement("p");
    textEl.className = "ps-msg-text";
    textEl.textContent = String(msg.body || "");
    bubble.appendChild(textEl);

    if (msg.attachmentUrl) {
      const attWrap = document.createElement("div");
      attWrap.className = "ps-msg-att";
      const link = document.createElement("a");
      link.href = msg.attachmentUrl;
      link.className = "ps-doc-chip js-proof-preview";
      link.setAttribute("data-proof-url", msg.attachmentUrl);
      link.setAttribute("data-proof-title", `Attachment — ${ticketCode || "Ticket"}`);
      link.textContent = "View Attachment";
      attWrap.appendChild(link);
      bubble.appendChild(attWrap);
    }

    return bubble;
  }

  function scrollThreadToBottom(threadEl, smooth) {
    if (!threadEl) return;
    try {
      threadEl.scrollTo({
        top: threadEl.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
    } catch {
      threadEl.scrollTop = threadEl.scrollHeight;
    }
  }

  function updateCardStatus(card, nextStatus) {
    if (!card || !nextStatus) return;
    const pill = card.querySelector(".js-ticket-status-pill");
    if (pill) {
      pill.textContent = nextStatus === "resolved" ? "RESOLVED" : nextStatus;
      pill.classList.remove("status-approved", "status-pending", "status-disabled", "status-resolved");
      pill.classList.add(
        nextStatus === "resolved"
          ? "status-resolved"
          : nextStatus === "answered"
            ? "status-approved"
            : nextStatus === "closed"
              ? "status-disabled"
              : "status-pending"
      );
    }
    if (nextStatus === "resolved" || nextStatus === "closed") {
      const resolveForm = card.querySelector(".js-ticket-resolve-form");
      if (resolveForm) resolveForm.hidden = true;
    }
    if (nextStatus === "closed" && viewerRole === "user") {
      const form = card.querySelector(".js-chat-reply-form");
      if (form) form.hidden = true;
      let closedNote = card.querySelector(".js-chat-closed-note");
      if (!closedNote) {
        closedNote = document.createElement("div");
        closedNote.className = "ps-ticket-closed-note js-chat-closed-note";
        closedNote.textContent =
          "This ticket is closed. Open a new ticket above if you need additional assistance.";
        card.querySelector(".ps-ticket-body")?.appendChild(closedNote);
      }
    }
  }

  function showInlineChatError(form, text) {
    let errEl = form.querySelector(".js-chat-error");
    if (!text) {
      if (errEl) errEl.remove();
      return;
    }
    if (!errEl) {
      errEl = document.createElement("div");
      errEl.className = "ps-chat-error js-chat-error";
      errEl.setAttribute("role", "alert");
      form.appendChild(errEl);
    }
    errEl.textContent = text;
  }

  function appendMessageIfMissing(card, msg) {
    const threadEl = card.querySelector(".js-chat-thread");
    if (!threadEl || !msg) return false;
    if (msg.id) {
      const existing = Array.from(threadEl.querySelectorAll("[data-msg-id]")).some(
        (node) => node.getAttribute("data-msg-id") === String(msg.id)
      );
      if (existing) return false;
    }
    const ticketCode = card.getAttribute("data-ticket-code") || "";
    const bubble = buildMessageBubble(msg, ticketCode);
    threadEl.appendChild(bubble);
    return true;
  }

  async function pollOpenThread(card) {
    if (document.hidden || !card || !card.open) return;
    const ticketId = card.getAttribute("data-ticket-id") || "";
    const messagesUrl = card.getAttribute("data-messages-url") || "";
    if (!ticketId || !messagesUrl || inFlightThreads.has(ticketId)) return;

    inFlightThreads.add(ticketId);
    try {
      const res = await fetch(messagesUrl, {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.success || !Array.isArray(data.messages)) return;

      const threadEl = card.querySelector(".js-chat-thread");
      if (!threadEl) return;
      const wasNearBottom =
        threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 120;

      let added = false;
      data.messages.forEach((msg) => {
        if (appendMessageIfMissing(card, msg)) added = true;
      });
      if (data.status) updateCardStatus(card, data.status);

      if (added) {
        card.classList.remove("is-unread");
        const unreadDot = card.querySelector(".js-ticket-unread-dot");
        if (unreadDot) unreadDot.remove();
        if (wasNearBottom) scrollThreadToBottom(threadEl, true);
      }
    } catch {
      // Transient network errors ignored until next 1.5s poll cycle
    } finally {
      inFlightThreads.delete(ticketId);
    }
  }

  function pollAllOpenThreads() {
    if (document.hidden) return;
    document.querySelectorAll("details.ps-ticket-card[open]").forEach((card) => {
      void pollOpenThread(card);
    });
  }

  // Wire reply forms for instant zero-reload send + Enter-to-send
  document.querySelectorAll(".js-chat-reply-form").forEach((form) => {
    const card = form.closest("details.ps-ticket-card");
    const textarea = form.querySelector(".js-chat-input");
    const submitBtn = form.querySelector('button[type="submit"]');
    const fileInput = form.querySelector('input[type="file"]');

    if (textarea) {
      textarea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (typeof form.requestSubmit === "function") {
            form.requestSubmit();
          } else {
            form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
          }
        }
      });
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!textarea) return;
      const bodyText = String(textarea.value || "").trim();
      if (!bodyText) {
        showInlineChatError(form, "Please type a message before sending.");
        textarea.focus();
        return;
      }

      showInlineChatError(form, "");
      const originalBtnText = submitBtn ? submitBtn.textContent : "";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Sending…";
      }

      try {
        const formData = new FormData(form);
        const res = await fetch(form.action, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            Accept: "application/json",
            "X-Requested-With": "fetch",
          },
          body: formData,
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.success || !data.message) {
          showInlineChatError(
            form,
            (data && data.message) || "Could not send reply. Please try again."
          );
          return;
        }

        if (card) {
          appendMessageIfMissing(card, data.message);
          if (data.status) updateCardStatus(card, data.status);
          const unreadDot = card.querySelector(".js-ticket-unread-dot");
          if (unreadDot) unreadDot.remove();
          card.classList.remove("is-unread");
          const threadEl = card.querySelector(".js-chat-thread");
          scrollThreadToBottom(threadEl, true);
        }

        textarea.value = "";
        if (fileInput) fileInput.value = "";
        textarea.focus();
      } catch {
        showInlineChatError(form, "Network error while sending. Please try again.");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalBtnText;
        }
      }
    });
  });

  // Auto-scroll open conversations on load and when toggled open
  document.querySelectorAll("details.ps-ticket-card").forEach((card) => {
    const threadEl = card.querySelector(".js-chat-thread");
    if (card.open) scrollThreadToBottom(threadEl, false);
    card.addEventListener("toggle", () => {
      if (card.open) {
        scrollThreadToBottom(threadEl, false);
        void pollOpenThread(card);
      }
    });
  });

  // Live 1.5-second polling while a conversation thread is open
  setInterval(pollAllOpenThreads, CHAT_POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pollAllOpenThreads();
  });
  window.addEventListener("focus", () => {
    if (!document.hidden) pollAllOpenThreads();
  });
  }

  // ============================================================
  // FLOATING LIVE CHAT WIDGET (PUBLIC + CLIENT PORTAL)
  // ============================================================
  const widget = document.getElementById("cmLiveChatWidget");
  if (!widget) return;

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

  let isOpen = false;
  let pollTimer = null;
  let isPolling = false;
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

  function scrollWidgetBottom(smooth) {
    if (!threadEl) return;
    try {
      threadEl.scrollTo({
        top: threadEl.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
    } catch {
      threadEl.scrollTop = threadEl.scrollHeight;
    }
  }

  function buildWidgetBubble(msg) {
    const isMine = msg.senderRole !== "admin";
    const wrap = document.createElement("div");
    wrap.className = "cm-chat-msg " + (isMine ? "is-mine" : "is-theirs");
    if (msg.id) wrap.setAttribute("data-wmsg-id", String(msg.id));
    if (msg.tempId) wrap.setAttribute("data-wmsg-temp", String(msg.tempId));

    const meta = document.createElement("div");
    meta.className = "cm-chat-msg-meta";
    const sender = document.createElement("strong");
    sender.textContent = isMine ? "You" : `${msg.senderName || "Support Team"}`;
    const time = document.createElement("span");
    time.textContent = String(msg.createdAtFormatted || "Just now");
    meta.append(sender, time);

    const text = document.createElement("p");
    text.className = "cm-chat-msg-text";
    text.textContent = String(msg.body || "");

    wrap.append(meta, text);
    return wrap;
  }

  function appendWidgetMsg(msg) {
    if (!threadEl || !msg) return false;
    if (msg.id) {
      const exists = Array.from(threadEl.querySelectorAll("[data-wmsg-id]")).some(
        (el) => el.getAttribute("data-wmsg-id") === String(msg.id)
      );
      if (exists) return false;
    }
    const bubble = buildWidgetBubble(msg);
    threadEl.appendChild(bubble);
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

      if (data.ticketCode && data.ticketCode !== activeTicketCode) {
        activeTicketCode = data.ticketCode;
        if (subEl) subEl.textContent = `Ticket ${data.ticketCode} · Encrypted live chat`;
      }

      const wasNearBottom =
        threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 100;
      let added = false;
      data.messages.forEach((m) => {
        if (appendWidgetMsg(m)) added = true;
      });
      if (added && wasNearBottom) {
        scrollWidgetBottom(true);
      }
    } catch {
      // Retry silently on next 1.5s poll cycle
    } finally {
      isPolling = false;
    }
  }

  function startWidgetPolling() {
    if (!isAuth || pollTimer) return;
    void fetchWidgetThread();
    pollTimer = setInterval(() => {
      void fetchWidgetThread();
    }, CHAT_POLL_MS);
  }

  function stopWidgetPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function setDrawerOpen(nextOpen) {
    isOpen = Boolean(nextOpen);
    widget.classList.toggle("is-open", isOpen);
    if (drawer) drawer.hidden = !isOpen;
    if (fab) fab.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (pill) pill.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (isOpen) {
      showWidgetError("");
      if (isAuth) {
        startWidgetPolling();
        scrollWidgetBottom(false);
        if (input) setTimeout(() => input.focus(), 40);
      }
    } else {
      stopWidgetPolling();
    }
  }

  if (fab) {
    fab.addEventListener("click", () => setDrawerOpen(!isOpen));
  }
  if (pill) {
    pill.addEventListener("click", () => setDrawerOpen(!isOpen));
  }
  if (closeBtn) {
    closeBtn.addEventListener("click", () => setDrawerOpen(false));
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) setDrawerOpen(false);
  });

  if (isAuth && form && input) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (typeof form.requestSubmit === "function") {
          form.requestSubmit();
        } else {
          form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
        }
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const bodyText = String(input.value || "").trim();
      if (!bodyText) {
        showWidgetError("Please type a message before sending.");
        input.focus();
        return;
      }

      showWidgetError("");
      const tempId = `tmp-${Date.now()}-${++tempCounter}`;
      const optimisticBubble = buildWidgetBubble({
        tempId,
        senderRole: "user",
        senderName: "You",
        body: bodyText,
        createdAtFormatted: "Sending…",
      });
      threadEl.appendChild(optimisticBubble);
      scrollWidgetBottom(true);

      input.value = "";
      input.focus();
      if (sendBtn) sendBtn.disabled = true;

      try {
        const res = await fetch("/portal/api/widget-chat/send", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Requested-With": "fetch",
          },
          body: JSON.stringify({ body: bodyText }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.success || !data.message) {
          optimisticBubble.remove();
          input.value = bodyText;
          showWidgetError(
            (data && data.message) || "Could not send message. Please try again."
          );
          return;
        }

        if (data.ticketCode) {
          activeTicketCode = data.ticketCode;
          if (subEl) subEl.textContent = `Ticket ${data.ticketCode} · Encrypted live chat`;
        }

        if (data.message.id) {
          const alreadyExists = Array.from(
            threadEl.querySelectorAll("[data-wmsg-id]")
          ).some((el) => el.getAttribute("data-wmsg-id") === String(data.message.id));
          if (alreadyExists) {
            optimisticBubble.remove();
          } else {
            optimisticBubble.setAttribute("data-wmsg-id", String(data.message.id));
            const timeNode = optimisticBubble.querySelector(".cm-chat-msg-meta span");
            if (timeNode) {
              timeNode.textContent = String(data.message.createdAtFormatted || "Sent");
            }
          }
        }
        scrollWidgetBottom(true);
      } catch {
        optimisticBubble.remove();
        input.value = bodyText;
        showWidgetError("Network error. Please try again.");
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    });
  }
})();
