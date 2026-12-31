// Shared shipment logic (browser pages, Worker and tests import this one file). Pure functions only: no network, no storage, no DOM.
// Rules: article numbers are text and are never altered beyond trimming (leading zeros survive); nothing here invents an article number,
// a delivery status or a complaint reference; statuses come only from the customer or from an authorised source and always carry a source.

import { moneyOrderCommission } from "../src/tracking-rules";

export const DAY = 86400000;
export const STATUSES = ["unverified", "transit", "delivered", "returned", "cancelled"];
export const STATUS_LABEL = { unverified: "Pending verification", transit: "In transit", delivered: "Delivered", returned: "Returned", cancelled: "Cancelled" };
export const PAYMENTS = ["pending", "received", "none"];
export const SERVICES = ["", "RGL", "UMS", "VPL", "VPP", "COD", "PARCEL", "EMS", "OTHER"];
export const SERVICE_LABEL = { "": "Not set", RGL: "Registered (RGL)", UMS: "Urgent Mail (UMS)", VPL: "Value Payable Letter (VPL)", VPP: "Value Payable Parcel (VPP)", COD: "Cash on Delivery (COD)", PARCEL: "Parcel", EMS: "Express / courier", OTHER: "Other" };
export const SOURCES = { manual: "Recorded by you", customer_import: "Your tracking import" }; // "provider:<id>" is reserved for a future authorised provider
export const OFFICIAL_TRACK = "https://ep.gov.pk/emtts/EPTrack_Live.aspx?ArticleIDz=";
export const OFFICIAL_COMPLAINTS = "https://ep.gov.pk/complaints.asp";
export const DEFAULT_BANDS = [7, 14, 21, 30];
export const BAND_NAMES = ["Normal", "Attention", "Delayed", "Urgent", "Critical"];
export const MAX_SHIPMENTS = 20000;
export const IMPORT_BATCH = 500;
/** Owner rule (2026-12-27) for every article a customer enters or imports. Shipments recorded earlier keep their number, so the server stays tolerant. */
export const ARTICLE_FORMAT = /^(?:RGL|UMS|VPL|VPP|PAR|COD)\d{8}$/u;
export const ARTICLE_RULE = "Tracking number must be RGL, UMS, VPL, VPP, PAR or COD and 8 digits, for example VPL12345678.";
const ARTICLE = /^[A-Za-z0-9][A-Za-z0-9 \-/._]{2,39}$/u;

/** Official public tracking page for one article (the customer opens it themselves; ePost.pk never reads it). */
export const officialTrackUrl = (article) => OFFICIAL_TRACK + encodeURIComponent(String(article).trim());
export const articleKey = (article) => String(article ?? "").toUpperCase().replace(/[\s\-/._]+/gu, "");
export const suggestService = (article) => { const m = /^\s*(RGL|UMS|VPL|VPP|COD|PAR|EMS)/iu.exec(String(article ?? "")), p = m ? m[1].toUpperCase() : ""; return p === "PAR" ? "PARCEL" : p; };

// ---------- dates (Pakistan Standard Time, UTC+5, no daylight saving) ----------
export const todayPK = (now = Date.now()) => new Date(now + 5 * 3600000).toISOString().slice(0, 10);
const validIso = (y, m, d) => { const t = Date.UTC(y, m - 1, d); const dt = new Date(t); return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100; };
const iso = (y, m, d) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Accepts YYYY-MM-DD, DD/MM/YYYY (day first), DD-MM-YYYY, D-Mon-YYYY and Excel serial numbers. Returns "YYYY-MM-DD" or "". */
export function parseDate(value) {
  const s = String(value ?? "").trim();
  if (!s) return "";
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/u.exec(s);
  if (m && validIso(+m[1], +m[2], +m[3])) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/u.exec(s);
  if (m && validIso(+m[3], +m[2], +m[1])) return iso(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[ \-/]([A-Za-z]{3})[A-Za-z]*[ \-/,]+(\d{4})$/u.exec(s);
  if (m) { const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; if (mo && validIso(+m[3], mo, +m[1])) return iso(+m[3], mo, +m[1]); }
  if (/^\d{5}(\.\d+)?$/u.test(s)) { const serial = Math.floor(Number(s)); if (serial >= 36526 && serial <= 73415) { const dt = new Date(Date.UTC(1899, 11, 30) + serial * DAY); return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()); } }
  return "";
}
export const daysBetween = (fromIso, toIso) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY);

