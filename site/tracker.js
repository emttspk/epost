// Tracking workspace. Signed in: records live in the customer's own account (server-validated, search/filter/aging/export, bulk import, complaints).
// Signed out: the same screen works on a notebook kept only in this browser. ePost.pk never reads postal systems; every status is recorded by the customer.
import * as core from "./ship-core.js";
import { $, api, el } from "./api.js";
import { KEYS, startSync } from "./sync.js";
import { mappingIssues, profileColumn } from "./column-map.js";

const LOCAL_KEY = KEYS.shipments, PAGE = 50;
const rows = $("#trackRows"), msg = $("#trackMsg"), note = $("#actionMsg");
let user = null, page = 1, data = { rows: [], total: 0, summary: null, bands: core.DEFAULT_BANDS }, mode = "local";
const selected = new Map(); // id -> why the article cannot go into a complaint ("" = it can)
const say = (node, text, ok = true) => { if (node) { node.className = `form-status ${ok ? "ok" : "err"}`; node.textContent = text; } };
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" }) : "");
const rs = (n) => `Rs. ${Number(n).toLocaleString("en-PK")}`;

// ---------- guest mode: the same rules on a browser-only list ----------
const localLoad = () => { try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]"); return Array.isArray(v) ? v.map(upgrade) : []; } catch { return []; } };
const upgrade = (r) => ({ id: r.id ?? crypto.randomUUID(), article: String(r.article ?? ""), dispatchNo: r.dispatchNo ?? 1, booked: r.booked, recipient: r.recipient ?? "", destination: r.destination ?? "", service: r.service ?? core.suggestService(r.article), amount: r.amount === "" || r.amount === undefined || r.amount === null ? null : Number(r.amount), payment: r.payment ?? "none", notes: r.notes ?? "", status: core.STATUSES.includes(r.status) ? r.status : "unverified", statusSource: r.statusSource ?? "manual", statusAt: r.statusAt ?? null });
const localSave = (list) => localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
const decorate = (r, today, bands) => { const a = core.aging(r, today, bands); return { ...r, age: a.age, band: a.band, bandName: a.name, alert: a.alert, officialUrl: core.officialTrackUrl(r.article) }; };
const local = {
  async list(q) {
    const today = core.todayPK(), bands = core.DEFAULT_BANDS, all = localLoad();
    const f = core.sortRecords(core.filterRecords(all, q, today, bands), "booked", "desc");
    return { total: f.length, rows: f.slice((page - 1) * PAGE, page * PAGE).map((r) => decorate(r, today, bands)), summary: core.summarize(all, today, bands), bands };
  },
  async add(raw, reforward) {
    const p = core.normalizeInput(raw); if (!p.ok) return { ok: false, error: p.errors.join(" ") };
    const all = localLoad(), group = all.filter((x) => core.articleKey(x.article) === core.articleKey(p.record.article));
    if (group.some((g) => g.booked === p.record.booked)) return { ok: false, error: "This article is already recorded with the same dispatch date.", code: "duplicate" };
    if (group.length && !reforward) return { ok: false, error: "This article is already recorded with another dispatch date.", code: "reforward" };
    all.push({ ...p.record, id: crypto.randomUUID(), dispatchNo: group.length + 1, statusSource: "manual", statusAt: p.record.status === "unverified" ? null : new Date().toISOString() }); localSave(all); return { ok: true };
  },
  async importRows(rowsIn, opts) {
    const all = localLoad(), valid = [], errors = [];
    rowsIn.forEach((raw, index) => { const p = core.normalizeInput(raw); if (p.ok) valid.push(p.record); else errors.push({ index, message: p.errors.join(" ") }); });
    const plan = core.planImport(all, valid, opts);
    if (!opts.dryRun) {
      const stamp = new Date().toISOString();
      for (const a of plan.add) all.push({ ...a, id: crypto.randomUUID(), statusSource: "customer_import", statusAt: a.status === "unverified" ? null : stamp });
      for (const u of plan.update) Object.assign(all.find((x) => x.id === u.id), { recipient: u.record.recipient, destination: u.record.destination, service: u.record.service, amount: u.record.amount, payment: u.record.payment, notes: u.record.notes });
      localSave(all.slice(0, core.MAX_SHIPMENTS));
    }
    return { added: plan.add.length, updated: plan.update.length, duplicates: plan.duplicates.length, reforwards: plan.reforwards.length, skipped: plan.skipped, invalid: errors.length, errors };
  },
  async patch(id, patch) {
    const all = localLoad(), cur = all.find((x) => x.id === id); if (!cur) return { ok: false, error: "Not found." };
    if (patch.status && patch.status !== cur.status) {
      if (!core.canTransition(cur.status, patch.status, patch.correction === true)) return { ok: false, error: "Closed shipment.", code: "transition" };
      Object.assign(cur, { status: patch.status, statusSource: "manual", statusAt: patch.status === "unverified" ? null : new Date().toISOString() });
    }
    for (const k of ["payment", "notes"]) if (k in patch) cur[k] = patch[k];
    localSave(all); return { ok: true };
  },
  async remove(id) { localSave(localLoad().filter((x) => x.id !== id)); return { ok: true }; },
  async statusImport(updates, dryRun) {
    const all = localLoad(), out = { updated: 0, unchanged: 0, unmatched: [], blocked: [], ambiguous: [] };
    for (const u of updates) {
      const g = all.filter((x) => core.articleKey(x.article) === core.articleKey(u.article));
      if (!g.length) { out.unmatched.push(u.article); continue; }
      const t = (u.booked && g.find((x) => x.booked === u.booked)) || (g.length === 1 ? g[0] : null);
      if (!t) { out.ambiguous.push(u.article); continue; }
      if (t.status === u.status) { out.unchanged++; continue; }
      if (!core.canTransition(t.status, u.status)) { out.blocked.push({ article: u.article, reason: `already ${t.status}` }); continue; }
      if (!dryRun) Object.assign(t, { status: u.status, statusSource: "customer_import", statusAt: u.asOf ? `${u.asOf}T00:00:00.000Z` : new Date().toISOString() });
      out.updated++;
    }
    if (!dryRun) localSave(all); return out;
  },
  async exportCsv(q) { const t = core.todayPK(); return core.toCsv(core.SHIPMENT_HEADER, core.shipmentRows(core.sortRecords(core.filterRecords(localLoad(), q, t), "booked", "desc"), t)); },
};

