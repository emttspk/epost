/**
 * Sender profiles, field-source bindings and reusable label templates.
 *
 * Every printed sender value comes from exactly one explicit source: a column of the customer's upload (UPLOAD_COLUMN) or a field of the
 * customer's own sender profile (PROFILE_FIELD). There are no built-in business defaults. Storage is browser-local; account-backed,
 * multi-tenant profiles are a later task and only need another `SenderProfileStore` implementation.
 */
import type { ImportMapping, Order } from "./types";

export const PROFILE_FIELDS = [
  { key: "businessName", label: "Business name" },
  { key: "senderName", label: "Sender name" },
  { key: "address", label: "Sender address" },
  { key: "city", label: "City" },
  { key: "district", label: "District" },
  { key: "province", label: "Province" },
  { key: "postalCode", label: "Postal code" },
  { key: "telephone", label: "Telephone" },
  { key: "email", label: "Email" },
] as const;

export type ProfileFieldKey = (typeof PROFILE_FIELDS)[number]["key"];
export type CustomProfileField = { label: string; value: string };
export type SenderProfile = { id: string; title: string; custom: CustomProfileField[] } & Record<ProfileFieldKey, string>;

export type ProfileNameField = "senderName" | "businessName";
/** Parts that may be appended, in this fixed order, to the printed sender address. */
export const ADDRESS_PART_KEYS = ["address", "city", "district", "province", "postalCode", "telephone"] as const;
export type AddressPartKey = (typeof ADDRESS_PART_KEYS)[number];

export type FieldSourceKind = "UPLOAD_COLUMN" | "PROFILE_FIELD";

export type SenderBinding = {
  nameSource: FieldSourceKind;
  profileNameField: ProfileNameField;
  addressSource: FieldSourceKind;
  addressParts: AddressPartKey[];
  /** Labels of profile custom fields appended after the address parts. */
  addressCustom: string[];
  /** Only when true may an empty uploaded sender cell be filled from the profile. Off by default and visible in the mapping screen. */
  profileFallback: boolean;
};

export type LabelCaptions = { order: string; nearby: string; product: string };
export const DEFAULT_CAPTIONS: Readonly<LabelCaptions> = Object.freeze({ order: "Order ID", nearby: "Near by:", product: "Product:" });

export function emptyProfile(id: string, title = "My sender profile"): SenderProfile {
  return { id, title, custom: [], businessName: "", senderName: "", address: "", city: "", district: "", province: "", postalCode: "", telephone: "", email: "" };
}

/** Upload columns win when the workbook has them; otherwise the customer's profile is the source. */
export function defaultBinding(mapping: ImportMapping): SenderBinding {
  return {
    nameSource: mapping.senderName ? "UPLOAD_COLUMN" : "PROFILE_FIELD",
    profileNameField: "senderName",
    addressSource: mapping.senderAddress ? "UPLOAD_COLUMN" : "PROFILE_FIELD",
    addressParts: ["address", "city"],
    addressCustom: [],
    profileFallback: false,
  };
}

export function profileName(profile: SenderProfile | undefined, field: ProfileNameField): string {
  return profile?.[field]?.trim() ?? "";
}

/** Explicit formatting rule: the selected, non-empty profile parts joined by ", ". A missing street address yields nothing. */
export function profileAddress(profile: SenderProfile | undefined, parts: readonly AddressPartKey[], custom: readonly string[] = []): string {
  if (!profile || (parts.includes("address") && !profile.address.trim())) return "";
  const standard = ADDRESS_PART_KEYS.filter((key) => parts.includes(key)).map((key) => profile[key].trim());
  const extra = profile.custom.filter((item) => custom.includes(item.label)).map((item) => item.value.trim());
  return [...standard, ...extra].filter(Boolean).join(", ");
}

/** Seven or more digits, with the usual separators: a contact number inside printed sender text. */
const CONTACT_IN_TEXT = /(?:\d[\s()-]*){7,}/u;
export const holdsContact = (text: string): boolean => CONTACT_IN_TEXT.test(text);
/** The sender address line of a label: address, city and contact number. A part already written in the address is not repeated. */
export function labelSenderAddress(profile: SenderProfile | undefined, parts: readonly AddressPartKey[], custom: readonly string[] = []): string {
  const address = profile?.address.trim() ?? "";
  const repeated = (key: AddressPartKey) => key === "telephone" ? holdsContact(address) : key === "city" && Boolean(profile?.city.trim()) && address.toLowerCase().split(/[,،:;]/u).some((part) => part.trim() === profile!.city.trim().toLowerCase());
  return profileAddress(profile, [...new Set<AddressPartKey>([...parts, "telephone"])].filter((key) => !repeated(key)), custom);
}

export type ResolvedSender = { name: string; address: string; nameSource: string; addressSource: string };

