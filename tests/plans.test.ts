import { describe, expect, it } from "vitest";
import { DEFAULT_PLANS, allows, cleanPlan, effectivePlan, periodOf } from "../site/plans.js";

const sub = (patch: object) => ({ plan: "business", start: "2027-01-01", expires: "", trial: false, overrides: {}, note: "", ...patch });
describe("plans (EPOST-MO-005)", () => {
  it("has the four owner-approved plans", () => {
    expect(DEFAULT_PLANS.map((p) => [p.id, p.price, p.labelsBatch, p.labelsMonth, p.moneyBatch, p.moneyMonth, p.trackedMonth, p.complaintsMonth])).toEqual([
      ["free", 0, 25, 1000, 25, 1000, 0, 0], ["business", 1500, 250, 2500, 250, 2500, 2500, 250], ["premium", 2500, 500, 5000, 500, 5000, 5000, 500], ["platinum", 15000, null, 25000, null, 25000, 25000, 2500]]);
  });
  it("starts the month at midnight in Pakistan", () => {
    expect(periodOf(Date.parse("2027-01-31T18:59:59Z"))).toBe("2027-01");
    expect(periodOf(Date.parse("2027-01-31T19:00:00Z"))).toBe("2027-02");
  });
  it("applies start, expiry (inclusive) and own allowances; anything else is Free", () => {
    const on = (patch: object, today: string) => effectivePlan(DEFAULT_PLANS, sub(patch), today);
    expect(effectivePlan(DEFAULT_PLANS, null, "2027-01-05").id).toBe("free");
    expect(on({ expires: "2027-01-10" }, "2027-01-10").id).toBe("business");
    expect(on({ expires: "2027-01-10" }, "2027-01-11").id).toBe("free");
    expect(on({ start: "2027-02-01" }, "2027-01-31").id).toBe("free");
    expect(on({ plan: "gone" }, "2027-01-05").id).toBe("free");
    expect(on({ overrides: { labelsMonth: 9000 } }, "2027-01-05").labelsMonth).toBe(9000);
    expect(allows(effectivePlan(DEFAULT_PLANS, null, "2027-01-05"), "tracking")).toBe(false);
    expect(allows(on({}, "2027-01-05"), "payments")).toBe(true);
  });
  it("refuses a plan with impossible figures", () => {
    expect(typeof cleanPlan({ ...DEFAULT_PLANS[1], price: -1 })).toBe("string");
    expect(typeof cleanPlan({ ...DEFAULT_PLANS[1], labelsMonth: 1.5 })).toBe("string");
    expect(typeof cleanPlan(DEFAULT_PLANS[3])).toBe("object");
  });
});
