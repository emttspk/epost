/**
 * Positions of the populated fields, in millimetres from the top-left of one supplied 148 x 210 mm form page (measured in EPOST-MO-001).
 * Coordinates only: the official artwork is NOT in this repository. Fields for postal staff are deliberately absent, so they cannot be filled.
 */
import { PARTY_GAIN_MM } from "./artwork-layout.js";
import type { ArticleClass, FormKey } from "./data";

export type Slot = readonly [x: number, y: number, width: number, height: number];
export type Field = Readonly<{ id: string; side: "front" | "back"; slots: readonly Slot[]; pt: number; align: "left" | "center" | "right"; kind: "text" | "digits"; bold?: boolean }>;

const at = (side: "front" | "back") => (id: string, pt: number, align: Field["align"], ...slots: Slot[]): Field => ({ id, side, pt, align, slots, kind: "text" });
const F = at("front"), B = at("back");
const digits = (field: Field): Field => ({ ...field, kind: "digits" });
/** Two ruled lines: the first one and the one below it. */
const two = (x: number, y: number, w: number, pitch = 6.1): Slot[] => [[x, y, w, 4.8], [x, y + pitch, w, 4.8]];

// M.O.-51 and U.M.O.-1 (a) share one structure; the COD page is shifted and three lines differ.
const article = (p: Readonly<{ art: Slot; box: number; words: number; fig: Slot[]; urdu: number; s1: number; r1: number; date: number; int: number; kind: number; item: number; to: number }>): readonly Field[] => [
  F("articleNo", 11, "left", p.art),
  F("amountBox", 24, "center", [10.4, p.box, 47.6, 14.8]),
  F("wordsEn", 8, "left", [77.7, p.words, 64.5, 4.8]),
  F("figuresRs", 10, "center", p.fig[0]),
  ...(p.fig[1] ? [F("figuresPs", 10, "center", p.fig[1])] : []),
  F("wordsUr", 8, "right", [8.7, p.urdu, 104, 4.8]),
  F("sender1", 9, "left", [4.2, p.s1, 101.8, 4.8]),
  F("sender2", 8.5, "left", ...two(4.2, p.s1 + 6.1, 101.8)),
  F("sender3", 8, "left", [48.2, p.s1 + 18.2, 57.9, 4.8]),
  digits(F("senderPc", 10, "center", [4.2, p.s1 + 18.3, 43.9, 5])),
  F("payee1", 9, "left", [4.2, p.r1, 101.8, 4.8]),
  F("payee2", 8.5, "left", ...two(4.2, p.r1 + 6.1, 101.8)),
  F("payee3", 8, "left", [48.2, p.r1 + 18.2, 57.9, 4.8]),
  digits(F("payeePc", 10, "center", [4.2, p.r1 + 18.3, 43.9, 5])),
  F("declDate", 9, "center", [100, p.date, 35.7, 4.8]),
  F("intRs", 9, "center", [87.3, p.int, 44.3, 4.8]),
  F("intPs", 9, "center", [37.3, p.int, 44.3, 4.8]),
  F("intDate", 9, "center", [37.3, p.kind, 38.4, 4.8]),
  F("intKind", 9, "center", [83, p.kind, 45.2, 4.8]),
  F("intItem", 10, "center", [78.2, p.item, 55.2, 4.8]),
  // Owner: the name sits above the بنام line and the contact number below it.
  F("intTo", 8, "center", [72, p.to, 64.7, 4.5]),
  F("intToPhone", 8, "center", [72, p.to + 4.8, 55, 4]),
];

/** Owner: amounts (figures and words) and the article (tracking) number print bold. */
const BOLD = new Set(["amountBox", "figuresRs", "figuresPs", "intRs", "intPs", "intKind", "wordsEn", "wordsUr", "amountRs", "amountWords", "couponAmt", "backRs", "backWords", "articleNo", "intItem", "intTo", "intToPhone"]);
/** Owner, 2027-01-01: amounts are centred on their lines, a little larger, and placed so that no figure or letter sits on a rule (mm up; the Urdu words sit between two rules). */
const AMOUNT_LIFT: Readonly<Record<string, number>> = { figuresRs: 0.8, figuresPs: 0.8, intRs: 0.8, intPs: 0.8, intKind: 0.8, wordsEn: 0.6, wordsUr: -0.2, amountRs: 0.9, amountWords: -0.2, couponAmt: 0.9, backRs: 0.5, backWords: -0.2 };
const onAmountLine = (field: Field): Field => {
  const lift = AMOUNT_LIFT[field.id];
  return lift === undefined ? field : { ...field, align: "center", pt: field.pt + (lift < 0 ? 0.5 : 1.5), slots: field.slots.map(([x, y, w, h]): Slot => [x, Math.round((y - lift) * 10) / 10, w, h]) };
};
const emphasised = (fields: readonly Field[]): readonly Field[] => fields.map((field) => onAmountLine(BOLD.has(field.id) ? { ...field, bold: true } : field));

