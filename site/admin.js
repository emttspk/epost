// Administrator console: platform and per-customer usage COUNTS (no customer business records), support tools, early-access list and the administrator log.
import { $, api, el } from "./api.js";
import { adminCommerce } from "./admin-plans.js";

const me = await api("me");
if (!me.ok || me.data.user?.role !== "admin") location.replace("/login/?next=/admin/");
else {
  const msg = (text, ok = true) => { const n = $("#adminMsg"); n.className = `form-status ${ok ? "ok" : "err"}`; n.textContent = text; };
  const card = ([label, value]) => el("div", { className: "card" }, el("h3", { textContent: String(value ?? 0) }), el("p", { textContent: label }));
  const ov = (await api("admin/overview")).data;
  const s = ov.stats ?? {}, u = ov.usage ?? {};
  $("#adminStats").replaceChildren(...[["Registered customers", s.users], ["Confirmed", s.verified], ["Suspended", s.suspended], ["From early access", s.earlyLinked], ["Active sessions", s.sessions], ["Active in last 30 days", u.active30d]].map(card));
  $("#adminUsage").replaceChildren(...[["Customers with shipments", u.withShipments], ["Shipments recorded", u.shipments], ["Labels prepared", u.labelsPrepared], ["Money Orders prepared", u.moneyOrdersPrepared], ["Complaints prepared", u.complaintsPrepared], ["Complaints recorded as submitted", u.complaintsSubmitted]].map(card));
  const body = $("#userRows");
  const commerce = adminCommerce(async () => { await load(); await audit(); });
  async function act(user, action, body, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    const r = await api(`admin/users/${user.id}/${action}`, "POST", body ?? {});
    msg(r.ok ? "Done." : (r.data.error ?? "Not allowed."), r.ok);
    await load(); await audit();
  }
  async function load() {
    const { data } = await api(`admin/users?q=${encodeURIComponent($("#q").value.trim())}&limit=50`);
    body.replaceChildren();
    for (const c of data.users ?? []) {
      const tr = el("tr");
      for (const text of [c.email, c.name, c.type, c.status, c.verified ? "Yes" : "No", new Date(c.createdAt * 1000).toLocaleDateString("en-PK"), c.usage.shipments, c.usage.labels, c.usage.moneyOrders, c.usage.complaints, c.layouts.includes("CUSTOM") ? "A4 + custom" : "A4"]) tr.append(el("td", { textContent: String(text) }));
      tr.append(el("td", { textContent: c.plan ? `${c.plan.name}${c.plan.trial ? " (trial)" : ""}${c.plan.expires ? ` to ${c.plan.expires}` : ""}${c.plan.expired ? " (ended)" : ""}` : "—" }));
      const tools = el("div", { className: "row-actions" });
      const planButton = el("button", { type: "button", className: "small-btn", textContent: "Plan and usage" });
      planButton.addEventListener("click", () => commerce.open(c)); tools.append(planButton);
      const custom = c.layouts.includes("CUSTOM"), size = el("button", { type: "button", className: "small-btn", textContent: custom ? "Remove custom size" : "Allow custom size" });
      size.addEventListener("click", () => act(c, "layouts", { layouts: custom ? [] : ["CUSTOM"] })); tools.append(size);
      if (c.id === me.data.user.id) tools.append("(you)");
      else if (c.admin) tools.append("(administrator)");
      else {
        const b = (label, fn) => { const x = el("button", { type: "button", className: "small-btn", textContent: label }); x.addEventListener("click", fn); tools.append(x); };
        b(c.status === "active" ? "Suspend" : "Restore", () => act(c, "status", { status: c.status === "active" ? "suspended" : "active" }, c.status === "active" ? `Suspend ${c.email}? They will be signed out.` : ""));
        b("Sign out everywhere", () => act(c, "signout", {}, `End all sessions of ${c.email}?`));
        if (!c.verified) b("Resend confirmation", () => act(c, "resend"));
      }
      tr.append(el("td", {}, tools));
      body.append(tr);
    }
    $("#userTotal").textContent = `${data.total ?? 0} customer(s)`;
  }
  async function audit() {
    const entries = (await api("admin/audit")).data.entries ?? [];
    $("#auditRows").replaceChildren(...entries.map((e) => el("tr", {}, ...[new Date(e.at * 1000).toLocaleString("en-PK"), e.admin ?? "—", e.action, e.target ?? "—", (e.detail ?? "").slice(0, 160)].map((t) => el("td", { textContent: t })))));
  }
  $("#search").addEventListener("submit", (e) => { e.preventDefault(); load(); });
  await load();
  const early = (await api("admin/early")).data.entries ?? [];
  const er = $("#earlyRows");
  for (const e of early) { const tr = el("tr"); for (const t of [e.email, e.business || "—", e.interest || "—", e.consentAt?.slice(0, 10) ?? "", e.registered ? "Registered" : "Not registered"]) tr.append(el("td", { textContent: t })); er.append(tr); }
  if (!early.length) er.append(el("tr", {}, el("td", { colSpan: 5, textContent: "No early-access sign-ups." })));
  await commerce.load();
  await audit();
}
