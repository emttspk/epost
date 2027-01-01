/** Errors, left-out records and plan limits open as a popup (owner, 2027-01-01), so they cannot be missed. */
import "./popup.css";
import { el } from "../../site/api.js";

export function popup(title: string, lines: readonly string[]): void {
  document.querySelector("#moPopup")?.remove();
  const ok = el("button", { type: "button", className: "ws-btn primary", textContent: "OK", onclick: () => dialog.close() }) as HTMLButtonElement;
  const dialog = el("dialog", { className: "ws-dialog ws-popup", id: "moPopup" }, el("div", { className: "ws-dialog-form" }, el("h2", { textContent: title }), ...lines.map((textContent) => el("p", { textContent })), el("div", { className: "ws-actions" }, ok))) as HTMLDialogElement;
  dialog.setAttribute("role", "alertdialog"); dialog.setAttribute("aria-label", title); dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog); dialog.showModal(); ok.focus();
}