// ---------- aging ----------
export function validBands(bands) {
  if (!Array.isArray(bands) || bands.length !== 4) return false;
  let last = 0;
  for (const b of bands) { if (!Number.isInteger(b) || b <= last || b > 365) return false; last = b; }
  return true;
}
/** 0-7 Normal, 8-14 Attention, 15-21 Delayed, 22-30 Urgent, >30 Critical with the defaults. Returns 0..4. */
export const bandIndex = (age, bands = DEFAULT_BANDS) => { for (let i = 0; i < bands.length; i++) if (age <= bands[i]) return i; return bands.length; };
export const isOpen = (status) => status !== "delivered" && status !== "returned" && status !== "cancelled";
export const ageOf = (record, today) => Math.max(0, daysBetween(record.booked, today));
/** Internal business alert level for one record. Closed (delivered/returned/cancelled) shipments never alert. These are the customer's own reminders, not official delivery commitments. */
export function aging(record, today, bands = DEFAULT_BANDS) {
  const age = ageOf(record, today);
  if (!isOpen(record.status)) return { age, band: -1, name: "Closed", alert: false };
  const band = bandIndex(age, bands);
  return { age, band, name: BAND_NAMES[band], alert: band >= 1 };
}
export function bandRanges(bands = DEFAULT_BANDS) {
  const out = []; let from = 0;
  bands.forEach((to, i) => { out.push({ name: BAND_NAMES[i], from, to }); from = to + 1; });
  out.push({ name: BAND_NAMES[bands.length], from, to: null });
  return out;
}

// ---------- status ----------
const NEXT = { unverified: ["transit", "delivered", "returned", "cancelled"], transit: ["unverified", "delivered", "returned", "cancelled"], delivered: [], returned: [], cancelled: [] };
/** A closed shipment can only be changed as an explicit correction; open ones can move forward or be reset to "pending verification". */
export function canTransition(from, to, correction = false) {
  if (!STATUSES.includes(from) || !STATUSES.includes(to)) return false;
  if (from === to) return true;
  return NEXT[from].includes(to) || (correction === true && !isOpen(from));
}
export function statusSource(value) {
  const s = String(value ?? "");
  return s === "manual" || s === "customer_import" || /^provider:[a-z0-9-]{1,30}$/u.test(s) ? s : "manual";
}
export const sourceLabel = (s) => SOURCES[s] ?? (String(s).startsWith("provider:") ? `Authorised provider (${String(s).slice(9)})` : "Recorded by you");

// ---------- records ----------
const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, max);
export function parseAmount(value) {
  const s = String(value ?? "").replace(/\b(?:rs|pkr)\.?/giu, "").replace(/[,\s]/gu, "").trim();
  if (s === "") return { ok: true, value: null };
  if (!/^\d{1,8}(\.\d{1,2})?$/u.test(s)) return { ok: false, value: null };
  return { ok: true, value: Number(s) };
}
/** Owner rule (2026-12-28), equal to the published Pakistan Post UMS-COD tariff: one COD parcel collects at most Rs. 100,000. Per parcel, never per batch. */
export const MAX_COD_AMOUNT = 100000;
export const COD_LIMIT = "One COD parcel can collect at most Rs. 100,000.";
export const isCod = (record) => record.service === "COD" || suggestService(record.article) === "COD";
/** Validates and normalises one customer-supplied shipment. `id`, `dispatchNo` and the status stamp are filled by the caller/server.
 *  `keepAmount`: the stored amount is not being changed, so an older record above today's limit can still be edited. */
