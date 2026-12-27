// ePost.pk workspace shell: mobile sidebar, account menu and sign-out. Shared by every workspace module (also the label engine page).
// Access control is enforced by the Worker (every /workspace/ page needs a session); this script only decorates the shell.
const body = document.body;
const menuBtn = document.querySelector(".ws-menu");
const scrim = document.querySelector(".ws-scrim");
const side = document.querySelector(".ws-side");
const setOpen = (open) => {
  body.classList.toggle("ws-open", open);
  menuBtn?.setAttribute("aria-expanded", String(open));
  if (open) side?.querySelector("a")?.focus();
};
menuBtn?.addEventListener("click", () => setOpen(!body.classList.contains("ws-open")));
scrim?.addEventListener("click", () => { setOpen(false); menuBtn?.focus(); });

const acctBtn = document.querySelector(".ws-account > button");
const acctMenu = document.querySelector(".ws-account-menu");
const setMenu = (open) => { acctMenu.hidden = !open; acctBtn.setAttribute("aria-expanded", String(open)); };
acctBtn?.addEventListener("click", () => setMenu(acctMenu.hidden));
document.addEventListener("click", (event) => { if (acctMenu && !acctMenu.hidden && !event.target.closest(".ws-account")) setMenu(false); });
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (acctMenu && !acctMenu.hidden) { setMenu(false); acctBtn.focus(); }
  if (body.classList.contains("ws-open")) { setOpen(false); menuBtn?.focus(); }
});

const LOCAL_KEYS = ["epost-sender-profiles-v1", "epost-label-templates-v1", "epost-label-mapping-v2", "epost-shipment-notebook-v1", "epost-sync-owner", "epost-sync-pending", "epost-current-batch", "epost-sender-choice", "epost-label-prefs-v1"];
document.querySelector("#wsSignout")?.addEventListener("click", async () => {
  try { await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", credentials: "same-origin" }); } catch { /* offline: still clear local copies */ }
  for (const key of LOCAL_KEYS) localStorage.removeItem(key);
  // Imported batches hold customers' names and addresses: they leave this browser with the session.
  await new Promise((resolve) => { const r = indexedDB.deleteDatabase("epost-workspace"); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
  location.assign("/");
});

(async () => {
  try {
    const response = await fetch("/api/me", { credentials: "same-origin" });
    if (!response.ok) return;
    const { user } = await response.json();
    if (!user) return;
    const label = user.name || user.email;
    document.querySelector(".ws-name").textContent = label;
    document.querySelector(".ws-avatar").textContent = (label.trim()[0] ?? "?").toUpperCase();
    document.querySelector("#wsEmail").textContent = user.email;
    if (user.role === "admin") document.querySelector("#wsAdmin").hidden = false;
  } catch { /* the label engine also runs locally without the account API */ }
})();
