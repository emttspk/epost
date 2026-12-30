// EPOST-007C (unit): text length never removes text and never blocks; counts keep printable records with warnings.
import { describe, expect, it } from "vitest";
import { fitText } from "../src/engine";
import { fitCommissionExpression, TEXT_FIT } from "../src/layout";
import { longFields, printCounts, warningText } from "../src/workspace/label-check";
import { shortened } from "../site/batch-schema.js";

/** Width grows with the font size, as on a real canvas. */
const ctx = { font: "", measureText(text: string) { const size = Number(/([\d.]+)px/u.exec(this.font)?.[1] ?? 10); return { width: [...text].length * size * 0.5 }; } } as unknown as CanvasRenderingContext2D;
const squash = (text: string) => text.replace(/\s+/gu, "");
const URDU = "مکان نمبر بارہ گلی نمبر پانچ محلہ اسلام پورہ نزد جامع مسجد ".repeat(6).trim();
const ENGLISH = "Office No. 12, Second Floor, Example Commercial Plaza, Main Demonstration Road, Lahore, 0300-0000009, 042-35000000";

describe("long label text", () => {
  for (const [name, spec] of Object.entries(TEXT_FIT)) {
    if (!("wrap" in spec)) continue;
    it(`${name}: English and Urdu stay whole and inside the box`, () => {
      for (const text of [ENGLISH, URDU, "X".repeat(600)]) {
        const fit = fitText(ctx, text, 120, 14, { maxFont: spec.max, minFont: spec.min, lineHeight: "lineHeight" in spec ? spec.lineHeight : 1, noWrap: !spec.wrap });
        expect(fit.fits).toBe(false);
        expect(squash(fit.lines.join(""))).toBe(squash(text));
        expect(fit.lines.length * ("lineHeight" in spec ? spec.lineHeight : 1) * fit.fontSize).toBeLessThanOrEqual(14);
        for (const line of fit.lines) { ctx.font = `${fit.fontSize}px Arial`; expect(ctx.measureText(line).width).toBeLessThanOrEqual(120); }
      }
    });
  }
  it("text that fits keeps the approved size", () => {
    expect(fitText(ctx, "Demo Street, Lahore", 120, 9, { maxFont: 8, minFont: 6.5, lineHeight: 1, noWrap: true })).toEqual({ fontSize: 8, lines: ["Demo Street, Lahore"], fits: true });
  });
  it("an amount line wider than its box is shrunk, not dropped", () => {
    const fit = fitCommissionExpression(ctx, "100000", 500, 20, 40, 20, 8);
    expect(fit.fits).toBe(false);
    expect(fit.fontSize).toBeGreaterThan(0);
    expect(fit.fontSize).toBeLessThan(8);
  });
});

describe("validation counts", () => {
  it("counts warnings inside the printable records and only errors as blocked", () => {
    const warning = warningText(["sender address"]);
    expect(warning).toBe("Long text: sender address and telephone");
    expect(longFields([warning, warningText(["address", "sender address"]), undefined])).toBe("sender address and telephone (2), address (1)");
    expect(printCounts(Array(53).fill(undefined), Array(53).fill(warning))).toEqual({ printable: 53, warned: 53, blocked: 0 });
    expect(printCounts([undefined, "Delivery address is required.", undefined], [warning, undefined, undefined])).toEqual({ printable: 2, warned: 1, blocked: 1 });
  });
  it("counts records whose value the account copy would shorten", () => {
    expect(shortened([{ address: "a".repeat(501) }, { address: "a".repeat(500), product: "p" }])).toBe(1);
  });
});