export function normalizeInput(raw, { today = todayPK(), requireDate = true, keepAmount = false } = {}) {
  const errors = [];
  const article = text(raw?.article, 40);
  if (!article) errors.push("Article number is missing.");
  else if (!ARTICLE.test(article)) errors.push("Article number must be 3 to 40 letters, digits, spaces or - / . _");
  const booked = parseDate(raw?.booked);
  if (!booked) { if (requireDate || String(raw?.booked ?? "").trim()) errors.push("Dispatch date is missing or not a valid date (use DD/MM/YYYY or YYYY-MM-DD)."); }
  else if (daysBetween(today, booked) > 1) errors.push("Dispatch date is in the future.");
  const amount = parseAmount(raw?.amount);
  if (!amount.ok) errors.push("Amount receivable is not a valid number.");
  const status = String(raw?.status ?? "").trim() === "" ? "unverified" : STATUSES.includes(String(raw.status)) ? String(raw.status) : normalizeStatusWord(raw.status);
  if (!status) errors.push("Status is not recognised.");
  const service = String(raw?.service ?? "").trim() === "" ? suggestService(article) : normalizeService(raw.service);
  if (service === null) errors.push("Service category is not recognised.");
  if (!keepAmount && (amount.value ?? 0) > MAX_COD_AMOUNT && isCod({ article, service })) errors.push(COD_LIMIT);
  let payment = String(raw?.payment ?? "").trim().toLowerCase();
  if (payment === "") payment = amount.value ? "pending" : "none";
  else if (!PAYMENTS.includes(payment)) { payment = normalizePaymentWord(payment); if (!payment) errors.push("Payment status is not recognised."); }
  if (errors.length) return { ok: false, errors };
  return { ok: true, record: { article, booked, recipient: text(raw?.recipient, 80), destination: text(raw?.destination, 80), service, amount: amount.value, payment, notes: text(raw?.notes, 300), status } };
}
export function normalizeStatusWord(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (["delivered", "delivery", "deliver", "received by addressee"].includes(s)) return "delivered";
  if (["returned", "return", "rts", "return to sender", "returned to sender"].includes(s)) return "returned";
  if (["cancelled", "canceled", "cancel", "void", "voided"].includes(s)) return "cancelled";
  if (["transit", "in transit", "in-transit", "dispatched", "booked", "out for delivery", "pending delivery", "awaiting delivery"].includes(s)) return "transit";
  if (["unverified", "pending verification", "not checked", "not checked yet", "unknown", "pending"].includes(s)) return "unverified";
  return "";
}
export function normalizePaymentWord(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (["received", "paid", "collected", "yes"].includes(s)) return "received";
  if (["pending", "unpaid", "outstanding", "due", "no"].includes(s)) return "pending";
  if (["none", "n/a", "na", "-"].includes(s)) return "none";
  return "";
}
export function normalizeService(value) {
  const s = String(value ?? "").trim().toUpperCase().replace(/[^A-Z]/gu, "");
  if (!s) return "";
  if (SERVICES.includes(s)) return s;
  if (s.startsWith("REGISTER")) return "RGL";
  if (s.startsWith("URGENT")) return "UMS";
  if (s.startsWith("VALUEPAYABLELETTER")) return "VPL";
  if (s.startsWith("VALUEPAYABLE")) return "VPP";
  if (s.startsWith("CASHONDELIVERY")) return "COD";
  if (s.startsWith("PARCEL")) return "PARCEL";
  if (s.startsWith("EXPRESS") || s.startsWith("COURIER")) return "EMS";
  return "OTHER";
}

// ---------- payments (customer-side records only: nothing here moves money, and no postal deduction is ever assumed) ----------
const cents = (n) => Math.round(n * 100) / 100;
export const MONEY_LABEL = { none: "No amount", open: "Open", part: "Part received", received: "Received", returned: "Closed by return", conflict: "Needs your decision" };
export const MONEY_WHY = { returned: "Paid, but the shipment is recorded as returned", cancelled: "Paid, but the shipment is recorded as cancelled", over: "More received than expected" };
/**
 * Net remittance (EPOST-MO-003, owner 2026-12-31): for VPL and VPP the amount the seller expects is the collection amount (`amount`, gross) less the
 * Money Order commission (`commission`), stored on the dispatch when it is recorded so that gross, commission and net stay separate. A record
 * without a stored commission was recorded before this rule: it still expects the gross amount until the customer reviews it. COD has no deduction.
 */
export const netOf = (record) => Math.max(0, cents((record.amount ?? 0) - (record.commission ?? 0)));
/** The commission to store for a dispatch, or null when none applies (not VPL/VPP, or no whole-rupee amount within the published table). */
export const commissionFor = (article, amount) => (amount === null || amount === undefined ? null : moneyOrderCommission(article, amount) || null);
/**
 * The payment position of one dispatch (EPOST-007), the single rule for browser, server and exports. `received` is the sum of the recorded receipts;
 * null = recorded before the payment history existed, then the earlier payment mark counts. A receipt or a return closes the open amount once.
 * A conflict stays until the customer decides (`accepted`); it is never resolved automatically.
 */
export function moneyOf(record) {
  const net = netOf(record), received = record.received ?? (record.payment === "received" ? net : 0), expected = record.payment === "none" && received <= 0 ? 0 : net, closed = record.status === "returned" || record.status === "cancelled";
  const why = record.accepted || received <= 0 ? "" : closed ? record.status : received > expected ? "over" : "";
  const state = why ? "conflict" : received > 0 ? (record.accepted || received >= expected ? "received" : "part") : expected <= 0 || record.status === "cancelled" ? "none" : closed ? "returned" : "open";
  return { state, why, expected, received, open: state === "open" || state === "part" ? cents(expected - received) : 0 };
}
/** The stored payment mark that belongs to a position. */
export const paymentMark = (record) => { const m = moneyOf(record); return m.expected <= 0 && m.received <= 0 ? "none" : m.received > 0 && (record.accepted || m.received >= m.expected) ? "received" : "pending"; };
/** Checks one receipt the customer enters or imports. */
export function normalizeReceipt(raw, today = todayPK()) {
  const errors = [], amount = parseAmount(raw?.amount), given = String(raw?.day ?? "").trim(), day = parseDate(given);
  if (!amount.ok || !(amount.value > 0)) errors.push("Enter the amount received.");
  if (given && !day) errors.push("The payment date is not valid (use DD/MM/YYYY or YYYY-MM-DD)."); else if (day && daysBetween(today, day) > 0) errors.push("The payment date cannot be in the future.");
  return errors.length ? { ok: false, errors } : { ok: true, receipt: { amount: amount.value, day, ref: text(raw?.ref, 60), note: text(raw?.note, 300) } };
}
/** The same receipt in a file imported twice has the same key, so it is recorded once. */
export const receiptKey = (r) => `file:${r.day}|${r.amount}|${r.ref.toUpperCase().replace(/\s+/gu, "")}`;

