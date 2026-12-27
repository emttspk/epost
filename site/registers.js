// Shipments and Payments registers (EPOST-006A). Read-only views of the signed-in customer's own shipment records; edits happen in Tracking.
// Statuses and payments are exactly what the customer recorded (with source and time); nothing is fetched from postal systems.
import { $, api, el, money } from "./api.js";

const STATUS = { unverified: "Pending verification", transit: "In transit", delivered: "Delivered", returned: "Returned", cancelled: "Cancelled" };
const PAY = { pending: "Pending", received: "Received", none: "No amount" };
const PAGE = 25;
const kind = document.body.dataset.workspace; // "shipments" | "payments"
const form = $(kind === "payments" ? "#payFilters" : "#shipFilters");
const body = $(kind === "payments" ? "#payRows" : "#shipRows");
const empty = $(kind === "payments" ? "#payRowsEmpty" : "#shipRowsEmpty");
let page = 1;

const pill = (cls, text) => el("span", { className: `ws-pill ${cls}`, textContent: text });
function metric(id, value, note) { const card = $(`#${id}`); if (!card) return; $("strong", card).textContent = value; $("small", card).textContent = note; }
function params() {
  const q = new URLSearchParams({ page: String(page), size: String(PAGE), sort: "booked", dir: "desc" });
  for (const [k, v] of new FormData(form).entries()) if (typeof v === "string" && v.trim()) q.set(k, v.trim());
  return q;
}

async function load() {
  const q = params();
  // Payments without a selected status show every shipment that carries an amount (pending and received), never the "no amount" ones.
  const requests = kind === "payments" && !q.get("payment")
    ? [api(`shipments?${new URLSearchParams({ ...Object.fromEntries(q), payment: "pending", size: "200", page: "1" })}`), api(`shipments?${new URLSearchParams({ ...Object.fromEntries(q), payment: "received", size: "200", page: "1" })}`)]
    : [api(`shipments?${q}`)];
  const results = await Promise.all(requests);
  if (results.some((r) => !r.ok)) { empty.hidden = false; empty.textContent = "Your records could not be loaded. Please reload the page."; return; }
  let rows = results.flatMap((r) => r.data.rows), total = results.reduce((n, r) => n + r.data.total, 0);
  if (results.length > 1) { rows.sort((a, b) => b.booked.localeCompare(a.booked)); rows = rows.slice((page - 1) * PAGE, page * PAGE); }
  const s = results[0].data.summary;
  if (kind === "shipments") {
    metric("kTotal", String(s.total), s.total ? `${s.reforwarded} re-forwarded dispatch(es)` : "No shipments recorded yet");
    metric("kTransit", String(s.awaiting), `${s.pendingVerification} pending verification`);
    metric("kDelivered", String(s.delivered), "as you recorded");
    metric("kReturned", String(s.returned), "as you recorded");
  } else {
    metric("kRecv", money(s.received.amount), `${s.received.count} shipment(s)`);
    metric("kOut", money(s.outstanding.amount), `${s.outstanding.count} shipment(s)`);
    metric("kNoAmt", String(s.total - s.received.count - s.outstanding.count), "no amount recorded");
    const ret = await api("shipments?status=returned&payment=pending&size=200");
    const retRows = ret.ok ? ret.data.rows : [];
    metric("kOutRet", money(retRows.reduce((n, r) => n + (r.amount ?? 0), 0)), `${retRows.length} returned with payment pending`);
  }
  body.replaceChildren(...rows.map((r) => el("tr", {},
    el("td", {}, el("b", { textContent: r.article }), r.dispatchNo > 1 ? el("small", { textContent: ` dispatch ${r.dispatchNo}` }) : ""),
    el("td", { textContent: r.booked }),
    el("td", { textContent: `${r.age} d · ${r.bandName}` }),
    el("td", {}, pill(r.status, STATUS[r.status] ?? r.status), el("small", { textContent: r.statusAt ? ` ${r.statusSource === "file" ? "from your file" : "recorded"} ${String(r.statusAt).slice(0, 10)}` : "" })),
    el("td", {}, pill(r.payment, PAY[r.payment] ?? r.payment)),
    el("td", { textContent: [r.recipient, r.destination].filter(Boolean).join(" · ") || "—" }),
    el("td", { className: "num", textContent: r.amount ? money(r.amount) : "—" }),
    el("td", {}, el("a", { href: r.officialUrl, target: "_blank", rel: "noopener noreferrer", textContent: "Open official page", style: "text-decoration:underline;color:#0d4e38" })))));
  const filtered = [...new FormData(form).values()].some((v) => typeof v === "string" && v.trim() && !(kind === "payments" && v === "pending"));
  empty.hidden = rows.length > 0;
  if (!rows.length) empty.replaceChildren(...(filtered || (kind === "payments" && s.total)
    ? ["No records match these filters."]
    : [kind === "payments" ? "No payments to follow yet. Record an amount on a value-payable shipment in " : "No shipments yet. Import a file on the ", el("a", { href: "/workspace/", textContent: "Dashboard" }), ", then confirm its dispatch in ", el("a", { href: "/workspace/tracking/", textContent: "Tracking" }), "."]));
  const pages = Math.max(1, Math.ceil(total / PAGE));
  $('[data-pager="info"]').textContent = `Page ${page} of ${pages} · ${total} record(s)`;
  $('[data-pager="prev"]').disabled = page <= 1; $('[data-pager="next"]').disabled = page >= pages;
  const exp = $("#shipExport"); if (exp) exp.href = `/api/shipments/export?${new URLSearchParams([...params()].filter(([k]) => !["page", "size", "sort", "dir"].includes(k)))}`;
}

let timer;
form.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { page = 1; load(); }, 250); });
form.addEventListener("submit", (e) => { e.preventDefault(); page = 1; load(); });
$('[data-pager="prev"]').addEventListener("click", () => { page = Math.max(1, page - 1); load(); });
$('[data-pager="next"]').addEventListener("click", () => { page++; load(); });
load();
