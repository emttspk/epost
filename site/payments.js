// Payments (EPOST-007): the amounts the signed-in customer expects, what they recorded as received, and what needs their decision.
// Records only: ePost.pk moves no money, assumes no postal deduction and never settles a conflict by itself. The rules are in ship-core.js.
import { $, api, el, money } from "./api.js";
import { commissionFor, EVENT_LABEL, MONEY_LABEL, MONEY_WHY, STATUS_LABEL, todayPK } from "./ship-core.js";

const PAGE = 25, form = $("#payFilters"), body = $("#payRows"), empty = $("#payRowsEmpty"), dialog = $("#payDialog"), entry = $("#payForm"), accept = $("#payAccept"), message = $("#payMsg");
const PILL = { none: "cancelled", open: "pending", part: "pending", received: "received", returned: "cancelled", conflict: "returned" };
let page = 1, current = null, key = "";
const review = document.createElement("div"); review.id = "payReview"; review.hidden = true;
const button = (text, onClick, label) => { const b = el("button", { type: "button", className: "small-btn", textContent: text }); if (label) b.setAttribute("aria-label", label); b.addEventListener("click", onClick); return b; };
const say = (text, ok = false) => { message.className = `form-status ${ok ? "ok" : "err"}`; message.textContent = text; };
const metric = (id, box, note) => { const card = $(`#${id}`); $("strong", card).textContent = money(box.amount); $("small", card).textContent = note ?? `${box.count} shipment${box.count === 1 ? "" : "s"}`; };

// A VPL/VPP record from before the net rule: the commission that the customer may choose to deduct, otherwise null.
const toReview = (row) => (row.commission ?? null) === null ? commissionFor(row.article, row.amount) : null;
const split = (row) => row.commission ? `${money(row.amount)} less ${money(row.commission)} commission` : toReview(row) ? "Gross amount: review commission" : "";
const action = (row) => { const text = row.money.state === "conflict" ? "Decide" : toReview(row) ? "Review" : row.money.open ? "Record" : "History"; return button(text, () => show(row.id), `${text}: payment of ${row.article}`); };

async function load() {
  const q = new URLSearchParams({ page: String(page), size: String(PAGE), sort: "booked", dir: "desc" });
  for (const [k, v] of new FormData(form).entries()) if (typeof v === "string" && v.trim()) q.set(k, v.trim());
  const r = await api(`shipments?${q}`);
  if (!r.ok) { empty.hidden = false; empty.textContent = "Your records could not be loaded. Please reload the page."; return; }
  const { rows, total, summary: s } = r.data;
  metric("kRecv", s.received); metric("kOut", s.outstanding); metric("kRet", s.returnedMoney); metric("kDecide", s.conflict, s.conflict.count ? undefined : "Nothing to decide");
  body.replaceChildren(...rows.map((row) => el("tr", {},
    el("td", {}, el("b", { textContent: row.article }), row.dispatchNo > 1 ? el("small", { textContent: ` dispatch ${row.dispatchNo}` }) : ""),
    el("td", { textContent: row.booked }), el("td", { textContent: STATUS_LABEL[row.status] ?? row.status }),
    el("td", {}, el("span", { className: `ws-pill ${PILL[row.money.state]}`, textContent: MONEY_LABEL[row.money.state] }), row.money.why ? el("div", { className: "hint", textContent: MONEY_WHY[row.money.why] }) : ""),
    el("td", { className: "num" }, money(row.money.expected), split(row) ? el("div", { className: "hint", textContent: split(row) }) : ""), el("td", { className: "num", textContent: money(row.money.received) }), el("td", { className: "num", textContent: money(row.money.open) }),
    el("td", {}, action(row)))));
  empty.hidden = rows.length > 0;
  if (!rows.length) empty.replaceChildren(...(s.total ? ["No records match these filters."] : ["No payments to follow yet. Import a file on the ", el("a", { href: "/workspace/", textContent: "Dashboard" }), ", then confirm its dispatch in ", el("a", { href: "/workspace/tracking/", textContent: "Tracking" }), "."]));
  const pages = Math.max(1, Math.ceil(total / PAGE));
  $('[data-pager="info"]').textContent = `Page ${page} of ${pages} · ${total} record(s)`; $('[data-pager="prev"]').disabled = page <= 1; $('[data-pager="next"]').disabled = page >= pages;
}