// ---------- duplicate and reforward planning ----------
/**
 * Decides what an import would do. `existing` and `incoming` are normalised records (existing ones carry id, dispatchNo, booked).
 * exact duplicate = same article (ignoring spaces/dashes/case) and same dispatch date; same article on another date = a possible reforward.
 * onDuplicate: "skip" | "update" (updates details of the existing record, never its status) ; onReforward: "add" (separate dispatch record) | "skip".
 */
export function planImport(existing, incoming, { onDuplicate = "skip", onReforward = "skip" } = {}) {
  const byKey = new Map();
  for (const r of existing) { const k = articleKey(r.article); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(r); }
  const plan = { add: [], update: [], duplicates: [], reforwards: [], skipped: 0 };
  for (const rec of incoming) {
    const k = articleKey(rec.article);
    const group = byKey.get(k) ?? [];
    const same = group.find((g) => g.booked === rec.booked);
    if (same) {
      plan.duplicates.push({ article: rec.article, booked: rec.booked, existingId: same.id ?? null });
      if (onDuplicate === "update" && same.id) plan.update.push({ id: same.id, record: rec }); else plan.skipped++;
      continue;
    }
    if (group.length) {
      plan.reforwards.push({ article: rec.article, booked: rec.booked, previous: group.map((g) => g.booked) });
      if (onReforward !== "add") { plan.skipped++; continue; }
    }
    const dispatchNo = group.reduce((n, g) => Math.max(n, g.dispatchNo ?? 1), 0) + 1 || 1;
    const stored = { ...rec, dispatchNo: group.length ? dispatchNo : 1 };
    plan.add.push(stored);
    group.push(stored); byKey.set(k, group);
  }
  return plan;
}

// ---------- querying and summarising (used by the Worker and by the guest-mode browser copy) ----------
export function filterRecords(records, query = {}, today = todayPK(), bands = DEFAULT_BANDS) {
  const q = String(query.q ?? "").trim().toLowerCase();
  const qKey = articleKey(q);
  return records.filter((r) => {
    if (q && !(articleKey(r.article).includes(qKey) && qKey) && ![r.recipient, r.destination, r.notes].some((v) => String(v ?? "").toLowerCase().includes(q))) return false;
    if (query.status && r.status !== query.status) return false;
    if (query.batch && r.batch !== query.batch) return false;
    if (query.service && r.service !== query.service) return false;
    if (query.payment && r.payment !== query.payment) return false;
    if (query.money) { const { state } = moneyOf(r); if (query.money === "any" ? state === "none" : query.money === "due" ? state !== "open" && state !== "part" : state !== query.money) return false; }
    if (query.from && r.booked < query.from) return false;
    if (query.to && r.booked > query.to) return false;
    if (query.band !== undefined && query.band !== "" && query.band !== null) {
      const a = aging(r, today, bands);
      if (query.band === "alert" ? !a.alert : query.band === "closed" ? a.band !== -1 : a.band !== Number(query.band)) return false;
    }
    if (query.reforwarded === true && !(r.dispatchNo > 1)) return false;
    return true;
  });
}
const SORTS = { booked: (a, b) => a.booked.localeCompare(b.booked), article: (a, b) => a.article.localeCompare(b.article, "en", { numeric: true }), status: (a, b) => a.status.localeCompare(b.status), amount: (a, b) => (a.amount ?? -1) - (b.amount ?? -1), destination: (a, b) => a.destination.localeCompare(b.destination) };
export function sortRecords(records, sort = "booked", dir = "desc") {
  const cmp = SORTS[sort] ?? SORTS.booked;
  return [...records].sort((a, b) => (dir === "asc" ? 1 : -1) * cmp(a, b) || a.article.localeCompare(b.article));
}
export function summarize(records, today = todayPK(), bands = DEFAULT_BANDS) {
  const s = { total: records.length, awaiting: 0, delivered: 0, returned: 0, cancelled: 0, pendingVerification: 0, inTransit: 0, bands: Array(BAND_NAMES.length).fill(0), alerts: 0, reforwarded: 0, outstanding: { count: 0, amount: 0 }, received: { count: 0, amount: 0 }, returnedMoney: { count: 0, amount: 0 }, conflict: { count: 0, amount: 0 } };
  const put = (box, amount) => { box.count++; box.amount = cents(box.amount + amount); };
  for (const r of records) {
    if (r.status === "delivered") s.delivered++; else if (r.status === "returned") s.returned++; else if (r.status === "cancelled") s.cancelled++; else { s.awaiting++; if (r.status === "unverified") s.pendingVerification++; else s.inTransit++; }
    const a = aging(r, today, bands);
    if (a.band >= 0) s.bands[a.band]++;
    if (a.alert) s.alerts++;
    if (r.dispatchNo > 1) s.reforwarded++;
    // every rupee is counted once: still open, received, closed by a return, or waiting for the customer's decision
    const m = moneyOf(r);
    if (m.open) put(s.outstanding, m.open);
    if (m.state === "conflict") put(s.conflict, m.received); else if (m.received > 0) put(s.received, m.received); else if (m.state === "returned") put(s.returnedMoney, m.expected);
  }
  return s;
}

