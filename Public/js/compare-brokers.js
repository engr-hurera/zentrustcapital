document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".compare-table .broker-rating").forEach((ratingEl) => {
    const cell = ratingEl.closest("td");
    if (!cell) return;

    const ratingStars = cell.querySelectorAll(".rating-stars .star");
    if (!ratingStars.length) return;

    const rating = Number(ratingEl.dataset.rating);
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
});
