/**
 * How many money order forms one shipment needs (EPOST-MO-003). One shipment stays one record and one receivable; this only plans its forms.
 * Verified per-form maximum: ordinary and VP money order Rs. 20,000; urgent money order under UMS-COD Rs. 100,000. Several money orders against one
 * VP article: established local practice as reported by the owner (EPOST-MO-004). That is operational evidence, not a regulatory authorization; no
 * official rule was found. COD and M.O.B are never split: their limits are transaction limits.
 */
import { calculateCommission, MAX_DECLARED_AMOUNT } from "../tracking-rules";
import type { FormKey } from "./data";

export const FORM_LIMIT: Readonly<Record<FormKey, number>> = Object.freeze({ vp: 20_000, cod: 100_000, mob: 20_000 });
export const SPLIT_BASIS = Object.freeze({ evidence: "owner-reported local practice (2026-12-31)", officialRuleVerified: false });

export type Portion = Readonly<{ gross: number; commission: number; net: number }>;
export type FormPlan = Readonly<{ status: "ready" | "manual-review" | "blocked"; portions: readonly Portion[]; gross: number; commission: number; net: number; reasons: readonly string[]; note?: string }>;

/** `gross` in whole rupees. The VPL/VPP commission is worked out for each form from that form's own amount; COD and M.O.B deduct nothing. */
export function planForms(form: FormKey, gross: number): FormPlan {
  const stop = (reason: string): FormPlan => Object.freeze({ status: "blocked", portions: Object.freeze([]), gross, commission: 0, net: 0, reasons: Object.freeze([reason]) });
  if (!Number.isSafeInteger(gross) || gross <= 0) return stop("The amount is missing or not a whole-rupee amount.");
  const limit = FORM_LIMIT[form];
  if (form !== "vp" && gross > limit) return stop(`One form carries at most Rs. ${limit.toLocaleString("en-US")}. Manual review: nothing is split.`);
  if (gross > MAX_DECLARED_AMOUNT) return stop(`Above Rs. ${MAX_DECLARED_AMOUNT.toLocaleString("en-US")}: manual review.`);
  const amounts = Array.from({ length: Math.ceil(gross / limit) }, (_, i) => Math.min(limit, gross - i * limit));
  const portions = amounts.map((amount) => {
    const fee = form === "vp" ? calculateCommission(amount) : undefined;
    const commission = fee?.ok ? fee.commission : 0;
    return Object.freeze({ gross: amount, commission, net: amount - commission });
  });
  const reasons: string[] = [];
  if (portions.some((p) => p.net <= 0)) reasons.push("A form's amount is not larger than its commission.");
  const commission = portions.reduce((sum, p) => sum + p.commission, 0);
  return Object.freeze({ status: reasons.length ? "manual-review" : "ready", portions: Object.freeze(portions), gross, commission, net: gross - commission, reasons: Object.freeze(reasons),
    ...(portions.length > 1 ? { note: `${portions.length} money orders for one article (local practice; no official rule verified). Confirm at the counter.` } : {}) });
}
