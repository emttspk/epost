// Workspace dashboard (EPOST-006A). Every figure comes from the signed-in customer's own records; a new account shows zeros and empty states.
// Layout follows the approved master design's dashboard: four summary cards, latest shipments table, aging, complaints and reconciliation panels.
import { $, api, el, money } from "./api.js";

const LABEL = { labels_printed: "Labels printed", labels_pdf: "Label PDF created", profile_saved: "Sender profiles saved", mapping_saved: "Column mapping saved", shipment_added: "Shipment added", shipment_removed: "Shipment removed", business_saved: "Business profile saved", shipments_imported: "Shipments imported", shipments_exported: "Shipments exported", money_orders_printed: "Money orders printed", money_orders_pdf: "Money order PDF created", payments_recorded: "Payments recorded from a file" };
const STATUS = { unverified: "Pending verification", transit: "In transit", delivered: "Delivered", returned: "Returned", cancelled: "Cancelled" };
const PAY = { pending: "Pending", received: "Received", none: "—" };


function metric(id, value, note) { const card = $(`#${id}`); $("strong", card).textContent = value; $("small", card).textContent = note; }
function stat(node, value, caption) { node.replaceChildren(el("b", { textContent: value }), el("span", { textContent: caption })); }
const pill = (cls, text) => el("span", { className: `ws-pill ${cls}`, textContent: text });

async function render() {
  const [dash, list] = await Promise.all([api("dashboard"), api("shipments?size=6&sort=booked&dir=desc")]);
  if (!dash.ok) return;
  const d = dash.data.dashboard, t = d.tracking;
  metric("mShip", String(t.total), t.total ? `${t.awaiting} awaiting delivery` : "No shipments recorded yet");
  metric("mRecv", money(t.received.amount), t.received.count ? `${t.received.count} payment(s) marked received` : "No payments recorded yet");
  metric("mPend", money(t.outstanding.amount), t.outstanding.count ? `${t.outstanding.count} outstanding` : "Nothing outstanding");
  metric("mFollow", String(t.alerts + t.followUpsDue), t.alerts || t.followUpsDue ? `${t.alerts} aging · ${t.followUpsDue} complaint follow-up(s)` : "Nothing needs follow-up");

  const rows = list.ok ? list.data.rows : [];
  $("#dashRows").replaceChildren(...rows.map((r) => el("tr", {},
    el("td", {}, el("b", { textContent: r.article })),
    el("td", { textContent: `${r.age} day${r.age === 1 ? "" : "s"}` }),
    el("td", {}, pill(r.status, STATUS[r.status] ?? r.status)),
    el("td", {}, pill(r.payment, PAY[r.payment] ?? r.payment)),
    el("td", { className: "num", textContent: r.amount ? money(r.amount) : "—" }))));
  $("#dashEmpty").hidden = rows.length > 0;

  const aging = $("#pAging"), warn = $(".ws-warn", aging);
  $("strong", aging).textContent = t.awaiting ? `${t.alerts} of ${t.awaiting} open shipment(s) need follow-up` : "No open shipments";
  warn.hidden = !t.alerts;
  if (t.alerts) $("span", warn).replaceChildren(`Review shipments older than ${t.bands4[0]} days. `, el("a", { href: "/workspace/tracking/", textContent: "Open tracking", style: "text-decoration:underline" }));

  const c = t.complaints, cmp = $("#pCmp");
  const open = c.draft + c.approved;
  $("strong", cmp).textContent = open || c.submitted ? `${open} being prepared · ${c.submitted} submitted` : "No complaints yet";
  if (t.followUpsDue) $("p", cmp).replaceChildren(el("b", { textContent: `${t.followUpsDue} follow-up(s) due today. ` }), el("a", { href: "/workspace/complaints/", textContent: "Open complaints", style: "text-decoration:underline" }));

  $("#rDecide").hidden = !t.conflict.count; $("#rDecide a").textContent = `${t.conflict.count} payment(s) need your decision`;
  $("#rRecv").textContent = money(t.received.amount); $("#rOut").textContent = money(t.outstanding.amount); $("#rRet").textContent = String(t.returned);

  stat($("#sLabels"), String(d.labels.printedTotal), d.hasData.labels ? `labels prepared (${d.labels.printedLast30Days} in 30 days)` : "No label batches yet");
  stat($("#sProfiles"), String(d.senderProfiles), d.senderProfiles ? "sender profile(s) saved" : "No sender profile yet");
  stat($("#sTotal"), String(d.savedMappings), d.savedMappings ? "saved column mapping(s)" : "No saved column mapping yet");
  trackBox(t, d.hasData.shipments);

  const recent = $("#recent");
  recent.replaceChildren();
  if (!d.recent.length) recent.append(el("li", { textContent: "No activity yet. Actions you take will appear here." }));
  for (const item of d.recent) recent.append(el("li", { textContent: `${new Date(item.at * 1000).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })} · ${LABEL[item.type] ?? item.type}${item.count ? ` (${item.count})` : ""}` }));
}

// Aging notifications stay active on the dashboard (owner decision EPOST-006A: summary e-mails are off; the dashboard is where reminders appear).
function trackBox(t, has) {
  const box = $("#trackDash"); box.replaceChildren();
  if (!has && !t.complaints.draft && !t.complaints.approved && !t.complaints.submitted) return;
  box.append(el("h2", { textContent: "Aging notifications" }));
  if (t.alerts) box.append(el("div", { className: "notice", role: "status" }, el("b", { textContent: `${t.alerts} open shipment(s) need attention. ` }), el("a", { href: "/workspace/tracking/", textContent: "Review them", style: "text-decoration:underline" }), " — your own reminder levels, not official delivery times."));
  if (t.followUpsDue) box.append(el("div", { className: "notice", role: "status" }, el("b", { textContent: `${t.followUpsDue} complaint follow-up(s) due. ` }), el("a", { href: "/workspace/complaints/", textContent: "Open complaints", style: "text-decoration:underline" })));
  const grid = el("div", { className: "track-grid" });
  const cell = (big, cap) => grid.append(el("div", { className: "stat" }, el("b", { textContent: String(big) }), el("span", { textContent: cap })));
  t.bandNames.forEach((name, i) => cell(t.bands[i], `${name} (open)`));
  cell(t.pendingVerification, "pending verification"); cell(t.delivered, "delivered"); cell(t.returned, "returned");
  box.append(grid);
}

// Start only after every helper above is initialised.
const me = await api("me");
if (!me.ok || !me.data.user) location.replace("/login/?next=/workspace/");
else {
  const user = me.data.user;
  $("#hello").textContent = `Welcome, ${user.name || user.email}`;
  $("#acctType").textContent = user.type === "business" ? "Business account" : "Individual account";
  const plan = await api("me/plan");
  if (plan.ok) {
    const { plan: p, usage } = plan.data, n = (v) => v.toLocaleString("en-PK");
    $("#acctType").textContent += ` · ${p.name} plan`;
    $("#usageGrid").replaceChildren(...[["Labels", usage.labels, p.labelsMonth], ["Money Orders", usage.money, p.moneyMonth], ["Tracking", usage.tracked, p.trackedMonth], ["Complaints", usage.complaints, p.complaintsMonth]].map(([caption, used, limit]) => el("a", { className: "stat", href: "/workspace/plan/" }, el("b", { textContent: limit === 0 ? "🔒" : `${n(used)} / ${limit === null ? "no limit" : n(limit)}` }), el("span", { textContent: limit === 0 ? `${caption}: available on paid plans.` : `${caption} this month` }))));
  }
  await render();
}