// ---------- account mode: the server applies the same rules ----------
const remote = {
  async list(q) { const r = await api(`shipments?${new URLSearchParams({ ...q, page, size: PAGE })}`); if (!r.ok) throw new Error("load"); return r.data; },
  async add(raw, reforward) { const r = await api("shipments", "POST", { ...raw, reforward }); return r.ok ? { ok: true } : { ok: false, error: r.data.error ?? "Could not save.", code: r.data.code }; },
  async importRows(rowsIn, opts) { const r = await api("shipments/import", "POST", { rows: rowsIn, ...opts }); if (!r.ok) throw new Error(r.data.error ?? "Import failed."); return r.data.result; },
  async patch(id, patch) { const r = await api(`shipments/${id}`, "PATCH", patch); return r.ok ? { ok: true } : { ok: false, error: r.data.error, code: r.data.code }; },
  async remove(id) { const r = await api(`shipments/${id}`, "DELETE"); return { ok: r.ok, error: r.data.error }; },
  async statusImport(updates, dryRun) { const r = await api("shipments/status-import", "POST", { updates, dryRun }); if (!r.ok) throw new Error(r.data.error ?? "Failed."); return r.data.result; },
  async payImport(rowsIn, dryRun) { const r = await api("payments/import", "POST", { rows: rowsIn, dryRun }); if (!r.ok) throw new Error(r.data.error ?? "Failed."); return r.data.result; },
  async exportCsv(q) { const res = await fetch(`/api/shipments/export?${new URLSearchParams(q)}`, { credentials: "same-origin" }); if (!res.ok) throw new Error("export"); return res.text(); },
};
const store = () => (mode === "remote" ? remote : local);
const filters = () => { const f = Object.fromEntries(new FormData($("#filters")).entries()); return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== "")); };

