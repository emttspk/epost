export type TrackingPrefix = "RGL" | "UMS" | "VPL" | "VPP" | "UNKNOWN";

export type CommissionError = "AMOUNT_MISSING" | "AMOUNT_INVALID" | "AMOUNT_ZERO" | "AMOUNT_TOO_HIGH";

export type CommissionCalculation =
  | { ok: true; declaredAmount: number; commission: number }
  | { ok: false; error: CommissionError };

/** PAR (parcel) and COD (cash on delivery) print as labels only; Money Orders know the four prefixes above. */
export type LabelPrefix = TrackingPrefix | "PAR" | "COD";
export function labelPrefix(tracking: string): LabelPrefix {
  const prefix = classifyTrackingPrefix(tracking), start = normalizeTrackingReference(tracking).slice(0, 3);
  return prefix === "UNKNOWN" && (start === "PAR" || start === "COD") ? start : prefix;
}

export type TrackingLabelDisplay = {
  prefix: LabelPrefix;
  normalizedTracking: string;
  showAmountBox: boolean;
  expandDestination: boolean;
  /** The gross collection amount: what the receiver pays. Limits and checks apply to this figure. */
  declaredAmount?: number;
  /** The large figure on the label: net remittance for VPL/VPP (gross less commission), the full amount for COD. */
  printedAmount?: number;
  /** VPL and VPP only, printed after the net as "+commission"; a COD label shows the full amount alone. */
  commission?: number;
  error?: string;
};

export const MAX_DECLARED_AMOUNT = 100_000;
export const MAX_COMMISSION = 500;

/** Normalizes only for prefix/duplicate detection; callers must retain the source barcode value. */
export function normalizeTrackingReference(tracking: string): string {
  return tracking.trim().replace(/\s+/gu, "").toLocaleUpperCase("en-US");
}

export function classifyTrackingPrefix(tracking: string): TrackingPrefix {
  const normalized = normalizeTrackingReference(tracking);
  for (const prefix of ["RGL", "UMS", "VPL", "VPP"] as const) {
    if (normalized.startsWith(prefix)) return prefix;
  }
  return "UNKNOWN";
}

function parseWholeRupees(value: string | number): CommissionCalculation | number {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) return { ok: false, error: "AMOUNT_INVALID" };
    if (value === 0) return { ok: false, error: "AMOUNT_ZERO" };
    if (value < 0) return { ok: false, error: "AMOUNT_INVALID" };
    if (value > MAX_DECLARED_AMOUNT) return { ok: false, error: "AMOUNT_TOO_HIGH" };
    return value;
  }

  let normalized = value.trim();
  if (!normalized) return { ok: false, error: "AMOUNT_MISSING" };
  normalized = normalized
    .replace(/^(?:(?:VPL|VPP|COD)\s*)+/iu, "")
    .replace(/^(?:Rs\.?|PKR)\s*/iu, "")
    .replace(/\s*\/-\s*$/u, "")
    .trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(normalized)) return { ok: false, error: "AMOUNT_INVALID" };
  const exactAmount = BigInt(normalized.replace(/,/gu, ""));
  if (exactAmount === 0n) return { ok: false, error: "AMOUNT_ZERO" };
  if (exactAmount > BigInt(MAX_DECLARED_AMOUNT)) return { ok: false, error: "AMOUNT_TOO_HIGH" };
  return Number(exactAmount);
}

/** Calculates label-only VPL/VPP commission using whole-rupee integer arithmetic. Published Ordinary Money Order table (owner approval 2026-12-28, EPOST-007):
 *  up to and including Rs. 10,000: Rs. 75; above that up to Rs. 20,000: Rs. 100. Larger amounts: Rs. 100 for each full Rs. 20,000, plus the rest by the table. */
export function calculateCommission(value: string | number): CommissionCalculation {
  const parsed = parseWholeRupees(value);
  if (typeof parsed !== "number") return parsed;
  const fullBlockCommission = Math.floor(parsed / 20_000) * 100;
  const remainder = parsed % 20_000;
  const remainderCommission = remainder === 0 ? 0 : remainder <= 10_000 ? 75 : 100;
  return {
    ok: true,
    declaredAmount: parsed,
    commission: Math.min(MAX_COMMISSION, fullBlockCommission + remainderCommission),
  };
}

/**
 * The Money Order commission of an article: VPL and VPP only. Permanent owner rule (2026-12-27, EPOST-006F): a COD shipment has none; its full
 * amount is printed, recorded and followed, and nothing is added or deducted. Labels, records and any later reconciliation use this function.
 */
export function moneyOrderCommission(tracking: string, amount: string | number): number {
  const prefix = labelPrefix(tracking); if (prefix !== "VPL" && prefix !== "VPP") return 0;
  const result = calculateCommission(amount); return result.ok ? result.commission : 0;
}

function amountError(error: CommissionError, prefix: "VPL" | "VPP" | "COD"): string {
  if (error === "AMOUNT_TOO_HIGH") return `Declared ${prefix} amount exceeds Rs. 100,000; edit the amount before printing.`;
  if (error === "AMOUNT_MISSING") return `Enter a positive declared ${prefix} amount up to Rs. 100,000 before printing.`;
  if (error === "AMOUNT_ZERO") return `Declared ${prefix} amount must be greater than zero; edit the amount before printing.`;
  return `Declared ${prefix} amount must be a positive whole-rupee value; edit the amount before printing.`;
}

export function trackingLabelDisplay(tracking: string, amount: string): TrackingLabelDisplay {
  const normalizedTracking = normalizeTrackingReference(tracking);
  const prefix = labelPrefix(tracking);
  if (prefix === "UNKNOWN") {
    return {
      prefix,
      normalizedTracking,
      showAmountBox: false,
      expandDestination: false,
      error: "Unsupported tracking prefix. Use RGL, UMS, VPL, VPP, PAR or COD and correct the tracking value before printing.",
    };
  }
  if (prefix === "RGL" || prefix === "UMS" || prefix === "PAR") {
    return { prefix, normalizedTracking, showAmountBox: false, expandDestination: true };
  }
  const calculation = calculateCommission(amount);
  if (!calculation.ok) {
    return {
      prefix,
      normalizedTracking,
      showAmountBox: true,
      expandDestination: false,
      error: amountError(calculation.error, prefix),
    };
  }
  // EPOST-MO-004 (owner 2026-12-31): a VPL/VPP label prints "net+commission"; the two add up to the collection amount. The commission is the total of all
  // the shipment's money order forms. COD deducts nothing and prints the amount alone.
  const commission = prefix === "COD" ? 0 : calculation.commission, net = calculation.declaredAmount - commission;
  const display = { prefix, normalizedTracking, showAmountBox: true, expandDestination: false, declaredAmount: calculation.declaredAmount };
  if (net <= 0) return { ...display, error: `Declared ${prefix} amount must be larger than the money order commission; edit the amount before printing.` };
  return commission ? { ...display, printedAmount: net, commission } : { ...display, printedAmount: net };
}
