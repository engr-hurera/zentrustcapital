function isSafeLogoUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith("https://") ||
    (trimmed.startsWith("/") && !trimmed.startsWith("//"))
  );
}

function getBrokerTags(broker) {
  const combined = [];
  if (Array.isArray(broker.brokerDataTags)) {
    combined.push(...broker.brokerDataTags);
  }
  if (Array.isArray(broker.brokerTags)) {
    combined.push(...broker.brokerTags);
  }
  return combined
    .filter((tag) => typeof tag === "string" && tag.trim() !== "")
    .map((tag) => tag.trim().toLowerCase());
}

function createStarElements(rawRating) {
  const numericRating = Number(rawRating);
  const clamped = Number.isFinite(numericRating)
    ? Math.max(0, Math.min(5, numericRating))
    : 0;
  const filledCount = Math.round(clamped);

  const starsWrap = document.createElement("div");
  starsWrap.className = "bk-stars";
  starsWrap.setAttribute("aria-label", `Rating ${clamped} out of 5`);

  const starText = document.createElement("span");
  starText.textContent = `${"★".repeat(filledCount)}${"☆".repeat(5 - filledCount)} `;
  starsWrap.appendChild(starText);

  const scoreSpan = document.createElement("span");
  scoreSpan.className = "bk-score";
  scoreSpan.textContent = `(${clamped || "0"}/5)`;
  starsWrap.appendChild(scoreSpan);

  return starsWrap;
}

function createBrokerRow(label, value) {
  const row = document.createElement("div");
  row.className = "bk-row";

  const keyEl = document.createElement("span");
  keyEl.className = "bk-key";
  keyEl.textContent = label;

  const valEl = document.createElement("span");
  valEl.className = "bk-val";
  valEl.textContent = value;

  row.appendChild(keyEl);
  row.appendChild(valEl);
  return row;
}

function createBrokerCard(broker, index) {
  const columnGroup = index % 3;
  const animationDelay = (columnGroup * 0.1).toFixed(1);
  const pickText =
    typeof broker.brokerPick === "string" ? broker.brokerPick.trim() : "";
  const isTopPick = pickText.toUpperCase() === "TOP PICK";
  const brokerId = broker._id || broker.id || "";
  const brokerName =
    typeof broker.brokerName === "string" ? broker.brokerName.trim() : "";

  const card = document.createElement("div");
  card.className = isTopPick ? "bk-card star sr" : "bk-card sr";
  card.dataset.delay = String(columnGroup + 1);
  card.style.transitionDelay = `${animationDelay}s`;
  card.dataset.filterTags = JSON.stringify(getBrokerTags(broker));

  if (pickText) {
    const badge = document.createElement("div");
    badge.className = "bk-top-badge";
    badge.textContent = `⭐ ${pickText}`;
    card.appendChild(badge);
  }

  const logoWrap = document.createElement("div");
  logoWrap.className = "bk-logo";
  if (isSafeLogoUrl(broker.brokerLogo)) {
    const img = document.createElement("img");
    img.src = broker.brokerLogo.trim();
    img.alt = brokerName ? `${brokerName} logo` : "Broker logo";
    img.loading = "lazy";
    img.style.width = "100%";
    img.style.height = "100%";
    img.style.objectFit = "contain";
    img.style.borderRadius = "10px";
    logoWrap.appendChild(img);
  } else {
    const rawLogo =
      typeof broker.brokerLogo === "string" ? broker.brokerLogo.trim() : "";
    logoWrap.textContent =
      rawLogo || (brokerName ? brokerName.charAt(0).toUpperCase() : "?");
  }
  card.appendChild(logoWrap);

  const nameEl = document.createElement("div");
  nameEl.className = "bk-name";
  nameEl.textContent = brokerName;
  card.appendChild(nameEl);

  if (broker.brokerHeading) {
    const headingEl = document.createElement("div");
    headingEl.className = "bk-tag";
    headingEl.textContent = String(broker.brokerHeading);
    card.appendChild(headingEl);
  }

  card.appendChild(createStarElements(broker.brokerRating));

  const rows = document.createElement("div");
  rows.className = "bk-rows";
  rows.appendChild(
    createBrokerRow("Leverage", String(broker.brokerLeverage || "N/A")),
  );
  rows.appendChild(
    createBrokerRow(
      "Min Deposit",
      `$${broker.brokerMinDeposit !== undefined && broker.brokerMinDeposit !== null && broker.brokerMinDeposit !== "" ? broker.brokerMinDeposit : "0"}`,
    ),
  );
  rows.appendChild(
    createBrokerRow(
      "From Spread",
      `${broker.brokerMinSpread !== undefined && broker.brokerMinSpread !== null && broker.brokerMinSpread !== "" ? broker.brokerMinSpread : "0.0"} pips`,
    ),
  );
  rows.appendChild(
    createBrokerRow(
      "Bonus",
      broker.welcomeBonus ? `$${broker.welcomeBonus}` : "None",
    ),
  );
  card.appendChild(rows);

  const chipsWrap = document.createElement("div");
  chipsWrap.className = "bk-chips";
  if (Array.isArray(broker.brokerTags)) {
    broker.brokerTags.forEach((tag) => {
      if (typeof tag !== "string" || !tag.trim()) return;
      const chip = document.createElement("span");
      chip.className = "bk-chip";
      chip.textContent = tag.trim();
      chipsWrap.appendChild(chip);
    });
  }
  card.appendChild(chipsWrap);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-bk";
  btn.dataset.broker = brokerName;
  btn.dataset.id = String(brokerId);
  btn.textContent = "Open Account →";
  btn.addEventListener("click", () => {
    const id = btn.dataset.id;
    window.location.href = id
      ? `/open-account?brokerId=${encodeURIComponent(id)}`
      : "/open-account";
  });
  card.appendChild(btn);

  return card;
}

