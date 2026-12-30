document.querySelectorAll(".emailRedirect").forEach((element) => {
  element.style.cursor = "pointer";
  element.addEventListener("click", () => {
    const emailEl = document.getElementById("email-id");
    const emailText = emailEl ? emailEl.textContent.trim() : "";
    if (!emailText) return;

    const encodedEmail = encodeURIComponent(emailText);
    const subject = encodeURIComponent("Inquiry regarding your services");
    const body = encodeURIComponent("Hello,\n\nI would like to inquire about...");
    window.location.href = `mailto:${encodedEmail}?subject=${subject}&body=${body}`;
  });
});

const whatsAppNumEl = document.getElementById("whatsAppNum");
document.querySelectorAll(".whatsAppRedirect").forEach((element) => {
  element.style.cursor = "pointer";
  element.addEventListener("click", () => {
    if (!whatsAppNumEl) return;
    const digits = whatsAppNumEl.textContent.replace(/\D/g, "");
    if (!digits) return;

    const link = document.createElement("a");
    link.href = `https://wa.me/${digits}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
});