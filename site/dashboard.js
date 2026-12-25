// Customer dashboard. Every number comes from the signed-in customer's own records; with no records the card says so. No demonstration figures.
import { $, api, el, money } from "./api.js";

const LABEL = { labels_printed: "Labels printed", labels_pdf: "Label PDF created", profile_saved: "Sender profiles saved", mapping_saved: "Column mapping saved", shipment_added: "Shipment added", shipment_removed: "Shipment removed", business_saved: "Business profile saved" };

const me = await api("me");
if (!me.ok || !me.data.user) { location.replace("/login/?next=/dashboard/"); }
else {
  const user = me.data.user;
  $("#hello").textContent = `Welcome, ${user.name || user.email}`;
  if (user.role === "admin") $(".cta-row").prepend(el("a", { className: "button btn-gold", href: "/admin/", textContent: "Administration" }));
  $("#acctType").textContent = user.type === "business" ? "Business account" : "Individual account";
  const days = Number($("#agingDays").value) || 15;
  $("#agingDays").addEventListener("change", () => render(Number($("#agingDays").value) || 15));
  $("#signout").addEventListener("click", async () => { await api("auth/logout", "POST", {}); localStorage.removeItem("epost-sync-owner"); for (const k of ["epost-sender-profiles-v1", "epost-label-templates-v1", "epost-label-mapping-v2", "epost-shipment-notebook-v1"]) localStorage.removeItem(k); location.assign("/"); });
  await render(days);
}
function stat(node, value, caption) { node.replaceChildren(el("b", { textContent: value }), el("span", { textContent: caption })); }
async function render(agingDays) {
  const { ok, data } = await api(`dashboard?aging=${agingDays}`);
  if (!ok) return;
  const d = data.dashboard, none = (text) => (d.hasData.shipments ? null : text);
  stat($("#sTotal"), String(d.shipments.total), none("No shipments recorded yet") ?? "shipments recorded");
  stat($("#sTransit"), String(d.shipments.inTransit), none("—") ?? "in transit (as you recorded)");
  stat($("#sAging"), String(d.shipments.aging), none("—") ?? `aging ${agingDays}+ days`);
  stat($("#sPending"), d.payments.pendingCount ? money(d.payments.pendingAmount) : String(d.payments.pendingCount), d.hasData.shipments ? (d.payments.pendingCount ? `${d.payments.pendingCount} pending payment(s)` : "no pending payments") : "No amounts recorded yet");
  stat($("#sLabels"), String(d.labels.printedTotal), d.hasData.labels ? `labels prepared (${d.labels.printedLast30Days} in 30 days)` : "No label batches yet");
  stat($("#sProfiles"), String(d.senderProfiles), d.senderProfiles ? "sender profile(s) saved" : "No sender profile yet");
  const list = $("#recent");
  list.replaceChildren();
  if (!d.recent.length) list.append(el("li", { textContent: "No activity yet. Actions you take will appear here." }));
  for (const item of d.recent) list.append(el("li", { textContent: `${new Date(item.at * 1000).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })} · ${LABEL[item.type] ?? item.type}${item.count ? ` (${item.count})` : ""}` }));
}