// ---------- CSV and XLSX reading ----------
export function parseCsv(input) {
  let s = String(input ?? ""); if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const head = s.slice(0, 2000).split(/\r?\n/u)[0] ?? "";
  const counts = { ",": 0, ";": 0, "\t": 0 }; let q = false;
  for (const ch of head) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ",";
  const rows = []; let row = [], field = "", inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) { if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false; } else field += c; }
    else if (c === '"' && field === "") inQ = true;
    else if (c === delim) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(field); field = ""; if (row.some((f) => f.trim() !== "")) rows.push(row); row = []; }
    else field += c;
  }
  row.push(field); if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}
const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
async function inflateRaw(bytes) { const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")); return new Uint8Array(await new Response(stream).arrayBuffer()); }
async function unzip(buffer, wanted) {
  const b = new Uint8Array(buffer); let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This file is not a valid .xlsx workbook.");
  const count = u16(b, eocd + 10); let p = u32(b, eocd + 16); const out = {};
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10), csize = u32(b, p + 20), usize = u32(b, p + 24), nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), lho = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    if (wanted(name)) {
      if (usize > 50_000_000) throw new Error("The workbook is too large.");
      const start = lho + 30 + u16(b, lho + 26) + u16(b, lho + 28), data = b.subarray(start, start + csize);
      out[name] = method === 0 ? data : method === 8 ? await inflateRaw(data) : (() => { throw new Error("Unsupported compression in workbook."); })();
    }
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
const unxml = (s) => s.replace(/&#x([0-9a-f]+);/giu, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/gu, (_, d) => String.fromCodePoint(+d)).replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&quot;/gu, '"').replace(/&apos;/gu, "'").replace(/&amp;/gu, "&");
const colIndex = (ref) => { let n = 0; for (const ch of /^[A-Z]+/u.exec(ref)?.[0] ?? "A") n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
/** Reads the first worksheet of an .xlsx file. `numericColumns` lists columns holding real numeric cells (Excel drops leading zeros there). */
export async function readXlsx(buffer) {
  const files = await unzip(buffer, (n) => n === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/u.test(n) || n === "xl/workbook.xml");
  const sheetName = Object.keys(files).filter((n) => n.startsWith("xl/worksheets/")).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))[0];
  if (!sheetName) throw new Error("No worksheet found in the workbook.");
  const dec = new TextDecoder();
  const shared = []; if (files["xl/sharedStrings.xml"]) for (const si of dec.decode(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/gu)) shared.push(unxml([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gu)].map((m) => m[1]).join("")));
  const xml = dec.decode(files[sheetName]); const rows = []; const numeric = new Set();
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gu)) {
    const row = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
      const ref = /r="([A-Z]+\d+)"/u.exec(c[1])?.[1], type = /t="(\w+)"/u.exec(c[1])?.[1], body = c[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/u.exec(body)?.[1], idx = ref ? colIndex(ref) : row.length;
      let value = "";
      if (type === "s") value = shared[Number(v)] ?? ""; else if (type === "inlineStr") value = unxml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gu)].map((m) => m[1]).join("")); else if (v !== undefined) { value = unxml(v); if (type !== "str" && type !== "b" && type !== "e") numeric.add(idx); }
      while (row.length < idx) row.push(""); row[idx] = value;
    }
    if (row.some((x) => String(x).trim() !== "")) rows.push(row);
    if (rows.length > MAX_SHIPMENTS + 1) throw new Error(`The file has more than ${MAX_SHIPMENTS} rows. Split it into smaller files.`);
  }
  return { rows, numericColumns: [...numeric] };
}

