// ePost.pk public site behaviour: mobile menu and the two same-origin forms. No cookies, no analytics, no third-party requests.
const toggle = document.querySelector(".menu-toggle");
const nav = document.querySelector("#site-nav");
toggle?.addEventListener("click", () => {
  const open = nav.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(open));
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && nav?.classList.contains("open")) { nav.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); toggle.focus(); }
});

for (const form of document.querySelectorAll("form[data-api]")) {
  const status = form.querySelector(".form-status");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const body = Object.fromEntries([...new FormData(form).entries()].map(([key, value]) => [key, typeof value === "string" ? value.trim() : ""]));
    body.consent = Boolean(form.querySelector('[name="consent"]')?.checked);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    status.className = "form-status";
    status.textContent = "Sending…";
    try {
      const response = await fetch(form.dataset.api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "The request could not be completed. Please try again.");
      status.className = "form-status ok";
      status.textContent = result.message;
      form.reset();
    } catch (error) {
      status.className = "form-status err";
      status.textContent = error instanceof Error ? error.message : "The request could not be completed.";
    } finally {
      button.disabled = false;
    }
  });
}

// Signed-in visitors see Dashboard / Sign out instead of Sign in. A visitor without a session makes one cheap request that touches no stored data.
(async () => {
  // The workspace has no public header: nothing here to change, so nothing is asked (EPOST-LAUNCH-001A).
  if (!document.querySelector(".header-actions .sign")) return;
  try {
    const response = await fetch("/api/me", { credentials: "same-origin" });
    if (!response.ok) return;
    const { user } = await response.json();
    const link = document.querySelector(".header-actions .sign");
    if (!user || !link) return;
    link.textContent = "Workspace";
    link.setAttribute("href", "/workspace/");
    const cta = document.querySelector(".header-cta");
    if (cta) { cta.textContent = "Open workspace"; cta.setAttribute("href", "/workspace/"); }
    // EPOST-006A: for a signed-in customer every service button opens its module inside the workspace directly.
    for (const a of document.querySelectorAll("a[data-service]")) { a.setAttribute("href", `/workspace/${a.dataset.service}/`); if (a.dataset.journey === "register") a.textContent = "Open in your workspace"; }
    for (const a of document.querySelectorAll('a[data-journey="register"]:not([data-service])')) { a.firstChild.textContent = "Open your workspace"; a.setAttribute("href", "/workspace/"); }
    for (const a of document.querySelectorAll('a[data-journey="signin"]')) a.hidden = true;
  } catch { /* guest */ }
})();
