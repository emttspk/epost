/** Which records can be printed as labels, and why the others cannot (EPOST-006D). Uses the printing engine's own check; shared by the dashboard and Labels so both show the same numbers. */
import { KEYS } from "../../site/sync.js";
import { el } from "../../site/api.js";
import { getPaperPreset, type PaperPreset, type PaperPresetId } from "../engine";
import type { LabelOutput } from "../label-output";
import { rowProblem, type BatchInfo, type BatchRow } from "./batch";
import { doubtfulColumns } from "./match";

/** Remembered print choices (in the account when signed in). Selection and start position are never remembered for another batch. */
export type LabelPrefs = { layout: PaperPresetId; safe: boolean; accent: boolean; product: boolean };
export function loadPrefs(allowed: readonly string[]): LabelPrefs {
  let saved: Partial<LabelPrefs> = {}; try { saved = JSON.parse(localStorage.getItem(KEYS.labelPrefs) ?? "{}") ?? {}; } catch { /* unreadable: use the defaults */ }
  return { layout: saved.layout === "CUSTOM" && allowed.includes("CUSTOM") ? "CUSTOM" : "A4", safe: saved.safe !== false, accent: saved.accent === true, product: saved.product !== false };
}
export const savePrefs = (prefs: LabelPrefs): void => localStorage.setItem(KEYS.labelPrefs, JSON.stringify(prefs));
export const allowedLayouts = (user: unknown): string[] => (user as { layouts?: string[] } | null)?.layouts ?? ["A4"];
export const paperOf = (prefs: LabelPrefs): PaperPreset => { const preset = getPaperPreset(prefs.layout); return preset.safeFrame && !prefs.safe ? { ...preset, safeFrame: false } : preset; };
/** The records as they print: the product line can be left off by choice; the batch itself keeps the customer's value. */
export const asPrinted = (rows: BatchRow[], prefs: LabelPrefs): BatchRow[] => (prefs.product ? rows : rows.map((row) => (row.product ? { ...row, product: "" } : row)));

/** Print choices for one batch: its own product choice comes on top of the remembered ones. */
export const batchPrefs = (prefs: LabelPrefs, info: BatchInfo): LabelPrefs => ({ ...prefs, product: prefs.product && info.product !== "off" });
/** A product column that holds addresses or phone numbers never prints unless the customer asked for it. Also covers batches imported before the import checked this. */
export function guardProduct(info: BatchInfo, rows: readonly BatchRow[]): boolean {
  if (info.product || !doubtfulColumns(rows).includes("product")) return false;
  info.product = "off"; return true;
}
export const missingSender = (row: BatchRow) => !row.senderName.trim() || !row.senderAddress.trim();
const FIELD: Record<string, string> = { "tracking text": "article number", "order ID": "order ID", "destination city": "city", landmark: "near by", sender: "sender name", "declared amount and commission": "amount" };
/** The engine's reason in the customer's words. */
export function printReason(row: BatchRow, blocker: string | undefined): string | undefined {
  if (!blocker) return undefined;
  if (blocker.startsWith("Sender ") && missingSender(row)) return "Choose a sender";
  const fields = /^Text does not fit: (.+)\. Correct/u.exec(blocker)?.[1].split(", ").map((name) => FIELD[name] ?? name);
  if (!fields) return blocker;
  const text = fields.join(" and "); return `${text[0].toUpperCase()}${text.slice(1)} too long for this label`;
}
/** Checks every record in small slices, so the page never freezes. With `fit` (the customer's choice) a record that fails only because of its product is
 *  replaced in `rows` by a copy without it. Resolves with undefined when a newer check replaced this one. */
export async function checkLabels(output: LabelOutput, rows: BatchRow[], current: () => boolean, step: (checked: number) => void = () => {}, fit = false): Promise<Array<string | undefined> | undefined> {
  await document.fonts.ready;
  const reasons = new Array<string | undefined>(rows.length), test = (row: BatchRow) => printReason(row, output.printBlocker(row) ?? rowProblem(row));
  for (let i = 0; i < rows.length;) {
    const until = performance.now() + 24;
    while (i < rows.length && performance.now() < until) {
      reasons[i] = test(rows[i]);
      if (fit && reasons[i] && rows[i].product) { const bare = { ...rows[i], product: "", warnings: rows[i].warnings.filter((w) => !w.startsWith("Text does not fit")) }; if (!test(bare)) { rows[i] = bare; reasons[i] = undefined; } }
      i += 1;
    }
    step(i); await new Promise((resolve) => setTimeout(resolve)); if (!current()) return undefined;
  }
  return reasons;
}
/** "Product too long for this label: 27", most frequent first. */
export function reasonList(reasons: readonly (string | undefined)[]): HTMLElement {
  const groups = new Map<string, number>(); for (const why of reasons) if (why) groups.set(why, (groups.get(why) ?? 0) + 1);
  const sorted = [...groups].sort((a, b) => b[1] - a[1]), top = sorted.slice(0, 5), rest = sorted.slice(5).reduce((n, [, c]) => n + c, 0);
  return el("ul", {}, ...top.map(([why, n]) => el("li", { textContent: `${why.replace(/\.$/u, "")}: ${n.toLocaleString("en-PK")}` })), ...(rest ? [el("li", { textContent: `Other reasons: ${rest.toLocaleString("en-PK")}` })] : [])) as HTMLElement;
}
