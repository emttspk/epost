/** The owner's rules for a shipment record (2026-12-27), the same for a new import, a correction, the account copy and batches imported earlier. */
import { ARTICLE_FORMAT, ARTICLE_RULE } from "../../site/ship-core.js";
import { normalizePakistaniPhone } from "../engine";
import { normalizeTrackingReference } from "../tracking-rules";
import type { Order } from "../types";

export const CONTACTS = [["phone", "Mobile 1"], ["mobile2", "Mobile 2"], ["whatsapp", "WhatsApp number"]] as const;
export const NO_CONTACT = "Contact number is missing: enter Mobile 1, Mobile 2 or a WhatsApp number.";
const REPLACED = [ARTICLE_RULE, "Unsupported tracking prefix", "Contact number is", ...CONTACTS.map(([, label]) => `${label} must be`)];
/** True when the article number itself is wrong. */
export const badArticle = (row: Order): boolean => !ARTICLE_FORMAT.test(row.tracking);
/** The number printed on labels and forms: the first one given. */
export const contactOf = (row: Order): string => CONTACTS.map(([key]) => row[key]).find(Boolean) ?? "";
/** Applies the rules to one record. Safe to repeat. Only spaces and letter case are tidied, and only when the number is then complete. */
export function checkRecord(row: Order): void {
  const problems: string[] = [], tidy = normalizeTrackingReference(row.tracking);
  if (ARTICLE_FORMAT.test(tidy)) row.tracking = tidy; else if (row.tracking.trim()) problems.push(ARTICLE_RULE);
  for (const [key, label] of CONTACTS) {
    row[key] = (row[key] ?? "").trim(); if (!row[key]) continue;
    const number = normalizePakistaniPhone(row[key]); if (number) row[key] = number; else problems.push(`${label} must be 03XX-XXXXXXX (11 digits).`);
  }
  if (!contactOf(row)) problems.push(NO_CONTACT);
  row.warnings = [...problems, ...row.warnings.filter((warning) => !REPLACED.some((start) => warning.startsWith(start)))];
}
