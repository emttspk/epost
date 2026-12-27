/** Sender choice shared by Labels and Money Orders: the file's own sender columns or one of the customer's sender profiles. No built-in sender. */
import { $, el } from "../../site/api.js";
import { DEFAULT_CAPTIONS, LAST_MAPPING_STORAGE_KEY, PROFILE_FIELDS, defaultBinding, emptyProfile, localProfileStore, profileContainsCnic, resolveSender, type LabelCaptions, type ProfileState, type SenderBinding, type SenderProfile } from "../sender";
import { detectMapping } from "../engine";
import type { ImportMapping } from "../types";
import type { BatchInfo, BatchRow } from "./batch";

export type Remembered = { mapping?: Partial<ImportMapping>; binding?: Partial<SenderBinding>; captions?: Partial<LabelCaptions> };
/** The customer's approved column matches, sender details and captions (kept in the account when signed in). */
export function remembered(): Remembered { try { const value = JSON.parse(localStorage.getItem(LAST_MAPPING_STORAGE_KEY) ?? "null"); return value && typeof value === "object" ? value : {}; } catch { return {}; } }
export function remember(patch: Remembered): void {
  const old = remembered();
  localStorage.setItem(LAST_MAPPING_STORAGE_KEY, JSON.stringify({ mapping: patch.mapping ?? old.mapping ?? detectMapping([]), binding: { ...defaultBinding(detectMapping([])), ...old.binding, ...patch.binding }, captions: { ...DEFAULT_CAPTIONS, ...old.captions, ...patch.captions } }));
}
const FILE = "file", NEW = "new", store = () => localProfileStore(window.localStorage), CHOICE_KEY = "epost-sender-choice";

/** Applies the sender choice remembered in the account; a choice already made in this browser wins. */
export const useSender = (choice: string): void => { if (choice && localStorage.getItem(CHOICE_KEY) === null) localStorage.setItem(CHOICE_KEY, choice); };

export class SenderPicker {
  private state: ProfileState = store().load();
  private choice: string;
  constructor(private root: HTMLElement, private info: BatchInfo, rows: readonly BatchRow[], private changed: (choice: string) => void) {
    const inFile = rows.some((row) => row.senderName && row.senderAddress), last = localStorage.getItem(CHOICE_KEY);
    this.info.senderInFile = inFile;
    this.choice = inFile && (last === FILE || !this.state.profiles.length || last === null) ? FILE : this.state.activeId;
    this.render();
  }
  get profile(): SenderProfile | undefined { return this.state.profiles.find(({ id }) => id === this.choice); }
  /** Copies of the records with the chosen sender. The shared batch itself is never changed by a sender choice. */
  apply(rows: readonly BatchRow[]): BatchRow[] {
    const saved = remembered().binding, kind = this.choice === FILE ? "UPLOAD_COLUMN" as const : "PROFILE_FIELD" as const;
    const binding: SenderBinding = { ...defaultBinding(detectMapping([])), ...saved, nameSource: kind, addressSource: kind };
    const mapping = { ...detectMapping([]), senderName: "Sender Name", senderAddress: "Sender Address" }, profile = this.profile;
    return rows.map((row) => { const sender = resolveSender(row, mapping, binding, profile); return { ...row, senderName: sender.name, senderAddress: sender.address, warnings: [...row.warnings] }; });
  }
  private render() {
    const select = el("select", { id: "senderPick" }) as HTMLSelectElement;
    if (this.info.senderInFile) select.append(el("option", { value: FILE, textContent: "Sender columns in this file" }));
    for (const p of this.state.profiles) select.append(el("option", { value: p.id, textContent: p.title || p.senderName || "Sender profile" }));
    if (!select.options.length) select.append(el("option", { value: "", textContent: "No sender profile yet" }));
    if (this.state.profiles.length || this.info.senderInFile) select.append(el("option", { value: NEW, textContent: "Add a sender…" }));
    select.value = this.choice;
    select.addEventListener("change", () => { if (select.value === NEW) { select.value = this.choice; return this.edit(emptyProfile(crypto.randomUUID(), "")); } this.choice = select.value; localStorage.setItem(CHOICE_KEY, select.value); if (select.value !== FILE) { this.state.activeId = select.value; store().save(this.state); } this.changed(this.choice); });
    const edit = el("button", { type: "button", className: "small-btn", id: "senderEdit", textContent: this.profile ? "Edit" : "Add sender" });
    edit.addEventListener("click", () => this.edit(this.profile ?? emptyProfile(crypto.randomUUID())));
    const show = () => { edit.textContent = this.profile ? "Edit" : "Add sender"; edit.hidden = this.choice === FILE; }; show();
    this.root.replaceChildren(el("label", {}, "Sender", select), edit);
    select.addEventListener("change", show);
  }
  private edit(profile: SenderProfile) {
    const field = (name: string, label: string, value: string, max = 160) => el("label", {}, label, el("input", { name, value, maxLength: max, dir: "auto", autocomplete: "off" }));
    const status = el("p", { className: "form-status", role: "status" });
    const form = el("form", { className: "ws-dialog-form", id: "senderForm" }, el("h2", { textContent: "Sender profile" }), el("p", { className: "ws-note", textContent: "Printed exactly as entered. Do not enter a CNIC here." }),
      el("div", { className: "ws-fields" }, field("title", "Profile name", profile.title, 60), ...PROFILE_FIELDS.map(({ key, label }) => field(key, label, profile[key]))), status,
      el("div", { className: "ws-actions" }, el("button", { className: "ws-btn primary", type: "submit", textContent: "Save profile" }), el("button", { className: "ws-btn", type: "button", textContent: "Cancel", onclick: () => dialog.close() }))) as HTMLFormElement;
    const dialog = el("dialog", { className: "ws-dialog" }, form) as HTMLDialogElement; dialog.setAttribute("aria-label", "Sender profile");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const next = { ...profile }; const data = new FormData(form);
      next.title = String(data.get("title") ?? "").trim() || String(data.get("senderName") ?? "").trim() || "Sender profile";
      for (const { key } of PROFILE_FIELDS) next[key] = String(data.get(key) ?? "").trim();
      if (profileContainsCnic(next)) { status.className = "form-status err"; status.textContent = "Remove the national ID number (CNIC); it must not be stored in a profile."; return; }
      if (!next.address || !(next.senderName || next.businessName)) { status.className = "form-status err"; status.textContent = "Enter a sender name and address."; return; }
      if (!next.senderName) next.senderName = next.businessName;
      const others = this.state.profiles.filter(({ id }) => id !== next.id);
      if (others.length >= 20) { status.className = "form-status err"; status.textContent = "At most 20 sender profiles."; return; }
      this.state = { activeId: next.id, profiles: [...others, next] }; store().save(this.state);
      this.choice = next.id; localStorage.setItem(CHOICE_KEY, next.id);
      dialog.close(); this.render(); this.changed(this.choice);
    });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog); dialog.showModal(); ($('[name="title"]', form) as HTMLInputElement).focus();
  }
}
