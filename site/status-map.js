// EPOST-007A: the column screen for a tracking or payments file. The customer confirms which column is which before anything is read from it.
import readXlsxFile from "read-excel-file/browser";
import { parseWorkbook } from "../src/import-file";
import { columnProblem, kindOf, mappingIssues, profileColumn, saveMapping, savedMapping } from "./column-map.js";
import { el } from "./api.js";

const norm = (h) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/gu, "");
const AMOUNT_NAMES = ["amountreceivable", "codamount", "amountpkr", "receivable", "amount", "cod", "collectamount", "valuepayable", "vpamount", "price", "value"];
// `header` is the name the shared readers in ship-core.js look for; `names` are the column names suggested for it.
const FIELDS = [
  { key: "article", label: "Article number", header: "article number", names: ["articlenumber", "articleno", "article", "articleid", "barcode", "barcodeno", "trackingnumber", "trackingno", "trackingid", "tracking", "consignmentno", "consignmentnumber", "consignment", "cnno", "awb", "awbno"] },
  { key: "status", label: "Status", header: "status", names: ["status", "deliverystatus", "shipmentstatus", "currentstatus"] },
  { key: "asOf", label: "Status date", header: "as of", names: ["asof", "statusdate", "checkeddate", "lastchecked", "date", "deliverydate"] },
  { key: "dispatch", label: "Dispatch date", header: "dispatch date", names: ["dispatchdate", "bookingdate", "booked"] },
  { key: "amountReceived", label: "Amount received", header: "amount received", names: ["amountreceived", "receivedamount", "paymentreceived", "amountpaid", "paidamount"] },
  { key: "paymentDate", label: "Payment date", header: "payment date", names: ["paymentdate", "receiveddate", "datereceived", "paiddate", "datepaid", "moneyorderdate", "modate"] },
  { key: "reference", label: "Payment reference", header: "payment reference", names: ["paymentreference", "reference", "referenceno", "moneyorderno", "moneyordernumber", "mono"] },
];
const PAYMENT_FIELDS = new Set(["amountReceived", "paymentDate", "reference"]);
const cell = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value ?? "");

export async function readSheet(file, sheet = 0) {
  const parsed = await parseWorkbook(file, sheet, readXlsxFile);
  return { ...parsed, rows: parsed.rows.filter((row) => row.some((value) => String(value ?? "").trim())) };
}

/** Shows the columns in `box`. `confirmed(rows)` receives only the chosen columns, under the names ship-core.js reads. */
export function statusForm(box, sheet, { payments, onSheet, confirmed }) {
  const { headers, duplicates, rows, sheets, sheetIndex } = sheet, named = headers.filter(Boolean), fields = FIELDS.filter(({ key }) => payments || !PAYMENT_FIELDS.has(key));
  const profiles = Object.fromEntries(headers.flatMap((h, i) => (h ? [[h, profileColumn(rows.map((row) => row[i]))]] : [])));
  const saved = savedMapping("status", headers, duplicates), taken = new Set();
  const chosen = Object.fromEntries(fields.map(({ key, names }) => {
    const found = named.filter((h) => names.includes(norm(h)) && !duplicates.includes(h));
    const column = saved ? saved[key] ?? "" : found.length === 1 ? found[0] : "";
    const use = column && !taken.has(column) && columnProblem(kindOf(key), profiles[column])?.level !== "error" ? column : ""; // the same rule as the dashboard
    taken.add(use);
    return [key, use];
  }));
  const sample = (column) => (profiles[column] ? profiles[column].samples.join(" · ") : "");
  const form = el("form", { id: "statusMap", className: "ws-map" });
  form.append(el("p", {}, el("b", { textContent: "Check your columns. " }), "Nothing is read into your shipments until you confirm."));
  if (sheets.length > 1) { const pick = el("select", { id: "statusSheet" }, ...sheets.map((name, i) => el("option", { value: String(i), textContent: name, selected: i === sheetIndex }))); pick.addEventListener("change", () => onSheet(Number(pick.value))); form.append(el("label", {}, "Worksheet ", pick)); }
  form.append(el("div", { className: "ws-fields" }, ...fields.map(({ key, label }) => {
    // A column named like the amount to collect is never money received (protected payment rule).
    const options = key === "amountReceived" ? named.filter((h) => !AMOUNT_NAMES.includes(norm(h))) : named;
    const select = el("select", { name: key }, el("option", { value: "", textContent: "Not in my file" }), ...options.map((h) => el("option", { value: h, textContent: h, selected: chosen[key] === h })));
    select.dataset.match = key;
    const hint = el("small", { className: "ws-samples", dir: "auto", textContent: sample(chosen[key]) });
    select.addEventListener("change", () => { hint.textContent = sample(select.value); });
    return el("label", {}, label, select, hint);
  })));
  const issues = el("div", { id: "statusIssues" }), ack = el("input", { type: "checkbox", id: "statusAck" }), ackRow = el("label", { className: "ws-ack", hidden: true }, ack, " I have checked these warnings.");
  const submit = el("button", { type: "submit", id: "statusMapConfirm", className: "button btn-green", textContent: "Confirm columns" });
  form.append(issues, ackRow, submit);
  const read = () => Object.fromEntries(new FormData(form));
  let seen = "";
  const check = () => {
    const mapping = read(), found = mappingIssues(mapping, fields, profiles), errors = found.filter((i) => i.level === "error"), warnings = found.filter((i) => i.level === "warn");
    const complete = mapping.article && (mapping.status || mapping.amountReceived);
    const text = warnings.map((i) => i.text).join("|"); if (text !== seen) { seen = text; ack.checked = false; }
    issues.replaceChildren(...found.map((i) => el("p", { textContent: i.text })), ...(complete ? [] : [el("p", { textContent: `The file needs an article-number column and a status column${payments ? ", or a column named Amount received" : ""}.` })]));
    ackRow.hidden = !warnings.length;
    submit.disabled = !complete || errors.length > 0 || (warnings.length > 0 && !ack.checked);
  };
  form.addEventListener("change", check);
  form.addEventListener("submit", (event) => {
    event.preventDefault(); if (submit.disabled) return; submit.disabled = true;
    const mapping = read(), used = fields.filter(({ key }) => mapping[key]), at = used.map(({ key }) => headers.indexOf(mapping[key]));
    saveMapping("status", headers, mapping);
    confirmed([used.map(({ header }) => header), ...rows.map((row) => at.map((i) => cell(row[i])))], used.map(({ key }) => mapping[key]));
  });
  box.replaceChildren(form); check();
}
