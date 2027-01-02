/** The Seller/Sender CNIC for Money Orders (owner, 2027-01-02): required before printing, asked for in a popup when missing, and kept in the
 *  customer's own account for next time, one per sender profile. It is never put in browser storage, a sender profile, a label or a log. */
import "./popup.css";
import { api, el } from "../../site/api.js";
import { formatSenderCnic } from "../mo-forms/cnic";

/** The key of the M.O.B money sender's number; shipment forms use the sender profile's id. */
export const TRANSFER_KEY = "transfer";
let saved: Record<string, string> | null = null, loading: Promise<Record<string, string>> | null = null;

export function savedCnics(): Promise<Record<string, string>> {
  if (saved) return Promise.resolve(saved);
  return (loading ??= api("data/moCnic").then((r) => { loading = null; if (!r.ok) return {}; return (saved = { ...(r.data.value?.byProfile ?? {}) }); }));
}
/** Saves only a complete number that differs from the saved one. The others are read first, so that saving one never loses them. */
export async function saveCnic(key: string, value: string): Promise<boolean> {
  const number = formatSenderCnic(value); if (number.status !== "valid" || !key) return false;
  await savedCnics(); if (!saved) return false;
  if (saved[key] === number.formatted) return true;
  saved[key] = number.formatted;
  return (await api("data/moCnic", "PUT", { value: { byProfile: saved } })).ok;
}
/** `then` runs from the click on «Save and continue», so that a print window may still be opened. */
export function askCnic(whose: string, current: string, then: (formatted: string) => void): void {
  document.querySelector("#moCnicDialog")?.remove();
  const input = el("input", { id: "moCnicInput", value: current, autocomplete: "off", inputMode: "numeric", maxLength: 15, placeholder: "00000-0000000-0" }) as HTMLInputElement;
  const problem = el("p", { className: "form-status err", role: "status" }) as HTMLElement;
  const form = el("form", { className: "ws-dialog-form" }, el("h2", { textContent: `${whose} CNIC required` }),
    el("p", { textContent: "Enter the 13-digit CNIC to print on the money order. It is saved in your account for next time." }),
    el("div", { className: "ws-fields" }, el("label", {}, `${whose} CNIC`, input)), problem,
    el("div", { className: "ws-actions" }, el("button", { type: "submit", className: "ws-btn primary", textContent: "Save and continue" }), el("button", { type: "button", className: "ws-btn", textContent: "Cancel", onclick: () => dialog.close() }))) as HTMLFormElement;
  const dialog = el("dialog", { className: "ws-dialog ws-popup", id: "moCnicDialog" }, form) as HTMLDialogElement;
  dialog.setAttribute("aria-label", `${whose} CNIC required`); dialog.addEventListener("close", () => dialog.remove());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const number = formatSenderCnic(input.value);
    if (number.status !== "valid") { problem.textContent = "The CNIC has 13 digits."; input.focus(); return; }
    dialog.close(); then(number.formatted);
  });
  document.body.append(dialog); dialog.showModal(); input.focus();
}