// ---------- rendering ----------
function renderSummary() {
  const s = data.summary; const box = $("#trackSummary"), chips = $("#bandChips");
  box.replaceChildren(); chips.replaceChildren();
  if (!s) return;
  const stat = (id, big, caption) => box.append(el("div", { className: "stat", id }, el("b", { textContent: String(big) }), el("span", { textContent: caption })));
  stat("tTotal", s.total, "shipments recorded"); stat("tAwait", s.awaiting, "awaiting delivery"); stat("tDeliv", s.delivered, "delivered"); stat("tRet", s.returned, "returned"); stat("tPend", s.pendingVerification, "pending verification");
  stat("tOut", s.outstanding.count ? rs(s.outstanding.amount) : "0", s.outstanding.count ? `${s.outstanding.count} outstanding payment(s)` : "no outstanding payments");
  const ranges = core.bandRanges(data.bands);
  ranges.forEach((r, i) => { const b = el("button", { type: "button", className: "small-btn", textContent: `${r.name} (${r.to === null ? `over ${r.from - 1}` : `${r.from}–${r.to}`} d): ${s.bands[i]}` }); b.addEventListener("click", () => { $("#filters").band.value = String(i); page = 1; refresh(); }); chips.append(b); });
  const notes = $("#trackNotes"); notes.replaceChildren();
  if (s.alerts) notes.append(el("div", { className: "notice" }, el("b", { textContent: `${s.alerts} open shipment(s) need attention. ` }), `${s.bands[4]} Critical, ${s.bands[3]} Urgent, ${s.bands[2]} Delayed. These are your own reminders, not official delivery times.`));
}
const statusText = (r) => r.status === "unverified" ? "Pending verification — not checked yet" : `${core.STATUS_LABEL[r.status]} · ${core.sourceLabel(r.statusSource)}${r.statusAt ? ` · ${fmtDate(r.statusAt)}` : ""}`;
function render() {
  rows.replaceChildren();
  $("#trackEmpty").hidden = data.total > 0 || Boolean(Object.keys(filters()).length);
  for (const r of data.rows) {
    if (selected.has(r.id)) selected.set(r.id, r.block ?? "");
    const tr = el("tr");
    const pick = el("input", { type: "checkbox", checked: selected.has(r.id) }); pick.setAttribute("aria-label", `Select ${r.article}`);
    pick.addEventListener("change", () => { pick.checked ? selected.set(r.id, r.block ?? "") : selected.delete(r.id); syncSelection(); });
    const art = el("td", {}, el("b", { textContent: r.article }));
    if (r.dispatchNo > 1) art.append(" ", el("span", { className: "flag", textContent: `Re-forwarded · dispatch ${r.dispatchNo}` }));
    if (r.service) art.append(el("div", { className: "hint", textContent: core.SERVICE_LABEL[r.service] }));
    const level = el("span", { className: r.alert ? "flag" : "", textContent: r.band === -1 ? `${r.age} days · Closed` : `${r.age} days · ${r.bandName}${r.alert ? " — review" : ""}` });
    const m = core.moneyOf(r), pay = r.amount ? `${rs(r.amount)} · ${m.state === "part" ? `${rs(m.received)} received` : m.state === "none" ? "" : core.MONEY_LABEL[m.state].toLowerCase()}` : "—";
    const statusSel = el("select", { className: "small-btn", ariaLabel: `Status of ${r.article}` }, ...core.STATUSES.map((s) => el("option", { value: s, textContent: core.STATUS_LABEL[s], selected: s === r.status })));
    statusSel.addEventListener("change", () => setStatus(r, statusSel.value));
    const actions = el("div", { className: "row-actions" });
    const open = el("a", { className: "small-btn", href: r.officialUrl, target: "_blank", rel: "noopener noreferrer", textContent: "Official tracking" }); open.setAttribute("aria-label", `Open official tracking for ${r.article}`);
    const copy = el("button", { type: "button", className: "small-btn", textContent: "Copy number" }); copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(r.article); say(note, "Article number copied."); } catch { say(note, "Copy is not available in this browser.", false); } });
    const payBtn = r.amount ? el("button", { type: "button", className: "small-btn", textContent: r.payment === "received" ? "Mark payment pending" : "Mark payment received" }) : null;
    payBtn?.addEventListener("click", async () => { if (m.state === "received" && r.received !== null && r.received !== undefined && !confirm(`This reverses the recorded payment of ${rs(m.received)} for ${r.article}. Continue?`)) return; const res = await store().patch(r.id, { payment: r.payment === "received" ? "pending" : "received" }); if (!res.ok) say(note, res.error ?? "Could not change the payment.", false); refresh(); });
    const remove = el("button", { type: "button", className: "small-btn", textContent: "Remove" }); remove.addEventListener("click", async () => { if (!confirm(`Remove ${r.article} (dispatched ${r.booked})?`)) return; const res = await store().remove(r.id); if (!res.ok) return say(note, res.error ?? "Could not remove the shipment.", false); selected.delete(r.id); refresh(); });
    const amountBtn = !r.amount && mode === "remote" && ["COD", "VPL", "VPP"].includes(r.service) ? el("button", { type: "button", className: "small-btn", textContent: "Add amount" }) : null;
    amountBtn?.addEventListener("click", async () => { const amount = prompt(`Amount to collect for ${r.article} (Rs.)`); if (!amount?.trim()) return; const res = await store().patch(r.id, { amount }); say(note, res.ok ? "Amount recorded." : (res.error ?? "Could not save the amount."), res.ok); refresh(); });
    actions.append(open, copy, ...(payBtn ? [payBtn] : []), ...(amountBtn ? [amountBtn] : []), remove);
    tr.append(el("td", {}, pick), art, el("td", { textContent: r.booked }), el("td", {}, level), el("td", {}, statusSel, el("div", { className: "hint", textContent: statusText(r) })),
      el("td", { textContent: [r.recipient, r.destination].filter(Boolean).join(" · ") || "—" }), el("td", { textContent: pay }), el("td", {}, actions));
    rows.append(tr);
  }
  const pages = Math.max(1, Math.ceil(data.total / PAGE));
  $("#pageInfo").textContent = `${data.total} shipment(s) · page ${page} of ${pages}`;
  $("#prevPage").disabled = page <= 1; $("#nextPage").disabled = page >= pages;
  syncSelection();
}
const eligible = () => [...selected].filter(([, block]) => !block).map(([id]) => id);
function syncSelection() {
  const n = eligible().length, btn = $("#makeComplaint"); btn.textContent = selected.size ? `Prepare complaint for ${n} pending deliver${n === 1 ? "y" : "ies"}` : "Prepare complaint for selected";
  btn.title = selected.size > n ? `${selected.size - n} selected article(s) are delivered, returned, cancelled or already in an active complaint and are left out.` : "";
  btn.disabled = mode !== "remote" || n === 0 || n > 50;
  $("#selPage").checked = data.rows.length > 0 && data.rows.every((r) => selected.has(r.id));
}
async function refresh() {
  try { data = await store().list(filters()); } catch { say(note, "Could not load your shipments. Please try again.", false); return; }
  renderSummary(); render();
}
async function setStatus(r, status) {
  let res = await store().patch(r.id, { status });
  if (!res.ok && res.code === "transition") { if (confirm(`${r.article} is recorded as ${core.STATUS_LABEL[r.status]}. Change it to ${core.STATUS_LABEL[status]} as a correction?`)) res = await store().patch(r.id, { status, correction: true }); else return refresh(); }
  if (!res.ok) say(note, res.error ?? "Could not change the status.", false); else say(note, `Recorded: ${core.STATUS_LABEL[status]} (source: you).`);
  refresh();
}

