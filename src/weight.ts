/** Shipment weight (EPOST-MO-003; owner 2026-12-31: grams). Stored as whole grams in text ("500"); "" means unknown. A weight is never invented and
 *  the unit of an imported value is never guessed: it comes from the value itself ("500 g", "1.5 kg") or from a column header that names it. */
export type WeightUnit = "kg" | "g" | "";

const KG = /(?<![a-z])(?:kg|kgs|kilo|kilos|kilogram|kilograms)(?![a-z])/iu, GRAMS = /(?<![a-z])(?:g|gm|gms|gr|gram|grams|grammes)(?![a-z])/iu;

export function headerUnit(header: string): WeightUnit {
  const text = header.replace(/_/gu, " "), kg = KG.test(text), grams = GRAMS.test(text);
  return kg === grams ? "" : kg ? "kg" : "g";
}

export function normalizeWeight(value: string, header = ""): string {
  const match = /^\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(\.\d{1,4})?\s*([a-z]*)\.?\s*$/iu.exec(value);
  if (!match) return "";
  const unit = match[3] ? headerUnit(match[3]) : headerUnit(header);
  if (!unit) return "";
  const grams = Math.round(Number(match[1].replaceAll(",", "") + (match[2] ?? "")) * (unit === "kg" ? 1000 : 1));
  return grams > 0 && grams <= 1_000_000 ? String(grams) : "";
}

/** The weight block of a label (EPOST-MO-004): "200g", or nothing when the weight is unknown. */
export const weightText = (row: { weight?: string }): string => (row.weight ? `${row.weight}g` : "");
