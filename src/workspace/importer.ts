/** Dashboard import: one file, read once, validated once, then used by all four services. */
import { $, el } from "../../site/api.js";
import { startSync } from "../../site/sync.js";
import { detectMapping, findAmbiguousMappings } from "../engine";
import { mergeTemplate } from "../sender";
import type { ImportMapping } from "../types";
import type { LabelOutput } from "../label-output";
import { Batches, isValuePayable, rowProblem, type BatchInfo, type BatchRow } from "./batch";
import { batchLabel, count } from "./batch-bar";
import type { ImportRequest } from "./import.worker";
import { allowedLayouts, asPrinted, checkLabels, loadPrefs, markSender, paperOf, reasonList, senderGap } from "./label-check";
import { IMPORT_FIELDS, doubtfulColumns, matchColumns, misplacedProduct } from "./match";
import type { Selection } from "./selection";
import { RecordsTable, editRecord } from "./records";
import { remember, remembered } from "./sender";

const ERRORS: Record<string, string> = {
  FILE_SIZE_LIMIT_25MB: "The file is larger than 25 MB.", ROW_LIMIT_20000: "A batch holds up to 20,000 records. Split the file and import the parts.",
  NO_ROWS_FOUND: "The file needs a header row and at least one record.", CSV_UNCLOSED_QUOTE: "The CSV file has an unclosed quotation mark.",
};
type ReadReply = { headers: string[]; duplicates: string[]; sheets: string[]; sheetIndex: number; total: number; ms: number };

class FileReaderWorker {
  private worker = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" }); private id = 0;
  call<T>(message: Omit<Extract<ImportRequest, { type: "read" }>, "id"> | Omit<Extract<ImportRequest, { type: "build" }>, "id">): Promise<T> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const listen = ({ data }: MessageEvent) => { if (data.id !== id) return; this.worker.removeEventListener("message", listen); if (data.ok) resolve(data); else reject(new Error(data.error)); };
      this.worker.addEventListener("message", listen); this.worker.onerror = () => reject(new Error("IMPORT_FAILED")); this.worker.postMessage({ ...message, id });
    });
  }
  stop() { this.worker.terminate(); }
}

const panel = $("#batchPanel"), status = $("#importStatus"), input = $<HTMLInputElement>("#batchFile"), drop = $("#importDrop"), pick = $<HTMLSelectElement>("#batchPick"), match = $("#matchPanel");
let reader: FileReaderWorker | undefined, read: ReadReply | undefined, mapping: ImportMapping = detectMapping([]), dispatchColumn = "", fileName = "";
let info: BatchInfo | undefined, built: BatchInfo | undefined, fingerprint = "", rows: BatchRow[] = [], selection: Selection, table: RecordsTable | undefined, generation = 0;
/** Columns that were matched by name but hold something else, and whether the customer has confirmed the matches of this file. */
let doubts: { key: keyof ImportMapping; column: string }[] = [], confirmed = false, reopened = false;
const say = (text: string, bad = false) => { status.textContent = text; status.className = `form-status ${bad ? "err" : "ok"}`; };
const message = (error: unknown) => { const code = error instanceof Error ? error.message : ""; return ERRORS[code] ?? (/^[A-Z0-9_]+$/u.test(code) || !code ? "This file could not be read. Save it as .xlsx or CSV and try again." : code); };
const time = (name: string, started: number) => performance.measure(`epost:${name}`, { start: started, end: performance.now() });

const syncing = startSync(["profiles", "templates", "lastMapping", "labelPrefs"]).catch(() => null);
const opening = syncing.then(() => Batches.open());

