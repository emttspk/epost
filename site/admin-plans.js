// Commercial controls of the administrator console (EPOST-MO-005): plans, customer subscriptions, upgrade requests and profile changes.
// The server checks the administrator role again on every call and records each change.
import { $, api, el, setStatus } from "./api.js";

const LIMITS = [["labelsBatch", "Labels per print job"], ["labelsMonth", "Labels per month"], ["moneyBatch", "Money Orders per print job"], ["moneyMonth", "Money Orders per month"], ["trackedMonth", "Tracked articles per month"], ["complaintsMonth", "Complaints per month"]];
const FLAGS = ["payments", "priority", "fairUse", "active"];
const num = (input) => (input.value.trim() === "" ? null : Number(input.value));
const cell = (...kids) => el("td", {}, ...kids);
const button = (label, fn) => { const b = el("button", { type: "button", className: "small-btn", textContent: label }); b.addEventListener("click", fn); return b; };

export function adminCommerce(changed) {
  let plans = [], subject = null;
  const dialog = $("#subDialog"), form = $("#subForm");
  const overrides = new Map(LIMITS.map(([key, caption]) => [key, el("input", { type: "number", min: "0", step: "1" })]));
  $("#subOverrides").replaceChildren(...LIMITS.map(([key, caption]) => el("label", {}, caption, overrides.get(key))));
  $("#subClose").addEventListener("click", () => dialog.close());

  function planRow(plan) {
    const name = el("input", { value: plan.name, maxLength: 30, size: 9, ariaLabel: "Plan name" });
    const price = el("input", { type: "number", min: "0", value: plan.price, ariaLabel: `${plan.name} price`, style: "width:7em" });
    const limits = LIMITS.map(([key, caption]) => el("input", { type: "number", min: "0", value: plan[key] ?? "", ariaLabel: `${plan.name} ${caption}`, style: "width:6em" }));
    const flags = FLAGS.map((key) => el("input", { type: "checkbox", checked: Boolean(plan[key]), ariaLabel: `${plan.name} ${key}` }));
    const save = button("Save", async () => {
      const id = plan.id || name.value.trim().toLowerCase().replace(/[^a-z0-9]+/gu, "-").slice(0, 20);
      const value = { id, name: name.value.trim(), price: Number(price.value), ...Object.fromEntries(LIMITS.map(([key], i) => [key, num(limits[i])])), ...Object.fromEntries(FLAGS.map((key, i) => [key, flags[i].checked])) };
      const r = await api("admin/plans", "POST", value);
      setStatus($("#planMsg"), r.ok ? `${value.name} saved.` : (r.data.error ?? "Not saved."), r.ok);
      if (r.ok) { await load(); await changed(); }
    });
    return el("tr", {}, cell(name), cell(String(plan.count ?? 0)), cell(price), ...limits.map((i) => cell(i)), ...flags.slice(0, 3).map((f) => cell(f)), cell(flags[3]), cell(save));
  }

  async function load() {
    const { ok, data } = await api("admin/commerce");
    if (!ok) return;
    plans = data.plans;
    $("#planRows").replaceChildren(...plans.map((p) => planRow({ ...p, count: data.counts[p.id] ?? 0 })), planRow({ id: "", name: "", price: 0, labelsBatch: 25, labelsMonth: 1000, moneyBatch: 25, moneyMonth: 1000, trackedMonth: 0, complaintsMonth: 0, active: true }));
    const none = (rows, span, text) => (rows.length ? rows : [el("tr", {}, el("td", { colSpan: span, textContent: text }))]);
    $("#upgradeRows").replaceChildren(...none(data.upgrades.map((u) => el("tr", {}, cell(u.email), cell(plans.find((p) => p.id === u.plan)?.name ?? u.plan), cell(u.note || "—"), cell(new Date(u.at * 1000).toLocaleDateString("en-PK")), cell(button("Set plan", () => open({ id: u.userId, email: u.email }, u.plan)), button("Dismiss", async () => { await api(`admin/upgrades/${u.userId}/dismiss`, "POST", {}); await load(); await changed(); })))), 5, "No open requests."));
    const list = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v || "(empty)"}`).join("; ");
    $("#changeRows").replaceChildren(...none(data.changes.map((c) => {
      const decide = async (decision) => {
        const reason = decision === "reject" ? (prompt("Reason for rejecting (the customer is told)") ?? "").trim() : "";
        if (decision === "reject" && !reason) return;
        if (decision === "approve" && !confirm(`Approve this change for ${c.email}?`)) return;
        const r = await api(`admin/changes/${c.id}`, "POST", { decision, reason });
        setStatus($("#changeMsg"), r.ok ? "Done. The customer was notified." : (r.data.error ?? "Not done."), r.ok);
        await load(); await changed();
      };
      return el("tr", {}, cell(c.email), cell(list(c.current)), cell(list(c.proposed)), cell(c.proposed.email ? (c.emailVerified ? "Yes" : "Not yet") : "—"), cell(button("Approve", () => decide("approve")), button("Reject", () => decide("reject"))));
    }), 5, "No open requests."));
  }

  async function open(user, asked) {
    const r = await api(`admin/users/${user.id}/plan`);
    if (!r.ok) return;
    subject = user;
    const { sub, effective, usage, usageHistory, business } = r.data;
    $("#subTitle").textContent = `Plan for ${user.email}`;
    form.elements.plan.replaceChildren(...plans.map((p) => el("option", { value: p.id, textContent: p.name })));
    form.elements.plan.value = asked ?? sub?.plan ?? effective.id;
    form.elements.start.value = sub?.start ?? ""; form.elements.expires.value = sub?.expires ?? "";
    form.elements.trial.checked = Boolean(sub?.trial); form.elements.note.value = sub?.note ?? "";
    for (const [key, input] of overrides) input.value = sub?.overrides?.[key] ?? "";
    $("#subUsage").textContent = `Now: ${effective.name}. This month: ${usage.labels} labels, ${usage.money} Money Orders, ${usage.tracked} tracked, ${usage.complaints} complaints.${usageHistory.length ? ` History: ${usageHistory.slice(0, 12).map((u) => `${u.period} ${u.kind} ${u.n}`).join(", ")}.` : ""}${business ? ` Registered business: ${business.name}, ${business.address}, ${business.city}, ${business.phone}.` : ""}`;
    $("#subMsg").textContent = "";
    dialog.showModal();
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const own = {};
    for (const [key, input] of overrides) if (input.value.trim() !== "") own[key] = Number(input.value);
    const r = await api(`admin/users/${subject.id}/plan`, "POST", { plan: form.elements.plan.value, start: form.elements.start.value, expires: form.elements.expires.value, trial: form.elements.trial.checked, note: form.elements.note.value.trim(), overrides: own });
    setStatus($("#subMsg"), r.ok ? `Saved. The customer is now on ${r.data.effective.name}.` : (r.data.error ?? "Not saved."), r.ok);
    if (r.ok) { await load(); await changed(); }
  });
  return { load, open };
}
