/**
 * Money Order values for the supplied forms (EPOST-MO-002; released in the registered workspace by EPOST-MO-004).
 * Owner mapping: on a shipment form the BUYER (article receiver) is the remitter («بھیجنے والے») and the SELLER (sender profile) is the payee
 * («وصول کرنے والے»). The uploaded record is never changed. CNICs are passed in for one call; only the workspace
 * keeps the Seller/Sender number (workspace/mo-cnic.ts).
 */
import { formatSenderCnic } from "./cnic";
import { wantsRequest, type RedeliveryRequest } from "./request";
import type { SenderProfile } from "../sender";
import { calculateCommission, labelPrefix, moneyOrderCommission, normalizeTrackingReference } from "../tracking-rules";
import type { Order } from "../types";
import { contactOf } from "../workspace/rules";
import { planForms, type FormPlan, type Portion } from "./split";
import { englishWords, urduWords } from "./words";

export type FormKey = "vp" | "cod" | "mob";
export type ArticleClass = "letter" | "parcel";
/** `values` is keyed by field id (see fields.ts). `blocked` stops the form; `review` prints with the reason shown to the customer. */
export type MoFormData = Readonly<{ form: FormKey; values: Readonly<Record<string, string>>; strike: ArticleClass | ""; gross: number; commission: number; net: number; blocked: readonly string[]; review: readonly string[]; request?: RedeliveryRequest }>;

/** `portion` is one form of a shipment that needs several (split.ts); the weight defaults to the record's own. */
export type ShipmentInputs = Readonly<{ buyerCnic?: string; sellerCnic?: string; weightKg?: number; portion?: Portion }>;

/** Provisional COD classes (owner, EPOST-MO-002; the 2 kg boundary needs confirmation): below 2 kg letter, 2 to 30 kg parcel. */
export function classifyCodWeight(weightKg: number | undefined): ArticleClass | "review" {
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 30) return "review";
  return weightKg < 2 ? "letter" : "parcel";
}

// One formatter for every form (EPOST-LAUNCH-001A): building one for each record was most of the time of a 5,000-record list.
const KARACHI = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "2-digit", year: "numeric" });
export function karachiDate(now: Date): string {
  const part = KARACHI.formatToParts(now);
  const get = (type: string) => part.find((item) => item.type === type)!.value;
  return `${get("day")}-${get("month")}-${get("year")}`;
}

const rupees = (n: number) => n.toLocaleString("en-US");
/** Address parts in order, leaving out a part the earlier text already ends a phrase with (a city typed into the address). */
export function joinAddress(parts: readonly (string | undefined)[]): string {
  const kept: string[] = [];
  for (const part of parts.map((value) => value?.trim() ?? "").filter(Boolean)) {
    const phrases = kept.join(",").toLowerCase().split(/[,،]/u).map((value) => value.trim());
    if (!phrases.includes(part.toLowerCase())) kept.push(part);
  }
  const urdu = (value: string) => /[\u0600-\u06FF]/u.test(value);
  return kept.reduce((all, part, i) => (i ? `${all}${urdu(kept[i - 1]) && urdu(part) ? "، " : ", "}${part}` : part), "");
}
const isolate = (value: string) => (value ? `\u2068${value}\u2069` : "");
const withPhone = (address: string, phone: string) => [isolate(address), isolate(phone)].filter(Boolean).join(" · ");
const postcode = (value: string | undefined) => (/^\d{5}$/u.test(value?.trim() ?? "") ? value!.trim() : "");

function cnic(value: string | undefined, whose: string, blocked: string[]): string {
  const result = formatSenderCnic(value ?? "");
  if (result.status === "invalid") blocked.push(`${whose} CNIC must be 13 digits.`);
  return result.formatted && `CNIC - ${result.formatted}`; // owner, 2027-01-02: printed with its name
}
const filled = (values: Record<string, string>) => Object.freeze(Object.fromEntries(Object.entries(values).filter(([, value]) => value)));

