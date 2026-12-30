document.addEventListener("DOMContentLoaded", () => {
  const contactForm = document.getElementById("contactForm");
  const submitBtn = document.getElementById("submitBtn");

  if (!contactForm || !submitBtn) return;

  contactForm.addEventListener("submit", () => {
    if (submitBtn.disabled) return;
    if (!contactForm.checkValidity()) return;

    submitBtn.classList.add("btn-loading");
    submitBtn.textContent = "Sending...";
    submitBtn.disabled = true;
  });
});
