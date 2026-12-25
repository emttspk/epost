/** Markup for the field-mapping and sender-profile screens. State and events stay in main.ts. */
import { FIELDS, type ImportMapping, type Order } from "./types";
import {
  ADDRESS_PART_KEYS,
  PROFILE_FIELDS,
  type LabelCaptions,
  type LabelTemplate,
  type ProfileState,
  type SenderBinding,
  type SenderProfile,
} from "./sender";

type Escape = (value: unknown) => string;

const SENDER_KEYS: ReadonlyArray<keyof ImportMapping> = ["senderName", "senderAddress"];
const PRINTED: ReadonlyArray<[keyof ImportMapping, string]> = [
  ["tracking", "Tracking number / barcode"],
  ["cod", "Declared amount"],
  ["city", "Destination city"],
  ["province", "Province"],
  ["orderId", "Order ID"],
  ["phone", "Contact number"],
  ["name", "Receiver name"],
  ["address", "Receiver address"],
  ["landmark", "Near by"],
  ["product", "Product"],
];

export type MappingViewState = {
  esc: Escape;
  fileName: string;
  rowCount: number;
  sheets: string[];
  sheetIndex: number;
  headers: string[];
  duplicates: string[];
  ambiguous: Array<{ label: string; headers: string[] }>;
  mapping: ImportMapping;
  binding: SenderBinding;
  captions: LabelCaptions;
  profiles: ProfileState;
  templates: LabelTemplate[];
  /** First data row after the current mapping and sender binding were applied. */
  example: Order | undefined;
  exampleSender: { name: string; address: string; nameSource: string; addressSource: string };
  status: string;
};

export function renderMappingView(state: MappingViewState): string {
  const { esc, mapping, binding, headers } = state;
  const option = (value: string, label: string, current: string) => `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(label)}</option>`;
  const columnRow = ({ key, label, required }: (typeof FIELDS)[number]) =>
    `<label class="mapping-row"><span>${esc(label)} ${required ? '<b class="required">Required</b>' : ""}</span><select data-map="${key}">${option("", "Not mapped", mapping[key])}${headers.map((header) => option(header, header, mapping[key])).join("")}</select></label>`;
  const warnings = [
    state.duplicates.length ? `Repeated column names (${state.duplicates.map(esc).join(", ")}) are numbered and never mapped automatically. Choose the right one.` : "",
    state.ambiguous.length ? `Choose the correct source for ambiguous fields: ${state.ambiguous.map(({ label, headers: sources }) => `${esc(label)} (${sources.map(esc).join(" / ")})`).join("; ")}.` : "",
    ...FIELDS.filter(({ key, required }) => required && !mapping[key]).map(({ label }) => `Required field “${esc(label)}” is not mapped.`),
  ].filter(Boolean);
  const profile = state.profiles.profiles.find(({ id }) => id === state.profiles.activeId);
  const sources = (current: string) => option("UPLOAD_COLUMN", "Upload column", current) + option("PROFILE_FIELD", "Sender profile", current);
  const provenance = [
    ...PRINTED.map(([key, label]) => ({ label, source: mapping[key] ? `Upload column “${mapping[key]}”` : "Not mapped (left blank)", value: String(state.example?.[key] ?? "") })),
    { label: "Sender name", source: state.exampleSender.nameSource, value: state.exampleSender.name },
    { label: "Sender address", source: state.exampleSender.addressSource, value: state.exampleSender.address },
  ];
  return `<section class="section-heading"><div><p class="kicker">IMPORT / FIELD MAPPING</p><h1>Match your columns.</h1><p>Every printed value comes from your file or your sender profile. Nothing is filled in for you.</p></div><div class="file-pill">${esc(state.fileName)} · ${state.rowCount} rows</div></section>
    ${warnings.length ? `<div class="mapping-warning" role="alert">${warnings.join("<br>")}</div>` : ""}
    <div class="toolbar">${state.sheets.length > 1 ? `<label>Worksheet <select id="sheetSelect">${state.sheets.map((name, index) => option(String(index), name, String(state.sheetIndex))).join("")}</select></label>` : ""}${state.templates.length ? `<label>Saved template <select id="templateSelect">${option("", "Choose…", "")}${state.templates.map(({ name }) => option(name, name, "")).join("")}</select></label>` : ""}</div>
    <h2>Recipient and parcel columns</h2><div class="mapping-list">${FIELDS.filter(({ key }) => !SENDER_KEYS.includes(key)).map(columnRow).join("")}</div>
    <h2>Sender details</h2><div class="mapping-list">
      <label class="mapping-row"><span>Sender name source</span><select data-binding="nameSource">${sources(binding.nameSource)}</select></label>
      ${binding.nameSource === "PROFILE_FIELD" ? `<label class="mapping-row"><span>Profile field for the name</span><select data-binding="profileNameField">${option("senderName", "Sender name", binding.profileNameField)}${option("businessName", "Business name", binding.profileNameField)}</select></label>` : ""}
      <label class="mapping-row"><span>Sender address source</span><select data-binding="addressSource">${sources(binding.addressSource)}</select></label>
      ${FIELDS.filter(({ key }) => SENDER_KEYS.includes(key)).map(columnRow).join("")}
      <label class="mapping-row"><span>Sender profile</span><select id="activeProfile">${state.profiles.profiles.length ? state.profiles.profiles.map(({ id, title }) => option(id, title, state.profiles.activeId)).join("") : option("", "No profile yet", "")}</select></label>
    </div>
    <fieldset class="address-parts"><legend>Profile address includes</legend>${ADDRESS_PART_KEYS.map((key) => `<label class="check"><input type="checkbox" data-address-part="${key}" ${binding.addressParts.includes(key) ? "checked" : ""}> ${esc(PROFILE_FIELDS.find((field) => field.key === key)!.label)}</label>`).join("")}${(profile?.custom ?? []).map(({ label }) => `<label class="check"><input type="checkbox" data-address-custom="${esc(label)}" ${binding.addressCustom.includes(label) ? "checked" : ""}> ${esc(label)}</label>`).join("")}</fieldset>
    <label class="check"><input id="profileFallback" type="checkbox" ${binding.profileFallback ? "checked" : ""}> Use my sender profile when an uploaded sender cell is empty</label>
    <p><button class="button secondary" data-view="profiles">Manage sender profiles</button></p>
    <h2>Label captions</h2><div class="mapping-list">${(["order", "nearby", "product"] as const).map((key) => `<label class="mapping-row"><span>Caption for ${key === "order" ? "Order ID" : key === "nearby" ? "Near by" : "Product"}</span><input data-caption="${key}" maxlength="14" value="${esc(state.captions[key])}"></label>`).join("")}</div>
    <h2>Where each printed value comes from (first row)</h2><div class="table-wrap"><table class="provenance"><thead><tr><th>PRINTED FIELD</th><th>SOURCE</th><th>FIRST ROW</th></tr></thead><tbody>${provenance.map(({ label, source, value }) => `<tr><td>${esc(label)}</td><td>${esc(source)}</td><td dir="auto">${esc(value || "—")}</td></tr>`).join("")}</tbody></table></div>
    <div class="button-row"><label class="check"><input id="savePreset" type="checkbox"> Save mapping on this device</label><label>Template name <input id="templateName" maxlength="60" placeholder="optional"></label><button class="button primary" id="applyMapping">Review ${state.rowCount} rows <span>→</span></button></div><p class="status-line" role="status">${esc(state.status)}</p>`;
}

