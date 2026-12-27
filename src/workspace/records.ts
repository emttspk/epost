/** Records table (one page at a time, so 20,000 records stay light) and the correction form. Shared by the dashboard, Labels and Money Orders. */
import { $, el } from "../../site/api.js";
import { reviseOrder, type OrderText } from "../order-edit";
import { rowProblem, type Batches, type BatchInfo, type BatchRow } from "./batch";

export const PAGE_SIZE = 25;
const count = (n: number) => n.toLocaleString("en-PK");
export type RecordsOptions = {
  rows: () => BatchRow[];
  /** Reason a record cannot be used here; defaults to the batch validation. */
  problem?: (row: BatchRow, index: number) => string | undefined;
  /** Limits the table to some records (for example value-payable articles). */
  include?: (row: BatchRow) => boolean;
  selection?: Set<number>;
  onSelect?: () => void;
  onEdit?: (index: number) => void;
  label: string;
  amount?: (row: BatchRow) => string;
};
export class RecordsTable {
  private page = 0; private query = ""; private filter: "all" | "problems"; private found: number[] = [];
  private body = el("tbody") as HTMLTableSectionElement; private info = el("span", { role: "status" }) as HTMLElement; private empty = el("p", { className: "ws-empty", hidden: true }) as HTMLElement;
  private filterSelect: HTMLSelectElement; private prev: HTMLButtonElement; private next: HTMLButtonElement;
  constructor(root: HTMLElement, private o: RecordsOptions, filter: "all" | "problems" = "all") {
    this.filter = filter;
    const search = el("input", { type: "search", placeholder: "Article, name, phone, city, order", maxLength: 60 }) as HTMLInputElement; let timer = 0;
    search.addEventListener("input", () => { clearTimeout(timer); timer = window.setTimeout(() => { this.query = search.value.trim().toLowerCase(); this.page = 0; this.render(); }, 200); });
    this.filterSelect = el("select", {}, el("option", { value: "all", textContent: "All records" }), el("option", { value: "problems", textContent: "Needs correction" })) as HTMLSelectElement;
    this.filterSelect.value = filter;
    this.filterSelect.addEventListener("change", () => this.show(this.filterSelect.value as "all" | "problems"));
    this.prev = el("button", { type: "button", className: "small-btn", textContent: "Previous", onclick: () => { this.page -= 1; this.render(); } }); this.next = el("button", { type: "button", className: "small-btn", textContent: "Next", onclick: () => { this.page += 1; this.render(); } });
    const region = el("div", { className: "ws-table", tabIndex: 0 }, el("table", {}, el("thead", {}, el("tr", {}, ...(o.selection ? [el("th", { scope: "col" }, el("span", { className: "ws-sr", textContent: "Select" }))] : []), ...["Row", "Article number", "Receiver", "Destination", "Amount", "Validation", ...(o.onEdit ? ["Action"] : [])].map((h) => el("th", { scope: "col", textContent: h })))), this.body));
    region.setAttribute("role", "region"); region.setAttribute("aria-label", o.label);
    root.replaceChildren(el("div", { className: "ws-filters" }, el("label", {}, "Search", search), el("label", {}, "Show", this.filterSelect)), region, this.empty, el("div", { className: "ws-pager" }, this.prev, this.info, this.next));
    this.render();
  }
  show(filter: "all" | "problems") { this.filter = filter; this.filterSelect.value = filter; this.page = 0; this.render(); }
  render() {
    const { rows, problem = rowProblem, include, selection } = this.o, all = rows(), q = this.query;
    this.found = [];
    all.forEach((row, i) => {
      if (include && !include(row)) return;
      if (q && ![row.tracking, row.name, row.phone, row.city, row.orderId].some((v) => v.toLowerCase().includes(q))) return;
      if (this.filter === "problems" && !problem(row, i)) return;
      this.found.push(i);
    });
    const pages = Math.max(1, Math.ceil(this.found.length / PAGE_SIZE)); this.page = Math.min(Math.max(0, this.page), pages - 1);
    this.body.replaceChildren(...this.found.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE).map((i) => {
      const row = all[i], why = problem(row, i), cells: Node[] = [];
      if (selection) {
        const box = el("input", { type: "checkbox", checked: selection.has(i), disabled: Boolean(why) }); box.setAttribute("aria-label", `Select record ${i + 1}`); box.dataset.pick = String(i);
        box.addEventListener("change", () => { if (box.checked) selection.add(i); else selection.delete(i); this.o.onSelect?.(); }); cells.push(el("td", {}, box));
      }
      cells.push(el("td", { textContent: String(i + 1) }), el("td", {}, el("b", { textContent: row.tracking || "—" })), el("td", { textContent: row.name || "—", dir: "auto" }), el("td", { textContent: [row.city, row.province].filter(Boolean).join(", ") || "—", dir: "auto" }),
        el("td", { textContent: this.o.amount ? this.o.amount(row) : row.cod || "—" }), el("td", {}, why ? el("span", { className: "ws-pill returned ws-wrap", textContent: why }) : el("span", { className: "ws-pill delivered", textContent: "Valid" })));
      if (this.o.onEdit) { const b = el("button", { type: "button", className: "small-btn", textContent: why ? "Correct" : "Edit" }); b.dataset.editRecord = String(i); b.setAttribute("aria-label", `${why ? "Correct" : "Edit"} record ${i + 1}`); b.addEventListener("click", () => this.o.onEdit!(i)); cells.push(el("td", {}, b)); }
      return el("tr", {}, ...cells);
    }));
    this.empty.hidden = this.found.length > 0;
    this.empty.textContent = this.filter === "problems" && !q ? "Nothing needs correction." : "No records match.";
    this.info.textContent = `${count(this.found.length)} record${this.found.length === 1 ? "" : "s"} · page ${this.page + 1} of ${pages}`;
    this.prev.disabled = this.page === 0; this.next.disabled = this.page >= pages - 1;
  }
}

