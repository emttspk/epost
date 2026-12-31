// EPOST-MO-004 release rules: several forms above the limit, commission on the remainder, one receivable, and the weight block's place.
import { describe, expect, it } from "vitest";
import { getPaperPreset } from "../src/engine";
import { labelBoxes, trackingTextBox, vplContentBoxes } from "../src/layout";
import { planForms, SPLIT_BASIS } from "../src/mo-forms/split";
import { calculateCommission, moneyOrderCommission, trackingLabelDisplay } from "../src/tracking-rules";

describe("several money orders for one shipment", () => {
  it("prints above Rs. 20,000 with a note, and never calls the practice an official rule", () => {
    const plan = planForms("vp", 45_500);
    expect([plan.status, plan.portions.length, plan.commission, plan.net]).toEqual(["ready", 3, 275, 45_225]);
    expect(plan.note).toMatch(/no official rule verified/u); expect(SPLIT_BASIS.officialRuleVerified).toBe(false);
  });
  it("charges each form its own commission, the remainder included, and the label and record carry the same total", () => {
    for (const gross of [20_001 + 100, 30_000, 40_001 + 100, 45_500, 99_999, 100_000]) {
      const plan = planForms("vp", gross), sum = plan.portions.reduce((all, p) => all + p.commission, 0);
      for (const p of plan.portions) { const fee = calculateCommission(p.gross); expect(fee.ok && fee.commission).toBe(p.commission); }
      expect([plan.commission, plan.gross - plan.commission]).toEqual([sum, plan.net]);
      expect(moneyOrderCommission("VPL00000001", gross)).toBe(sum); // deducted once from one receivable
      expect(trackingLabelDisplay("VPL00000001", String(gross))).toMatchObject({ printedAmount: plan.net, commission: sum, declaredAmount: gross });
    }
  });
  it("holds a remainder that does not cover its commission, and never splits COD or a transfer", () => {
    expect(planForms("vp", 20_050).status).toBe("manual-review");
    expect([planForms("cod", 100_001).status, planForms("mob", 20_001).status]).toEqual(["blocked", "blocked"]);
  });
});

describe("weight block", () => {
  it("sits on the caption row between the barcode column and the amount box, inside the unchanged A4 label", () => {
    const preset = getPaperPreset("A4"), { weight, vpl, trackingDivider, barcode, destination } = labelBoxes(preset), caption = vplContentBoxes(preset).prefix;
    expect([preset.labelWidthMm, preset.labelHeightMm]).toEqual([65, 44]);
    expect(weight.x).toBeGreaterThan(trackingDivider.x + trackingDivider.width); expect(weight.x).toBeGreaterThan(barcode.x + barcode.width);
    expect(weight.x + weight.width).toBeLessThan(vpl.x);
    expect(weight.y).toBeLessThan(caption.y + caption.height); expect(weight.y + weight.height).toBeGreaterThan(caption.y);
    expect(weight.y + weight.height).toBeLessThan(destination.y);
    expect(trackingTextBox(preset, true)).toEqual(labelBoxes(preset).trackingText);
  });
  it("narrows only the tracking field of the compact layout, which has no free space", () => {
    const custom = getPaperPreset("CUSTOM"), { weight, trackingText } = labelBoxes(custom);
    expect(trackingTextBox(custom, false)).toEqual(trackingText);
    expect(trackingTextBox(custom, true).x + trackingTextBox(custom, true).width).toBeLessThan(weight.x);
  });
});