// ---------- column mapping suggestions ----------
export const FIELDS = ["article", "booked", "recipient", "destination", "service", "amount", "notes", "status", "payment"];
const SYN = {
  article: ["articlenumber", "articleno", "article", "articleid", "barcode", "barcodeno", "trackingnumber", "trackingno", "trackingid", "tracking", "consignmentno", "consignmentnumber", "consignment", "cnno", "cn", "receiptno", "receiptnumber", "bookingno", "rglno", "awb", "awbno"],
  booked: ["dispatchdate", "datedispatched", "dispatched", "bookingdate", "datebooked", "booked", "bookdate", "shipdate", "shippingdate", "senddate", "sentdate", "date"],
  recipient: ["recipientname", "recipient", "consigneename", "consignee", "receivername", "receiver", "addressee", "customername", "customer", "name", "to"],
  destination: ["destination", "destinationcity", "deliverycity", "city", "tocity", "destinationaddress", "address", "district", "location"],
  service: ["servicecategory", "servicetype", "service", "mailclass", "category", "type", "productcode"],
  amount: ["amountreceivable", "codamount", "codamountpkr", "codamountrs", "amountpkr", "receivable", "amount", "cod", "collectamount", "valuepayable", "vpamount", "price", "value"],
  notes: ["notes", "note", "remarks", "remark", "comments", "comment", "description"],
  status: ["status", "deliverystatus", "shipmentstatus", "currentstatus"],
  payment: ["paymentstatus", "payment", "paid", "moneystatus"],
};
const norm = (h) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/gu, "");
/** Suggests which column holds each field. Returns { field: columnIndex | -1 }; every column is used at most once. The customer always confirms. */
export function suggestMapping(headers) {
  const keys = headers.map(norm), taken = new Set(), map = {};
  for (const field of FIELDS) {
    let best = -1, bestScore = 0;
    keys.forEach((k, i) => {
      if (!k || taken.has(i)) return;
      const rank = SYN[field].indexOf(k);
      const score = rank >= 0 ? 100 - rank : 0; // whole names only: a name that merely contains a word is the customer's choice (EPOST-007A)
      if (score > bestScore) { best = i; bestScore = score; }
    });
    map[field] = best; if (best >= 0) taken.add(best);
  }
  return map;
}
/** Applies a mapping to parsed rows (first row = headers). Returns valid records plus per-row problems (row numbers are spreadsheet rows, 1 = header). */
export function buildRecords(rows, mapping, { today = todayPK() } = {}) {
  const valid = [], errors = [];
  for (let i = 1; i < rows.length; i++) {
    const get = (f) => (mapping[f] >= 0 && mapping[f] !== undefined ? rows[i][mapping[f]] ?? "" : "");
    const raw = Object.fromEntries(FIELDS.map((f) => [f, get(f)]));
    const result = normalizeInput(raw, { today }), key = articleKey(raw.article);
    if (result.ok && !ARTICLE_FORMAT.test(key)) Object.assign(result, { ok: false, errors: [ARTICLE_RULE] }); else if (result.ok) result.record.article = key;
    if (result.ok) valid.push({ row: i + 1, record: result.record }); else errors.push({ row: i + 1, article: String(raw.article).slice(0, 40), message: result.errors.join(" ") });
  }
  return { valid, errors };
}

// ---------- tracking-status import (customer-supplied) ----------
/** Parses rows of (article, status, optional as-of date, optional dispatch date) into validated updates. Never guesses a status. */
export function buildStatusUpdates(rows) {
  if (!rows.length) return { updates: [], errors: [] };
  const head = rows[0].map(norm); const find = (...names) => head.findIndex((h) => names.includes(h));
  const a = find(...SYN.article), s = find("status", "deliverystatus", "shipmentstatus", "currentstatus"), d = find("asof", "statusdate", "checkeddate", "lastchecked", "date", "deliverydate"), b = find("dispatchdate", "bookingdate", "booked");
  const errors = [], updates = [];
  if (a < 0 || s < 0) return { updates, errors: [{ row: 1, message: "The file needs an article-number column and a status column." }] };
  for (let i = 1; i < rows.length; i++) {
    const status = normalizeStatusWord(rows[i][s]);
    const article = text(rows[i][a], 40);
    if (!article || !status) { errors.push({ row: i + 1, message: !article ? "Article number is missing." : `Status "${text(rows[i][s], 30)}" is not recognised.` }); continue; }
    const asOf = d >= 0 ? parseDate(rows[i][d]) : "";
    updates.push({ article, status, asOf, booked: b >= 0 ? parseDate(rows[i][b]) : "" });
  }
  return { updates, errors };
}

/** Reads the receipts in a file: article, amount received, and optionally payment date, reference and dispatch date. Only columns that clearly say
 *  "received" or "paid" count; a plain "Amount" column may be the expected amount and is never guessed. `found` = the file has such a column. */
