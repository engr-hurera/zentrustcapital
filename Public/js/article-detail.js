document.addEventListener("DOMContentLoaded", () => {
  const progressBar = document.getElementById("readProgress");
  const articleBody = document.getElementById("articleBody");
  const copyBtn = document.getElementById("copyArticleUrlBtn");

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
});