/** Labels module: the current batch, a sender, a label size, the sheet as it prints, and print / PDF. Output comes only from ../label-output. */
import { $, el } from "../../site/api.js";
import { logActivity, startSync } from "../../site/sync.js";
import { getPaperPreset, LABELS_PER_PAGE, pagesForCount, type PaperPresetId } from "../engine";
import { createLabelOutput, type LabelItem } from "../label-output";
import { DEFAULT_CAPTIONS } from "../sender";
import { rowProblem, type BatchRow } from "./batch";
import { count, openBatchBar, type OpenBatch } from "./batch-bar";
import { allowedLayouts, asPrinted, checkLabels, loadPrefs, longFields, markSender, paperOf, printCounts, reasonList, savePrefs, senderGap } from "./label-check";
import { misplacedProduct } from "./match";
import { contactOf } from "./rules";
import { RecordsTable, editRecord } from "./records";
import { SenderPicker, remember, remembered } from "./sender";
import { drawSheet, sheetScale } from "./sheet-preview";
import { claimUsage } from "./usage";

const PART = 5000; // labels per print job or PDF file
const user = await startSync(["profiles", "templates", "lastMapping", "labelPrefs"]).catch(() => null);
const work = $("#labelsWork"), status = $("#labelsStatus"), size = $<HTMLSelectElement>("#paperPreset"), start = $<HTMLSelectElement>("#startPosition"), safe = $<HTMLInputElement>("#safeArea"), accent = $<HTMLInputElement>("#colorAccent"), product = $<HTMLInputElement>("#showProduct"), scope = $<HTMLSelectElement>("#printScope"), part = $<HTMLSelectElement>("#printPart"), leftOut = $("#leftOut"), warned = $("#warned"), productNote = $("#productNote");
const captionInputs = [...document.querySelectorAll<HTMLInputElement>("[data-caption]")], printBtn = $<HTMLButtonElement>("#printLabels"), pdfBtn = $<HTMLButtonElement>("#labelsPdf"), sheetBox = $("#sheet");
// Label sizes this customer may use: A4 for everybody, others only with the administrator's permission (the account copy is checked by the server too).
const allowed = allowedLayouts(user), prefs = loadPrefs(allowed);
if (allowed.includes("CUSTOM")) { size.append(el("option", { value: "CUSTOM", textContent: "190.5 × 254 mm · 63 × 42 mm · 18 per sheet" })); $('[data-calibration="CUSTOM"]').hidden = false; }
size.parentElement!.hidden = size.options.length < 2; // nothing to choose
size.value = prefs.layout; safe.checked = prefs.safe; accent.checked = prefs.accent; product.checked = prefs.product;
let open: OpenBatch | undefined, rows: BatchRow[] = [], picker: SenderPicker, table: RecordsTable, zoom = 1, page = 0, busy = false;
let reasons: Array<string | undefined> | undefined, warnings: Array<string | undefined> = [], checkRun = 0; // undefined while the layout check runs
const captions = { ...DEFAULT_CAPTIONS, ...remembered().captions };
const say = (text: string, bad = false) => { status.textContent = text; status.className = `form-status ${bad ? "err" : "ok"}`; };
const paper = () => paperOf(prefs);
const output = createLabelOutput({
  get rows() { return rows; }, captions, get zoom() { return zoom; }, get colorAccent() { return prefs.accent; }, paper,
  onPrintRequested() { say("Print window opened. Use Actual size / 100% and turn off browser headers and footers."); $("#printedAsk").hidden = false; },
  onPrintBlocked(message) { say(message, true); },
});