export function resolveSender(
  uploaded: Pick<Order, "senderName" | "senderAddress">,
  mapping: ImportMapping,
  binding: SenderBinding,
  profile: SenderProfile | undefined,
): ResolvedSender {
  const resolve = (kind: FieldSourceKind, column: string, uploadValue: string, profileValue: string, profileLabel: string) => {
    if (kind === "PROFILE_FIELD") return { value: profileValue, source: profileValue ? profileLabel : "Missing (sender profile is incomplete)" };
    if (uploadValue) return { value: uploadValue, source: `Upload column “${column}”` };
    if (binding.profileFallback && profileValue) return { value: profileValue, source: `${profileLabel} (fallback for an empty cell)` };
    return { value: "", source: column ? `Missing (column “${column}” is empty)` : "Missing (no column mapped)" };
  };
  const nameLabel = `Sender profile: ${PROFILE_FIELDS.find(({ key }) => key === binding.profileNameField)!.label}`;
  const addressLabel = `Sender profile: ${PROFILE_FIELDS.filter(({ key }) => (binding.addressParts as string[]).includes(key)).map(({ label }) => String(label)).concat(binding.addressCustom ?? []).join(" + ")}`;
  const name = resolve(binding.nameSource, mapping.senderName, uploaded.senderName, profileName(profile, binding.profileNameField), nameLabel);
  const address = resolve(binding.addressSource, mapping.senderAddress, uploaded.senderAddress, profileAddress(profile, binding.addressParts, binding.addressCustom ?? []), addressLabel);
  return { name: name.value, address: address.value, nameSource: name.source, addressSource: address.source };
}

export function applySender(orders: Order[], mapping: ImportMapping, binding: SenderBinding, profile: SenderProfile | undefined): Order[] {
  for (const order of orders) {
    const sender = resolveSender(order, mapping, binding, profile);
    order.senderName = sender.name;
    order.senderAddress = sender.address;
  }
  return orders;
}

// ---- Browser-local persistence (ePost namespace) --------------------------------------------------

export const PROFILE_STORAGE_KEY = "epost-sender-profiles-v1";
export const TEMPLATE_STORAGE_KEY = "epost-label-templates-v1";
export const LAST_MAPPING_STORAGE_KEY = "epost-label-mapping-v2";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ProfileState = { activeId: string; profiles: SenderProfile[] };
export interface SenderProfileStore {
  load(): ProfileState;
  save(state: ProfileState): void;
}

const CNIC_PATTERN = /\d{5}[-\s]?\d{7}[-\s]?\d/u;
/** CNIC belongs only to the session-only money-order field, never to a stored sender profile. */
export function profileContainsCnic(profile: SenderProfile): boolean {
  return [...PROFILE_FIELDS.map(({ key }) => profile[key]), ...profile.custom.flatMap((item) => [item.label, item.value])]
    .some((value) => /cnic/iu.test(value) || CNIC_PATTERN.test(value.replace(/^\+?92/u, "")));
}

function sanitizeProfile(input: unknown): SenderProfile | undefined {
  if (!input || typeof input !== "object") return undefined;
  const source = input as Record<string, unknown>;
  if (typeof source.id !== "string" || !source.id) return undefined;
  const profile = emptyProfile(source.id, typeof source.title === "string" ? source.title : "Sender profile");
  for (const { key } of PROFILE_FIELDS) if (typeof source[key] === "string") profile[key] = source[key] as string;
  if (Array.isArray(source.custom))
    profile.custom = source.custom.filter((item): item is CustomProfileField => Boolean(item) && typeof (item as CustomProfileField).label === "string" && typeof (item as CustomProfileField).value === "string");
  return profile;
}

export function localProfileStore(storage: StorageLike): SenderProfileStore {
  return {
    load() {
      try {
        const parsed = JSON.parse(storage.getItem(PROFILE_STORAGE_KEY) ?? "null") as ProfileState | null;
        const profiles = (parsed?.profiles ?? []).map(sanitizeProfile).filter((item): item is SenderProfile => Boolean(item));
        return { profiles, activeId: profiles.some(({ id }) => id === parsed?.activeId) ? parsed!.activeId : profiles[0]?.id ?? "" };
      } catch {
        return { activeId: "", profiles: [] };
      }
    },
    save(state) {
      if (state.profiles.some(profileContainsCnic)) throw new Error("SENDER_PROFILE_MUST_NOT_CONTAIN_CNIC");
      storage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(state));
    },
  };
}

export type LabelTemplate = { name: string; mapping: ImportMapping; binding: SenderBinding; captions: LabelCaptions };

export function loadTemplates(storage: StorageLike): LabelTemplate[] {
  try {
    const parsed = JSON.parse(storage.getItem(TEMPLATE_STORAGE_KEY) ?? "[]") as LabelTemplate[];
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.name === "string" && item.mapping && item.binding && item.captions) : [];
  } catch {
    return [];
  }
}

export function saveTemplate(storage: StorageLike, template: LabelTemplate): LabelTemplate[] {
  const templates = [...loadTemplates(storage).filter(({ name }) => name !== template.name), template];
  storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
  return templates;
}

/** Applies a saved mapping to a new workbook: only columns that exist in it are taken over. */
export function mergeTemplate(detected: ImportMapping, saved: Partial<ImportMapping>, headers: readonly string[]): ImportMapping {
  const mapping = { ...detected };
  for (const key of Object.keys(mapping) as Array<keyof ImportMapping>) {
    const column = saved[key];
    // One column never fills two fields (EPOST-007A).
    if (column && headers.includes(column) && !Object.entries(mapping).some(([other, used]) => other !== key && used === column)) mapping[key] = column;
  }
  return mapping;
}
