/** Dashboard import: one file, read once, validated once, then used by all four services. */
import { $, api, el } from "../../site/api.js";
import { shortened } from "../../site/batch-schema.js";
import { startSync } from "../../site/sync.js";
import { columnProblem, isUnnamed, kindOf, safeSuggestion, saveMapping, savedMapping, type ColumnProfile } from "../../site/column-map.js";
import { detectMapping } from "../engine";
import { reviseOrder } from "../order-edit";
import type { ImportMapping } from "../types";
import type { LabelOutput } from "../label-output";
import { Batches, isValuePayable, rowProblem, type BatchInfo, type BatchRow } from "./batch";
import { batchLabel, count } from "./batch-bar";
import type { ImportRequest } from "./import.worker";
import { allowedLayouts, asPrinted, checkLabels, loadPrefs, longFields, markSender, paperOf, printCounts, reasonList, senderGap } from "./label-check";
import { SHOWN_FIELDS, mappingForm, type MappingChoice } from "./mapping-form";
import { IMPORT_FIELDS, doubtfulColumns, matchColumns, misplacedProduct } from "./match";
import { checkRecord } from "./rules";
import type { Selection } from "./selection";
import { RecordsTable, editRecord } from "./records";
import { remembered } from "./sender";

const ERRORS: Record<string, string> = {
  FILE_SIZE_LIMIT_25MB: "The file is larger than 25 MB.", ROW_LIMIT_20000: "A batch holds up to 20,000 records. Split the file and import the parts.",
  NO_ROWS_FOUND: "The file needs a header row and at least one record.", CSV_UNCLOSED_QUOTE: "The CSV file has an unclosed quotation mark.",
};
type ReadReply = { headers: string[]; duplicates: string[]; sheets: string[]; sheetIndex: number; total: number; profiles: Record<string, ColumnProfile>; ms: number };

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
let info: BatchInfo | undefined, fingerprint = "", rows: BatchRow[] = [], selection: Selection, table: RecordsTable | undefined, generation = 0;
const say = (text: string, bad = false) => { status.textContent = text; status.className = `form-status ${bad ? "err" : "ok"}`; };
const message = (error: unknown) => { const code = error instanceof Error ? error.message : ""; return ERRORS[code] ?? (/^[A-Z0-9_]+$/u.test(code) || !code ? "This file could not be read. Save it as .xlsx or CSV and try again." : code); };
const time = (name: string, started: number) => performance.measure(`epost:${name}`, { start: started, end: performance.now() });

const syncing = startSync(["profiles", "templates", "lastMapping", "labelPrefs"]).catch(() => null);
const opening = syncing.then(() => Batches.open());