// ---------- layout check, then exactly the selected printable records ----------
const problem = (row: BatchRow, index: number) => (reasons ? reasons[index] : rowProblem(row));
async function check(): Promise<void> {
  const run = ++checkRun; reasons = undefined; warnings = []; summary();
  const done = await checkLabels(output, rows, () => run === checkRun, (n) => { $("#checkNote").textContent = n < rows.length ? `Checking the layout… ${count(n)} of ${count(rows.length)}` : ""; });
  if (done && run === checkRun) { ({ reasons, warnings } = done); $("#checkNote").textContent = ""; summary(); table.render(); }
}
const wanted = (): number[] => rows.flatMap((_, i) => (scope.value === "all" || open!.selection.has(open!.rows[i]) ? [i] : []));
const items = (list: number[]): LabelItem[] => list.map((index) => ({ row: rows[index], index }));
let ready: number[] = [], draft: number[] | undefined;
function summary(): void {
  const asked = wanted(); ready = asked.filter((i) => !problem(rows[i], i)); const position = Number(start.value), parts = Math.max(1, Math.ceil(ready.length / PART));
  part.parentElement!.hidden = parts < 2;
  if (part.options.length !== parts) part.replaceChildren(...Array.from({ length: parts }, (_, i) => el("option", { value: String(i), textContent: `Part ${i + 1} of ${parts}` })));
  const now = inPart(), blocked = asked.filter((i) => problem(rows[i], i)), sheets = pagesForCount(now.length, position);
  printBtn.textContent = `Print ${count(now.length)} label${now.length === 1 ? "" : "s"}`; printBtn.disabled = pdfBtn.disabled = busy || !reasons || !now.length;
  // Without a sender nothing can be printed yet; the sheet still shows the selected records.
  const waiting = asked.filter((i) => senderGap(rows[i]) && !rowProblem(rows[i]));
  draft = !now.length || !reasons ? (waiting.length ? waiting : undefined) : undefined;
  $("#labelsCount").textContent = draft ? `${senderGap(rows[waiting[0]]) === "Choose a sender" ? "Choose or add a sender" : "Add the sender's telephone"} to print ${count(waiting.length)} label${waiting.length === 1 ? "" : "s"}.` : !asked.length ? "No records selected. Tick the records to print in the list below." : `${count(now.length)} label${now.length === 1 ? "" : "s"} · ${count(sheets)} sheet${sheets === 1 ? "" : "s"}${position > 1 ? ` · first sheet starts at label ${position}` : ""}`;
  leftOut.hidden = Boolean(draft) || !reasons || !blocked.length;
  if (!leftOut.hidden) {
    const show = el("button", { type: "button", className: "small-btn", textContent: "Show them", onclick: () => { table.show("problems"); $("#labelRecords").scrollIntoView({ block: "start" }); } });
    leftOut.replaceChildren(el("b", { textContent: `${count(blocked.length)} of ${count(asked.length)} ${scope.value === "all" ? "records" : "selected records"} will not print` }), reasonList(blocked.map((i) => reasons![i])), ...(blocked.some((i) => reasons![i]?.startsWith("Sender ")) ? [el("button", { type: "button", className: "small-btn", id: "fixSender", textContent: "Edit sender", onclick: () => picker.open() })] : []), show);
  }
  longText(asked);
  productLine();
  drawPage();
}
/** Counts for the records asked for, and the warnings of those that print. Warnings never change what Print and PDF take. */
function longText(asked: number[]): void {
  const counts = printCounts(asked.map((i) => reasons?.[i]), asked.map((i) => warnings[i])), known = Boolean(reasons) && !draft && asked.length > 0;
  $("#labelsSummary").textContent = known ? `Printable: ${count(counts.printable)} · with warnings: ${count(counts.warned)} · blocked: ${count(counts.blocked)}` : "";
  warned.hidden = !known || !counts.warned; if (warned.hidden) return;
  const button = (id: string, textContent: string, onclick: () => void) => el("button", { type: "button", className: "small-btn", id, textContent, onclick });
  warned.replaceChildren(el("b", { textContent: `${count(counts.warned)} label${counts.warned === 1 ? " has" : "s have"} long text` }), el("p", { textContent: `${longFields(asked.map((i) => warnings[i]))}. Everything prints, in smaller text. Check in the preview that it can be read, or edit it.` }),
    ...(asked.some((i) => warnings[i]?.includes("sender ")) ? [button("shortenSender", "Edit sender", () => picker.open())] : []),
    button("showWarned", "Show them", () => { table.show("warnings"); $("#labelRecords").scrollIntoView({ block: "start" }); }));
}
/** The product choice belongs to this batch; the records keep their product. */
function setProduct(choice: "on" | undefined): void { open!.info.product = choice; void open!.store.keep(open!.info).catch(() => {}); refresh(); }
/** Says so whenever a product line is left off, with the way back. */
function productLine(): void {
  const off = !prefs.product, bare = off ? [] : ready.filter((i) => !rows[i].product && open!.rows[i].product), wrong = bare.filter((i) => misplacedProduct(open!.rows[i])).length, n = bare.length;
  product.checked = !off; productNote.hidden = !off && !n; if (productNote.hidden) return;
  productNote.replaceChildren(off ? "The product line is left off." : `${count(n)} label${n === 1 ? "" : "s"} without the product line${wrong ? `: ${wrong === n ? "the" : `${count(wrong)} because the`} Product cell holds an address or phone number` : ""}.`, el("button", { type: "button", className: "small-btn", id: "withProduct", textContent: off ? "Turn on" : "Print it anyway", onclick: () => { prefs.product = true; savePrefs(prefs); setProduct(off ? undefined : "on"); } }));
}
const inPart = () => { const n = Number(part.value) || 0; return ready.slice(n * PART, (n + 1) * PART); };
function drawPage(): void {
  const list = draft ?? inPart(), position = Number(start.value), pages = Math.max(1, pagesForCount(list.length, position)), preset = paper();
  page = Math.min(Math.max(0, page), pages - 1);
  const slots = Array.from({ length: LABELS_PER_PAGE }, (_, slot) => { const i = page * LABELS_PER_PAGE + slot - (position - 1), index = list[i]; return i >= 0 && index !== undefined ? { row: draft ? markSender(rows[index]) : rows[index], index } : undefined; });
  zoom = sheetScale(preset, sheetBox.clientWidth - 24);
  drawSheet(sheetBox, output, preset, slots, zoom, page === 0 ? position - 1 : 0);
  $("#sheetInfo").textContent = `Sheet ${count(page + 1)} of ${count(pages)}`; $<HTMLButtonElement>("#sheetPrev").disabled = page === 0; $<HTMLButtonElement>("#sheetNext").disabled = page >= pages - 1;
  $("#sheetPrev").hidden = $("#sheetNext").hidden = pages < 2;
}
/** New sender, size, captions or corrected data: apply, check again and redraw. The customer's selection is never changed here. */
function refresh(): void { rows = asPrinted(picker.apply(open!.rows, true), prefs, open!.info.product); page = 0; void check(); table.render(); }
function use(next: OpenBatch): void {
  open = next; work.hidden = false; start.value = "1"; scope.value = "selected"; $("#printedAsk").hidden = true;
  picker = new SenderPicker($("#senderBox"), refresh);
  rows = asPrinted(picker.apply(open.rows, true), prefs, open.info.product);
  table = new RecordsTable($("#labelRecords"), { rows: () => rows, problem, warning: (_, i) => warnings[i], selection: open.selection, onSelect: () => { scope.value = "selected"; page = 0; summary(); }, label: "Records in this batch",
    onEdit: (index) => editRecord(open!.store, open!.info, open!.rows, index, refresh, problem(rows[index], index)) });
  say(""); refresh();
}

