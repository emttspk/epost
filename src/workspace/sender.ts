/** Sender choice shared by Labels and Money Orders: one of the customer's saved sender profiles. Never the file, no built-in sender. */
import { $, api, el } from "../../site/api.js";
import { DEFAULT_CAPTIONS, LAST_MAPPING_STORAGE_KEY, PROFILE_FIELDS, defaultBinding, emptyProfile, holdsContact, labelSenderAddress, localProfileStore, profileContainsCnic, resolveSender, type LabelCaptions, type ProfileState, type SenderBinding, type SenderProfile } from "../sender";
import { detectMapping, getPaperPreset } from "../engine";
import { TEXT_FIT, fitTextMm, labelBoxes } from "../layout";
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
const ADDRESS = defaultBinding(detectMapping([])).addressParts;
const REQUIRED = new Set<string>(["senderName", "address", "telephone"]);
const store = () => localProfileStore(window.localStorage);

/** The From line of a label for this profile and whether it fits the approved A4 label (the smaller custom label is checked in Labels). */
function fromLine(profile: SenderProfile): { text: string; fits: boolean } {
  const name = profile.senderName || profile.businessName, address = labelSenderAddress(profile, [...ADDRESS]), box = labelBoxes(getPaperPreset("A4")), context = document.createElement("canvas").getContext("2d")!;
  const fits = ([[name, box.footerSender, TEXT_FIT.footerSender], [address, box.footerAddress, TEXT_FIT.footerAddress]] as const).every(([text, area, spec]) => !text || fitTextMm(context, text, area.width, area.height, spec.max, spec.min, spec.bold, spec.lineHeight, spec.wrap).fits);
  return { text: [name, address].filter(Boolean).join(" | "), fits };
}
/** The sender is always one of the customer's saved profiles, never the file and never set for a single record. It can be completed wherever it is used; with `manage` (Settings) more profiles are added. */
export class SenderPicker {
  private state: ProfileState = store().load();
  constructor(private root: HTMLElement, private changed: () => void, private manage = false) { this.render(); }
  get profile(): SenderProfile | undefined { return this.state.profiles.find(({ id }) => id === this.state.activeId) ?? this.state.profiles[0]; }
  /** Copies of the records as they print: with the chosen sender and the first contact number given. The shared batch itself is never changed by a sender choice. With `contact` (labels) the sender address line ends with the sender's contact number. */
  apply(rows: readonly BatchRow[], contact = false): BatchRow[] {
    const mapping = detectMapping([]), binding: SenderBinding = { ...defaultBinding(mapping), ...remembered().binding, nameSource: "PROFILE_FIELD", addressSource: "PROFILE_FIELD" };
    const sender = resolveSender({ senderName: "", senderAddress: "" }, mapping, binding, this.profile);
    const address = contact ? labelSenderAddress(this.profile, binding.addressParts, binding.addressCustom ?? []) : sender.address;
    return rows.map((row) => ({ ...row, senderName: sender.name, senderAddress: address, phone: contactOf(row), warnings: [...row.warnings] }));
  }
  private render() {
    const { profiles } = this.state, title = (p: SenderProfile) => p.title || p.senderName || "Sender profile", parts: Node[] = [];
    if (profiles.length > 1) {
      const select = el("select", { id: "senderPick" }, ...profiles.map((p) => el("option", { value: p.id, textContent: title(p) }))) as HTMLSelectElement; select.value = this.profile!.id;
      select.addEventListener("change", () => { this.state.activeId = select.value; store().save(this.state); this.changed(); });
      parts.push(el("label", {}, "Sender", select));
    } else parts.push(el("p", { id: "senderName", dir: "auto" }, "Sender: ", el("b", { textContent: profiles.length ? title(profiles[0]) : "No sender profile yet" })));
    const button = (id: string, textContent: string, onclick: () => void) => el("button", { type: "button", className: "small-btn", id, textContent, onclick });
    if (!profiles.length) parts.push(button("senderEdit", "Add sender", () => this.open()));
    else if (this.manage) parts.push(button("senderEdit", "Edit", () => this.open()), button("senderNew", "Add another", () => this.edit(emptyProfile(crypto.randomUUID(), ""))));
    else parts.push(button("senderEdit", "Edit sender", () => this.open()));
    this.root.replaceChildren(...parts);
  }
  /** Opens the chosen profile, or a new one when there is none yet. */
  open(): void { this.edit(this.profile ?? emptyProfile(crypto.randomUUID())); }
  private edit(profile: SenderProfile) {
    const field = (name: string, label: string, value: string, max = 160) => el("label", {}, label, el("input", { name, value, maxLength: max, dir: "auto", autocomplete: "off" }));
    const status = el("p", { className: "form-status", role: "status" }), line = el("p", { className: "ws-note", id: "fromLine", role: "status", dir: "auto" });
    const form = el("form", { className: "ws-dialog-form", id: "senderForm" }, el("h2", { textContent: "Sender profile" }), el("p", { className: "ws-note", textContent: "Printed exactly as entered. Do not enter a CNIC here." }),
      el("div", { className: "ws-fields" }, field("title", "Profile name", profile.title, 60), ...PROFILE_FIELDS.map(({ key, label }) => field(key, REQUIRED.has(key) ? `${label} *` : label, profile[key]))), line, status,
      el("div", { className: "ws-actions" }, el("button", { className: "ws-btn primary", type: "submit", textContent: "Save profile" }), el("button", { className: "ws-btn", type: "button", textContent: "Cancel", onclick: () => dialog.close() }))) as HTMLFormElement;
    const dialog = el("dialog", { className: "ws-dialog" }, form) as HTMLDialogElement; dialog.setAttribute("aria-label", "Sender profile");
    const draw = () => { const data = new FormData(form), now = { ...profile }; for (const { key } of PROFILE_FIELDS) now[key] = String(data.get(key) ?? "").trim(); const { text, fits } = fromLine(now); line.textContent = !text ? "" : fits ? `On the label: ${text}` : `On the label: ${text}. This is long for the From line: it prints in full, in smaller text. A shorter name or address reads better.`; line.className = fits ? "ws-note" : "ws-ask"; };
    form.addEventListener("input", draw); draw();
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const next = { ...profile }; const data = new FormData(form);
      next.title = String(data.get("title") ?? "").trim() || String(data.get("senderName") ?? "").trim() || "Sender profile";
      for (const { key } of PROFILE_FIELDS) next[key] = String(data.get(key) ?? "").trim();
      if (profileContainsCnic(next)) { status.className = "form-status err"; status.textContent = "Remove the national ID number (CNIC); it must not be stored in a profile."; return; }
      if (!next.address || !(next.senderName || next.businessName)) { status.className = "form-status err"; status.textContent = "Enter a sender name and address."; return; }
      if (!holdsContact(next.telephone) && !holdsContact(next.address)) { status.className = "form-status err"; status.textContent = "Enter the sender's telephone number; it is printed on every label."; return; }
      if (!next.senderName) next.senderName = next.businessName;
      const others = this.state.profiles.filter(({ id }) => id !== next.id);
      if (others.length >= 20) { status.className = "form-status err"; status.textContent = "At most 20 sender profiles."; return; }
      this.state = { activeId: next.id, profiles: [...others, next] }; store().save(this.state);
      dialog.close(); this.render(); this.changed();
    });
    dialog.addEventListener("close", () => dialog.remove());
    // A registered business prints its registered identity (EPOST-MO-005). The server enforces the same on what is stored.
    void api("me/business").then(({ ok, data }) => {
      const b = ok ? data.business : null; if (!b) return;
      const fixed: Record<string, string> = { businessName: b.name, senderName: b.name, address: b.address, city: b.city, district: "", province: b.province, postalCode: b.postalCode, telephone: b.phone };
      for (const [name, value] of Object.entries(fixed)) { const input = form.elements.namedItem(name) as HTMLInputElement | null; if (input) { input.value = value; input.readOnly = true; } }
      form.querySelector(".ws-note")!.textContent = "These are your registered business details. To change them, use Request profile change in Settings.";
      draw();
    });
    document.body.append(dialog); dialog.showModal(); ($('[name="title"]', form) as HTMLInputElement).focus();
  }
}
