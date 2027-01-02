// EPOST-LAUNCH-001B: Free is 100 a month, and a saved Free plan moves to it once without touching anything else. Real SQLite.
import { describe, expect, it } from "vitest";
import { CommerceStore } from "../worker/commerce";
import { UsageStore } from "../worker/usage";
import { DEFAULT_PLANS } from "../site/plans.js";

type Db = { prepare(q: string): { all(...p: unknown[]): Record<string, unknown>[]; columns(): unknown[]; run(...p: unknown[]): unknown }; exec(q: string): void };
const { DatabaseSync } = (process as unknown as { getBuiltinModule(n: string): { DatabaseSync: new (p: string) => Db } }).getBuiltinModule("node:sqlite");
const made = () => {
  const db = new DatabaseSync(":memory:");
  const sql = { exec(q: string, ...p: unknown[]) {
    if (!p.length && /;\s*\S/u.test(q)) { db.exec(q); return { toArray: () => [] }; }
    const st = db.prepare(q), rows = st.columns().length ? st.all(...p) : (st.run(...p), []); return { toArray: () => rows };
  } } as never;
  return { db, sql };
};
const old = { ...DEFAULT_PLANS[0]!, labelsMonth: 1000, moneyMonth: 1000 };
const saved = (plan: object) => {
  const m = made(); new CommerceStore(m.sql);
  m.db.exec("DELETE FROM plan_changes");
  m.db.prepare("INSERT INTO plans(id,json) VALUES(?,?)").run("free", JSON.stringify(plan));
  return m;
};
const free = (s: CommerceStore) => s.plans().find((p) => p.id === "free")!;

describe("Free plan allowance", () => {
  it("is 100 a month on a new database", () => {
    const plan = free(new CommerceStore(made().sql));
    expect([plan.labelsBatch, plan.labelsMonth, plan.moneyBatch, plan.moneyMonth]).toEqual([25, 100, 25, 100]);
  });
  it("moves a saved 1,000 to 100 once, and keeps what the administrator saves afterwards", () => {
    const m = saved({ ...old, labelsBatch: 30 }), store = new CommerceStore(m.sql);
    expect([free(store).labelsBatch, free(store).labelsMonth, free(store).moneyMonth]).toEqual([30, 100, 100]);
    store.savePlan({ ...free(store), labelsMonth: 1000 });
    expect(free(new CommerceStore(m.sql)).labelsMonth).toBe(1000);
  });
  it("keeps a figure the administrator chose", () => {
    const plan = free(new CommerceStore(saved({ ...old, labelsMonth: 500 }).sql));
    expect([plan.labelsMonth, plan.moneyMonth]).toEqual([500, 100]);
  });
  it("does not reset usage: a customer already over 100 is refused new documents, and reprints stay free", () => {
    const usage = new UsageStore(made().sql), keys = Array.from({ length: 150 }, (_, i) => i.toString(16).padStart(16, "0"));
    usage.claim("2027-01", "labels", keys, 1000);
    expect(usage.claim("2027-01", "labels", ["f".repeat(16)], 100).ok).toBe(false);
    expect(usage.claim("2027-01", "labels", keys.slice(0, 25), 100)).toEqual({ ok: true, charged: 0, used: 150 });
    expect(usage.used("2027-01", "labels")).toBe(150);
  });
});
