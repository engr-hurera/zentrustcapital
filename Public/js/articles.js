document.addEventListener("DOMContentLoaded", () => {
  const pills = document.querySelectorAll(".cat-pill");
  const gridCards = document.querySelectorAll(".article-grid-card");
  const featuredArticle = document.querySelector(".featured-article");

  pills.forEach((pill) => {
    pill.addEventListener("click", () => {
      const selectedCat = pill.dataset.cat || "all";

      pills.forEach((btn) => btn.classList.remove("active"));
      pill.classList.add("active");

      if (featuredArticle) {
        const featuredMatches =
          selectedCat === "all" || featuredArticle.dataset.cat === selectedCat;
        featuredArticle.style.display = featuredMatches ? "" : "none";
      }

      gridCards.forEach((card) => {
        const cardMatches =
          selectedCat === "all" || card.dataset.cat === selectedCat;
        card.style.display = cardMatches ? "flex" : "none";
      });
    });
  });

  document.querySelectorAll("form[data-confirm]").forEach((form) => {
    form.addEventListener("submit", (event) => {
      const message =
        form.dataset.confirm || "Are you sure you want to delete this article?";
      if (!confirm(message)) {
        event.preventDefault();
      }
    });
  });
});
