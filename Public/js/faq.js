"use strict";

document.addEventListener("DOMContentLoaded", () => {
  const faqCats = document.getElementById("faq-cats");
  const faqList = document.getElementById("faq-list");

  // 1. Category filter (event delegation)
  if (faqCats && faqList) {
    faqCats.addEventListener("click", (event) => {
      const btn = event.target.closest(".faq-cat");
      if (!btn) return;

      const selectedCat = btn.dataset.filter || "all";

      faqCats
        .querySelectorAll(".faq-cat")
        .forEach((button) => button.classList.remove("active"));
      btn.classList.add("active");

      faqList.querySelectorAll(".faqs-grid-card").forEach((card) => {
        const matches =
          selectedCat === "all" || card.dataset.cat === selectedCat;
        card.style.display = matches ? "flex" : "none";
      });
    });
  }

  // 2. Accordion open/close toggle (event delegation)
  if (faqList) {
    faqList.addEventListener("click", (event) => {
      const btn = event.target.closest(".faq-question");
      if (!btn) return;

      const item = btn.closest(".faq-page-item");
      if (!item) return;

      const wasOpen = item.classList.contains("open");

      faqList.querySelectorAll(".faq-page-item").forEach((el) => {
        el.classList.remove("open");
        const qBtn = el.querySelector(".faq-question");
        if (qBtn) qBtn.setAttribute("aria-expanded", "false");
      });

      if (!wasOpen) {
        item.classList.add("open");
        btn.setAttribute("aria-expanded", "true");
      }
    });
  }
});