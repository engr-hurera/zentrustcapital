document.addEventListener("DOMContentLoaded", () => {
  const emojiInput = document.getElementById("articleEmoji");
  const coverInput = document.getElementById("articleCoverImage");
  const previewBox = document.getElementById("articleCoverPreview");
  const sectionsList = document.getElementById("articleSectionsList");
  const addSectionBtn = document.getElementById("addArticleSectionBtn");

  function renderCoverPreview() {
    if (!previewBox) return;

    const url = coverInput ? coverInput.value.trim() : "";
    const emoji = (emojiInput && emojiInput.value.trim()) || "📊";

    if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "Article cover preview";
      img.addEventListener("error", () => {
        previewBox.textContent = emoji;
      });
      previewBox.replaceChildren(img);
    } else {
      previewBox.textContent = emoji;
    }
  }

  function refreshSectionIndices() {
    if (!sectionsList) return;
    const boxes = sectionsList.querySelectorAll(".content-section-box");
    boxes.forEach((box, index) => {
      const badge = box.querySelector(".section-index-num");
      if (badge) badge.textContent = String(index + 1);
    });
  }

  if (emojiInput) {
    emojiInput.addEventListener("input", renderCoverPreview);
  }

  if (coverInput) {
    coverInput.addEventListener("input", renderCoverPreview);
  }

  if (addSectionBtn && sectionsList) {
    addSectionBtn.addEventListener("click", () => {
      const firstBox = sectionsList.querySelector(".content-section-box");
      if (!firstBox) return;

      const clone = firstBox.cloneNode(true);
      clone.querySelectorAll("input, textarea").forEach((el) => {
        el.value = "";
      });

      sectionsList.appendChild(clone);
      refreshSectionIndices();
    });
  }

  if (sectionsList) {
    sectionsList.addEventListener("click", (e) => {
      const box = e.target.closest(".content-section-box");
      if (!box) return;

      if (e.target.closest(".remove-sec")) {
        const total = sectionsList.querySelectorAll(".content-section-box").length;
        if (total <= 1) {
          box.querySelectorAll("input, textarea").forEach((el) => {
            el.value = "";
          });
          return;
        }
        box.remove();
        refreshSectionIndices();
      } else if (e.target.closest(".move-up")) {
        const prev = box.previousElementSibling;
        if (prev) {
          sectionsList.insertBefore(box, prev);
          refreshSectionIndices();
        }
      } else if (e.target.closest(".move-down")) {
        const next = box.nextElementSibling;
        if (next) {
          sectionsList.insertBefore(next, box);
          refreshSectionIndices();
        }
      }
    });
  }
});


const categorySelect = document.getElementById("articleCategory");
const newCategoryInput = document.getElementById("newCategoryName");

if (categorySelect && newCategoryInput) {
  newCategoryInput.addEventListener("input", () => {
    if (newCategoryInput.value.trim()) {
      categorySelect.value = "";
    }
  });
}