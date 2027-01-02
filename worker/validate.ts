// Server-side validation of every customer-stored document. Values are stored as data and never rendered as HTML by the server.
import { COD_LIMIT, DEFAULT_BANDS, MAX_COD_AMOUNT, isCod, validBands } from "../site/ship-core.js";
import { clean } from "./util";

export const BLOB_NAMES = ["business", "profiles", "templates", "lastMapping", "shipments", "settings", "labelPrefs", "moCnic"] as const;
/** Label layouts: A4 is open to everybody; the others need a permission set by the administrator for that customer. */
export const STANDARD_LAYOUT = "A4", EXTRA_LAYOUTS = ["CUSTOM"] as const;
export type BlobName = (typeof BLOB_NAMES)[number];
export class ValidationError extends Error {}

const CNIC = /\d{5}[-\s]?\d{7}[-\s]?\d/u;
const str = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const fail = (message: string): never => { throw new ValidationError(message); };
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export const PROFILE_KEYS = ["businessName", "senderName", "address", "city", "district", "province", "postalCode", "telephone", "email"] as const;
export const STATUSES = ["unverified", "transit", "delivered", "returned", "cancelled"] as const;
export const PAYMENTS = ["pending", "received", "none"] as const;

function plainJson(value: unknown, depth = 0): unknown {
  if (depth > 6) return fail("Data is nested too deeply.");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : fail("Invalid number.");
  if (typeof value === "string") return value.slice(0, 500);
  if (Array.isArray(value)) { if (value.length > 100) fail("List too long."); return value.map((item) => plainJson(item, depth + 1)); }
  if (isObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 60)) { if (key === "__proto__" || key === "constructor") continue; out[key.slice(0, 60)] = plainJson(item, depth + 1); }
    return out;
  }
  return fail("Unsupported value.");
}

export function validateBlob(name: BlobName, input: unknown): unknown {
  switch (name) {
    // The Money Order Seller/Sender CNIC (owner, 2027-01-02): the only stored document that may hold one, and nothing else.
    case "moCnic": {
      if (!isObject(input) || !isObject(input.byProfile)) return fail("Invalid CNIC.");
      const entries = Object.entries(input.byProfile);
      if (entries.length > 40 || entries.some(([key, value]) => !/^[A-Za-z0-9_-]{1,64}$/u.test(key) || typeof value !== "string" || !/^\d{5}-\d{7}-\d$/u.test(value))) return fail("The CNIC has 13 digits.");
      return { byProfile: Object.fromEntries(entries) };
    }
    case "business": {
      if (!isObject(input)) return fail("Invalid business profile.");
      const out = { businessName: clean(input.businessName, 120), contactName: clean(input.contactName, 80), phone: clean(input.phone, 30), city: clean(input.city, 60), province: clean(input.province, 60), website: clean(input.website, 120) };
      if (Object.values(out).some((v) => CNIC.test(v))) fail("Do not store a national ID number (CNIC) in your profile.");
      return out;
    }
    case "profiles": {
      if (!isObject(input) || !Array.isArray(input.profiles)) return fail("Invalid sender profiles.");
      if (input.profiles.length > 20) fail("At most 20 sender profiles.");
      const profiles = input.profiles.map((raw) => {
        if (!isObject(raw) || typeof raw.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(raw.id)) return fail("Invalid sender profile.");
        const profile: Record<string, unknown> = { id: raw.id, title: str(raw.title, 80) };
        for (const key of PROFILE_KEYS) profile[key] = str(raw[key], 200);
        const custom = Array.isArray(raw.custom) ? raw.custom.slice(0, 10) : [];
        profile.custom = custom.filter(isObject).map((item) => ({ label: str(item.label, 60), value: str(item.value, 200) }));
        const text = [...PROFILE_KEYS.map((k) => profile[k] as string), ...(profile.custom as { label: string; value: string }[]).flatMap((i) => [i.label, i.value])];
        if (text.some((v) => /cnic/iu.test(v) || CNIC.test(v.replace(/^\+?92/u, "")))) fail("Sender profiles must not contain a national ID number (CNIC).");
        return profile;
      });
      const activeId = typeof input.activeId === "string" && profiles.some((p) => p.id === input.activeId) ? input.activeId : (profiles[0]?.id ?? "");
      return { activeId, profiles };
    }
    case "templates": {
      if (!Array.isArray(input) || input.length > 50) return fail("Invalid saved mappings.");
      return input.map((raw) => {
        if (!isObject(raw) || typeof raw.name !== "string" || !raw.name.trim()) return fail("Invalid saved mapping.");
        return { name: raw.name.trim().slice(0, 60), mapping: plainJson(raw.mapping), binding: plainJson(raw.binding), captions: plainJson(raw.captions) };
      });
    }
    case "lastMapping": {
      if (!isObject(input)) return fail("Invalid mapping.");
      return { mapping: plainJson(input.mapping), binding: plainJson(input.binding), captions: plainJson(input.captions) };
    }
    case "labelPrefs": {
      if (!isObject(input)) return fail("Invalid label preferences.");
      const layout = input.layout === undefined ? STANDARD_LAYOUT : input.layout;
      if (layout !== STANDARD_LAYOUT && !EXTRA_LAYOUTS.includes(layout as never)) return fail("Unknown label layout.");
      return { layout, safe: input.safe !== false, accent: input.accent === true, product: input.product !== false, sender: typeof input.sender === "string" && /^[A-Za-z0-9_-]{0,64}$/u.test(input.sender) ? input.sender : "" };
    }
    case "settings": {
      if (!isObject(input)) return fail("Invalid settings.");
      const bands = input.bands === undefined ? DEFAULT_BANDS : input.bands;
      if (!validBands(bands)) return fail("Aging thresholds must be four whole numbers (days), each larger than the one before, up to 365.");
      // Summary e-mails are permanently off (EPOST-006A); an old client asking for them is stored as off.
      return { bands, emailSummary: false };
    }
    case "shipments": {
      if (!Array.isArray(input) || input.length > 2000) return fail("At most 2000 shipment records.");
      return input.map((raw) => {
        if (!isObject(raw)) return fail("Invalid shipment record.");
        const booked = str(raw.booked, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/u.test(booked)) fail("Invalid booking date.");
        const amount = str(raw.amount, 12);
        if (amount && !/^\d{1,9}(\.\d{1,2})?$/u.test(amount)) fail("Invalid amount.");
        if (Number(amount) > MAX_COD_AMOUNT && isCod({ article: clean(raw.article, 40), service: "" })) fail(COD_LIMIT);
        const status = STATUSES.includes(raw.status as never) ? (raw.status as string) : "unverified";
        const payment = PAYMENTS.includes(raw.payment as never) ? (raw.payment as string) : "none";
        const id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,64}$/u.test(raw.id) ? raw.id : fail("Invalid record id.");
        return { id, article: clean(raw.article, 40), booked, amount, status, payment };
      });
    }
  }
}

export const MAX_BLOB_BYTES = 400_000;
