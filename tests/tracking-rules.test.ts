import { describe, expect, it } from "vitest";
import {
  calculateCommission,
  classifyTrackingPrefix,
  normalizeTrackingReference,
  trackingLabelDisplay,
} from "../src/tracking-rules";

describe("tracking prefix classification", () => {
  it.each([
    ["rgl 123", "RGL"],
    [" ums 123 ", "UMS"],
    [" v p l 123 ", "VPL"],
    ["vpp123", "VPP"],
    ["trk123", "UNKNOWN"],
    ["", "UNKNOWN"],
  ] as const)("classifies %s as %s", (tracking, expected) => {
    expect(classifyTrackingPrefix(tracking)).toBe(expected);
  });

  it("normalizes whitespace/case only for classification and retains source tracking", () => {
    const tracking = " v p l 12 34 ";
    expect(normalizeTrackingReference(tracking)).toBe("VPL1234");
    expect(tracking).toBe(" v p l 12 34 ");
  });
});

describe("VPL/VPP commission", () => {
  it.each([
    [5_000, 75],
    [9_999, 75],
    [1, 75],
    [10_000, 75],
    [10_001, 100],
    [15_000, 100],
    [20_000, 100],
    [20_001, 175],
    [25_000, 175],
    [30_000, 175],
    [30_001, 200],
    [40_000, 200],
    [40_001, 275],
    [45_000, 275],
    [50_000, 275],
    [50_001, 300],
    [60_000, 300],
    [60_001, 375],
    [65_000, 375],
    [70_000, 375],
    [70_001, 400],
    [80_000, 400],
    [85_000, 475],
    [80_001, 475],
    [90_000, 475],
    [90_001, 500],
    [95_000, 500],
    [100_000, 500],
  ])("calculates %i rupees as %i rupees", (amount, commission) => {
    expect(calculateCommission(amount)).toEqual({ ok: true, declaredAmount: amount, commission });
  });

  it("changes the earlier rule at exactly five amounts and nowhere else (every rupee up to 100,000)", () => {
    const earlier = (n: number) => { const rest = n % 20_000; return Math.min(500, Math.floor(n / 20_000) * 100 + (rest === 0 ? 0 : rest < 10_000 ? 75 : 100)); }, changed: number[][] = [];
    for (let n = 1; n <= 100_000; n++) { const now = calculateCommission(n); if (now.ok && now.commission !== earlier(n)) changed.push([n, earlier(n), now.commission]); }
    expect(changed).toEqual([[10_000, 100, 75], [30_000, 200, 175], [50_000, 300, 275], [70_000, 400, 375], [90_000, 500, 475]]);
  });

  it("uses the 45,000 and 65,000 remainder rules", () => {
    expect(calculateCommission(45_000)).toEqual({ ok: true, declaredAmount: 45_000, commission: 200 + 75 });
    expect(calculateCommission(65_000)).toEqual({ ok: true, declaredAmount: 65_000, commission: 300 + 75 });
  });

  it("accepts whole-rupee legacy/currency formats without floating-point arithmetic", () => {
    expect(calculateCommission("Rs. 25,000")).toEqual({ ok: true, declaredAmount: 25_000, commission: 175 });
    expect(calculateCommission("VPL COD 20,000/-")).toEqual({ ok: true, declaredAmount: 20_000, commission: 100 });
    expect(calculateCommission(100_001)).toEqual({ ok: false, error: "AMOUNT_TOO_HIGH" });
  });

  it.each([
    ["", "AMOUNT_MISSING"],
    ["0", "AMOUNT_ZERO"],
    ["-1", "AMOUNT_INVALID"],
    ["10.50", "AMOUNT_INVALID"],
    ["1,00,000", "AMOUNT_INVALID"],
    ["not money", "AMOUNT_INVALID"],
    ["999999999999999999999999999999", "AMOUNT_TOO_HIGH"],
  ] as const)("rejects invalid amount %j", (amount, error) => {
    expect(calculateCommission(amount)).toEqual({ ok: false, error });
  });
});

describe("tracking label display model", () => {
  it.each(["RGL123", "UMS123"])("does not show or calculate a fee for %s", (tracking) => {
    const display = trackingLabelDisplay(tracking, "not an amount");
    expect(display.error).toBeUndefined();
    expect(display.showAmountBox).toBe(false);
    expect(display.expandDestination).toBe(true);
    expect(display.commission).toBeUndefined();
  });

  it.each(["VPL123", "VPP123"])("prints net plus the total commission for %s (EPOST-MO-004)", (tracking) => {
    const display = trackingLabelDisplay(tracking, "25,000");
    expect(display.prefix).toBe(tracking.slice(0, 3));
    expect(display.showAmountBox).toBe(true);
    expect(display.expandDestination).toBe(false);
    expect(display.declaredAmount).toBe(25_000);
    expect([display.printedAmount, display.commission]).toEqual([24_825, 175]); // two forms: 100 + 75
  });

  it("calculates the label commission from the amount; it is never a fixed figure", () => {
    const shown = (amount: string, tracking = "VPL00000001") => { const d = trackingLabelDisplay(tracking, amount); return [d.printedAmount, d.commission]; };
    expect(shown("1000")).toEqual([925, 75]); expect(shown("10000")).toEqual([9925, 75]); expect(shown("10001")).toEqual([9901, 100]); expect(shown("20000")).toEqual([19900, 100]);
    expect(shown("45500")).toEqual([45225, 275]); expect(shown("100000")).toEqual([99500, 500]);
    expect(shown("10000", "COD00000001")).toEqual([10000, undefined]);
    expect(trackingLabelDisplay("VPL00000001", "75").error).toMatch(/larger than the money order commission/u);
  });

  it("fails closed for unknown prefixes and exposes editable amount errors", () => {
    expect(trackingLabelDisplay("TRK123", "5000").error).toMatch(/Unsupported tracking prefix/u);
    expect(trackingLabelDisplay("VPL123", "").error).toMatch(/Enter a positive declared VPL amount/u);
    expect(trackingLabelDisplay("VPP123", "100001").error).toMatch(/exceeds Rs\. 100,000/u);
  });
});
