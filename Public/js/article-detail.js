document.addEventListener("DOMContentLoaded", () => {
  const progressBar = document.getElementById("readProgress");
  const articleBody = document.getElementById("articleBody");
  const copyBtn = document.getElementById("copyArticleUrlBtn");
  const whatsappBtn = document.getElementById("whatsappShareBtn");

  if (progressBar && articleBody) {
    window.addEventListener("scroll", () => {
      const rect = articleBody.getBoundingClientRect();
      const totalScrollable = articleBody.offsetHeight - window.innerHeight * 0.5;
      if (totalScrollable <= 0) return;

      const scrolled = Math.min(Math.max(-rect.top + 120, 0), totalScrollable);
      const pct = (scrolled / totalScrollable) * 100;
      progressBar.style.width = `${pct}%`;
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", () => {
      navigator.clipboard.writeText(window.location.href).then(() => {
        const original = copyBtn.textContent;
        copyBtn.textContent = "Copied ✓";
        setTimeout(() => {
          copyBtn.textContent = original;
        }, 1800);
      });
    });
  }

  if (whatsappBtn) {
    const shareTitle = whatsappBtn.dataset.shareTitle || document.title;
    const shareText = `${shareTitle} - ${window.location.href}`;
    whatsappBtn.href = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  }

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