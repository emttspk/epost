/** Labels module: the current batch, a sender, a label size, the sheet as it prints, and print / PDF. Output comes only from ../label-output. */
import { $, el } from "../../site/api.js";
import { logActivity, startSync } from "../../site/sync.js";
import { getPaperPreset, LABELS_PER_PAGE, pagesForCount, type PaperPresetId } from "../engine";
import { createLabelOutput, type LabelItem } from "../label-output";
import { DEFAULT_CAPTIONS } from "../sender";
import { rowProblem, type BatchRow } from "./batch";
import { count, openBatchBar, type OpenBatch } from "./batch-bar";
import { RecordsTable, editRecord } from "./records";
import { SenderPicker, remember, remembered } from "./sender";
import { drawSheet, sheetScale } from "./sheet-preview";

const PART = 5000; // labels per print job or PDF file
await startSync(["profiles", "templates", "lastMapping"]).catch(() => null);
const work = $("#labelsWork"), status = $("#labelsStatus"), size = $<HTMLSelectElement>("#paperPreset"), start = $<HTMLSelectElement>("#startPosition"), safe = $<HTMLInputElement>("#safeArea"), accent = $<HTMLInputElement>("#colorAccent"), scope = $<HTMLSelectElement>("#printScope"), part = $<HTMLSelectElement>("#printPart");
const captionInputs = [...document.querySelectorAll<HTMLInputElement>("[data-caption]")], printBtn = $<HTMLButtonElement>("#printLabels"), pdfBtn = $<HTMLButtonElement>("#labelsPdf"), sheetBox = $("#sheet");
let open: OpenBatch | undefined, rows: BatchRow[] = [], picker: SenderPicker, table: RecordsTable, zoom = 1, page = 0, busy = false;
let blockers: Array<string | undefined> = [], checked = 0, checkRun = 0;
const selected = new Set<number>(), captions = { ...DEFAULT_CAPTIONS, ...remembered().captions };
const say = (text: string, bad = false) => { status.textContent = text; status.className = `form-status ${bad ? "err" : "ok"}`; };
const paper = () => { const preset = getPaperPreset(size.value as PaperPresetId); return preset.safeFrame && !safe.checked ? { ...preset, safeFrame: false } : preset; };
const output = createLabelOutput({
  get rows() { return rows; }, captions, get zoom() { return zoom; }, get colorAccent() { return accent.checked; }, paper,
  onPrintRequested() { say("Print window opened. Use Actual size / 100% and turn off browser headers and footers."); $("#printedAsk").hidden = false; },
  onPrintBlocked(message) { say(message, true); },
});

// ---------- layout check: first the visible sheet, then the rest in small slices so the page never freezes ----------
const missingSender = (row: BatchRow) => !row.senderName || !row.senderAddress;
const problem = (_: BatchRow, index: number) => { const why = index < checked ? blockers[index] : rowProblem(rows[index]); return why?.startsWith("Sender ") && missingSender(rows[index]) ? "Choose a sender" : why; };
async function check(): Promise<void> {
  const run = ++checkRun; blockers = new Array(rows.length); checked = 0;
  while (checked < rows.length && run === checkRun) {
    const until = performance.now() + 24;
    while (checked < rows.length && performance.now() < until) { blockers[checked] = output.printBlocker(rows[checked]); if (blockers[checked] && !missingSender(rows[checked])) selected.delete(checked); checked += 1; }
    $("#checkNote").textContent = checked < rows.length ? `Checking the layout… ${count(checked)} of ${count(rows.length)}` : "";
    await new Promise((resolve) => setTimeout(resolve));
  }
  if (run === checkRun) { summary(); table.render(); }
}
const chosen = (): number[] => scope.value === "selected" ? [...selected].filter((i) => !problem(rows[i], i)).sort((a, b) => a - b) : rows.flatMap((row, i) => (problem(row, i) ? [] : [i]));
const items = (list: number[]): LabelItem[] => list.map((index) => ({ row: rows[index], index }));
let ready: number[] = [], draft: number[] | undefined;
function summary(): void {
  ready = chosen(); const position = Number(start.value), parts = Math.max(1, Math.ceil(ready.length / PART));
  part.parentElement!.hidden = parts < 2;
  if (part.options.length !== parts) part.replaceChildren(...Array.from({ length: parts }, (_, i) => el("option", { value: String(i), textContent: `Part ${i + 1} of ${parts}` })));
  const now = inPart(), blocked = rows.reduce((n, row, i) => n + (problem(row, i) ? 1 : 0), 0);
  printBtn.textContent = `Print ${count(now.length)} label${now.length === 1 ? "" : "s"}`; printBtn.disabled = pdfBtn.disabled = busy || !now.length;
  // Without a sender nothing can be printed yet; the sheet still shows the imported records.
  const waiting = now.length ? 0 : rows.reduce((n, row) => n + (missingSender(row) && !rowProblem(row) ? 1 : 0), 0);
  draft = waiting ? rows.flatMap((row, i) => (rowProblem(row) ? [] : [i])) : undefined;
  $("#labelsCount").textContent = waiting ? `Choose or add a sender to print ${count(waiting)} label${waiting === 1 ? "" : "s"}.` : `${count(now.length)} label${now.length === 1 ? "" : "s"} · ${count(pagesForCount(now.length, position))} sheet${pagesForCount(now.length, position) === 1 ? "" : "s"}${blocked ? ` · ${count(blocked)} left out until corrected` : ""}`;
  drawPage();
}
const inPart = () => { const n = Number(part.value) || 0; return ready.slice(n * PART, (n + 1) * PART); };
function drawPage(): void {
  const list = draft ?? inPart(), position = Number(start.value), pages = Math.max(1, pagesForCount(list.length, position)), preset = paper();
  page = Math.min(Math.max(0, page), pages - 1);
  const slots = Array.from({ length: LABELS_PER_PAGE }, (_, slot) => { const i = page * LABELS_PER_PAGE + slot - (position - 1), index = list[i]; return i >= 0 && index !== undefined ? { row: rows[index], index } : undefined; });
  zoom = sheetScale(preset, sheetBox.clientWidth - 24);
  drawSheet(sheetBox, output, preset, slots, zoom);
  $("#sheetInfo").textContent = `Sheet ${count(page + 1)} of ${count(pages)}`; $<HTMLButtonElement>("#sheetPrev").disabled = page === 0; $<HTMLButtonElement>("#sheetNext").disabled = page >= pages - 1;
}
function refresh(): void { page = 0; summary(); table.render(); void check(); }
function use(next: OpenBatch): void {
  open = next; work.hidden = false; selected.clear();
  picker = new SenderPicker($("#senderBox"), open.info, open.rows, () => { rows = picker.apply(open!.rows); refresh(); });
  rows = picker.apply(open.rows);
  rows.forEach((row, i) => { if (!rowProblem(row)) selected.add(i); });
  table = new RecordsTable($("#labelRecords"), { rows: () => rows, problem, selection: selected, onSelect: () => { scope.value = "selected"; summary(); }, label: "Records in this batch",
    onEdit: (index) => editRecord(open!.store, open!.info, open!.rows, index, () => { rows = picker.apply(open!.rows); refresh(); }, blockers[index]) });
  say(""); refresh();
}