// ---------- output ----------
const usageOf = (list: readonly LabelItem[]) => list.map(({ row }) => JSON.stringify([row.tracking, row.name, row.address, contactOf(row), row.cod]));
printBtn.addEventListener("click", async () => {
  const list = items(inPart());
  if (!reasons || !list.length) return say("Select at least one printable record.", true);
  if (!(await claimUsage("labels", usageOf(list)))) return;
  if (!output.openPrintPopup(list, Number(start.value))) say("Allow pop-ups for this site to print.", true);
});
pdfBtn.addEventListener("click", async () => {
  const list = items(inPart()); if (!reasons || !list.length) return;
  busy = true; printBtn.disabled = pdfBtn.disabled = true;
  try {
    if (!(await claimUsage("labels", usageOf(list)))) return;
    let last = 0;
    const blob = await output.makePdf(list, Number(start.value), async (done, pages) => { if (performance.now() - last < 60) return; say(`Preparing PDF… sheet ${count(done + 1)} of ${count(pages)}`); await new Promise((resolve) => setTimeout(resolve)); last = performance.now(); });
    const url = URL.createObjectURL(blob), link = el("a", { href: url, download: `epost-labels-${open!.info.id.slice(0, 8)}${part.options.length > 1 ? `-part-${Number(part.value) + 1}` : ""}.pdf` });
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
    say(`PDF created: ${count(list.length)} label${list.length === 1 ? "" : "s"}.`); void logActivity("labels_pdf", list.length);
  } catch (error) { say(error instanceof Error && !/^[A-Z_]+$/u.test(error.message) ? error.message : "The PDF could not be created. Your batch is unchanged.", true); } finally { busy = false; summary(); }
});
$("#printedYes").addEventListener("click", () => { void logActivity("labels_printed", inPart().length); $("#printedAsk").hidden = true; say("Recorded as printed. Printing does not record a dispatch; confirm it in Tracking after you hand the articles over."); });
$("#printedNo").addEventListener("click", () => { $("#printedAsk").hidden = true; say(""); });

// ---------- controls ----------
start.replaceChildren(...Array.from({ length: LABELS_PER_PAGE }, (_, i) => el("option", { value: String(i + 1), textContent: i ? `Label ${i + 1}` : "Label 1 (new sheet)" })));
const paperNote = () => { const note = $("#paperNote"), preset = getPaperPreset(prefs.layout); safe.parentElement!.hidden = !preset.safeFrame; note.textContent = preset.marginWarning ?? ""; note.hidden = !preset.marginWarning; };
size.addEventListener("change", () => { prefs.layout = size.value as PaperPresetId; savePrefs(prefs); paperNote(); refresh(); }); paperNote();
safe.addEventListener("change", () => { prefs.safe = safe.checked; savePrefs(prefs); refresh(); }); accent.addEventListener("change", () => { prefs.accent = accent.checked; savePrefs(prefs); drawPage(); });
product.addEventListener("change", () => { prefs.product = product.checked; savePrefs(prefs); setProduct(undefined); });
start.addEventListener("change", () => { page = 0; summary(); }); scope.addEventListener("change", () => { page = 0; summary(); }); part.addEventListener("change", () => { page = 0; summary(); });
$("#sheetPrev").addEventListener("click", () => { page -= 1; drawPage(); }); $("#sheetNext").addEventListener("click", () => { page += 1; drawPage(); });
for (const box of captionInputs) { const key = box.dataset.caption as keyof typeof captions; box.value = captions[key]; box.addEventListener("change", () => { captions[key] = box.value; remember({ captions }); refresh(); }); }
let resize = 0; window.addEventListener("resize", () => { clearTimeout(resize); resize = window.setTimeout(() => open && drawPage(), 150); });
const first = await openBatchBar($("#batchBar"), use);
if (first) use(first);
performance.measure("epost:module-ready", { start: 0, end: performance.now() });
export {};
