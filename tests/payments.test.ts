// EPOST-007: payment positions, the COD limit per parcel, receipts from a file. Pure rules; the API and the screens are tested in payments.mjs.
import { describe, expect, it } from "vitest";
import * as core from "../site/ship-core.js";
import { calculateCommission, MAX_DECLARED_AMOUNT, trackingLabelDisplay } from "../src/tracking-rules";

const T = "2026-12-28";
const rec = (extra = {}) => ({ article: "VPL00000001", booked: "2026-12-01", recipient: "", destination: "", service: "VPL", amount: 1000 as number | null, payment: "pending", notes: "", status: "transit", received: null as number | null, accepted: false, ...extra });

describe("COD limit: Rs. 100,000 for each parcel", () => {
  const input = (article: string, amount: string, service = "") => core.normalizeInput({ article, booked: "2026-12-01", amount, service }, { today: T });
  it("accepts exactly 100,000 and refuses more, by article number or by service", () => {
    expect(input("COD00000001", "100,000").ok).toBe(true);
    for (const r of [input("COD00000001", "100,001"), input("COD00000001", "100000.01"), input("ART-1", "150000", "Cash on Delivery")]) expect(r).toEqual({ ok: false, errors: [core.COD_LIMIT] });
  });
  it("counts per parcel, not per batch, and uses the same limit as the label", () => {
    const rows = ["COD00000001", "COD00000002", "COD00000003"].map((a) => input(a, "100000")); expect(rows.every((r) => r.ok)).toBe(true);
    expect(core.MAX_COD_AMOUNT).toBe(MAX_DECLARED_AMOUNT);
    expect(trackingLabelDisplay("COD00000001", "100000").error).toBeUndefined(); expect(trackingLabelDisplay("COD00000001", "100001").error).toMatch(/exceeds Rs\. 100,000/u);
  });
  it("leaves an older record above the limit editable while its amount stays", () => {
    expect(core.normalizeInput({ article: "COD00000001", booked: "2026-12-01", amount: 150000 }, { today: T, keepAmount: true }).ok).toBe(true);
  });
});

describe("payment position", () => {
  it.each([
    ["nothing received", {}, "open", 1000, ""], ["part received", { received: 400 }, "part", 600, ""], ["all received", { received: 1000 }, "received", 0, ""],
    ["marked received before the history existed", { payment: "received" }, "received", 0, ""], ["returned unpaid", { status: "returned" }, "returned", 0, ""],
    ["paid and returned", { status: "returned", received: 1000 }, "conflict", 0, "returned"], ["paid and cancelled", { status: "cancelled", received: 500 }, "conflict", 0, "cancelled"],
    ["more than expected", { received: 1200 }, "conflict", 0, "over"], ["difference accepted", { received: 900, accepted: true }, "received", 0, ""], ["conflict accepted", { status: "returned", received: 1000, accepted: true }, "received", 0, ""],
    ["recorded with nothing to follow", { payment: "none" }, "none", 0, ""], ["cancelled unpaid", { status: "cancelled" }, "none", 0, ""], ["no amount", { amount: null, payment: "none" }, "none", 0, ""],
  ])("%s", (_, extra, state, open, why) => { expect(core.moneyOf(rec(extra))).toMatchObject({ state, open, why }); });
  it("counts every rupee once in the totals", () => {
    const s = core.summarize([rec(), rec({ received: 400 }), rec({ received: 1000 }), rec({ status: "returned" }), rec({ status: "returned", received: 1000 }), rec({ status: "cancelled" }), rec({ amount: null, payment: "none" })], T);
    expect([s.outstanding, s.received, s.returnedMoney, s.conflict]).toEqual([{ count: 2, amount: 1600 }, { count: 2, amount: 1400 }, { count: 1, amount: 1000 }, { count: 1, amount: 1000 }]);
    expect(s.outstanding.amount + s.received.amount + s.returnedMoney.amount + s.conflict.amount).toBe(5000);
  });
  it("adds money exactly (no floating-point drift) and filters by position", () => {
    expect(core.summarize(Array.from({ length: 30 }, () => rec({ amount: 0.1 })), T).outstanding.amount).toBe(3);
    const all = [rec(), rec({ received: 400 }), rec({ received: 1000 }), rec({ amount: null, payment: "none" })];
    expect(["due", "received", "conflict", "any"].map((money) => core.filterRecords(all, { money }, T).length)).toEqual([2, 1, 0, 3]);
  });
  it("assumes no postal deduction: COD, VPL and VPP are open with their full amount", () => {
    for (const service of ["COD", "VPL", "VPP"]) expect(core.moneyOf(rec({ service, article: `${service}00000001`, amount: 20000 })).open).toBe(20000);
  });
});

describe("receipts from a file", () => {
  it("uses only a column that says received or paid, never a plain amount", () => {
    expect(core.buildReceipts([["Article", "Amount", "Status"], ["VPL00000001", "1000", "Delivered"]], T).found).toBe(false);
    for (const name of ["Money Order Amount", "MO Amount", "Payment Amount", "COD Amount"]) expect(core.buildReceipts([["Article", name], ["VPL00000001", "1000"]], T).found, name).toBe(false);
    const r = core.buildReceipts([["Tracking No", "COD Amount", "Amount Received", "Payment Date", "Reference"], ["VPL00000001", "1000", "Rs. 900", "05/12/2026", "MO 7"], ["VPL00000002", "500", "", "", ""], ["VPL00000003", "500", "abc", "", ""], ["VPL00000004", "500", "500", "30/12/2026", ""], ["", "", "5", "", ""]], T);
    expect(r.columns).toEqual(["Tracking No", "Amount Received", "Payment Date", "Reference"]);
    expect(r.receipts).toEqual([{ article: "VPL00000001", booked: "", status: "", amount: 900, day: "2026-12-05", ref: "MO 7", note: "" }]); expect(r.errors.map((e) => e.row)).toEqual([4, 5, 6]);
  });
  it("never splits one article over two requests", () => {
    const list = Array.from({ length: 1203 }, (_, i) => ({ article: `VPL${String(Math.floor(i / 3)).padStart(8, "0")}` })), parts = core.receiptParts(list); expect(parts.flat()).toHaveLength(1203); expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(500);
    const where = new Map<string, number>(); parts.forEach((p, i) => p.forEach((r) => { expect(where.get(r.article) ?? i).toBe(i); where.set(r.article, i); }));
  });
  it("gives the same receipt the same key however the reference is spaced", () => {
    expect(core.receiptKey({ day: "2026-12-05", amount: 900, ref: "mo 7" })).toBe(core.receiptKey({ day: "2026-12-05", amount: 900, ref: "MO7" }));
    expect(core.receiptKey({ day: "2026-12-05", amount: 900, ref: "MO7" })).not.toBe(core.receiptKey({ day: "2026-12-05", amount: 901, ref: "MO7" }));
  });
});

it("uses the published Money Order table for VPL and VPP, and none for COD", () => {
  for (const n of ["10000", "30000", "50000", "100000"]) expect(trackingLabelDisplay("COD00000001", n).commission).toBeUndefined();
  expect([1250, 9999, 10000, 20000, 45500, 100000].map((n) => { const c = calculateCommission(n); return c.ok && c.commission; })).toEqual([75, 75, 75, 100, 275, 500]);
});