export function buildReceipts(rows, today = todayPK()) {
  if (!rows.length) return { found: false, receipts: [], errors: [], columns: [] };
  const head = rows[0].map(norm), find = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const m = find("amountreceived", "receivedamount", "paymentreceived", "amountpaid", "paidamount"), a = find(...SYN.article);
  const d = find("paymentdate", "receiveddate", "datereceived", "paiddate", "datepaid", "moneyorderdate", "modate"), f = find("paymentreference", "reference", "referenceno", "moneyorderno", "moneyordernumber", "mono"), b = find("dispatchdate", "bookingdate", "booked"), st = find("status", "deliverystatus", "shipmentstatus", "currentstatus");
  if (m < 0) return { found: false, receipts: [], errors: [], columns: [] };
  const receipts = [], errors = [], columns = [a, m, d, f, b].filter((i) => i >= 0).map((i) => String(rows[0][i]));
  if (a < 0) return { found: true, receipts, columns, errors: [{ row: 1, message: "The file needs an article-number column." }] };
  for (let i = 1; i < rows.length; i++) {
    const cell = (c) => (c >= 0 ? rows[i][c] ?? "" : ""), article = text(cell(a), 40), booked = parseDate(cell(b));
    if (String(cell(m)).trim() === "") continue; // nothing received for this article
    const r = normalizeReceipt({ amount: cell(m), day: cell(d), ref: cell(f) }, today);
    if (!article || !r.ok || (String(cell(b)).trim() && !booked)) errors.push({ row: i + 1, message: !article ? "Article number is missing." : !r.ok ? r.errors.join(" ") : "The dispatch date is not valid." });
    else receipts.push({ article, booked, status: normalizeStatusWord(cell(st)), ...r.receipt });
  }
  return { found: true, receipts, errors, columns };
}

/** Request parts of at most `size` receipts that never split one article, so a preview counts exactly what will be recorded. */
export function receiptParts(receipts, size = IMPORT_BATCH) {
  const groups = new Map(); for (const r of receipts) { const k = articleKey(r.article); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const parts = []; for (const g of groups.values()) { const last = parts.at(-1); if (last && last.length + g.length <= size) last.push(...g); else for (let i = 0; i < g.length; i += size) parts.push(g.slice(i, i + size)); }
  return parts;
}

// ---------- CSV export ----------
const safeCell = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/u.test(s) && !/^-?\d+(\.\d+)?$/u.test(s) ? "'" : "") + s.replaceAll('"', '""')}"`; };
export function toCsv(header, rows) { return "\ufeff" + [header, ...rows].map((r) => r.map(safeCell).join(",")).join("\r\n"); }
export const SHIPMENT_HEADER = ["Article number", "Dispatch no.", "Dispatch date", "Recipient", "Destination", "Service", "Amount receivable (PKR)", "Payment", "Status", "Status source", "Status recorded at", "Age (days)", "Alert level", "Notes", "Official tracking link", "Payment position", "Received (PKR)", "Open (PKR)", "Money Order commission (PKR)", "Expected net receipt (PKR)"];
export const RECEIPT_HEADER = ["Recorded at", "Article number", "Dispatch no.", "Dispatch date", "Entry", "Amount (PKR)", "Payment date", "Reference", "Note", "Source"];
export const EVENT_LABEL = { received: "Payment received", undo: "Entry reversed", accept: "Accepted as settled", amount: "Expected amount changed", commission: "Commission deducted (net remittance)" };
export function shipmentRows(records, today = todayPK(), bands = DEFAULT_BANDS) {
  return records.map((r) => { const a = aging(r, today, bands), m = moneyOf(r); return [r.article, r.dispatchNo ?? 1, r.booked, r.recipient, r.destination, SERVICE_LABEL[r.service] ?? "", r.amount ?? "", r.payment, STATUS_LABEL[r.status], r.status === "unverified" ? "" : sourceLabel(r.statusSource), r.statusAt ?? "", a.age, a.name, r.notes, officialTrackUrl(r.article), MONEY_LABEL[m.state], m.received || "", m.open || "", r.commission ?? "", r.amount === null ? "" : netOf(r)]; });
}