// ---------- reading a file ----------
async function importFile(file: File, sheet = 0): Promise<void> {
  const mine = ++generation, started = performance.now();
  if (!/\.(xlsx|csv)$/iu.test(file.name)) return say(/\.xls$/iu.test(file.name) ? "Old .xls files are not supported. Save the sheet as .xlsx or CSV and try again." : "Choose an Excel (.xlsx) or CSV file.", true);
  say(`Reading ${file.name}…`); match.hidden = true;
  reader?.stop(); reader = new FileReaderWorker(); built = undefined; doubts = []; confirmed = reopened = false;
  try {
    // The same file again opens the batch it already created (with its corrections) instead of a second copy.
    fingerprint = await fingerprintOf(file, sheet);
    const known = (await (await opening).list()).find((b) => b.fingerprint === fingerprint);
    if (mine !== generation) return;
    if (known) { await openBatch(known.id); say(`${file.name} was imported before, so its existing batch is open.`); return await offerColumns(file, sheet, known.id); }
    const [reply] = await Promise.all([reader.call<ReadReply>({ type: "read", file, sheet }), syncing]);
    if (mine !== generation) return;
    time("parse", started); read = reply; fileName = file.name; currentFile = file;
    const found = matchColumns(reply.headers, reply.duplicates); dispatchColumn = found.dispatchColumn;
    mapping = mergeTemplate(found.mapping, remembered().mapping ?? {}, reply.headers);
    if (!reply.total) { renderMatch("This worksheet has no records. Choose another worksheet."); return say("This worksheet has no records.", true); }
    const open = openFields();
    if (open.some((field) => field.key === "tracking")) { renderMatch(); return say("Choose the column that holds the article / tracking number.", true); }
    await build(mine);
    renderMatch(open.length || doubts.length ? undefined : "");
  } catch (error) { if (mine === generation) say(message(error), true); }
}
/** A file that was imported before: its batch stays as it is, but the columns can still be corrected. */
async function offerColumns(file: File, sheet: number, id: string): Promise<void> {
  if (info?.id !== id) return;
  const mine = generation; reader = new FileReaderWorker();
  const [reply] = await Promise.all([reader.call<ReadReply>({ type: "read", file, sheet }), syncing]); if (mine !== generation) return;
  read = reply; fileName = file.name; currentFile = file; built = info; reopened = true;
  const found = matchColumns(reply.headers, reply.duplicates), before = info.columns; dispatchColumn = before ? before.dispatchDate ?? "" : found.dispatchColumn;
  mapping = before ? { ...detectMapping([]), ...Object.fromEntries(IMPORT_FIELDS.map(({ key }) => [key, before[key] ?? ""])) } : mergeTemplate(found.mapping, remembered().mapping ?? {}, reply.headers);
  if (!mapping.tracking) return renderMatch();
  const fresh = await matched(mine); if (!fresh) return;
  // EPOST-006D left the whole Product column out of some batches. The same file brings those products back; everything else, also corrections, stays.
  if (!before && fresh.length === rows.length && !rows.some((row) => row.product) && fresh.some((row) => row.product)) {
    const products = new Map(fresh.map((row) => [row.rowNumber, row.product])); let n = 0;
    for (const row of rows) { row.product = products.get(row.rowNumber) ?? ""; if (row.product) n += 1; }
    Object.assign(info, columnsUsed()); const store = await opening; await store.store(info, rows); if (info.saved) await save(); if (mine !== generation) return;
    await show(); say(`${file.name} was imported before, so its existing batch is open. ${count(n)} product descriptions were added to it.`);
  }
  renderMatch(doubts.length ? undefined : "");
}
let currentFile: File | undefined;
async function fingerprintOf(file: File, sheet: number): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return `${sheet}:${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
/** Required label columns that are still unmatched, or matched by more than one column of the file. */
function openFields() {
  const unclear = new Set(findAmbiguousMappings(read!.headers).filter(({ key }) => !mapping[key]).map(({ key }) => key));
  return IMPORT_FIELDS.filter(({ key, required }) => (required && !mapping[key] && !(key === "phone" && (mapping.mobile2 || mapping.whatsapp))) || unclear.has(key));
}
/** The records with the current columns. Columns that seem to hold something else are pointed out; no value is dropped here (Labels decides for each record). */
async function matched(mine: number): Promise<BatchRow[] | undefined> {
  const reply = await reader!.call<{ rows: BatchRow[] }>({ type: "build", mapping, dispatchColumn });
  if (mine !== generation) return;
  doubts = confirmed ? [] : doubtfulColumns(reply.rows).map((key) => ({ key, column: mapping[key] }));
  return reply.rows;
}
async function build(mine = ++generation): Promise<void> {
  const started = performance.now(), store = await opening, list = await matched(mine);
  if (!list) return;
  time("validate", started);
  const next: BatchInfo = built ?? { id: crypto.randomUUID(), owner: store.owner, name: fileName, createdAt: Date.now(), updatedAt: Date.now(), total: 0, invalid: 0, saved: false, local: true };
  next.fingerprint = fingerprint; info = built = next; rows = list; next.product = undefined; Object.assign(next, columnsUsed());
  selection = await store.selection(next, rows);
  await show(started);
  try { await store.store(next, rows); store.currentId = next.id; } catch { say("The records are shown, but this browser could not keep them. Free some disk space and import the file again.", true); return; }
  if (next.saved) await save();
  await listBatches();
  say(`${count(next.total)} record${next.total === 1 ? "" : "s"} imported from ${fileName}.`);
}

// ---------- column matching: only what could not be matched automatically ----------
function renderMatch(notice?: string): void {
  const open = new Set(openFields().map(({ key }) => key)), headers = read!.headers;
  const field = ({ key, label, required }: (typeof IMPORT_FIELDS)[number]) => {
    const select = el("select", { name: key }, el("option", { value: "", textContent: "Not in my file" }), ...headers.filter(Boolean).map((h) => el("option", { value: h, textContent: h, selected: mapping[key] === h }))); select.dataset.match = key;
    return el("label", {}, `${label}${required ? " *" : ""}`, select);
  };
  const form = el("form", { id: "matchForm" }) as HTMLFormElement;
  if (read!.sheets.length > 1) { const s = el("select", { id: "sheetPick" }, ...read!.sheets.map((name, i) => el("option", { value: String(i), textContent: name, selected: i === read!.sheetIndex }))) as HTMLSelectElement; s.addEventListener("change", () => currentFile && importFile(currentFile, Number(s.value))); form.append(el("div", { className: "ws-fields" }, el("label", {}, "Worksheet", s))); }
  const unsure = new Set(doubts.map(({ key }) => key));
  const needed = IMPORT_FIELDS.filter(({ key }) => open.has(key) || unsure.has(key)), rest = IMPORT_FIELDS.filter(({ key }) => !open.has(key) && !unsure.has(key));
  for (const { key, column } of doubts) { const label = IMPORT_FIELDS.find((f) => f.key === key)!.label; form.append(el("p", { className: "ws-ask", role: "alert", textContent: key === "product" ? `${count(rows.filter(misplacedProduct).length)} of ${count(rows.filter((row) => row.product).length)} values in “${column}” are addresses or phone numbers; those labels print without a product. If Product is in another column, choose it here.` : `The column “${column}” is used for ${label}, but it seems to hold phone numbers. Please check it.` })); }
  if (open.size) form.append(el("p", { className: "ws-note", textContent: "These columns were not recognised. Match them once; ePost.pk remembers your choice." }));
  if (needed.length) form.append(el("div", { className: "ws-fields" }, ...needed.map(field)));
  const date = el("select", { name: "dispatchColumn" }, el("option", { value: "", textContent: "Not in my file" }), ...headers.filter(Boolean).map((h) => el("option", { value: h, textContent: h, selected: dispatchColumn === h })));
  const use = el("div", { className: "ws-actions" }, el("button", { className: "ws-btn primary", type: "submit", textContent: "Use these columns" }), ...(reopened ? [el("span", { className: "ws-note", textContent: "This replaces corrections made to this batch." })] : []));
  form.append(el("details", { open: Boolean(notice) }, el("summary", { textContent: `${columnCount(columnsUsed())}. Check or change them` }), el("div", { className: "ws-fields" }, ...rest.map(field), el("label", {}, "Dispatch date", date)), ...unusedNote(columnsUsed().unused), ...(needed.length ? [] : [use])), ...(needed.length ? [use] : []));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    for (const { key } of IMPORT_FIELDS) mapping[key] = String(data.get(key) ?? "");
    dispatchColumn = String(data.get("dispatchColumn") ?? "");
    if (!mapping.tracking) return say("Choose the column that holds the article / tracking number.", true);
    remember({ mapping }); confirmed = true;
    try { await build(); renderMatch(""); } catch (error) { say(message(error), true); }
  });
  match.replaceChildren(form); match.hidden = false;
  const collapse = notice === "" && !needed.length && read!.sheets.length < 2;
  match.classList.toggle("ws-quiet", collapse);
}

/** Which column each value came from, and what in the file is not used: nothing is left out silently. */
function columnsUsed(): { columns: Record<string, string>; unused: string[] } {
  const columns = Object.fromEntries([...IMPORT_FIELDS.map(({ key }) => [key, mapping[key]]), ["dispatchDate", dispatchColumn]].filter(([, column]) => column)), used = new Set(Object.values(columns));
  return { columns, unused: read!.headers.filter((h) => h && !used.has(h)) };
}
const columnCount = ({ columns, unused }: { columns: Record<string, string>; unused: string[] }) => `Columns: ${count(Object.keys(columns).length)} used${unused.length ? `, ${count(unused.length)} not used` : ""}`;
const unusedNote = (unused: string[]) => (unused.length ? [el("p", { className: "ws-note", id: "unusedColumns", dir: "auto", textContent: `Not used from your file: ${unused.join(", ")}.${matchSender(unused) ? " The sender is printed from your saved sender profile." : ""}` })] : []);
const matchSender = (unused: string[]) => { const found = detectMapping(unused); return Boolean(found.senderName || found.senderAddress); };
/** An opened batch: its columns for reading. Changing them needs the file, which is never kept. */
function showColumns(batch: BatchInfo): void {
  match.hidden = !batch.columns; if (!batch.columns) return;
  const columns = batch.columns, unused = batch.unused ?? [];
  match.classList.add("ws-quiet");
  match.replaceChildren(el("details", {}, el("summary", { textContent: columnCount({ columns, unused }) }), el("ul", { id: "columnList" }, ...[...IMPORT_FIELDS, { key: "dispatchDate", label: "Dispatch date" }].filter(({ key }) => columns[key]).map(({ key, label }) => el("li", { dir: "auto", textContent: `${label}: ${columns[key]}` }))), ...unusedNote(unused), el("p", { className: "ws-note", textContent: "To change a column, upload the same file again." })));
}

// ---------- the current batch ----------
async function show(started = performance.now()): Promise<void> {
  const batch = info!; reasons = undefined; panel.hidden = $("#batchDetail").hidden = false;
  $("#batchName").textContent = batch.name; $("#batchCount").textContent = `${count(rows.length)} record${rows.length === 1 ? "" : "s"}`;
  counts();
  const edit = async (index: number) => editRecord(await opening, batch, rows, index, () => { counts(); table!.render(); void preview(); });
  table = new RecordsTable($("#batchRecords"), { rows: () => rows, onEdit: edit, note: (_, i) => reasons?.[i], selection, onSelect: () => void preview(false), label: "Imported records" });
  consent();
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  time("first-table", started);
  await preview(); time("first-preview", started);
}
function counts(): void {
  const bad = rows.reduce((n, row) => n + (rowProblem(row) ? 1 : 0), 0), good = rows.length - bad;
  const payable = rows.filter(isValuePayable), ready = payable.filter((row) => !rowProblem(row)).length, tracked = rows.filter((row) => row.tracking).length;
  $("#countValid").textContent = `${count(good)} valid`; const badPill = $("#countInvalid"); badPill.textContent = `${count(bad)} need correction`; badPill.hidden = !bad; badPill.onclick = () => table?.show("problems");
  const note = (service: string, text: string) => { const node = document.querySelector(`[data-service="${service}"] small`); if (node) node.textContent = text; };
  const printable = reasons ? rows.length - reasons.filter(Boolean).length : undefined;
  note("labels", !good ? "Records need correction" : printable === undefined ? "Checking the label fit…" : noSender ? `${noSender}` : `${count(printable)} of ${count(rows.length)} can be printed`);
  const issues = $("#labelIssues"), held = (reasons ?? []).filter((why, i) => why && !rowProblem(rows[i])); issues.hidden = Boolean(noSender) || !held.length;
  if (!issues.hidden) issues.replaceChildren(el("b", { textContent: `Labels: ${count(held.length)} complete record${held.length === 1 ? "" : "s"} cannot be printed yet` }), reasonList(held), "Correct them here, or change the print settings in ", el("a", { href: "/workspace/labels/", textContent: "Labels", style: "text-decoration:underline" }), ". Tracking and Complaints can still use them.");
  const wrong = info?.product === "on" ? 0 : rows.filter((row, i) => misplacedProduct(row) && !reasons?.[i] && !rowProblem(row)).length;
  if (!noSender && reasons && wrong) { const text = el("p", { id: "wrongProducts", textContent: `${count(wrong)} label${wrong === 1 ? " prints" : "s print"} without a product: the Product cell holds an address or phone number.` }); if (issues.hidden) issues.replaceChildren(text); else issues.append(text); issues.hidden = false; }
  note("money-orders", payable.length ? `${count(ready)} value-payable` : "No VPL/VPP in this batch");
  note("tracking", `${count(tracked)} articles`); note("complaints", "Pending deliveries only");
}
let output: LabelOutput | undefined, reasons: Array<string | undefined> | undefined, noSender: string | undefined, previews = 0;
/** The first selected record as it prints. With `check` every record is then tested against the label (what Labels will really print). */
async function preview(check = true): Promise<void> {
  const run = ++previews, list = rows, batch = info!; if (check) reasons = undefined; // another file may be imported while this waits
  const stale = () => run !== previews || list !== rows || batch !== info;
  const usable = (row: BatchRow, i: number) => !rowProblem(row) && !reasons?.[i], pickedRow = list.findIndex((row, i) => selection.has(row) && usable(row, i));
  const box = $("#labelPreview"), index = pickedRow >= 0 ? pickedRow : list.findIndex((row) => !rowProblem(row));
  box.parentElement!.hidden = index < 0; if (index < 0) return;
  const [{ createLabelOutput }, { drawLabel }, { SenderPicker }, { DEFAULT_CAPTIONS }] = await Promise.all([import("../label-output"), import("./sheet-preview"), import("./sender"), import("../sender")]);
  const user = await syncing; if (stale()) return;
  const prefs = loadPrefs(allowedLayouts(user)), picker = new SenderPicker(document.createElement("div"), () => void preview());
  const real = asPrinted(picker.apply([list[index]], true), prefs, batch.product)[0], gap = senderGap(real), shown = markSender(real), view: BatchRow[] = []; view[index] = shown;
  output = createLabelOutput({ get rows() { return view; }, captions: { ...DEFAULT_CAPTIONS, ...remembered().captions }, zoom: 1, colorAccent: prefs.accent, paper: () => paperOf(prefs), onPrintRequested() {}, onPrintBlocked() {} });
  drawLabel(box, output, { row: shown, index });
  const note = $("#previewNote"); note.className = gap ? "ws-ask" : "ws-note";
  note.replaceChildren(...(gap ? [`${gap === "Choose a sender" ? "Your sender details are missing" : gap}. Labels cannot be printed yet. `, el("button", { type: "button", className: "small-btn", id: "addSender", textContent: picker.profile ? "Edit sender" : "Add sender", onclick: () => picker.open() })] : [`Record ${index + 1}, as it prints.`]));
  if (check) void checkAll(output, asPrinted(picker.apply(list, true), prefs, batch.product), run);
}
let checks = 0;
async function checkAll(engine: LabelOutput, printed: BatchRow[], started: number): Promise<void> {
  const mine = ++checks, batch = info, list = rows; noSender = printed.length ? senderGap(printed[0]) : undefined;
  const done = noSender ? printed.map(() => undefined) : await checkLabels(engine, printed, () => mine === checks && batch === info && list === rows, () => {}, batch?.product === "fit");
  if (!done || mine !== checks || batch !== info || list !== rows) return;
  reasons = done; counts(); table?.render(); if (reasons.some(Boolean) && started === previews) void preview(false); time("label-check", 0);
}
function consent(): void {
  const box = $<HTMLInputElement>("#saveBatch"), note = $("#saveNote"), batch = info!;
  box.checked = batch.saved; box.disabled = batch.saved;
  note.textContent = batch.saved ? "Saved in your account. Delete the batch to remove it there." : "Off: this batch stays in this browser until you sign out.";
  box.onchange = () => { if (box.checked) void save(); };
}
async function save(): Promise<void> {
  const box = $<HTMLInputElement>("#saveBatch"), note = $("#saveNote"); box.disabled = true;
  try { await (await opening).saveToAccount(info!, rows, (sent) => { note.textContent = `Saving… ${count(sent)} of ${count(rows.length)}`; }); } catch (error) { box.checked = false; box.disabled = false; note.textContent = (error as Error).message; return; }
  consent();
}
async function listBatches(): Promise<void> {
  const list = await (await opening).list(), wrap = pick.closest("label")!;
  wrap.hidden = !list.length;
  pick.replaceChildren(el("option", { value: "", textContent: "Choose a batch…" }), ...list.map((b) => el("option", { value: b.id, textContent: batchLabel(b) + (b.saved ? " · in your account" : ""), selected: b.id === info?.id })));
}
async function openBatch(id: string): Promise<void> {
  const store = await opening, chosen = await store.info(id), started = performance.now(), mine = ++generation; if (!chosen) return;
  say(`Opening ${chosen.name}…`);
  try { const loaded = await store.rows(chosen); if (mine !== generation) return; info = chosen; rows = loaded; selection = await store.selection(chosen, loaded); store.currentId = id; reader?.stop(); reader = undefined; showColumns(chosen); await show(started); say(`${chosen.name} is the current batch.`); } catch (error) { say((error as Error).message, true); }
}

// ---------- controls ----------
input.addEventListener("click", () => { input.value = ""; });
input.addEventListener("change", () => { const file = input.files?.[0]; if (file) void importFile(file); });
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.add("ws-over"); });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, () => drop.classList.remove("ws-over"));
drop.addEventListener("drop", (event) => { event.preventDefault(); const file = (event as DragEvent).dataTransfer?.files?.[0]; if (file) void importFile(file); });
pick.addEventListener("change", () => { if (pick.value) void openBatch(pick.value); });
$("#deleteBatch").addEventListener("click", async () => {
  if (!info || !confirm(`Delete ${info.name} (${count(info.total)} records)${info.saved ? " from this browser and your account" : " from this browser"}? Shipments you confirmed as dispatched stay in Tracking.`)) return;
  try { await (await opening).remove(info); } catch (error) { return say((error as Error).message, true); }
  info = undefined; rows = []; panel.hidden = $("#batchDetail").hidden = true; match.hidden = true; await listBatches(); say("Batch deleted.");
});
input.disabled = false;
try {
  const store = await opening;
  await listBatches();
  if (!info && store.currentId && !generation) { const current = await store.info(store.currentId); if (current && !generation) await openBatch(current.id); }
} catch (error) { say(message(error), true); }
export {};