/** Owner, 2027-01-02: only the seller/receiver (payee) name and address are bold and larger; the sender's print normally. Both sit just above
 *  their rules and use the longer lines of artwork-layout.js (a long text still shrinks to fit). */
const parties = (form: FormKey, fields: readonly Field[]): readonly Field[] => fields.map((field) => (field.side !== "front" || !/^(sender|payee|remitter)[123]$/u.test(field.id) ? field
  : { ...field, ...(field.id.startsWith("payee") ? { bold: true, pt: field.id.endsWith("1") ? 11.5 : field.pt + 0.5 } : {}), slots: field.slots.map(([x, y, w, h]): Slot => [x, Math.round((y - 0.6) * 10) / 10, Math.round((w + PARTY_GAIN_MM[form]) * 10) / 10, h]) }));

const FIELDS: Readonly<Record<FormKey, readonly Field[]>> = {
  vp: article({ art: [86.6, 46.1, 55.6, 4.8], box: 46.1, words: 53, fig: [[50.5, 78, 43, 4.8], [5.6, 78, 43, 4.8]], urdu: 82.9, s1: 93.3, r1: 120.8, date: 144.2, int: 159.5, kind: 177.6, item: 183.3, to: 191.1 }),
  cod: article({ art: [89, 44.7, 53.1, 4.8], box: 44.7, words: 51.6, fig: [[5.6, 80, 99.2, 4.8]], urdu: 85, s1: 95.3, r1: 122.8, date: 146.3, int: 160.2, kind: 178.3, item: 184.1, to: 191.8 }),
  mob: [
    // Owner, 2027-01-01: the amount also prints large and bold in the widened «Amount in figures» box.
    F("amountBox", 22, "center", [103.6, 29.1, 30.1, 10]),
    F("amountRs", 11, "left", [7.7, 58.2, 92.7, 4.8]),
    F("amountWords", 9, "right", [7.7, 64.4, 93.3, 4.8]),
    F("payee1", 9, "left", [6.4, 73.1, 99.7, 4.8]),
    F("payee2", 8.5, "left", ...two(6.3, 79.8, 99.7, 6.6)),
    F("payee3", 8, "left", [57, 92.7, 49, 4.8]),
    digits(F("payeePc", 10, "center", [6.4, 91.2, 34.4, 6.1])),
    F("remitter1", 9, "left", [6.4, 100.4, 99.7, 4.8]),
    F("remitter2", 8.5, "left", ...two(6.3, 107, 99.7, 6.6)),
    F("remitter3", 8, "left", [57, 120, 49, 4.8]),
    digits(F("remitterPc", 10, "center", [6.4, 118.4, 34.4, 6.1])),
    F("declDate", 9, "center", [114.5, 126.2, 21.2, 4.8]),
    F("rcptName", 9, "left", [7.7, 143.8, 110.2, 4.8]),
    F("rcptAddr", 9, "left", [7.7, 150.6, 123.5, 4.8], [7.7, 157.4, 132.7, 4.8]),
    digits(F("rcptPc", 10, "center", [6.4, 166.8, 34.4, 4.8])),
    F("couponAmt", 9, "left", [7.7, 178.2, 32.6, 4.8]),
    F("couponMsg", 9, "left", [8, 188, 133, 4], [8, 192, 133, 4]),
    B("backRs", 9, "left", [7.1, 150.1, 89.4, 4.8]),
    B("backWords", 9, "right", [7.1, 155.1, 90, 4.8]),
    B("backPayee", 9, "left", [62.7, 161.4, 56.4, 4.8]),
    B("backPayeeCnic", 9, "left", [7.1, 161.4, 40.3, 4.8]),
    B("backSender1", 9, "left", [5.8, 179.9, 110.8, 4.8]),
    B("backSender2", 8.5, "left", [5.8, 185.7, 110.8, 4.8], [43.5, 192, 73.1, 4.8]),
    digits(B("backSenderPc", 10, "center", [5.8, 191.6, 34.4, 5.3])),
  ],
};
export const MO_FORM_FIELDS: Readonly<Record<FormKey, readonly Field[]>> = Object.freeze({ vp: emphasised(parties("vp", FIELDS.vp)), cod: emphasised(parties("cod", FIELDS.cod)), mob: emphasised(parties("mob", FIELDS.mob)) });

/** Strike-through of the class that does not apply, on the article-kind mark and in the certification (front side). */
export const MO_STRIKES: Readonly<Record<"vp" | "cod", Readonly<Record<ArticleClass, readonly (readonly [x: number, y: number, width: number])[]>>>> = Object.freeze({
  vp: { letter: [[5.5, 37.4, 9.5], [57, 69.3, 9]], parcel: [[5.5, 41.4, 9.5], [56, 74.2, 11]] },
  cod: { letter: [[4.8, 36.2, 14.2], [57, 71.3, 9]], parcel: [[4.8, 40.2, 14.2], [56, 76.2, 11]] },
});