// ---------- add one ----------
const submitBtn = $("#trackForm button[type=submit]"); if (submitBtn) submitBtn.disabled = true; // enabled once we know whether the customer is signed in
$("#trackForm")?.addEventListener("submit", async (event) => {
  event.preventDefault(); const form = event.currentTarget; // read before waiting: the event is over afterwards
  await ready;
  if (!form.reportValidity()) return;
  const raw = Object.fromEntries(new FormData(form).entries()); if (!raw.amount) raw.payment = "none";
  raw.article = core.articleKey(raw.article); if (!core.ARTICLE_FORMAT.test(raw.article)) return say(msg, core.ARTICLE_RULE, false);
  let res = await store().add(raw, false);
  if (!res.ok && res.code === "reforward" && confirm("This article number is already recorded with a different dispatch date. Add it as a separate re-forwarded dispatch record?")) res = await store().add(raw, true);
  if (!res.ok) return say(msg, res.code === "duplicate" ? "This article is already recorded with that dispatch date." : (res.error ?? "Could not save."), false);
  say(msg, "Shipment added."); form.reset(); page = 1; refresh();
});

// ---------- bulk import ----------
const FIELD_LABEL = { article: "Article / barcode number *", booked: "Dispatch date *", recipient: "Recipient", destination: "Destination", service: "Service category", amount: "Amount receivable", notes: "Notes", status: "Status (optional)", payment: "Payment status (optional)" };
let parsed = null, built = null;
async function readTable(file) {
  if (file.size > 25_000_000) throw new Error("The file is larger than 25 MB.");
  if (/\.xlsx$/iu.test(file.name)) return core.readXlsx(await file.arrayBuffer());
  if (/\.xls$/iu.test(file.name)) throw new Error("Old .xls files are not supported. Save the sheet as .xlsx or CSV and try again.");
  return { rows: core.parseCsv(await file.text()), numericColumns: [] };
}
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));
function currentMapping() { const m = {}; for (const f of core.FIELDS) m[f] = Number($(`#map_${f}`).value); return m; }
async function previewImport() {
  const m = currentMapping(), box = $("#importPreview"), go = $("#importGo");
  go.disabled = true;
  const profiles = {}, named = {};
  for (const f of core.FIELDS) if (m[f] >= 0) { named[f] = String(parsed.rows[0][m[f]] || `Column ${m[f] + 1}`); profiles[named[f]] = profileColumn(parsed.rows.slice(1).map((row) => row[m[f]])); }
  const wrong = mappingIssues(named, core.FIELDS.map((key) => ({ key, label: FIELD_LABEL[key].replace(" *", "") })), profiles).filter((issue) => issue.level === "error");
  if (wrong.length) { box.replaceChildren(...wrong.map((issue) => el("p", { textContent: issue.text }))); return; }
  if (m.article < 0 || m.booked < 0) { box.textContent = "Choose the article-number column and the dispatch-date column."; return; }
  built = core.buildRecords(parsed.rows, m);
  const warn = parsed.numericColumns.includes(m.article) ? " Warning: the article column holds Excel numbers, so leading zeros may already be lost. Re-save the column as Text if your numbers start with 0." : "";
  const lines = [`${built.valid.length} valid row(s), ${built.errors.length} row(s) with problems.${warn}`];
  const opts = { onDuplicate: $("#onDuplicate").value, onReforward: $("#onReforward").value, dryRun: true };
  let agg = { added: 0, updated: 0, duplicates: 0, reforwards: 0, skipped: 0 };
  try { for (const part of chunks(built.valid.map((v) => v.record), core.IMPORT_BATCH)) { const r = await store().importRows(part, opts); for (const k of Object.keys(agg)) agg[k] += r[k] ?? 0; } } catch (e) { box.textContent = e.message; return; }
  lines.push(`Would add ${agg.added}, update ${agg.updated}; ${agg.duplicates} already recorded with the same date; ${agg.reforwards} already recorded with another date (re-forwarded).`);
  box.replaceChildren(...lines.map((t) => el("p", { textContent: t })));
  if (built.errors.length) box.append(el("p", { textContent: "Problems: " + built.errors.slice(0, 8).map((e) => `row ${e.row}: ${e.message}`).join(" | ") + (built.errors.length > 8 ? ` … and ${built.errors.length - 8} more` : "") }));
  go.disabled = agg.added + agg.updated === 0;
}
$("#importFile")?.addEventListener("change", async (event) => {
  const file = event.currentTarget.files?.[0]; if (!file) return; // read before waiting: the event is over afterwards
  await ready;
  const box = $("#importPreview"); $("#importMap").hidden = false; box.textContent = "Reading the file…";
  try { parsed = await readTable(file); } catch (e) { box.textContent = e.message; return; }
  if (parsed.rows.length < 2) { box.textContent = "The file needs a header row and at least one data row."; return; }
  if (parsed.rows.length - 1 > core.MAX_SHIPMENTS) { box.textContent = `At most ${core.MAX_SHIPMENTS} rows per file.`; return; }
  const suggest = core.suggestMapping(parsed.rows[0]), grid = $("#mapGrid"); grid.replaceChildren();
  for (const f of core.FIELDS) {
    const sel = el("select", { id: `map_${f}` }, el("option", { value: "-1", textContent: "— not in my file —" }), ...parsed.rows[0].map((h, i) => el("option", { value: String(i), textContent: String(h || `Column ${i + 1}`), selected: suggest[f] === i })));
    const hint = el("small", { dir: "auto" }), show = () => { const i = Number(sel.value); hint.textContent = i < 0 ? "" : profileColumn(parsed.rows.slice(1).map((row) => row[i])).samples.join(" · "); };
    sel.addEventListener("change", () => { show(); previewImport(); }); show(); grid.append(el("label", { textContent: FIELD_LABEL[f] }, sel, hint));
  }
  for (const id of ["#onDuplicate", "#onReforward"]) $(id).onchange = previewImport;
  await previewImport();
});
$("#importCancel")?.addEventListener("click", () => { $("#importMap").hidden = true; $("#importFile").value = ""; parsed = built = null; });
$("#importGo")?.addEventListener("click", async () => {
  if (!built) return; const go = $("#importGo"), box = $("#importPreview"); go.disabled = true;
  const opts = { onDuplicate: $("#onDuplicate").value, onReforward: $("#onReforward").value, dryRun: false };
  const agg = { added: 0, updated: 0, skipped: 0, invalid: built.errors.length }; let done = 0; const all = built.valid.map((v) => v.record);
  try { for (const part of chunks(all, core.IMPORT_BATCH)) { const r = await store().importRows(part, opts); agg.added += r.added; agg.updated += r.updated; agg.skipped += r.skipped; done += part.length; box.textContent = `Importing… ${done} of ${all.length}`; } }
  catch (e) { box.textContent = `Stopped after ${done} row(s): ${e.message}`; return; }
  box.textContent = `Imported ${agg.added} new, updated ${agg.updated}, skipped ${agg.skipped}, ${agg.invalid} row(s) had problems and were not imported.`;
  page = 1; built = null; refresh();
});

