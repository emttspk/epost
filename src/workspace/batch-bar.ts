/** The strip every module starts with: which imported batch is in use, and a switch to another one. No module asks for the file again. */
import { el } from "../../site/api.js";
import { Batches, type BatchInfo, type BatchRow } from "./batch";
import type { Selection } from "./selection";

export const count = (n: number) => n.toLocaleString("en-PK");
export const batchLabel = (b: BatchInfo) => `${b.name} · ${count(b.total)} record${b.total === 1 ? "" : "s"} · ${new Date(b.createdAt).toLocaleDateString("en-PK", { day: "numeric", month: "short" })}`;
export type OpenBatch = { store: Batches; info: BatchInfo; rows: BatchRow[]; selection: Selection };

/** Shows the bar and opens the current batch. Resolves with undefined when there is none yet (the bar then points to the dashboard import). */
export async function openBatchBar(root: HTMLElement, changed: (open: OpenBatch) => void): Promise<OpenBatch | undefined> {
  root.className = "ws-batchbar";
  const status = el("span", { role: "status", className: "ws-note" }) as HTMLElement;
  let store: Batches, list: BatchInfo[];
  try { store = await Batches.open(); list = await store.list(); } catch (error) { root.replaceChildren(status); status.textContent = error instanceof Error ? error.message : "Your batches could not be opened."; return undefined; }
  const load = async (info: BatchInfo): Promise<OpenBatch> => { status.textContent = "Opening…"; const rows = await store.rows(info, (n) => { status.textContent = `Opening… ${count(n)} records`; }); const selection = await store.selection(info, rows); store.currentId = info.id; status.textContent = info.invalid ? `${count(info.invalid)} need correction` : "All records complete"; return { store, info, rows, selection }; };
  if (!list.length) {
    root.replaceChildren(el("div", { className: "ws-empty", id: "noBatch" }, el("b", { textContent: "No batch imported yet." }), el("br"), "Import one file on the ", el("a", { href: "/workspace/", textContent: "Dashboard" }), "; Labels, Money Orders, Tracking and Complaints then use it."));
    return undefined;
  }
  const current = list.find((b) => b.id === store.currentId) ?? list[0];
  const select = el("select", { id: "batchPick" }, ...list.map((b) => el("option", { value: b.id, textContent: batchLabel(b), selected: b.id === current.id }))) as HTMLSelectElement;
  select.addEventListener("change", async () => { const info = list.find((b) => b.id === select.value); if (info) try { changed(await load(info)); } catch (error) { status.textContent = (error as Error).message; } });
  root.replaceChildren(el("label", {}, "Batch", select), status, el("a", { className: "small-btn", href: "/workspace/", textContent: "Import another file" }));
  try { return await load(current); } catch (error) { status.textContent = error instanceof Error ? error.message : "This batch could not be opened."; return undefined; }
}
