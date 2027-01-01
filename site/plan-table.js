// Plan comparison shown on the public Plans page and in the workspace (EPOST-MO-005). Figures come from the server's plan configuration only.
import { allowanceText, priceText } from "./plans.js";
import { el } from "./api.js";

const yes = (v) => (v ? "Included" : "Not included");
export function planTable(plans, current = "") {
  const row = (label, of) => el("tr", {}, el("th", { scope: "row", textContent: label }), ...plans.map((p) => el("td", { textContent: of(p) })));
  const head = el("tr", {}, el("th", { scope: "col", textContent: "Allowance" }), ...plans.map((p) => el("th", { scope: "col", textContent: p.id === current ? `${p.name} (your plan)` : p.name })));
  const batch = (p, key) => (p[key] === null ? (p.fairUse ? "No fixed limit (fair use)" : "No fixed limit") : allowanceText(p[key]));
  return el("table", { className: "plan-table" }, el("thead", {}, head), el("tbody", {},
    row("Price", (p) => priceText(p.price)),
    row("Labels per print job", (p) => batch(p, "labelsBatch")),
    row("Labels per month", (p) => allowanceText(p.labelsMonth)),
    row("Money Orders per print job", (p) => batch(p, "moneyBatch")),
    row("Money Orders per month", (p) => allowanceText(p.moneyMonth)),
    row("Tracked articles per month", (p) => (p.trackedMonth ? allowanceText(p.trackedMonth) : "Not included")),
    row("Complaints per month", (p) => (p.complaintsMonth ? allowanceText(p.complaintsMonth) : "Not included")),
    row("Payment reconciliation", (p) => yes(p.payments)),
    row("Priority support", (p) => yes(p.priority))));
}
export const FAIR_USE = "Platinum has no fixed limit per print job, and its monthly figures are fair-use limits: printing stops at them unless the administrator grants more.";
