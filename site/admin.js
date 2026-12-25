// Administrator console: customer list (no customer business records are shown), suspend/restore, early-access list.
import { $, api, el } from "./api.js";

const me = await api("me");
if (!me.ok || me.data.user?.role !== "admin") location.replace("/login/?next=/admin/");
else {
  const s = (await api("admin/stats")).data.stats ?? {};
  $("#adminStats").replaceChildren(...[["Customers", s.users], ["Confirmed", s.verified], ["Suspended", s.suspended], ["From early access", s.earlyLinked], ["Active sessions", s.sessions]].map(([k, v]) => el("div", { className: "card" }, el("h3", { textContent: String(v ?? 0) }), el("p", { textContent: k }))));
  const body = $("#userRows");
  async function load() {
    const { data } = await api(`admin/users?q=${encodeURIComponent($("#q").value.trim())}&limit=50`);
    body.replaceChildren();
    for (const u of data.users ?? []) {
      const toggle = el("button", { type: "button", className: "small-btn", textContent: u.status === "active" ? "Suspend" : "Restore" });
      toggle.addEventListener("click", async () => { if (u.id === me.data.user.id) return; await api(`admin/users/${u.id}/status`, "POST", { status: u.status === "active" ? "suspended" : "active" }); load(); });
      const tr = el("tr");
      for (const text of [u.email, u.name, u.type, u.status, u.verified ? "Yes" : "No", u.earlyAccess ? "Yes" : "No", new Date(u.createdAt * 1000).toLocaleDateString("en-PK")]) tr.append(el("td", { textContent: text }));
      tr.append(el("td", {}, u.id === me.data.user.id ? "(you)" : toggle));
      body.append(tr);
    }
    $("#userTotal").textContent = `${data.total ?? 0} customer(s)`;
  }
  $("#search").addEventListener("submit", (e) => { e.preventDefault(); load(); });
  await load();
  const early = (await api("admin/early")).data.entries ?? [];
  const er = $("#earlyRows");
  for (const e of early) { const tr = el("tr"); for (const t of [e.email, e.business || "—", e.interest || "—", e.consentAt?.slice(0, 10) ?? "", e.registered ? "Registered" : "Not registered"]) tr.append(el("td", { textContent: t })); er.append(tr); }
  if (!early.length) er.append(el("tr", {}, el("td", { colSpan: 5, textContent: "No early-access sign-ups." })));
}
