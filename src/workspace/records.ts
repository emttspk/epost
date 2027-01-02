/** Records table (one page at a time, so 20,000 records stay light) and the correction form. Shared by the dashboard, Labels and Money Orders. */
import { $, el } from "../../site/api.js";
import { reviseOrder, type OrderText } from "../order-edit";
import { normalizeWeight } from "../weight";
import { checkRecord } from "./rules";
import { rowProblem, type Batches, type BatchInfo, type BatchRow } from "./batch";

import type { Selection } from "./selection";

export const PAGE_SIZES = [10, 25, 50] as const;
const count = (n: number) => n.toLocaleString("en-PK");
export type RecordsOptions = {
  rows: () => BatchRow[];
  /** Reason a record cannot be used here; defaults to the batch validation. */
  problem?: (row: BatchRow, index: number) => string | undefined;
  /** Limits the table to some records (for example value-payable articles). */
  include?: (row: BatchRow) => boolean;
  /** A remark on a usable record, for example that it does not fit on a label. */
  note?: (row: BatchRow, index: number) => string | undefined;
  /** A formatting remark on a record that prints (long text). It never counts as needing correction. */
  warning?: (row: BatchRow, index: number) => string | undefined;
  selection?: Selection;
  onSelect?: () => void;
  onEdit?: (index: number) => void;
  label: string;
  amount?: (row: BatchRow) => string;
};
export type Filter = "all" | "problems" | "warnings" | "selected";
export class RecordsTable {
  private page = 0; private size: number = PAGE_SIZES[0]; private query = ""; private filter: Filter; private found: number[] = [];
  private body = el("tbody") as HTMLTableSectionElement; private info = el("span", { role: "status" }) as HTMLElement; private empty = el("p", { className: "ws-empty", hidden: true }) as HTMLElement;
  private filterSelect: HTMLSelectElement; private prev: HTMLButtonElement; private next: HTMLButtonElement; private numbers = el("span", { className: "ws-pages" }) as HTMLElement;
  private pageBox = el("input", { type: "checkbox" }) as HTMLInputElement; private picked = el("b", { className: "ws-picked" }) as HTMLElement;
  private allBtn = this.pick("selectAll", () => this.included(), true); private foundBtn = this.pick("selectFiltered", () => this.found, true); private pageBtn = this.pick("selectPage", () => this.shown(), true); private clearBtn = this.pick("clearSelection", undefined, false);
  constructor(root: HTMLElement, private o: RecordsOptions, filter: Filter = "all") {
    this.filter = filter;
    const search = el("input", { type: "search", placeholder: "Article, name, phone, city, order", maxLength: 60 }) as HTMLInputElement; let timer = 0;
    search.addEventListener("input", () => { clearTimeout(timer); timer = window.setTimeout(() => { this.query = search.value.trim().toLowerCase(); this.page = 0; this.render(); }, 200); });
    this.filterSelect = el("select", {}, el("option", { value: "all", textContent: "All records" }), el("option", { value: "problems", textContent: "Needs correction" }), ...(o.warning ? [el("option", { value: "warnings", textContent: "Long text" })] : []), ...(o.selection ? [el("option", { value: "selected", textContent: "Selected" })] : [])) as HTMLSelectElement;
    this.filterSelect.value = filter;
    this.filterSelect.addEventListener("change", () => this.show(this.filterSelect.value as Filter));
    this.prev = el("button", { type: "button", className: "small-btn", textContent: "Previous", onclick: () => { this.page -= 1; this.render(); } }); this.next = el("button", { type: "button", className: "small-btn", textContent: "Next", onclick: () => { this.page += 1; this.render(); } });
    const region = el("div", { className: "ws-table", tabIndex: 0 }, el("table", {}, el("thead", {}, el("tr", {}, ...(o.selection ? [el("th", { scope: "col" }, this.pageBox)] : []), ...["Row", "Article number", "Receiver", "Destination", "Amount", "Validation", ...(o.onEdit ? ["Action"] : [])].map((h) => el("th", { scope: "col", textContent: h })))), this.body));
    region.setAttribute("role", "region"); region.setAttribute("aria-label", o.label);
    this.pageBox.setAttribute("aria-label", "Select current page"); this.pageBox.addEventListener("change", () => this.change(this.shown(), this.pageBox.checked)); this.picked.setAttribute("role", "status"); this.numbers.setAttribute("role", "group"); this.numbers.setAttribute("aria-label", "Pages");
    const size = el("select", { className: "ws-size" }, ...PAGE_SIZES.map((n) => el("option", { value: String(n), textContent: String(n) }))) as HTMLSelectElement;
    size.addEventListener("change", () => { this.page = Math.floor(this.page * this.size / Number(size.value)); this.size = Number(size.value); this.render(); });
    root.replaceChildren(el("div", { className: "ws-filters" }, el("label", {}, "Search", search), el("label", {}, "Show", this.filterSelect)),
      ...(o.selection ? [el("div", { className: "ws-select" }, this.picked, this.pageBtn, this.allBtn, this.foundBtn, this.clearBtn)] : []), region, this.empty,
      el("div", { className: "ws-pager" }, this.prev, this.numbers, this.next, this.info, el("label", { className: "ws-perpage" }, "Per page", size)));
    this.render();
  }
  private pick(id: string, list: (() => number[]) | undefined, on: boolean): HTMLButtonElement {
    const b = el("button", { type: "button", className: "small-btn" }) as HTMLButtonElement; b.dataset.select = id;
    b.addEventListener("click", () => { if (list) this.change(list(), on); else { this.o.selection!.clear(); this.changed(); } }); return b;
  }
  private included(): number[] { return this.o.rows().flatMap((row, i) => (this.o.include && !this.o.include(row) ? [] : [i])); }
  private shown(): number[] { return this.found.slice(this.page * this.size, (this.page + 1) * this.size); }
  private change(list: number[], on: boolean): void { const all = this.o.rows(); this.o.selection!.set(list.map((i) => all[i]), on); this.changed(); }
  private changed(): void { this.render(); this.o.onSelect?.(); }
  private pages(total: number): void {
    const near = Array.from({ length: total }, (_, i) => i).filter((i) => i === 0 || i === total - 1 || Math.abs(i - this.page) <= 1); let last = -1;
    this.numbers.replaceChildren(...near.flatMap((i) => {
      const b = el("button", { type: "button", className: "small-btn", textContent: count(i + 1), onclick: () => { this.page = i; this.render(); } }); b.setAttribute("aria-label", `Page ${i + 1}`); if (i === this.page) b.setAttribute("aria-current", "page");
      const gap = i - last > 1 ? [el("span", { textContent: "…" })] : []; last = i; return [...gap, b];
    }));
  }
  show(filter: Filter) { this.filter = filter; this.filterSelect.value = filter; this.page = 0; this.render(); }
  render() {
    const { rows, problem = rowProblem, include, selection } = this.o, all = rows(), q = this.query;
    this.found = [];
    all.forEach((row, i) => {
      if (include && !include(row)) return;
      if (q && ![row.tracking, row.name, row.phone, row.mobile2, row.whatsapp, row.city, row.orderId].some((v) => v.toLowerCase().includes(q))) return;
      if (this.filter === "problems" && !problem(row, i) && !this.o.note?.(row, i)) return;
      if (this.filter === "warnings" && (problem(row, i) || this.o.note?.(row, i) || !this.o.warning?.(row, i))) return;
      if (this.filter === "selected" && !selection?.has(row)) return;
      this.found.push(i);
    });
    const pages = Math.max(1, Math.ceil(this.found.length / this.size)); this.page = Math.min(Math.max(0, this.page), pages - 1);
    this.body.replaceChildren(...this.shown().map((i) => {
      const row = all[i], why = problem(row, i), note = why ? undefined : this.o.note?.(row, i), long = why || note ? undefined : this.o.warning?.(row, i), cells: Node[] = [];
      if (selection) {
        const box = el("input", { type: "checkbox", checked: selection.has(row) }); box.setAttribute("aria-label", `Select record ${i + 1}`); box.dataset.pick = String(i);
        box.addEventListener("change", () => { selection.set([row], box.checked); this.tally(); this.o.onSelect?.(); }); cells.push(el("td", {}, box));
      }
      cells.push(el("td", { textContent: String(i + 1) }), el("td", {}, el("b", { textContent: row.tracking || "—" })), el("td", { textContent: row.name || "—", dir: "auto" }), el("td", { textContent: [row.city, row.province].filter(Boolean).join(", ") || "—", dir: "auto" }),
        el("td", { textContent: this.o.amount ? this.o.amount(row) : row.cod || "—" }), el("td", {}, why ? el("span", { className: "ws-pill returned ws-wrap", textContent: why }) : note ? el("span", { className: "ws-pill pending ws-wrap", textContent: note }) : long ? el("span", { className: "ws-pill pending ws-wrap", textContent: `Prints. ${long}` }) : el("span", { className: "ws-pill delivered", textContent: "Valid" })));
      if (this.o.onEdit) { const b = el("button", { type: "button", className: "small-btn", textContent: why ? "Correct" : "Edit" }); b.dataset.editRecord = String(i); b.setAttribute("aria-label", `${why ? "Correct" : "Edit"} record ${i + 1}`); b.addEventListener("click", () => this.o.onEdit!(i)); cells.push(el("td", {}, b)); }
      return el("tr", {}, ...cells);
    }));
    this.empty.hidden = this.found.length > 0;
    this.empty.textContent = this.filter === "problems" && !q ? "Nothing needs correction." : "No records match.";
    this.info.textContent = `${count(this.found.length)} record${this.found.length === 1 ? "" : "s"} · page ${this.page + 1} of ${pages}`;
    this.prev.disabled = this.page === 0; this.next.disabled = this.page >= pages - 1; this.pages(pages); this.tally();
  }
  /** Selection counter, page checkbox and button states. */
  private tally(): void {
    const s = this.o.selection; if (!s) return;
    const all = this.o.rows(), included = this.included(), page = this.shown(), on = (list: number[]) => list.reduce((n, i) => n + (s.has(all[i]) ? 1 : 0), 0), picked = on(included), here = on(page), narrowed = this.found.length !== included.length;
    this.picked.textContent = `${count(picked)} of ${count(included.length)} selected`;
    this.pageBox.checked = page.length > 0 && here === page.length; this.pageBox.indeterminate = here > 0 && here < page.length; this.pageBox.disabled = !page.length;
    this.pageBtn.textContent = "Select this page"; this.pageBtn.disabled = here === page.length;
    this.allBtn.textContent = `Select all ${count(included.length)}`; this.allBtn.disabled = picked === included.length;
    this.foundBtn.textContent = `Select ${count(this.found.length)} filtered`; this.foundBtn.hidden = !narrowed; this.foundBtn.disabled = on(this.found) === this.found.length;
    this.clearBtn.textContent = "Clear selection"; this.clearBtn.disabled = s.size === 0;
  }
}

