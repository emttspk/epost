// Workspace dashboard (EPOST-006A, simplified by EPOST-DASHBOARD-001): four figures and the usage on each service card.
// Every figure comes from the signed-in customer's own records. Details (shipments, aging, complaints, payments, activity) live in their modules.
import { $, api, money } from "./api.js";

const number = (v) => v.toLocaleString("en-PK");
const USAGE = { labels: ["labels", "labelsMonth"], "money-orders": ["money", "moneyMonth"], tracking: ["tracked", "trackedMonth"], complaints: ["complaints", "complaintsMonth"] };
const MODULE = { payments: "payments", shipments: "tracking", tracking: "tracking" };
function metric(id, value, note) { const card = $(`#${id}`); $("strong", card).textContent = value; $("small", card).textContent = note; }

async function render(locked) {
  const dash = await api("dashboard");
  if (!dash.ok) return;
  const t = dash.data.dashboard.tracking;
  metric("mShip", String(t.total), t.total ? `${t.awaiting} awaiting delivery` : "None recorded yet");
  metric("mRecv", money(t.received.amount), t.received.count ? `${t.received.count} payment(s)` : "None recorded yet");
  metric("mPend", money(t.outstanding.amount), t.conflict.count ? `${t.conflict.count} need your decision` : t.outstanding.count ? `${t.outstanding.count} outstanding` : "Nothing outstanding");
  metric("mFollow", String(t.alerts + t.followUpsDue), t.alerts || t.followUpsDue ? `${t.alerts} aging · ${t.followUpsDue} complaint(s)` : "Nothing due");
  if (t.conflict.count) { $("#mPend").href = "/workspace/payments/#decide"; $("#mPend").classList.add("ws-attention"); } // shown on phones too
  if (!t.alerts && t.followUpsDue) { $("#mFollow").href = "/workspace/complaints/"; $("#mFollow").dataset.ws = "complaints"; }
  // A figure the plan does not include is not shown as zero.
  for (const card of document.querySelectorAll(".ws-status [data-ws]")) if (locked.includes(MODULE[card.dataset.ws])) { $("strong", card).textContent = "—"; $("small", card).textContent = "Paid plans"; }
}

// Start only after every helper above is initialised.
const me = await api("me");
if (!me.ok || !me.data.user) location.replace("/login/?next=/workspace/");
else {
  const user = me.data.user;
  $("#hello").textContent = `Welcome, ${user.name || user.email}`;
  $("#acctType").textContent = user.type === "business" ? "Business account" : "Individual account";
  const plan = await api("me/plan");
  let locked = [];
  if (plan.ok) {
    const { plan: p, usage } = plan.data;
    locked = plan.data.locked ?? [];
    $("#acctType").textContent += ` · ${p.name} plan`;
    for (const node of document.querySelectorAll("[data-usage]")) {
      const [kind, key] = USAGE[node.dataset.usage], limit = p[key];
      node.textContent = limit === 0 ? "Paid plans only" : `${number(usage[kind])} / ${limit === null ? "no limit" : number(limit)} this month`;
    }
  }
  await render(locked);
}