// ---------- one shipment: record, accept a difference, reverse an entry ----------
function draw({ record, events }) {
  current = record; key = crypto.randomUUID(); const m = record.money, open = m.open || Math.round(Math.max(0, m.expected - m.received) * 100) / 100, lastAccept = record.accepted ? events.filter((e) => e.kind === "accept" && !e.undone).at(-1)?.id : 0;
  $("#payTitle").textContent = record.article;
  review.hidden = !toReview(record); if (!review.hidden) $("p", review).textContent = `Recorded before net remittance: the expected amount is the gross ${money(record.amount)}. Commission ${money(toReview(record))} gives a net of ${money(record.amount - toReview(record))}. Nothing changes unless you choose it.`;
  $("#paySummary").textContent = `${record.commission ? `Gross ${money(record.amount)} · commission ${money(record.commission)} · ` : ""}Expected ${money(m.expected)} · received ${money(m.received)} · open ${money(m.open)}. ${m.why ? `${MONEY_WHY[m.why]}.` : `${MONEY_LABEL[m.state]}.`}`;
  entry.hidden = !record.amount || open <= 0; entry.elements.amount.value = open || ""; entry.elements.day.value = entry.elements.day.max = todayPK(); entry.elements.ref.value = "";
  accept.hidden = m.state !== "part" && m.state !== "conflict"; accept.elements.note.value = "";
  $("#payAcceptText").textContent = m.state === "conflict" ? "Correct the shipment status in Tracking, reverse the wrong entry below, or keep the payment with a reason." : "If the rest will not be paid, accept the difference with a reason.";
  $("#payHistory").replaceChildren(...(events.length ? events.map((e) => {
    const parts = [new Date(e.at * 1000).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" }), EVENT_LABEL[e.kind] ?? e.kind, e.amount ? money(e.amount) : "", e.day ? `paid ${e.day}` : "", e.ref, e.note, e.source === "customer_import" ? "from your file" : ""].filter(Boolean);
    const line = el("li", {}, parts.join(" · ")); if (e.undone) line.append(" (reversed)"); else if (e.kind === "received" || e.kind === "commission" || e.id === lastAccept) line.append(" ", button("Reverse", () => send({ type: "undo", event: e.id }), `Reverse entry ${parts.join(", ")}`));
    return line;
  }) : [el("li", { textContent: m.received ? "Marked as received when the shipment was recorded." : "No entries yet." })]));
}
async function show(id) {
  const r = await api(`payments/${id}`); if (!r.ok) return;
  message.textContent = ""; draw(r.data); if (!dialog.open) dialog.showModal();
}
async function send(input) {
  const id = current.id; let r = await api(`payments/${id}`, "POST", input);
  if (!r.ok && r.data.code === "over" && confirm(`${r.data.error} Record it anyway? It is then listed under "Needs your decision".`)) r = await api(`payments/${id}`, "POST", { ...input, confirm: true });
  if (!r.ok) return say(r.data.error ?? "Could not save.");
  const next = await api(`payments/${id}`); if (next.ok) draw(next.data); say("Saved.", true); await load();
}
entry.addEventListener("submit", (e) => { e.preventDefault(); const f = new FormData(entry); void send({ type: "receive", key, amount: f.get("amount"), day: f.get("day"), ref: f.get("ref") }); });
accept.addEventListener("submit", (e) => { e.preventDefault(); void send({ type: "accept", key, note: new FormData(accept).get("note") }); });
const useNet = document.createElement("button"); useNet.type = "button"; useNet.className = "small-btn"; useNet.textContent = "Expect the net amount";
useNet.addEventListener("click", () => void send({ type: "net", key }));
review.append(document.createElement("p"), useNet); $("#paySummary").after(review);
$("#payClose").addEventListener("click", () => dialog.close());

if (location.hash === "#decide") form.elements.money.value = "conflict";
if (location.hash === "#received") form.elements.money.value = "received";
let timer;
form.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { page = 1; load(); }, 250); });
form.addEventListener("submit", (e) => { e.preventDefault(); page = 1; load(); });
$('[data-pager="prev"]').addEventListener("click", () => { page = Math.max(1, page - 1); load(); });
$('[data-pager="next"]').addEventListener("click", () => { page++; load(); });
load();
