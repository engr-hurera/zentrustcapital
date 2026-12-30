function nextStep(n) {
  document.querySelectorAll(".step-panel").forEach((p) => p.classList.remove("active"));
  document.querySelectorAll(".step-dot").forEach((d) => d.classList.remove("active"));
  const panel = document.getElementById("step-" + n);
  if (panel) panel.classList.add("active");
  for (let i = 1; i <= n; i++) {
    const dot = document.getElementById("dot-" + i);
    if (dot) dot.classList.add("active");
  }
}

function submitAccount() {
  const notice = document.querySelector(".ssl-note");
  if (notice) {
    notice.textContent = "Account created successfully! Check your email for login credentials.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = parseInt(btn.getAttribute("data-step"), 10);
      if (target >= 1 && target <= 3) nextStep(target);
    });
  });
  document.querySelectorAll("[data-submit-account]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      submitAccount();
    });
  });
});