/** VPL and VPP on M.O.-51, COD on U.M.O.-1 (a). */
export function shipmentForm(row: Readonly<Order>, seller: SenderProfile | undefined, inputs: ShipmentInputs, now: Date): MoFormData {
  const blocked: string[] = [], review: string[] = [];
  const prefix = labelPrefix(row.tracking), article = normalizeTrackingReference(row.tracking);
  const form: FormKey = prefix === "COD" ? "cod" : "vp";
  if ((prefix !== "VPL" && prefix !== "VPP" && prefix !== "COD") || !/^(?:VPL|VPP|COD)\d{8}$/u.test(article)) blocked.push("The article number must be VPL, VPP or COD and 8 digits.");

  const parsed = calculateCommission(row.cod);
  if (!parsed.ok) blocked.push("The amount is missing or not a whole-rupee amount that can be used.");
  const gross = inputs.portion?.gross ?? (parsed.ok ? parsed.declaredAmount : 0);
  const commission = inputs.portion?.commission ?? moneyOrderCommission(row.tracking, row.cod); // zero for COD
  const net = gross - commission;
  if (parsed.ok && net <= 0) blocked.push("The amount is not larger than the Money Order commission.");
  if (form === "vp" && net > 20_000) review.push("Above Rs. 20,000: more than one money order form may carry.");
  const weightKg = inputs.weightKg ?? (row.weight ? Number(row.weight) / 1000 : undefined);

  let kind: ArticleClass | "" = prefix === "VPL" ? "letter" : prefix === "VPP" ? "parcel" : "";
  if (prefix === "COD" && weightKg === undefined) review.push("No weight: strike out Letter or Parcel by hand.");
  else if (prefix === "COD") {
    const byWeight = classifyCodWeight(weightKg);
    if (byWeight === "review") blocked.push("COD weight is 0 or above 30,000 g: review this record.");
    else {
      kind = byWeight;
    }
  }

  const buyerPhone = contactOf(row), buyerAddress = joinAddress([row.address, row.landmark, row.city, row.province]);
  const sellerName = seller?.senderName.trim() || seller?.businessName.trim() || "";
  const sellerAddress = joinAddress([seller?.address, seller?.city, seller?.district, seller?.province]);
  const sellerPhone = seller?.telephone.trim() ?? "";
  if (!row.name.trim() || !buyerAddress || !buyerPhone) blocked.push("Buyer name, address and telephone are required.");
  if (!sellerName || !sellerAddress || !sellerPhone) blocked.push("Seller name, address and telephone are required (sender profile).");
  const buyerCnic = cnic(inputs.buyerCnic, "Buyer", blocked), sellerCnic = cnic(inputs.sellerCnic, "Seller", blocked);
  if (blocked.length) return Object.freeze({ form, values: Object.freeze({}), strike: "", gross, commission, net, blocked: Object.freeze(blocked), review: Object.freeze(review) });

  const figures = rupees(net);
  const values = filled({
    articleNo: row.tracking, amountBox: figures, wordsEn: `${englishWords(net)} only`,
    figuresRs: figures, figuresPs: form === "vp" ? "00" : "", wordsUr: `${urduWords(net)} روپے`,
    sender1: row.name.trim(), sender2: withPhone(buyerAddress, buyerPhone), sender3: buyerCnic,
    payee1: sellerName, payee2: withPhone(sellerAddress, sellerPhone), payee3: sellerCnic, payeePc: postcode(seller?.postalCode),
    declDate: karachiDate(now), intDate: karachiDate(now),
    intRs: figures, intPs: "00", intKind: figures, intItem: row.tracking, intTo: row.name.trim(), intToPhone: buyerPhone,
  });
  // The class that does NOT apply is struck out; with no weight, neither is.
  const request: RedeliveryRequest | undefined = wantsRequest(row.reforward) ? Object.freeze({ form, article: row.tracking, date: karachiDate(now), seller: sellerName }) : undefined;
  return Object.freeze({ form, values, request, strike: kind === "letter" ? "parcel" : kind === "parcel" ? "letter" : "", gross, commission, net, blocked: Object.freeze([]), review: Object.freeze(review) });
}

/** All forms of one shipment. The plan's totals equal the shipment's; the shipment itself stays one record. */
export function shipmentForms(row: Readonly<Order>, seller: SenderProfile | undefined, inputs: ShipmentInputs, now: Date): Readonly<{ plan: FormPlan; forms: readonly MoFormData[] }> {
  const prefix = labelPrefix(row.tracking), parsed = calculateCommission(row.cod);
  const plan = planForms(prefix === "COD" ? "cod" : "vp", parsed.ok ? parsed.declaredAmount : 0);
  const forms = plan.portions.length > 1 ? plan.portions.map((portion) => shipmentForm(row, seller, { ...inputs, portion }, now)) : [shipmentForm(row, seller, inputs, now)];
  return Object.freeze({ plan, forms: Object.freeze(forms) });
}

export type MobParty = Readonly<{ name: string; address: string; phone: string; cnic?: string; postcode?: string }>;
export type MobInput = Readonly<{ remitter: MobParty; payee: MobParty; amount: string; message?: string }>;

/** Independent transfer on M.O.B: exactly what the customer enters. The VPL/VPP commission table is not applied. */
export function mobForm(input: MobInput, now: Date): MoFormData {
  const blocked: string[] = [], review: string[] = [];
  const text = input.amount.trim(), gross = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})$/u.test(text) ? Number(text.replaceAll(",", "")) : 0;
  if (!Number.isSafeInteger(gross) || gross <= 0) blocked.push("Enter the amount in whole rupees.");
  if (gross > 20_000) blocked.push("Above Rs. 20,000: one money order carries at most Rs. 20,000. Manual review; nothing is split.");
  for (const [who, party] of [["Remitter", input.remitter], ["Payee", input.payee]] as const) {
    if (!party.name.trim() || !party.address.trim() || !party.phone.trim()) blocked.push(`${who} name, address and telephone are required.`);
  }
  const remitterCnic = cnic(input.remitter.cnic, "Remitter", blocked), payeeCnic = cnic(input.payee.cnic, "Payee", blocked);
  const base = { form: "mob" as const, strike: "" as const, gross, commission: 0, net: gross };
  if (blocked.length) return Object.freeze({ ...base, values: Object.freeze({}), blocked: Object.freeze(blocked), review: Object.freeze(review) });

  const figures = rupees(gross), words = `${urduWords(gross)} روپے صرف`;
  const { remitter, payee } = input, remitterAt = remitter.address.trim(), remitterLine = withPhone(remitterAt, remitter.phone.trim());
  const values = filled({
    amountBox: figures, amountRs: figures, amountWords: words,
    payee1: payee.name.trim(), payee2: withPhone(payee.address.trim(), payee.phone.trim()), payee3: payeeCnic, payeePc: postcode(payee.postcode),
    remitter1: remitter.name.trim(), remitter2: remitterLine, remitter3: remitterCnic, remitterPc: postcode(remitter.postcode),
    declDate: karachiDate(now),
    rcptName: remitter.name.trim(), rcptAddr: remitterLine, rcptPc: postcode(remitter.postcode),
    couponAmt: figures, couponMsg: input.message?.trim() ?? "",
    backRs: figures, backWords: words, backPayee: payee.name.trim(), backPayeeCnic: payeeCnic,
    backSender1: remitter.name.trim(), backSender2: remitterLine, backSenderPc: postcode(remitter.postcode),
  });
  return Object.freeze({ ...base, values, blocked: Object.freeze([]), review: Object.freeze(review) });
}