// ---------- customer-supplied tracking file ----------
if (location.hash === "#statusBox" && $("#statusBox")) { $("#statusBox").open = true; $("#statusBox").scrollIntoView(); }
let pendingUpdates = [], pendingReceipts = [];
const some = (list) => `${list.length}${list.length ? ` (${list.slice(0, 5).join(", ")}${list.length > 5 ? ", …" : ""})` : ""}`;
/** Payments in the same file: only a column that clearly says "received" or "paid" is used, and the customer sees which one before anything is recorded. */
async function previewReceipts(found) {
  const sum = { recorded: 0, amount: 0, repeated: [], reversed: [], conflicts: 0, already: [], noAmount: [], over: [], unmatched: [], ambiguous: [] };
  for (const part of core.receiptParts(found.receipts)) { const r = await store().payImport(part, true); for (const k of Object.keys(sum)) sum[k] = Array.isArray(sum[k]) ? [...sum[k], ...r[k]] : sum[k] + r[k]; }
  const lines = [`Payments (columns used: ${found.columns.join(", ")}): ${sum.recorded} to record, ${rs(sum.amount)}.`];
  if (sum.conflicts) lines.push(`${sum.conflicts} of them belong to returned or cancelled shipments and will need your decision in Payments.`);
  if (sum.repeated.length) lines.push(`Already recorded: ${some(sum.repeated)}. A second equal payment needs its own reference.`);
  if (sum.reversed.length) lines.push(`You reversed this payment earlier, record it in Payments if it counts: ${some(sum.reversed)}.`);
  if (sum.noAmount.length) lines.push(`No amount to collect recorded, add it in the list below first: ${some(sum.noAmount)}.`);
  if (sum.already.length) lines.push(`Already paid, not recorded again: ${some(sum.already)}.`);
  if (sum.over.length) lines.push(`More than the open amount, record it in Payments: ${some(sum.over)}.`);
  if (sum.unmatched.length) lines.push(`Not in your shipments: ${some(sum.unmatched)}.`);
  if (sum.ambiguous.length) lines.push(`Several dispatches, add a dispatch-date column: ${some(sum.ambiguous)}.`);
  if (found.errors.length) lines.push(`${found.errors.length} unreadable row(s), for example row ${found.errors[0].row}: ${found.errors[0].message}`);
  return { lines, count: sum.recorded };
}
let statusTurn = 0, syncing;
$("#statusFile")?.addEventListener("change", async (event) => {
  const file = event.currentTarget.files?.[0]; if (!file) return; // read before waiting: the event is over afterwards
  await ready;
  await showColumns(file, 0);
});
/** EPOST-007A: the customer confirms the columns first; only then is anything compared with the shipments. */
async function showColumns(file, sheet) {
  const box = $("#statusPreview"), go = $("#statusGo"), turn = ++statusTurn; box.hidden = false; go.hidden = true; pendingUpdates = []; pendingReceipts = []; box.textContent = "Reading the file…";
  try {
    if (file.size > 25_000_000) throw new Error("The file is larger than 25 MB.");
    if (!/\.(xlsx|csv)$/iu.test(file.name)) throw new Error("Choose an Excel (.xlsx) or CSV file.");
    const [{ readSheet, statusForm }] = await Promise.all([import("./status-map.js"), syncing ??= startSync(["templates"]).catch(() => null)]);
    const table = await readSheet(file, sheet); if (turn !== statusTurn) return;
    if (!table.rows.length) throw new Error("The file needs a header row and at least one data row.");
    statusForm(box, table, { payments: mode === "remote", onSheet: (next) => showColumns(file, next), confirmed: (rows, columns) => { if (turn === statusTurn) previewStatus(rows, columns); } });
  } catch (e) { box.textContent = e.message === "NO_ROWS_FOUND" ? "The file needs a header row and at least one data row." : e.message; }
}
async function previewStatus(rows, columns) {
  const box = $("#statusPreview"), go = $("#statusGo"), turn = statusTurn; box.textContent = "Checking against your shipments…";
  try {
    const b = core.buildStatusUpdates(rows), found = mode === "remote" ? core.buildReceipts(rows) : { found: false }, noStatus = b.errors[0]?.row === 1;
    if (found.found) found.columns = columns.filter((_, i) => ["article number", "amount received", "payment date", "payment reference", "dispatch date"].includes(rows[0][i]));
    const pay = found.found ? await previewReceipts(found) : { lines: [], count: 0 };
    if (turn !== statusTurn) return;
    if (noStatus) { box.replaceChildren(...pay.lines.map((x) => el("p", { textContent: x }))); pendingReceipts = found.receipts ?? []; go.hidden = pay.count === 0; return; }
    pendingUpdates = b.updates;
    const agg = { updated: 0, unchanged: 0, unmatched: 0, blocked: 0, ambiguous: 0 };
    for (const part of chunks(b.updates, core.IMPORT_BATCH)) { const r = await store().statusImport(part, true); agg.updated += r.updated; agg.unchanged += r.unchanged; agg.unmatched += r.unmatched.length; agg.blocked += r.blocked.length; agg.ambiguous += r.ambiguous.length; }
    const line = `${agg.updated} shipment(s) would change; ${agg.unchanged} already match; ${agg.unmatched} not in your records; ${agg.ambiguous} have several dispatches (add a dispatch-date column); ${agg.blocked} are already closed; ${b.errors.length} unreadable row(s)${b.errors[0] ? ` (e.g. row ${b.errors[0].row}: ${b.errors[0].message})` : ""}.`;
    box.replaceChildren(...[line, ...pay.lines].map((x) => el("p", { textContent: x }))); pendingReceipts = found.receipts ?? [];
    go.hidden = agg.updated + pay.count === 0;
  } catch (e) { box.textContent = e.message; }
}
$("#statusGo")?.addEventListener("click", async () => {
  const box = $("#statusPreview"), go = $("#statusGo"); let n = 0, paid = 0, amount = 0; go.disabled = true;
  try { for (const part of core.receiptParts(pendingReceipts)) { const r = await store().payImport(part, false); paid += r.recorded; amount += r.amount; } for (const part of chunks(pendingUpdates, core.IMPORT_BATCH)) n += (await store().statusImport(part, false)).updated; } catch (e) { box.textContent = `${e.message} You can safely apply the same file again.`; go.disabled = false; return; }
  box.textContent = [n || !paid ? `Updated ${n} shipment(s). Source recorded: your tracking import.` : "", paid ? `Recorded ${paid} payment(s), ${rs(amount)}.` : ""].filter(Boolean).join(" "); go.disabled = false; go.hidden = true; refresh();
});

