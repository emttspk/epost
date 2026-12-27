/**
 * Tracking, batch part: which articles of the current batch are confirmed as dispatched. A record becomes a shipment only when the customer
 * confirms the hand-over here; importing a file or printing a label never does. The shipment list below is site/tracker.js.
 */
import { $, api, el } from "../../site/api.js";
import { ARTICLE_RULE, COD_LIMIT, IMPORT_BATCH, isCod, articleKey, daysBetween, normalizeInput, todayPK } from "../../site/ship-core.js";
import { calculateCommission } from "../tracking-rules";
import { collectsAmount, type BatchRow } from "./batch";
import { count, openBatchBar, type OpenBatch } from "./batch-bar";
import { RecordsTable } from "./records";
import { badArticle } from "./rules";

const box = $("#dispatchBox"), status = $("#dispatchStatus"), button = $<HTMLButtonElement>("#dispatchGo"), date = $<HTMLInputElement>("#dispatchDate"), sure = $<HTMLInputElement>("#dispatchSure"), useFile = $<HTMLInputElement>("#dispatchFromFile"), filters = $<HTMLFormElement>("#filters"), batchFilter = $<HTMLSelectElement>("#filterBatch");
let open: OpenBatch, state = new Map<string, [string, string]>(), table: RecordsTable | undefined, again: Record<string, unknown>[] = [];
/** Selected in the shared batch selection and not yet dispatched. */
const picked = (): number[] => open.rows.flatMap((row, i) => (open.selection.has(row) && !problem(row) ? [i] : []));
const say = (text: string, bad = false) => { status.textContent = text; status.className = `form-status ${bad ? "err" : "ok"}`; };
const bookedOn = (row: BatchRow) => (useFile.checked && row.dispatchDate ? row.dispatchDate : date.value);
/** The shipment that a confirmation creates: only what Tracking needs. Amounts are followed for articles paid on delivery only. */
const shipment = (row: BatchRow) => { const amount = collectsAmount(row) ? calculateCommission(row.cod) : undefined; return { article: row.tracking, booked: bookedOn(row), recipient: row.name, destination: row.city, service: "", amount: amount?.ok ? String(amount.declaredAmount) : "", payment: "", status: "", notes: "" }; };
const problem = (row: BatchRow) => {
  const known = state.get(articleKey(row.tracking)); if (known) return `Dispatched ${known[0]}`;
  if (!row.tracking) return "Article number is missing.";
  if (badArticle(row)) return ARTICLE_RULE;
  // An amount that is missing or cannot be recorded stops the dispatch: a COD, VPL or VPP shipment is never saved without the amount to follow.
  const amount = collectsAmount(row) ? calculateCommission(row.cod) : undefined;
  if (amount && !amount.ok) return amount.error === "AMOUNT_MISSING" || amount.error === "AMOUNT_ZERO" ? "Enter the amount to collect." : amount.error === "AMOUNT_TOO_HIGH" ? (isCod({ article: row.tracking, service: "" }) ? COD_LIMIT : "The amount is above Rs. 100,000.") : "The amount is not a whole-rupee value.";
  const checked = normalizeInput({ ...shipment(row), booked: bookedOn(row) || todayPK() }); return checked.ok ? undefined : checked.errors.join(" ");
};
function render(): void {
  const waiting = open.rows.filter((row) => row.tracking && !state.has(articleKey(row.tracking))).length, confirmed = open.rows.length - waiting;
  $("#dispatchCount").textContent = `${count(confirmed)} dispatched · ${count(waiting)} not dispatched yet`;
  $("#dispatchForm").hidden = waiting === 0;
  const n = picked().length;
  button.textContent = `Confirm dispatch of ${count(n)} article${n === 1 ? "" : "s"}`; button.disabled = !n || !sure.checked;
  table?.render();
}
async function loadState(): Promise<void> {
  const r = await api(`batches/${open.info.id}/state`); state = new Map(((r.ok ? r.data.rows : []) as [string, string, string][]).map(([key, booked, s]) => [key, [booked, s]]));
}
async function use(next: OpenBatch): Promise<void> {
  open = next; box.hidden = false; again = []; $("#dispatchAgain").hidden = true; await loadState();
  const dated = next.rows.filter((row) => row.dispatchDate).length;
  useFile.checked = dated > 0; useFile.parentElement!.hidden = !dated; $("#dispatchFileNote").textContent = `Use the dispatch date in my file (${count(dated)} record${dated === 1 ? "" : "s"})`;
  table = new RecordsTable($("#dispatchRecords"), { rows: () => open.rows, problem, selection: next.selection, onSelect: render, label: "Articles in this batch" });
  const keep = batchFilter.value !== "" || !batchFilter.dataset.ready; batchFilter.dataset.ready = "1";
  batchFilter.replaceChildren(el("option", { value: "", textContent: "All shipments" }), el("option", { value: next.info.id, textContent: `This batch: ${next.info.name}` }));
  if (keep && state.size) batchFilter.value = next.info.id;
  filters.dispatchEvent(new Event("input")); render();
}
async function send(list: Record<string, unknown>[], onReforward: "skip" | "add"): Promise<{ added: number; linked: number; other: string[]; invalid: number }> {
  const out = { added: 0, linked: 0, other: [] as string[], invalid: 0 };
  for (let i = 0; i < list.length; i += IMPORT_BATCH) {
    const r = await api("shipments/import", "POST", { rows: list.slice(i, i + IMPORT_BATCH), onDuplicate: "skip", onReforward, dryRun: false, batch: open.info.id });
    if (!r.ok) throw new Error(`${r.data.error ?? "Could not record the dispatch."} ${count(out.added)} recorded so far; you can safely confirm again.`);
    out.added += r.data.result.added; out.linked += r.data.result.duplicates; out.invalid += r.data.result.invalid; if (onReforward === "skip") out.other.push(...r.data.result.reforwardArticles);
    say(`Recording… ${count(Math.min(i + IMPORT_BATCH, list.length))} of ${count(list.length)}`);
  }
  return out;
}
async function finish(work: () => Promise<string>): Promise<void> {
  button.disabled = true;
  try { const text = await work(); sure.checked = false; await loadState(); batchFilter.value = open.info.id; filters.dispatchEvent(new Event("input")); render(); say(text); } catch (error) { await loadState(); render(); say(error instanceof Error ? error.message : "Could not record the dispatch.", true); }
}
$("#dispatchForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const list = picked().map((i) => shipment(open.rows[i]));
  if (list.some((s) => !s.booked || daysBetween(todayPK(), s.booked) > 0)) return say("Enter the dispatch date. It cannot be in the future.", true);
  void finish(async () => {
    const r = await send(list, "skip"), other = new Set(r.other.map(articleKey)); again = list.filter((s) => other.has(articleKey(s.article)));
    $("#dispatchAgain").hidden = !again.length; $("#dispatchAgainNote").textContent = `${count(again.length)} article${again.length === 1 ? " is" : "s are"} already recorded with another dispatch date.`;
    return `${count(r.added)} recorded as dispatched${r.linked ? `, ${count(r.linked)} already recorded` : ""}${r.invalid ? `, ${count(r.invalid)} rejected` : ""}.`;
  });
});
$("#dispatchAgainGo").addEventListener("click", () => void finish(async () => { const r = await send(again, "add"); again = []; $("#dispatchAgain").hidden = true; return `${count(r.added)} recorded as re-forwarded dispatches.`; }));
date.max = date.value = todayPK(); for (const node of [date, useFile, sure]) node.addEventListener("change", render);
const first = await openBatchBar($("#batchBar"), (next) => void use(next));
if (first) await use(first);
performance.measure("epost:module-ready", { start: 0, end: performance.now() });
export {};
