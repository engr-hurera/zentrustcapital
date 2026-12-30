(function () {
  "use strict";

  const REFRESH_INTERVAL_MS = 15000;
  const activeContainer = document.getElementById("portalActiveSignalsContainer");
  const pastContainer = document.getElementById("portalPastSignalsContainer");
  const activeCountEl = document.getElementById("activeSignalsCount");
  const pastCountEl = document.getElementById("pastSignalsCount");
  const statusEl = document.getElementById("signalsLiveStatus");
  const updatedEl = document.getElementById("signalsUpdatedAt");
  const refreshBtn = document.getElementById("signalsRefreshBtn");

  if (!activeContainer && !pastContainer) return;

  function setCopyFeedback(btn, ok) {
    const original = btn.getAttribute("data-orig-label") || "Copy";
    btn.setAttribute("data-orig-label", original);
    btn.textContent = ok ? "Copied" : "Failed";
    window.setTimeout(function () {
      btn.textContent = original;
    }, 1200);
  }

  function copyValue(value, btn) {
    if (!value) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard
        .writeText(value)
        .then(function () {
          setCopyFeedback(btn, true);
        })
        .catch(function () {
          fallbackCopy(value, btn);
        });
      return;
    }
    fallbackCopy(value, btn);
  }

  function fallbackCopy(value, btn) {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopyFeedback(btn, copied);
    } catch (_err) {
      setCopyFeedback(btn, false);
    }
  }

  if (activeContainer) {
    activeContainer.addEventListener("click", function (event) {
      const target = event.target;
      if (!target || typeof target.closest !== "function") return;
      const btn = target.closest(".sig-copy-btn");
      if (!btn) return;
      const val = btn.getAttribute("data-copy-value") || "";
      copyValue(val, btn);
    });
  }

  function computeEffectiveStatus(sig, nowMs) {
    const raw = String(sig.effectiveStatus || sig.status || "active")
      .trim()
      .toLowerCase();
    if (raw === "active" && sig.expiresAt) {
      const expMs = new Date(sig.expiresAt).getTime();
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        return "expired";
      }
    }
    return raw || "expired";
  }

  function clearNode(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function createRow(labelText, valueText, includeCopy) {
    const row = document.createElement("div");
    row.className = "sig-row";

    const keySpan = document.createElement("span");
    keySpan.className = "sig-key";
    keySpan.textContent = labelText;
    row.appendChild(keySpan);

    if (includeCopy) {
      const wrap = document.createElement("span");
      wrap.className = "sig-val-wrap";

      const valSpan = document.createElement("span");
      valSpan.className = "sig-val";
      valSpan.textContent = valueText || "—";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sig-copy-btn";
      btn.textContent = "Copy";
      btn.setAttribute("data-copy-value", valueText || "");

      wrap.appendChild(valSpan);
      wrap.appendChild(btn);
      row.appendChild(wrap);
    } else {
      const valSpan = document.createElement("span");
      valSpan.className = "sig-val";
      valSpan.textContent = valueText || "—";
      row.appendChild(valSpan);
    }

    return row;
  }

  function buildSignalCard(sig, effStatus, isActive, quotes) {
    const card = document.createElement("div");
    card.className = "portal-card " + (isActive ? "sig-card--active" : "sig-card--past");
    card.style.marginBottom = "0";

    const head = document.createElement("div");
    head.className = "sig-head";

    const left = document.createElement("div");
    const sym = document.createElement("div");
    sym.className = "sig-symbol";
    sym.textContent = String(sig.symbol || "");
    left.appendChild(sym);

    const tfEl = document.createElement("div");
    tfEl.style.fontSize = "0.78rem";
    tfEl.style.color = "var(--pages-text3)";
    tfEl.textContent = String(sig.timeframe || "H1");
    left.appendChild(tfEl);

    const timeWrap = document.createElement("div");
    timeWrap.className = "sig-meta-time";
    const genLine = document.createElement("div");
    genLine.textContent = "Generated: " + String(sig.createdAtFormatted || "—");
    const expLine = document.createElement("div");
    expLine.textContent =
      "Expires: " +
      (sig.expiresAtFormatted
        ? String(sig.expiresAtFormatted)
        : isActive
        ? "No Auto-Expiry"
        : "—");
    timeWrap.appendChild(genLine);
    timeWrap.appendChild(expLine);
    left.appendChild(timeWrap);

    if (isActive) {
      const quote = quotes[sig.symbol];
      if (quote && typeof quote.price === "number" && Number.isFinite(quote.price)) {
        const quoteChip = document.createElement("span");
        quoteChip.className = "sig-quote-chip";
        quoteChip.textContent = "Live: " + quote.price;
        left.appendChild(quoteChip);
      }
    }

    const badges = document.createElement("div");
    badges.className = "sig-badges";

    const dirPill = document.createElement("span");
    const dir = sig.direction === "SELL" ? "SELL" : "BUY";
    dirPill.className = "dir-pill dir-" + dir;
    dirPill.textContent = dir;

    const statusPill = document.createElement("span");
    const safeCssStatus = /^[a-z0-9_]+$/.test(effStatus) ? effStatus : "expired";
    statusPill.className = "sig-status-pill sig-status-pill--" + safeCssStatus;
    statusPill.textContent = effStatus.replace(/_/g, " ").toUpperCase();

    badges.appendChild(dirPill);
    badges.appendChild(statusPill);

    head.appendChild(left);
    head.appendChild(badges);
    card.appendChild(head);

    card.appendChild(createRow("Entry Price", String(sig.entryPrice || ""), isActive));
    card.appendChild(createRow("Stop Loss", String(sig.stopLoss || ""), isActive));
    card.appendChild(createRow("Take Profit", String(sig.takeProfit || ""), isActive));

    if (sig.notes) {
      const notes = document.createElement("p");
      notes.className = "sig-notes";
      notes.textContent = String(sig.notes);
      card.appendChild(notes);
    }

    return card;
  }

  function renderSection(containerEl, list, isActive, emptyText, quotes) {
    if (!containerEl) return;
    clearNode(containerEl);

    if (list.length === 0) {
      const emptyCard = document.createElement("div");
      emptyCard.className = isActive ? "portal-card" : "portal-card sig-card--past";
      emptyCard.style.color = "var(--pages-text2)";
      emptyCard.style.gridColumn = "1 / -1";
      emptyCard.style.marginBottom = "0";
      emptyCard.textContent = emptyText;
      containerEl.appendChild(emptyCard);
      return;
    }

    const fragment = document.createDocumentFragment();
    list.forEach(function (item) {
      fragment.appendChild(buildSignalCard(item.sig, item.effStatus, isActive, quotes));
    });
    containerEl.appendChild(fragment);
  }

  function renderSignals(payload) {
    const nowMs = Date.now();
    const signals = Array.isArray(payload.signals) ? payload.signals : [];
    const quotes =
      payload.marketQuotes && typeof payload.marketQuotes === "object"
        ? payload.marketQuotes
        : {};

    const activeItems = [];
    const pastItems = [];
    signals.forEach(function (sig) {
      const effStatus = computeEffectiveStatus(sig, nowMs);
      if (effStatus === "active") {
        activeItems.push({ sig: sig, effStatus: effStatus });
      } else {
        pastItems.push({ sig: sig, effStatus: effStatus });
      }
    });

    if (activeCountEl) {
      activeCountEl.textContent = activeItems.length + " Active";
    }
    if (pastCountEl) {
      pastCountEl.textContent = pastItems.length + " Past";
    }

    renderSection(
      activeContainer,
      activeItems,
      true,
      "No live active trading signals right now.",
      quotes
    );
    renderSection(
      pastContainer,
      pastItems,
      false,
      "No past or expired signals yet.",
      quotes
    );
  }

  let isFetching = false;

  function fetchLiveSignals() {
    if (isFetching) return;
    isFetching = true;

    fetch("/portal/api/signals/live", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.success) return;
        renderSignals(data);
        if (updatedEl) {
          updatedEl.textContent = data.updatedAtFormatted
            ? "Updated " + String(data.updatedAtFormatted)
            : "Updated just now";
        }
        if (statusEl) {
          statusEl.textContent = data.marketConfigured
            ? "Live (" + String(data.provider || "feed") + ") · Auto-refresh 15s"
            : "Live · Auto-refresh every 15s";
        }
      })
      .catch(function () {
        if (statusEl) {
          statusEl.textContent = "Reconnecting · Auto-refresh 15s";
        }
      })
      .finally(function () {
        isFetching = false;
      });
  }

  if (refreshBtn) {
    refreshBtn.addEventListener("click", fetchLiveSignals);
  }

  fetchLiveSignals();
  window.setInterval(fetchLiveSignals, REFRESH_INTERVAL_MS);
})();