// ---------- complaints (preparation only: ePost.pk never submits and never creates a reference) ----------
export const COMPLAINT_KINDS = { delay: "Delay in delivery", nodelivery: "Marked delivered but not received", payment: "Payment or money order not received", damaged: "Damaged or opened parcel", conduct: "Staff conduct", other: "Other" };
export const COMPLAINT_STATUSES = ["draft", "approved", "submitted", "closed"];
export const COMPLAINT_CHANNELS = ["official-web", "phone", "post-office", "email", "other"];
/** Complaint statuses that keep an article "in complaint": no second complaint can be prepared for the same dispatch meanwhile. */
export const ACTIVE_COMPLAINT = ["draft", "approved", "submitted"];
export const COMPLAINT_BLOCK = { undispatched: "Not dispatched yet", delivered: "Delivered", returned: "Returned", cancelled: "Cancelled", active: "Already in an active complaint" };
/**
 * EPOST-006C rule, applied by the page and again by the server: only a confirmed dispatch whose delivery is still unresolved can go into a
 * complaint, and only once at a time. Batch records that were never confirmed as dispatched have no shipment record, so they cannot qualify.
 * `activeIds` = shipment ids inside complaints that are draft, approved or submitted. Returns "" when eligible, otherwise a COMPLAINT_BLOCK key.
 */
export function complaintBlock(record, activeIds, today = todayPK()) {
  if (!record || !record.booked || daysBetween(record.booked, today) < 0) return "undispatched";
  if (!isOpen(record.status)) return record.status;
  return activeIds.has(record.id) ? "active" : "";
}
export const activeComplaintIds = (complaints, exceptId = "") => new Set(complaints.filter((c) => ACTIVE_COMPLAINT.includes(c.status) && c.id !== exceptId).flatMap((c) => (c.articles ?? []).map((a) => a.id)));
/** Plain-text draft the customer reviews and submits themselves. */
export function buildComplaintDraft({ kind = "delay", shipments = [], reason = "", today = todayPK() }) {
  const lines = ["Complaint draft (prepared by the sender; review before submitting)", `Type: ${COMPLAINT_KINDS[kind] ?? COMPLAINT_KINDS.other}`, `Prepared on: ${today}`, `Number of articles: ${shipments.length}`, ""];
  shipments.forEach((s, i) => lines.push(`${i + 1}. Article ${s.article} | dispatched ${s.booked}${s.dispatchNo > 1 ? ` (re-forwarded, dispatch ${s.dispatchNo})` : ""} | ${daysBetween(s.booked, today)} days ago${s.destination ? ` | to ${s.destination}` : ""}${s.service ? ` | ${SERVICE_LABEL[s.service]}` : ""}`));
  if (String(reason).trim()) lines.push("", "Reason / details:", String(reason).trim());
  lines.push("", "Please investigate and tell me the current position of the article(s) above.");
  return lines.join("\n");
}
/** Valid complaint status moves. "submitted" needs a real reference and date typed from the postal operator's acknowledgement. */
export function complaintMove(complaint, to, input = {}) {
  const from = complaint.status;
  if (to === "approved") {
    if (from !== "draft") return { ok: false, error: "Only a draft can be approved." };
    if (!complaint.articles?.length) return { ok: false, error: "Select at least one shipment." };
    if (String(complaint.draft ?? "").trim().length < 20) return { ok: false, error: "The draft text is too short." };
    return { ok: true };
  }
  if (to === "submitted") {
    if (from !== "approved") return { ok: false, error: "Approve the draft before recording a submission." };
    const reference = text(input.reference, 60);
    if (reference.length < 3) return { ok: false, error: "Enter the complaint reference the postal operator gave you. ePost.pk cannot create one." };
    const at = parseDate(input.submittedAt);
    if (!at) return { ok: false, error: "Enter the date you submitted it." };
    if (daysBetween(todayPK(), at) > 0) return { ok: false, error: "The submission date cannot be in the future." };
    const channel = COMPLAINT_CHANNELS.includes(input.channel) ? input.channel : "official-web";
    return { ok: true, reference, submittedAt: at, channel };
  }
  if (to === "closed") return from === "submitted" || from === "approved" || from === "draft" ? { ok: true } : { ok: false, error: "Already closed." };
  return { ok: false, error: "Unknown complaint status." };
}
export const complaintsDue = (complaints, today = todayPK()) => complaints.filter((c) => c.status === "submitted" && c.followUp && c.followUp <= today);

// ---------- tracking provider adapter (future, authorised integrations only) ----------
/**
 * A provider supplies statuses ONLY through a lawful, authorised channel (an API the operator has licensed to the customer, or a file the customer exports).
 * No provider exists today: `providers` stays empty and the app never contacts the postal operator's systems.
 * @typedef {{ id: string, name: string, authorised: true, lookup(articles: string[]): Promise<{ article: string, status: string, asOf: string }[]> }} TrackingProvider
 */
export const providers = [];
export function registerProvider(provider) {
  if (!provider || provider.authorised !== true || !/^[a-z0-9-]{1,30}$/u.test(provider.id) || typeof provider.lookup !== "function") throw new Error("A tracking provider must be authorised and have a valid id and lookup().");
  providers.push(provider);
}