export function renderProfilesView(esc: Escape, state: ProfileState, draft: SenderProfile, status: string, canReturn: boolean): string {
  return `<section class="section-heading"><div><p class="kicker">ACCOUNT / SENDER PROFILES</p><h1>Your sender details.</h1><p>Stored only in this browser. They print exactly as entered. Do not enter a CNIC here.</p></div>${canReturn ? '<button class="button secondary" id="profileBack">Back to mapping</button>' : ""}</section>
    <div class="toolbar"><label>Profile <select id="profilePick">${state.profiles.map(({ id, title }) => `<option value="${esc(id)}" ${id === draft.id ? "selected" : ""}>${esc(title)}</option>`).join("")}${state.profiles.some(({ id }) => id === draft.id) ? "" : `<option value="${esc(draft.id)}" selected>New profile</option>`}</select></label><button class="button ghost" id="profileNew">New profile</button></div>
    <form id="profileForm" class="profile-form"><label>Profile name<input name="title" maxlength="60" required value="${esc(draft.title)}"></label>${PROFILE_FIELDS.map(({ key, label }) => `<label>${esc(label)}<input name="${key}" dir="auto" maxlength="160" value="${esc(draft[key])}"></label>`).join("")}<label>Custom fields (one per line, “Label: value”)<textarea name="custom" rows="3" dir="auto">${esc(draft.custom.map(({ label, value }) => `${label}: ${value}`).join("\n"))}</textarea></label><div class="button-row"><button class="button primary">Save profile</button><button class="button ghost" type="button" id="profileDelete" ${state.profiles.some(({ id }) => id === draft.id) ? "" : "disabled"}>Delete profile</button></div></form><p class="status-line" role="status">${esc(status)}</p>`;
}