const EDIT_FIELDS: ReadonlyArray<[keyof OrderText, string, number, string?]> = [["tracking", "Article / tracking number", 60, "VPL12345678"], ["name", "Receiver name", 160], ["phone", "Mobile 1", 40, "03XX-XXXXXXX"], ["mobile2", "Mobile 2", 40, "03XX-XXXXXXX"], ["whatsapp", "WhatsApp number", 40, "03XX-XXXXXXX"], ["address", "Full address", 500], ["city", "City", 80], ["province", "Province", 80], ["cod", "Amount (VPL, VPP, COD)", 40], ["orderId", "Order ID", 80], ["product", "Product", 300], ["weight", "Weight (g)", 20, "500 or 1.5 kg"], ["landmark", "Near by", 200], ["reforward", "Reforward (yes prints a re-delivery request)", 10]];
/** Opens the correction form for one record; the corrected batch is stored for every module. */
export function editRecord(store: Batches, info: BatchInfo, rows: BatchRow[], index: number, saved: () => void, problem?: string): void {
  const row = rows[index], why = problem ?? rowProblem(row), status = el("p", { className: "form-status err", role: "status", textContent: why ?? "" });
  const form = el("form", { className: "ws-dialog-form", id: "recordForm" }, el("h2", { textContent: `Record ${index + 1}` }), status,
    el("div", { className: "ws-fields" }, ...EDIT_FIELDS.map(([key, label, max, placeholder = ""]) => el("label", { className: key === "address" ? "ws-wide" : "" }, label, key === "address" ? el("textarea", { name: key, rows: 3, maxLength: max, value: row[key], dir: "auto" }) : el("input", { name: key, value: row[key] ?? "", maxLength: max, placeholder, dir: "auto", autocomplete: "off", spellcheck: false })))),
    row.sourceAddress && row.sourceAddress !== row.address ? el("p", { className: "ws-note", textContent: `Address in your file: ${row.sourceAddress}`, dir: "auto" }) : "",
    el("div", { className: "ws-actions" }, el("button", { className: "ws-btn primary", type: "submit", textContent: "Save correction" }), el("button", { className: "ws-btn", type: "button", textContent: "Cancel", onclick: () => dialog.close() }))) as HTMLFormElement;
  const dialog = el("dialog", { className: "ws-dialog" }, form) as HTMLDialogElement; dialog.setAttribute("aria-label", `Correct record ${index + 1}`);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form), values = Object.fromEntries(EDIT_FIELDS.map(([key]) => [key, String(data.get(key) ?? "").trim()]));
    // The field is labelled in grams, so a bare number is grams.
    if (values.weight && !normalizeWeight(values.weight, "g")) { status.textContent = "Enter the weight in grams (500) or as kilograms (1.5 kg)."; return; }
    values.weight = normalizeWeight(values.weight, "g");
    reviseOrder(rows, index, values, false); checkRecord(rows[index]);
    try { await store.update(info, rows, index); } catch (error) { saved(); status.textContent = error instanceof Error ? error.message : "The correction could not be stored."; return; }
    saved();
    const left = rowProblem(rows[index]);
    if (left) status.textContent = left; else dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog); dialog.showModal(); $<HTMLInputElement>("input", form).focus();
}