// ---------- output ----------
async function finishCheck(): Promise<void> { while (checked < rows.length) await new Promise((resolve) => setTimeout(resolve, 50)); }
printBtn.addEventListener("click", () => {
  const list = items(inPart()).filter(({ row }) => !output.printBlocker(row));
  if (!list.length) return say("Select at least one valid record.", true);
  if (!output.openPrintPopup(list, Number(start.value))) say("Allow pop-ups for this site to print.", true);
});
pdfBtn.addEventListener("click", async () => {
  busy = true; printBtn.disabled = pdfBtn.disabled = true;
  try {
    await finishCheck(); summary(); printBtn.disabled = pdfBtn.disabled = true;
    const list = items(inPart()); let last = 0;
    const blob = await output.makePdf(list, Number(start.value), async (done, pages) => { if (performance.now() - last < 60) return; say(`Preparing PDF… sheet ${count(done + 1)} of ${count(pages)}`); await new Promise((resolve) => setTimeout(resolve)); last = performance.now(); });
    const url = URL.createObjectURL(blob), link = el("a", { href: url, download: `epost-labels-${open!.info.id.slice(0, 8)}${part.options.length > 1 ? `-part-${Number(part.value) + 1}` : ""}.pdf` });
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
    say(`PDF created: ${count(list.length)} label${list.length === 1 ? "" : "s"}.`); void logActivity("labels_pdf", list.length);
  } catch (error) { say(error instanceof Error && !/^[A-Z_]+$/u.test(error.message) ? error.message : "The PDF could not be created. Your batch is unchanged.", true); } finally { busy = false; summary(); }
});
$("#printedYes").addEventListener("click", () => { void logActivity("labels_printed", inPart().length); $("#printedAsk").hidden = true; say("Recorded as printed. Printing does not record a dispatch; confirm it in Tracking after you hand the articles over."); });
$("#printedNo").addEventListener("click", () => { $("#printedAsk").hidden = true; say(""); });

// ---------- controls ----------
start.replaceChildren(...Array.from({ length: LABELS_PER_PAGE }, (_, i) => el("option", { value: String(i + 1), textContent: `Label ${i + 1}` })));
size.addEventListener("change", () => { const note = $("#paperNote"), preset = getPaperPreset(size.value as PaperPresetId); safe.parentElement!.hidden = !preset.safeFrame; note.textContent = preset.marginWarning ?? ""; note.hidden = !preset.marginWarning; refresh(); });
safe.addEventListener("change", refresh); accent.addEventListener("change", drawPage);
start.addEventListener("change", () => { page = 0; summary(); }); scope.addEventListener("change", () => { page = 0; summary(); }); part.addEventListener("change", () => { page = 0; summary(); });
$("#sheetPrev").addEventListener("click", () => { page -= 1; drawPage(); }); $("#sheetNext").addEventListener("click", () => { page += 1; drawPage(); });
for (const box of captionInputs) { const key = box.dataset.caption as keyof typeof captions; box.value = captions[key]; box.addEventListener("change", () => { captions[key] = box.value; remember({ captions }); refresh(); }); }
let resize = 0; window.addEventListener("resize", () => { clearTimeout(resize); resize = window.setTimeout(() => open && drawPage(), 150); });
const first = await openBatchBar($("#batchBar"), use);
if (first) use(first);
performance.measure("epost:module-ready", { start: 0, end: performance.now() });
export {};