// ---------- reading a file ----------
/** The batch the next chosen file belongs to, when the customer asked to correct its columns and the file is no longer on this device. */
let relink: BatchInfo | undefined;
/** The identity a file had before, when its batch is gone from everywhere and it is read in again. */
let again = "";
type Recorded = { by: "name" | "content"; name: string; batch: string };
/** An unreachable service never blocks an import. */
const recorded = async (name: string, hash: string): Promise<Recorded | undefined> => { const r = await api("files/check", "POST", { name, hash }); return r.ok ? (r.data.found ?? undefined) : undefined; };
function alreadyThere(name: string, batch: string): void {
  say(`This file is already in your records: ${name}. Nothing was imported. A corrected file can be imported under a new name.`, true);
  status.append(" ", el("button", { type: "button", className: "small-btn", id: "openExisting", textContent: "Open existing batch", onclick: () => void openBatch(batch) }));
}
async function importFile(file: File, sheet = 0): Promise<void> {
  const mine = ++generation, started = performance.now(), target = relink; relink = undefined; again = "";
  if (!/\.(xlsx|csv)$/iu.test(file.name)) return say(/\.xls$/iu.test(file.name) ? "Old .xls files are not supported. Save the sheet as .xlsx or CSV and try again." : "Choose an Excel (.xlsx) or CSV file.", true);
  say(`Reading ${file.name}…`);
  try {
    const print = await fingerprintOf(file, sheet), store = await opening;
    // The same file again opens the batch it already created (with its corrections) instead of a second copy.
    const known = target ? undefined : (await store.list()).find((b) => b.fingerprint === print);
    if (mine !== generation) return;
    if (known) {
      await openBatch(known.id); if (info?.id !== known.id) return;
      await store.keepFile(known.id, file, sheet).catch(() => {});
      if (info.approved) return say(`This file is already in your records. ${file.name} was imported before, so its existing batch is open.`);
    }
    // The account remembers file names and fingerprints (never the file), so another device notices a repeat too.
    const found = target || known || !store.user ? undefined : await recorded(file.name, print);
    if (found) {
      const here = await store.info(found.batch);
      if (here) return alreadyThere(file.name, found.batch);
      // Recorded shipments but no saved copy and none on this device: nothing to open, so the same file under its own content may rebuild it.
      if (found.by === "name") return say(`This file is already in your records. Its batch is no longer on this device and was not saved in your account. If this is a corrected file, save it under a new name.`, true);
      again = found.batch;
    }
    await mapColumns(file, sheet, print, target ?? (known ? info : undefined), started);
  } catch (error) { say(message(error), true); }
}
/** Reads the file and shows the column screen. Only the customer's confirmation builds records. */
async function mapColumns(file: File, sheet: number, print: string, target: BatchInfo | undefined, started = performance.now()): Promise<void> {
  const mine = ++generation;
  reader?.stop(); reader = new FileReaderWorker();
  const [reply] = await Promise.all([reader.call<ReadReply>({ type: "read", file, sheet }), syncing]);
  if (mine !== generation) return;
  time("parse", started); read = reply; fileName = file.name; fingerprint = print;
  const found = matchColumns(reply.headers, reply.duplicates), before = target?.columns, notes: string[] = [];
  // `strict`: an earlier choice for another file never puts a doubtful column into the product field (a phone field refuses text outright).
  const held = (chosen: Partial<ImportMapping>, strict = false) => {
    const clean = detectMapping([]);
    for (const { key, label } of SHOWN_FIELDS) {
      const column = chosen[key]; if (!column || !reply.headers.includes(column)) continue;
      const problem = columnProblem(kindOf(key), reply.profiles[column]);
      if (problem && (problem.level === "error" || (strict && kindOf(key) === "product"))) notes.push(`“${column}” was not chosen for ${label}: ${problem.why}.`); else clean[key] = column;
    }
    return clean;
  };
  const saved = savedMapping("batch", reply.headers, reply.duplicates) as (Partial<ImportMapping> & { dispatchDate?: string }) | undefined;
  let dispatch = found.dispatchColumn;
  if (target?.approved && before) { mapping = held(before as Partial<ImportMapping>); dispatch = before.dispatchDate ?? ""; }
  else if (saved) { mapping = held(saved, true); dispatch = saved.dispatchDate ?? ""; notes.unshift("Your saved choice is filled in."); }
  else { const safe = safeSuggestion(found.mapping, SHOWN_FIELDS, reply.profiles); mapping = { ...detectMapping([]), ...safe.mapping }; notes.push(...safe.held); }
  if (target) notes.unshift(`You are correcting the batch “${target.name}”. ${target.columns ? "" : "Corrections made to its records are replaced. "}Recorded shipments and payments are not changed.`);
  if (!reply.total) notes.unshift("This worksheet has no records. Choose another worksheet.");
  panel.hidden = $("#batchDetail").hidden = true; match.hidden = false; match.classList.remove("ws-quiet");
  match.replaceChildren(mappingForm({
    fileName, headers: reply.headers, duplicates: reply.duplicates, sheets: reply.sheets, sheetIndex: reply.sheetIndex, total: reply.total, profiles: reply.profiles, mapping, dispatchColumn: dispatch, notes,
    onSheet: (next) => { void (async () => { try { await mapColumns(file, next, await fingerprintOf(file, next), target); } catch (error) { say(message(error), true); } })(); },
    onConfirm: (choice) => { void confirmColumns(file, reply.sheetIndex, target, choice).catch((error) => say(message(error), true)); },
    onCancel: () => { generation += 1; void restore(); say("Import cancelled. Nothing was changed."); },
  }));
  if (reply.total) say("Check the columns below, then press Confirm columns."); else { say("This worksheet has no records.", true); match.querySelector<HTMLButtonElement>("button[type=submit]")!.remove(); }
  match.scrollIntoView({ block: "nearest" });
}
/** Back to the batch that was open before the column screen. */
async function restore(): Promise<void> {
  match.hidden = true; if (!info) return;
  showColumns(info); await show();
}
async function fingerprintOf(file: File, sheet: number): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return `${sheet}:${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
/** Records of a corrected batch: only fields whose column changed take the file's value again; corrections elsewhere stay. */
function keepCorrections(fresh: BatchRow[], old: BatchRow[], target: BatchInfo, columns: Record<string, string>): void {
  const before = target.columns; if (!before) return;
  const same = IMPORT_FIELDS.map(({ key }) => key).filter((key) => (before[key] ?? "") === (columns[key] ?? "") && (columns[key] || target.approved));
  fresh.forEach((row, i) => {
    const earlier = old[i], patch = Object.fromEntries(same.filter((key) => earlier[key] !== row[key]).map((key) => [key, earlier[key]]));
    if (Object.keys(patch).length) { reviseOrder(fresh, i, patch, false); checkRecord(fresh[i]); }
  });
}
async function confirmColumns(file: File, sheet: number, target: BatchInfo | undefined, choice: MappingChoice): Promise<void> {
  const mine = ++generation, started = performance.now(), store = await opening;
  mapping = choice.mapping; dispatchColumn = choice.dispatchColumn;
  const list = (await reader!.call<{ rows: BatchRow[] }>({ type: "build", mapping, dispatchColumn })).rows;
  if (mine !== generation) return;
  time("validate", started);
  const columns = columnsUsed();
  if (target) {
    const old = await store.rows(target); if (mine !== generation) return;
    const alike = list.filter((row, i) => old[i] && (["tracking", "name", "address"] as const).some((key) => row[key] && row[key] === old[i][key])).length;
    if (old.length !== list.length || alike < list.length * 0.9) { await restore(); return say(`${file.name} does not hold the records of “${target.name}”, so nothing was changed. Upload it on its own to make a new batch.`, true); }
    keepCorrections(list, old, target, columns.columns);
  }
  const next: BatchInfo = target ?? { id: again || crypto.randomUUID(), owner: store.owner, name: file.name, createdAt: Date.now(), updatedAt: Date.now(), total: 0, invalid: 0, saved: false, local: true };
  next.fingerprint = fingerprint; next.approved = Date.now(); next.product = undefined; Object.assign(next, columns);
  info = next; rows = list; selection = await store.selection(next, rows);
  saveMapping("batch", read!.headers, { ...mapping, dispatchDate: dispatchColumn });
  showColumns(next);
  await show(started);
  try { await store.store(next, rows); await store.keepFile(next.id, file, sheet); store.currentId = next.id; if (!target && store.user) void api("files", "POST", { name: file.name, hash: fingerprint, batch: next.id }); } catch { say("The records are shown, but this browser could not keep them. Free some disk space and import the file again.", true); return; }
  if (next.saved) await save();
  await listBatches();
  say(`${count(next.total)} record${next.total === 1 ? "" : "s"} ${target ? "updated" : "imported"} from ${file.name}.`);
}
/** Change the columns of the open batch: with the file kept on this device, or else by choosing it again. */
async function editMapping(): Promise<void> {
  const batch = info!, store = await opening, kept = await store.file(batch.id);
  if (kept) return mapColumns(kept.file, kept.sheet, await fingerprintOf(kept.file, kept.sheet), batch);
  relink = batch; say(`Choose the file “${batch.name}” came from. It is no longer kept in this browser.`); input.value = ""; input.click();
}

/** Which column each value came from, and what in the file is not used: nothing is left out silently. */
function columnsUsed(): { columns: Record<string, string>; unused: string[] } {
  const columns = Object.fromEntries([...IMPORT_FIELDS.map(({ key }) => [key, mapping[key]]), ["dispatchDate", dispatchColumn]].filter(([, column]) => column)), used = new Set(Object.values(columns));
  return { columns, unused: read!.headers.filter((h) => h && !used.has(h) && !isUnnamed(h)) };
}
const unusedNote = (unused: string[]) => (unused.length ? [el("p", { className: "ws-note", id: "unusedColumns", dir: "auto", textContent: `Not used from your file: ${unused.join(", ")}.${matchSender(unused) ? " The sender is printed from your saved sender profile." : ""}` })] : []);
const matchSender = (unused: string[]) => { const found = detectMapping(unused); return Boolean(found.senderName || found.senderAddress); };
/** The columns of the open batch, with a warning when they were never confirmed or do not fit together. */
function showColumns(batch: BatchInfo): void {
  match.hidden = false; match.classList.add("ws-quiet");
  const columns = batch.columns ?? {}, unused = batch.unused ?? [], used = SHOWN_FIELDS.filter(({ key }) => columns[key]);
  const shared = used.filter(({ key }) => !["phone", "mobile2", "whatsapp"].includes(key) && used.some((other) => other.key !== key && columns[other.key] === columns[key]));
  const odd = batch.approved ? [] : doubtfulColumns(rows).map((key) => columns[key]).filter(Boolean);
  // A copy that came from the account does not say how its columns were chosen, so there only the records themselves can show a fault.
  const misfiled = rows.filter((row) => row.sourceAddress && [row.mobile2, row.whatsapp, row.product].includes(row.sourceAddress)).length, unknown = batch.approved || (!batch.columns && batch.saved);
  const warning = shared.length ? `One column fills several fields here: ${shared.map(({ label, key }) => `${label} (${columns[key]})`).join(", ")}. Correct the columns before you print.`
    : misfiled ? `${count(misfiled)} record${misfiled === 1 ? " holds" : "s hold"} the address as a mobile number or product. Correct the columns before you print.`
    : unknown ? "" : `The columns of this batch were matched automatically and never confirmed.${odd.length ? ` Check “${odd.join("”, “")}”.` : ""} Check them before you print.`;
  const button = el("button", { className: "ws-btn", type: "button", id: "editMapping", textContent: "Edit mapping" }); button.addEventListener("click", () => void editMapping().catch((error) => say(message(error), true)));
  match.replaceChildren(...(warning ? [el("p", { className: "ws-ask", id: "columnWarning", role: "alert", dir: "auto", textContent: warning })] : []),
    ...(used.length ? [el("details", {}, el("summary", { textContent: `Columns: ${count(Object.keys(columns).length)} used${unused.length ? `, ${count(unused.length)} not used` : ""}` }), el("ul", { id: "columnList" }, ...[...used, { key: "dispatchDate", label: "Dispatch date" }].filter(({ key }) => columns[key]).map(({ key, label }) => el("li", { dir: "auto", textContent: `${label}: ${columns[key]}` }))), ...unusedNote(unused))] : []),
    button);
}

// ---------- the current batch ----------
async function show(started = performance.now()): Promise<void> {
  const batch = info!; reasons = undefined; warnings = []; panel.hidden = $("#batchDetail").hidden = false;
  $("#batchName").textContent = batch.name; $("#batchCount").textContent = `${count(rows.length)} record${rows.length === 1 ? "" : "s"}`;
  counts();
  const edit = async (index: number) => editRecord(await opening, batch, rows, index, () => { counts(); table!.render(); void preview(); });
  table = new RecordsTable($("#batchRecords"), { rows: () => rows, onEdit: edit, note: (_, i) => reasons?.[i], warning: (_, i) => warnings[i], selection, onSelect: () => void preview(false), label: "Imported records" });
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
  const labels = reasons ? printCounts(reasons, warnings) : undefined;
  note("labels", !good ? "Records need correction" : !labels ? "Checking the label fit…" : noSender ? `${noSender}` : `${count(labels.printable)} of ${count(rows.length)} can be printed · ${count(labels.warned)} with warnings · ${count(labels.blocked)} blocked`);
  const issues = $("#labelIssues"), held = (reasons ?? []).filter((why, i) => why && !rowProblem(rows[i])); issues.hidden = Boolean(noSender) || !held.length;
  if (!issues.hidden) issues.replaceChildren(el("b", { textContent: `Labels: ${count(held.length)} complete record${held.length === 1 ? "" : "s"} cannot be printed yet` }), reasonList(held), "Correct them here, or change the print settings in ", el("a", { href: "/workspace/labels/", textContent: "Labels", style: "text-decoration:underline" }), ". Tracking and Complaints can still use them.");
  const wrong = info?.product === "on" ? 0 : rows.filter((row, i) => misplacedProduct(row) && !reasons?.[i] && !rowProblem(row)).length;
  if (!noSender && reasons && wrong) { const text = el("p", { id: "wrongProducts", textContent: `${count(wrong)} label${wrong === 1 ? " prints" : "s print"} without a product: the Product cell holds an address or phone number.` }); if (issues.hidden) issues.replaceChildren(text); else issues.append(text); issues.hidden = false; }
  if (!noSender && labels?.warned) { const text = el("div", { id: "longText" }, el("b", { textContent: `Labels: ${count(labels.warned)} record${labels.warned === 1 ? " has" : "s have"} long text` }), el("p", { textContent: `${longFields(warnings)}. Everything prints, in smaller text.` })); if (issues.hidden) issues.replaceChildren(text); else issues.append(text); issues.hidden = false; }
  note("money-orders", payable.length ? `${count(ready)} value-payable` : "No VPL/VPP in this batch");
  note("tracking", `${count(tracked)} articles`); note("complaints", "Pending deliveries only");
}
let output: LabelOutput | undefined, reasons: Array<string | undefined> | undefined, warnings: Array<string | undefined> = [], noSender: string | undefined, previews = 0;
/** The first selected record as it prints. With `check` every record is then tested against the label (what Labels will really print). */
async function preview(check = true): Promise<void> {
  const run = ++previews, list = rows, batch = info!; if (check) { reasons = undefined; warnings = []; } // another file may be imported while this waits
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
  const done = noSender ? { reasons: printed.map(() => undefined), warnings: [] } : await checkLabels(engine, printed, () => mine === checks && batch === info && list === rows);
  if (!done || mine !== checks || batch !== info || list !== rows) return;
  ({ reasons, warnings } = done); counts(); table?.render(); if (reasons.some(Boolean) && started === previews) void preview(false); time("label-check", 0);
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
  const cut = shortened(rows); if (cut) note.textContent += ` ${count(cut)} record${cut === 1 ? " has" : "s have"} a value too long for the account copy; the copy in this browser stays complete.`;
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
  try { const store = await opening; await store.remove(info); if (store.user) await api(`files?batch=${encodeURIComponent(info.id)}`, "DELETE"); } catch (error) { return say((error as Error).message, true); }
  info = undefined; rows = []; panel.hidden = $("#batchDetail").hidden = true; match.hidden = true; await listBatches(); say("Batch deleted.");
});
input.disabled = false;
try {
  const store = await opening;
  await listBatches();
  if (!info && store.currentId && !generation) { const current = await store.info(store.currentId); if (current && !generation) await openBatch(current.id); }
} catch (error) { say(message(error), true); }
export {};
