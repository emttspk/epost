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

// Paid modules stay visible, with a lock. This only explains: the server refuses their data whatever a page shows.
const MODULE_FEATURE = { tracking: "tracking", complaints: "complaints", shipments: "tracking", payments: "payments" };
function lockModules(locked) {
  for (const [module, feature] of Object.entries(MODULE_FEATURE)) {
    if (!locked.includes(feature)) continue;
    for (const link of document.querySelectorAll(`[data-ws="${module}"], [data-service="${module}"]`)) { link.classList.add("ws-locked-link"); link.title = "Available on paid plans."; link.append(Object.assign(document.createElement("span"), { className: "ws-lock", textContent: "🔒", ariaLabel: "Locked: available on paid plans.", role: "img" })); }
  }
  const feature = MODULE_FEATURE[body.dataset.workspace], main = document.querySelector("#ws-main");
  if (!feature || !locked.includes(feature) || !main) return;
  const box = document.createElement("section");
  box.className = "ws-panel ws-lockbox";
  box.innerHTML = '<h2><span aria-hidden="true">🔒</span> Available on paid plans.</h2><p>This module is not part of your current plan. Records you saved earlier are kept and come back when a plan includes it.</p><p class="ws-actions"><a class="ws-btn primary" href="/workspace/plan/">Compare plans and request upgrade</a></p>';
  main.prepend(box);
  main.classList.add("ws-module-locked");
}

/** EPOST-DASHBOARD-001: each module shows its own monthly allowance (the dashboard shows it on the service cards). */
function usageLine({ plan, usage }) {
  const [kind, key, what] = { labels: ["labels", "labelsMonth", "labels"], "money-orders": ["money", "moneyMonth", "Money Orders"], tracking: ["tracked", "trackedMonth", "tracked articles"], complaints: ["complaints", "complaintsMonth", "complaints"] }[body.dataset.workspace] ?? [];
  const main = document.querySelector("#ws-main"), limit = plan?.[key];
  if (!kind || !main || limit === 0 || limit === undefined) return;
  const line = document.createElement("p"), link = Object.assign(document.createElement("a"), { href: "/workspace/plan/", textContent: "Plan and usage" });
  line.className = "ws-note ws-usage-line";
  line.append(`Used this month: ${usage[kind].toLocaleString("en-PK")}${limit === null ? "" : ` of ${limit.toLocaleString("en-PK")}`} ${what}. `, link);
  main.prepend(line);
}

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
    const plan = await fetch("/api/me/plan", { credentials: "same-origin" });
    if (!plan.ok) return;
    const data = await plan.json();
    lockModules(data.locked ?? []);
    usageLine(data);
  } catch { /* the label engine also runs locally without the account API */ }
})();
