/** Sender choice shared by Labels and Money Orders: one of the customer's saved sender profiles. Never the file, no built-in sender. */
import { $, el } from "../../site/api.js";
import { DEFAULT_CAPTIONS, LAST_MAPPING_STORAGE_KEY, PROFILE_FIELDS, defaultBinding, emptyProfile, localProfileStore, profileContainsCnic, resolveSender, type LabelCaptions, type ProfileState, type SenderBinding, type SenderProfile } from "../sender";
import { detectMapping } from "../engine";
import type { ImportMapping } from "../types";
import type { BatchRow } from "./batch";
import { contactOf } from "./rules";

export type Remembered = { mapping?: Partial<ImportMapping>; binding?: Partial<SenderBinding>; captions?: Partial<LabelCaptions> };
/** The customer's approved column matches, sender details and captions (kept in the account when signed in). */
export function remembered(): Remembered { try { const value = JSON.parse(localStorage.getItem(LAST_MAPPING_STORAGE_KEY) ?? "null"); return value && typeof value === "object" ? value : {}; } catch { return {}; } }
export function remember(patch: Remembered): void {
  const old = remembered();
  localStorage.setItem(LAST_MAPPING_STORAGE_KEY, JSON.stringify({ mapping: patch.mapping ?? old.mapping ?? detectMapping([]), binding: { ...defaultBinding(detectMapping([])), ...old.binding, ...patch.binding }, captions: { ...DEFAULT_CAPTIONS, ...old.captions, ...patch.captions } }));
}
const store = () => localProfileStore(window.localStorage), MANAGE = "/workspace/settings/#senders";

/** The sender is always one of the customer's saved profiles. Labels and Money Orders only choose one; with `manage` (Settings) profiles are added and changed. */
export class SenderPicker {
  private state: ProfileState = store().load();
  constructor(private root: HTMLElement, private changed: () => void, private manage = false) { this.render(); }
  get profile(): SenderProfile | undefined { return this.state.profiles.find(({ id }) => id === this.state.activeId) ?? this.state.profiles[0]; }
  /** Copies of the records as they print: with the chosen sender and the first contact number given. The shared batch itself is never changed by a sender choice. */
  apply(rows: readonly BatchRow[]): BatchRow[] {
    const mapping = detectMapping([]), binding: SenderBinding = { ...defaultBinding(mapping), ...remembered().binding, nameSource: "PROFILE_FIELD", addressSource: "PROFILE_FIELD" };
    const sender = resolveSender({ senderName: "", senderAddress: "" }, mapping, binding, this.profile);
    return rows.map((row) => ({ ...row, senderName: sender.name, senderAddress: sender.address, phone: contactOf(row), warnings: [...row.warnings] }));
  }
  private render() {
    const { profiles } = this.state, title = (p: SenderProfile) => p.title || p.senderName || "Sender profile", parts: Node[] = [];
    if (profiles.length > 1) {
      const select = el("select", { id: "senderPick" }, ...profiles.map((p) => el("option", { value: p.id, textContent: title(p) }))) as HTMLSelectElement; select.value = this.profile!.id;
      select.addEventListener("change", () => { this.state.activeId = select.value; store().save(this.state); this.changed(); });
      parts.push(el("label", {}, "Sender", select));
    } else parts.push(el("p", { id: "senderName", dir: "auto" }, "Sender: ", el("b", { textContent: profiles.length ? title(profiles[0]) : "No sender profile yet" })));
    const button = (id: string, textContent: string, onclick: () => void) => el("button", { type: "button", className: "small-btn", id, textContent, onclick });
    if (!profiles.length) parts.push(button("senderEdit", "Add sender", () => this.edit(emptyProfile(crypto.randomUUID()))));
    else if (this.manage) parts.push(button("senderEdit", "Edit", () => this.edit(this.profile!)), button("senderNew", "Add another", () => this.edit(emptyProfile(crypto.randomUUID(), ""))));
    else parts.push(el("a", { className: "small-btn", id: "senderManage", href: MANAGE, textContent: "Manage" }));
    this.root.replaceChildren(...parts);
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
      dialog.close(); this.render(); this.changed();
    });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog); dialog.showModal(); ($('[name="title"]', form) as HTMLInputElement).focus();
  }
}
