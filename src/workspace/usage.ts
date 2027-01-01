/** Plan allowances (EPOST-MO-005): before a print or PDF, the records are counted against the customer's plan. Only one-way 64-bit fingerprints
 *  are sent, never the records. The same record is not counted again, so reprinting an unchanged document costs nothing. */
import { api } from "../../site/api.js";
import { popup } from "./popup";

const hash = (text: string): string => {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x01000197); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
};
/** Identical entries of one job are numbered, so two equal forms of one job are two forms. */
export function usageKeys(entries: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => { const n = seen.get(entry) ?? 0; seen.set(entry, n + 1); return hash(`${entry}\u0000${n}`); });
}
/** True when the job may go ahead. Otherwise the reason has been shown. */
export async function claimUsage(kind: "labels" | "money", entries: readonly string[]): Promise<boolean> {
  const result = await api("usage/claim", "POST", { kind, keys: usageKeys(entries) });
  if (result.ok) return true;
  popup(result.data.code ? "Plan limit" : "Not printed", [result.data.error ?? "Your plan allowance could not be checked. Please try again."]);
  return false;
}
