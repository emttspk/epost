/** Money Orders module: the value-payable (VPL/VPP) records of the current batch, checked for amount and required values. Preview and printing open with the activation gate. */
import { $ } from "../../site/api.js";
import { startSync } from "../../site/sync.js";
import { projectMoRecords, type MoCandidate } from "../mo/adapter";
import { calculateCommission } from "../tracking-rules";
import { isValuePayable, rowProblem, type BatchRow } from "./batch";
import { count, openBatchBar, type OpenBatch } from "./batch-bar";
import { RecordsTable, editRecord } from "./records";
import { SenderPicker } from "./sender";

const GATE_OPEN = import.meta.env.DEV || import.meta.env.VITE_ENABLE_MONEY_ORDERS === "true";
await startSync(["profiles", "templates", "lastMapping"]).catch(() => null);
const work = $("#moWork"); let rows: BatchRow[] = [], picker: SenderPicker, table: RecordsTable, open: OpenBatch, show: ((list: readonly MoCandidate[]) => void) | undefined;
const problem = (row: BatchRow) => rowProblem(row) ?? (!row.senderName ? "Sender name is missing: choose a sender." : !row.senderAddress ? "Sender address is missing: choose a sender." : undefined);
const amount = (row: BatchRow) => { const result = calculateCommission(row.cod); return result.ok ? `Rs. ${count(result.declaredAmount)}` : row.cod || "—"; };
function refresh(): void {
  rows = picker.apply(open.rows);
  const payable = rows.flatMap((row, i) => (isValuePayable(row) ? [i] : [])), ready = new Set(payable.filter((i) => open.selection.has(open.rows[i]) && !problem(rows[i])));
  // The projection of the printing protocol decides eligibility; the checks above only explain what is missing.
  const { candidates } = projectMoRecords(rows, { selectedSourceIndexes: ready, requiredFields: [] }), total = candidates.reduce((sum, c) => sum + c.declaredPrincipalRupees, 0);
  $("#moEligible").textContent = count(candidates.length); $("#moAmount").textContent = `Rs. ${count(total)}`; $("#moFix").textContent = count(payable.filter((i) => problem(rows[i])).length); $("#moOther").textContent = count(rows.length - payable.length);
  $("#moNone").hidden = payable.length > 0; $("#moRecords").hidden = payable.length === 0;
  table.render(); show?.(candidates);
}
async function use(next: OpenBatch): Promise<void> {
  open = next; work.hidden = false;
  picker = new SenderPicker($("#senderBox"), next.info, next.rows, refresh); rows = picker.apply(next.rows);
  table = new RecordsTable($("#moRecords"), { rows: () => rows, include: isValuePayable, problem, amount, selection: next.selection, onSelect: refresh, label: "Value-payable records", onEdit: (i) => editRecord(next.store, next.info, next.rows, i, refresh, problem(rows[i])) });
  if (GATE_OPEN && !show) { const { mountMoOutput } = await import("./mo-output"); $("#moGated").hidden = true; $("#moOutput").hidden = false; show = mountMoOutput($("#moOutput")); }
  refresh();
}
const first = await openBatchBar($("#batchBar"), (next) => void use(next));
if (first) await use(first);
performance.measure("epost:module-ready", { start: 0, end: performance.now() });
export {};