// ---------- filters, paging, export, selection ----------
let timer; $("#filters")?.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { page = 1; refresh(); }, 250); });
$("#filters")?.addEventListener("submit", (e) => e.preventDefault());
$("#prevPage")?.addEventListener("click", () => { page--; refresh(); });
$("#nextPage")?.addEventListener("click", () => { page++; refresh(); });
$("#selPage")?.addEventListener("change", (e) => { for (const r of data.rows) e.currentTarget.checked ? selected.set(r.id, r.block ?? "") : selected.delete(r.id); render(); });
$("#trackExport")?.addEventListener("click", async () => {
  try { const csv = await store().exportCsv(filters()); const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); const a = el("a", { href: url, download: "epost-shipments.csv" }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); say(note, "Exported. In Excel, import the article column as Text to keep leading zeros."); }
  catch { say(note, "Export failed. Please try again.", false); }
});
$("#trackClear")?.addEventListener("click", () => { if (mode === "remote") return say(note, "Your records are stored in your account. Remove them one by one, or delete your account in Help.", false); if (confirm("Remove all shipment records from this browser?")) { localStorage.removeItem(LOCAL_KEY); refresh(); } });
$("#makeComplaint")?.addEventListener("click", async () => {
  const r = await api("complaints", "POST", { kind: "delay", shipmentIds: eligible(), reason: "" });
  if (!r.ok) return say(note, r.data.error ?? "Could not prepare the complaint.", false);
  location.href = `/workspace/complaints/#${r.data.complaint.id}`;
});
$("#bandsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault(); const f = new FormData(e.currentTarget), bands = [0, 1, 2, 3].map((i) => Number(f.get(`b${i}`)));
  if (!core.validBands(bands)) return say(note, "Each level must be a whole number of days larger than the one before (up to 365).", false);
  const r = await api("data/settings", "PUT", { value: { bands } }); say(note, r.ok ? "Aging levels saved." : (r.data.error ?? "Could not save."), r.ok); refresh();
});