function revealVisibleBrokerCards(gridContainer) {
  gridContainer.querySelectorAll(".bk-card.sr").forEach((card) => {
    if (card.getBoundingClientRect().top < window.innerHeight * 0.95) {
      card.classList.add("in");
    }
  });
}

function setupBrokerFilters() {
  const filterButtons = document.querySelectorAll(".bfil");
  filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      filterButtons.forEach((el) => el.classList.remove("on"));
      btn.classList.add("on");

      const selectedFilter = btn.textContent.trim().toLowerCase();
      document.querySelectorAll(".bk-card").forEach((card) => {
        let cardTags = [];
        try {
          const parsed = JSON.parse(card.dataset.filterTags || "[]");
          if (Array.isArray(parsed)) cardTags = parsed;
        } catch {
          cardTags = [];
        }

        const matches =
          selectedFilter === "all" ||
          cardTags.some(
            (tag) =>
              tag === selectedFilter ||
              tag.split(/[\s\-_]+/).includes(selectedFilter),
          );

        card.style.display = matches ? "block" : "none";
        if (matches) {
          card.classList.add("in");
        }
      });
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  setupBrokerFilters();

  const jsonElement = document.getElementById("index-brokers-payload");
  const gridContainer = document.getElementById("brokerGrid");
  if (!gridContainer) return;

  let rawBrokersData = [];
  if (jsonElement && jsonElement.textContent) {
    try {
      const parsed = JSON.parse(jsonElement.textContent);
      rawBrokersData = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      console.error("Failed to parse index brokers payload data JSON:", e);
    }
  }

  const getWeight = (pickString) => {
    if (pickString === "TOP PICK") return 3;
    if (pickString === "EDITOR'S PICK" || pickString === "EDITOR’S PICK") {
      return 2;
    }
    return 1;
  };

  const brokersData = [...rawBrokersData].sort((a, b) => {
    const pickA = (a.brokerPick || "").trim().toUpperCase();
    const pickB = (b.brokerPick || "").trim().toUpperCase();
    return getWeight(pickB) - getWeight(pickA);
  });

  gridContainer.textContent = "";
  const fragment = document.createDocumentFragment();
  brokersData.forEach((broker, index) => {
    fragment.appendChild(createBrokerCard(broker, index));
  });
  gridContainer.appendChild(fragment);

  revealVisibleBrokerCards(gridContainer);
  requestAnimationFrame(() => revealVisibleBrokerCards(gridContainer));
});
