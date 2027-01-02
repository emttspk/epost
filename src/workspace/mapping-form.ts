/** The screen every import goes through (EPOST-007A, compact since EPOST-007B): ePost field and uploaded column header, nothing from the
 *  records themselves. Nothing is validated, stored or printed before the customer confirms. */
import { el } from "../../site/api.js";
import { mappingIssues, mappingTable, namedFirst, type ColumnProfile } from "../../site/column-map.js";
import type { ImportMapping } from "../types";
import { IMPORT_FIELDS } from "./match";

/** The order and names the customer reads; the engine's own field list stays as it is. */
const SHOWN: ReadonlyArray<[keyof ImportMapping, string]> = [["tracking", "Article number"], ["name", "Receiver name"], ["phone", "Mobile 1"], ["mobile2", "Mobile 2"], ["whatsapp", "WhatsApp"], ["address", "Full address"], ["city", "City"], ["province", "Province"], ["cod", "Amount (VPL, VPP, COD)"], ["orderId", "Order ID"], ["product", "Product"], ["weight", "Weight (g)"], ["landmark", "Nearby landmark"], ["reforward", "Reforward (yes/no)"], ["serial", "Sr. no"], ["orderDate", "Order date"], ["email", "Email"], ["facebookName", "Facebook name"]];
export const SHOWN_FIELDS = [...SHOWN, ...IMPORT_FIELDS.filter(({ key }) => !SHOWN.some(([shown]) => shown === key)).map(({ key, label }) => [key, label] as [keyof ImportMapping, string])].map(([key, label]) => ({ key, label }));
const RARE = new Set<keyof ImportMapping>(["serial", "orderDate", "email", "facebookName"]);
const REQUIRED = new Set<keyof ImportMapping>(["tracking", "name", "address", "city", "province"]);

export type MappingChoice = { mapping: ImportMapping; dispatchColumn: string };
export type MappingFormOptions = MappingChoice & {
  fileName: string; headers: string[]; duplicates: string[]; sheets: string[]; sheetIndex: number; total: number; profiles: Record<string, ColumnProfile>;
  /** What the customer should know before checking: columns held back, an earlier choice reused, what will be replaced. */
  notes: string[];
  onSheet(index: number): void; onConfirm(choice: MappingChoice): void; onCancel(): void;
};

export function mappingForm(o: MappingFormOptions): HTMLFormElement {
  const headers = namedFirst(o.headers), form = el("form", { id: "matchForm", className: "ws-map" }) as HTMLFormElement;
  const row = (name: string, label: string, chosen: string, required: boolean) => {
    const select = el("select", { name }, el("option", { value: "", textContent: "Not in my file" }), ...headers.map((h) => el("option", { value: h, textContent: h, selected: chosen === h }))) as HTMLSelectElement;
    if (name !== "dispatchColumn") select.dataset.match = name;
    return { label, required, select };
  };
  form.append(el("h2", { textContent: "Match your columns" }), el("p", { className: "ws-note", dir: "auto", textContent: `${o.fileName} · ${o.total.toLocaleString("en-PK")} record${o.total === 1 ? "" : "s"}. * required (one contact number).` }));
  if (o.sheets.length > 1) { const pick = el("select", { id: "sheetPick" }, ...o.sheets.map((name, i) => el("option", { value: String(i), textContent: name, selected: i === o.sheetIndex }))) as HTMLSelectElement; pick.addEventListener("change", () => o.onSheet(Number(pick.value))); form.append(el("div", { className: "ws-fields ws-one" }, el("label", {}, "Worksheet", pick))); }
  const repeated = o.duplicates.length ? [`Repeated column names: ${o.duplicates.join(", ")}. Choose by hand.`] : [];
  form.append(...[...o.notes, ...repeated].map((textContent) => el("p", { className: "ws-note ws-held", dir: "auto", textContent })));
  const field = ({ key, label }: { key: keyof ImportMapping; label: string }) => row(key, label, o.mapping[key], REQUIRED.has(key));
  const rare = SHOWN_FIELDS.filter(({ key }) => RARE.has(key));
  form.append(mappingTable([...SHOWN_FIELDS.filter(({ key }) => !RARE.has(key)).map(field), row("dispatchColumn", "Dispatch date", o.dispatchColumn, false)]),
    el("details", { id: "otherFields", open: rare.some(({ key }) => o.mapping[key]) }, el("summary", { textContent: "Other fields" }), mappingTable(rare.map(field))));
  const issues = el("div", { id: "mapIssues", role: "alert" });
  const ack = el("input", { type: "checkbox", id: "matchAck" }) as HTMLInputElement, ackRow = el("label", { className: "ws-ack", hidden: true }, ack, " Use the columns as chosen.");
  const submit = el("button", { className: "ws-btn primary", type: "submit", textContent: "Confirm columns" }) as HTMLButtonElement;
  form.append(issues, ackRow, el("div", { className: "ws-actions" }, submit, el("button", { className: "ws-btn", type: "button", id: "cancelMapping", textContent: "Cancel", onclick: () => o.onCancel() })));
  const read = (): MappingChoice => { const data = new FormData(form); return { mapping: { ...o.mapping, ...Object.fromEntries(SHOWN_FIELDS.map(({ key }) => [key, String(data.get(key) ?? "")])) } as ImportMapping, dispatchColumn: String(data.get("dispatchColumn") ?? "") }; };
  let seen = "";
  const check = () => {
    const { mapping } = read(), found = mappingIssues(mapping, SHOWN_FIELDS, o.profiles), errors = found.filter((i) => i.level === "error"), warnings = found.filter((i) => i.level === "warn");
    const missing = SHOWN_FIELDS.filter(({ key }) => REQUIRED.has(key) && !mapping[key]).map(({ label }) => label);
    if (!mapping.phone && !mapping.mobile2 && !mapping.whatsapp) missing.push("a contact number");
    const key = warnings.map((i) => i.text).join("|"); if (key !== seen) { seen = key; ack.checked = false; }
    issues.replaceChildren(...errors.map((i) => el("p", { className: "ws-ask ws-error", dir: "auto", textContent: i.text })), ...warnings.map((i) => el("p", { className: "ws-ask", dir: "auto", textContent: i.text })),
      ...(missing.length ? [el("p", { className: "ws-note", textContent: `Not chosen: ${missing.join(", ")}.` })] : []));
    ackRow.hidden = !warnings.length || errors.length > 0; // nothing to tick while something is refused
    submit.disabled = !mapping.tracking || errors.length > 0 || (warnings.length > 0 && !ack.checked);
  };
  form.addEventListener("change", check); check();
  form.addEventListener("submit", (event) => { event.preventDefault(); if (!submit.disabled) { submit.disabled = true; o.onConfirm(read()); } });
  return form;
}