// ---------- start ----------
async function start() {
  const me = await api("me"); user = me.ok ? me.data.user : null;
  mode = user ? "remote" : "local";
  if ($("#modeNote")) $("#modeNote").textContent = user ? "Signed in: your shipment records are stored in your own ePost.pk account." : "Not signed in: records stay in this browser only. Sign in to store them in your account, import large files and manage complaints.";
  if (user) {
    if ($("#trackClear")) $("#trackClear").hidden = true; $("#settingsBox").hidden = false;
    const s = (await api("data/settings")).data.value; const bands = s?.bands ?? core.DEFAULT_BANDS; [0, 1, 2, 3].forEach((i) => { $("#bandsForm")[`b${i}`].value = bands[i]; });
    const legacy = localLoad();
    if (legacy.length) { // earlier browser notebook: offer to move it into the account (never automatic, never to a different customer)
      const owner = localStorage.getItem("epost-sync-owner");
      if (!owner || owner === user.id) {
        const btn = el("button", { type: "button", className: "button btn-green", textContent: `Move ${legacy.length} browser record(s) into my account` });
        btn.addEventListener("click", async () => { try { const fits = (x) => core.normalizeInput(x).ok, left = legacy.filter((x) => !fits(x)); for (const part of chunks(legacy.filter(fits), core.IMPORT_BATCH)) if ((await remote.importRows(part, { onDuplicate: "skip", onReforward: "add", dryRun: false })).limitReached) throw new Error(`Your account holds at most ${core.MAX_SHIPMENTS} shipments. The records in this browser are kept.`); if (left.length) localSave(left); else localStorage.removeItem(LOCAL_KEY); localStorage.setItem("epost-sync-owner", user.id); say(note, left.length ? `Moved into your account. ${left.length} record(s) stay in this browser: ${core.normalizeInput(left[0]).errors.join(" ")}` : "Moved into your account.", !left.length); $("#trackNotes").replaceChildren(); refresh(); } catch (e) { say(note, e.message, false); } });
        $("#trackNotes").append(el("div", { className: "notice" }, el("b", { textContent: "Records found in this browser. " }), "Move them into your account to keep them with you. ", btn));
      }
    }
  }
  await refresh();
}
refresh(); // browser-only notebook is shown at once (no wait for the sign-in check); signed-in customers get their account list when start() finishes
const ready = start().catch(() => {}).finally(() => { if (submitBtn) submitBtn.disabled = false; });
