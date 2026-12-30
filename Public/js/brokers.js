document.addEventListener("DOMContentLoaded", () => {
  const filterButtons = document.querySelectorAll(".filter-btn");
  const brokerRows = document.querySelectorAll(".broker-row");

  filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = String(btn.dataset.tag || "all").trim();

      filterButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      brokerRows.forEach((row) => {
        const rowTags = String(row.dataset.tags || "")
          .trim()
          .split(/\s+/)
          .filter(Boolean);

        const matches = tag === "all" || rowTags.includes(tag);
        row.style.display = matches ? "grid" : "none";
      });
    });
  });

  brokerRows.forEach((row) => {
    const ratingStars = row.querySelectorAll(".rating-stars .star");
    const brokerRatingElement = row.querySelector(".broker-rating");
    if (!ratingStars.length || !brokerRatingElement) return;

    const rating = Number(brokerRatingElement.dataset.rating);
    if (!Number.isFinite(rating) || rating <= 0) return;

    const isWhole = Number.isInteger(rating);
    const maxStars = Math.min(Math.ceil(rating), ratingStars.length);

    for (let i = 0; i < maxStars; i++) {
      ratingStars[i].classList.add("full-filled-star");
      if (!isWhole && rating - i < 1) {
        ratingStars[i].classList.replace("full-filled-star", "half-filled-star");
      }
    }
  });

  document.querySelectorAll(".badge-gold").forEach((badge) => {
    if (badge.textContent.trim() === "") {
      badge.style.display = "none";
    }
  });

  document.querySelectorAll("form[data-confirm]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      const message =
        form.dataset.confirm || "Are you sure you want to delete this broker?";
      if (!confirm(message)) {
        event.preventDefault();
      }
    });
  });
});
