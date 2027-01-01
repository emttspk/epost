/** Money Orders module (EPOST-MO-003): the VPL, VPP and COD records of the shared batch on their approved forms, and a separate entry for
 *  independent money transfers. Previews and printing open with the activation switch. */
import { $ } from "../../site/api.js";
import { startSync } from "../../site/sync.js";
import { planForms } from "../mo-forms/split";
import { calculateCommission, labelPrefix, moneyOrderCommission } from "../tracking-rules";
import { collectsAmount, rowProblem, type BatchRow } from "./batch";
import { count, openBatchBar, type OpenBatch } from "./batch-bar";
import { RecordsTable, editRecord } from "./records";
import { SenderPicker } from "./sender";

// Released in the registered workspace (owner, EPOST-MO-004). VITE_ENABLE_MONEY_ORDERS=false closes it again.
const GATE_OPEN = import.meta.env.VITE_ENABLE_MONEY_ORDERS !== "false";
await startSync(["profiles", "templates", "lastMapping"]).catch(() => null);
const work = $("#moWork"); let rows: BatchRow[] = [], picker: SenderPicker, table: RecordsTable, open: OpenBatch;
let show: ((rows: readonly BatchRow[], selected: readonly number[], seller: SenderPicker["profile"], left: readonly string[]) => void) | undefined;
const problem = (row: BatchRow) => rowProblem(row) ?? (!row.senderName ? "Sender name is missing: choose a sender." : !row.senderAddress ? "Sender address is missing: choose a sender." : undefined);
const gross = (row: BatchRow) => { const result = calculateCommission(row.cod); return result.ok ? result.declaredAmount : 0; };
const amount = (row: BatchRow) => (gross(row) ? `Rs. ${count(gross(row))}` : row.cod || "—");
function refresh(): void {
  rows = picker.apply(open.rows);
  const payable = rows.flatMap((row, i) => (collectsAmount(row) ? [i] : [])), ready = payable.filter((i) => open.selection.has(open.rows[i]) && !problem(rows[i]));
  const net = ready.reduce((sum, i) => sum + gross(rows[i]) - moneyOrderCommission(rows[i].tracking, rows[i].cod), 0);
  const forms = ready.reduce((sum, i) => sum + planForms(labelPrefix(rows[i].tracking) === "COD" ? "cod" : "vp", gross(rows[i])).portions.length, 0);
  $("#moEligible").textContent = count(ready.length); $("#moAmount").textContent = `Rs. ${count(net)}`; $("#moCount").textContent = count(forms); $("#moFix").textContent = count(payable.filter((i) => problem(rows[i])).length);
  $("#moNone").hidden = payable.length > 0; $("#moRecords").hidden = payable.length === 0;
  table.render(); show?.(rows, ready, picker.profile, payable.filter((i) => open.selection.has(open.rows[i]) && problem(rows[i])).map((i) => `${rows[i].tracking}: ${problem(rows[i])}`));
}
const correct = (i: number) => editRecord(open.store, open.info, open.rows, i, refresh, problem(rows[i]));
async function use(next: OpenBatch): Promise<void> {
  open = next; work.hidden = false;
  picker = new SenderPicker($("#senderBox"), refresh); rows = picker.apply(next.rows);
  table = new RecordsTable($("#moRecords"), { rows: () => rows, include: collectsAmount, problem, amount, selection: next.selection, onSelect: refresh, label: "Records that collect an amount", onEdit: correct });
  if (GATE_OPEN && !show) { const { mountMoOutput } = await import("./mo-output"); $("#moOutput").hidden = false; show = mountMoOutput($("#moOutput"), correct); }
  refresh();
}
if (GATE_OPEN) { document.querySelector("#moGated")?.setAttribute("hidden", ""); void import("./mo-output").then(({ mountMoTransfer }) => mountMoTransfer($("#mobBody"))).then(() => { $("#moTransfer").hidden = false; }); }
const first = await openBatchBar($("#batchBar"), (next) => void use(next));
if (first) await use(first);
performance.measure("epost:module-ready", { start: 0, end: performance.now() });
export {};