const EDIT_FIELDS: ReadonlyArray<[keyof OrderText, string, number]> = [["tracking", "Article / tracking number", 60], ["name", "Receiver name", 160], ["phone", "Contact number", 40], ["address", "Full address", 500], ["city", "City", 80], ["province", "Province", 80], ["cod", "Amount (VPL/VPP only)", 40], ["orderId", "Order ID", 80], ["product", "Product", 300], ["landmark", "Near by", 200]];
/** Opens the correction form for one record; the corrected batch is stored for every module. */
export function editRecord(store: Batches, info: BatchInfo, rows: BatchRow[], index: number, saved: () => void, problem?: string): void {
  const row = rows[index], why = problem ?? rowProblem(row), status = el("p", { className: "form-status err", role: "status", textContent: why ?? "" });
  const form = el("form", { className: "ws-dialog-form", id: "recordForm" }, el("h2", { textContent: `Record ${index + 1}` }), status,
    el("div", { className: "ws-fields" }, ...EDIT_FIELDS.map(([key, label, max]) => el("label", { className: key === "address" ? "ws-wide" : "" }, label, key === "address" ? el("textarea", { name: key, rows: 3, maxLength: max, value: row[key], dir: "auto" }) : el("input", { name: key, value: row[key], maxLength: max, dir: "auto", autocomplete: "off", spellcheck: false })))),
    row.sourceAddress && row.sourceAddress !== row.address ? el("p", { className: "ws-note", textContent: `Address in your file: ${row.sourceAddress}`, dir: "auto" }) : "",
    el("div", { className: "ws-actions" }, el("button", { className: "ws-btn primary", type: "submit", textContent: "Save correction" }), el("button", { className: "ws-btn", type: "button", textContent: "Cancel", onclick: () => dialog.close() }))) as HTMLFormElement;
  const dialog = el("dialog", { className: "ws-dialog" }, form) as HTMLDialogElement; dialog.setAttribute("aria-label", `Correct record ${index + 1}`);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    reviseOrder(rows, index, Object.fromEntries(EDIT_FIELDS.map(([key]) => [key, String(data.get(key) ?? "").trim()])), false);
    try { await store.update(info, rows, index); } catch (error) { saved(); status.textContent = error instanceof Error ? error.message : "The correction could not be stored."; return; }
    saved();
    const left = rowProblem(rows[index]);
    if (left) status.textContent = left; else dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog); dialog.showModal(); $<HTMLInputElement>("input", form).focus();
}
