// Complaints module, new complaint (EPOST-006C): offers only dispatched articles that are still awaiting delivery and are not in an active complaint.
// The server applies the same rule (site/ship-core.js complaintBlock) again when the draft is prepared and when it is approved.
import * as core from "./ship-core.js";
import { $, api, el } from "./api.js";

const PAGE = 25, body = $("#eligibleRows"), info = $("#eligibleInfo"), empty = $("#eligibleEmpty"), form = $("#newComplaint"), search = $("#eligibleSearch"), batch = $("#eligibleBatch"), button = $("#newComplaintGo"), status = $("#newComplaintMsg"), all = $("#eligibleAll");
let page = 1, data = { rows: [], total: 0, excluded: {} }; const picked = new Set();
const say = (text, ok = true) => { status.className = `form-status ${ok ? "ok" : "err"}`; status.textContent = text; };
function sync() { button.textContent = picked.size ? `Prepare draft for ${picked.size} article${picked.size === 1 ? "" : "s"}` : "Prepare draft"; button.disabled = !picked.size || picked.size > 50; all.checked = data.rows.length > 0 && data.rows.every((r) => picked.has(r.id)); }
function render() {
  body.replaceChildren(...data.rows.map((r) => {
    const box = el("input", { type: "checkbox", checked: picked.has(r.id) }); box.setAttribute("aria-label", `Select ${r.article}`); box.addEventListener("change", () => { box.checked ? picked.add(r.id) : picked.delete(r.id); sync(); });
    return el("tr", {}, el("td", {}, box), el("td", {}, el("b", { textContent: r.article }), r.dispatchNo > 1 ? el("small", { textContent: ` dispatch ${r.dispatchNo}` }) : ""), el("td", { textContent: r.booked }), el("td", { textContent: `${r.age} day${r.age === 1 ? "" : "s"} · ${r.bandName}` }), el("td", { textContent: core.STATUS_LABEL[r.status] }), el("td", { textContent: [r.recipient, r.destination].filter(Boolean).join(" · ") || "—", dir: "auto" }));
  }));
  const left = Object.entries(data.excluded).map(([why, n]) => `${n} ${core.COMPLAINT_BLOCK[why].toLowerCase()}`), pages = Math.max(1, Math.ceil(data.total / PAGE));
  $("#eligibleLeft").textContent = left.length ? `Not listed: ${left.join(", ")}.` : "";
  empty.hidden = data.total > 0; empty.textContent = search.value || batch.value ? "No pending deliveries match." : "No pending deliveries. Articles appear here after you confirm their dispatch in Tracking.";
  info.textContent = `${data.total} pending · page ${page} of ${pages}`; $("#eligiblePrev").disabled = page <= 1; $("#eligibleNext").disabled = page >= pages; sync();
}
async function load() { const r = await api(`complaints/eligible?${new URLSearchParams({ page, size: PAGE, ...(search.value.trim() ? { q: search.value.trim() } : {}), ...(batch.value ? { batch: batch.value } : {}) })}`); if (!r.ok) return say("Your shipments could not be loaded. Please reload the page.", false); data = r.data; render(); }
let timer; search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { page = 1; load(); }, 250); });
batch.addEventListener("change", () => { page = 1; load(); });
$("#eligiblePrev").addEventListener("click", () => { page--; load(); }); $("#eligibleNext").addEventListener("click", () => { page++; load(); });
all.addEventListener("change", () => { for (const r of data.rows) all.checked ? picked.add(r.id) : picked.delete(r.id); render(); });
form.addEventListener("submit", async (event) => {
  event.preventDefault(); if (!picked.size) return; button.disabled = true;
  const r = await api("complaints", "POST", { kind: form.elements.kind.value, reason: form.elements.reason.value, shipmentIds: [...picked] });
  if (!r.ok) { say(r.data.error ?? "The draft could not be prepared.", false); return load(); }
  picked.clear(); form.elements.reason.value = ""; page = 1; say("Draft prepared. Review it below, then approve it."); location.hash = r.data.complaint.id; document.dispatchEvent(new CustomEvent("epost:complaints")); load();
});
document.addEventListener("epost:complaints-changed", load);
const id = localStorage.getItem("epost-current-batch"); // the batch in use, when it has confirmed dispatches
if (id) { const s = await api(`batches/${id}/state`); if (s.ok && s.data.rows.length) { batch.append(el("option", { value: id, textContent: `Current batch (${s.data.rows.length} dispatched)` })); } }
await load();
performance.measure("epost:module-ready", { start: 0, end: performance.now() });
