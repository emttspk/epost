// EPOST-LAUNCH-001A: fewer rows written for the same records and the same charges. Real storage code on real SQLite. Fictional data only.
import { describe, expect, it } from "vitest";
import { ShipStore } from "../worker/shipments";
import { UsageStore } from "../worker/usage";

type Db = { prepare(q: string): { all(...p: unknown[]): Record<string, unknown>[]; columns(): unknown[]; run(...p: unknown[]): unknown }; exec(q: string): void };
const { DatabaseSync } = (process as unknown as { getBuiltinModule(n: string): { DatabaseSync: new (p: string) => Db } }).getBuiltinModule("node:sqlite");
const made = () => {
  const db = new DatabaseSync(":memory:"), log: string[] = [];
  const sql = { exec(q: string, ...p: unknown[]) {
    log.push(q);
    if (!p.length && /;\s*\S/u.test(q)) { db.exec(q); return { toArray: () => [], one: () => ({}) }; }
    const st = db.prepare(q), rows = st.columns().length ? st.all(...p) : (st.run(...p), []); return { toArray: () => rows, one: () => rows[0] };
  } } as never;
  return { db, sql, writes: (table: string) => log.filter((q) => new RegExp(`^(INSERT( OR REPLACE)? INTO|UPDATE) ${table}\\b`, "u").test(q)).length };
};
const key = (i: number) => `${(i % 7).toString(16).padStart(2, "0")}${i.toString(16).padStart(14, "0")}`;
const keys = (n: number) => Array.from({ length: n }, (_, i) => key(i));

describe("usage counting of one import", () => {
  it("charges exactly what single claims charge, and stops at the same record", () => {
    const one = made(), many = made(), a = new UsageStore(one.sql), b = new UsageStore(many.sql);
    const list = [...keys(30), ...keys(10)]; // ten repeats are free
    const single = list.map((k) => a.claim("2027-01", "tracked", [k], 25).ok);
    const batch = b.batch("2027-01", "tracked", 25), grouped = list.map((k) => batch.take(k)); batch.commit(); batch.commit();
    expect(grouped).toEqual(single);
    expect(b.used("2027-01", "tracked")).toBe(25);
    expect(many.writes("usage_count")).toBe(1);
    expect(many.writes("usage_seen")).toBe(7);
    // the marks are the same: nothing already charged is charged again, by either way of counting
    expect(b.claim("2027-01", "tracked", keys(25), 25)).toEqual({ ok: true, charged: 0, used: 25 });
  });
  it("writes nothing when nothing is new", () => {
    const m = made(), store = new UsageStore(m.sql); store.claim("2027-01", "tracked", keys(5), null);
    const before = m.writes("usage_seen") + m.writes("usage_count"), batch = store.batch("2027-01", "tracked", null);
    for (const k of keys(5)) expect(batch.take(k)).toBe(true);
    batch.commit();
    expect(m.writes("usage_seen") + m.writes("usage_count")).toBe(before);
  });
});

describe("shipment rows", () => {
  it("writes each new record once, with its commission, and no duplicate article index", () => {
    const m = made(), store = new ShipStore(m.sql);
    const rows = [{ article: "VPL00000001", booked: "2026-12-01", amount: "1000" }, { article: "COD00000002", booked: "2026-12-01", amount: "1000" }];
    expect(store.import(rows, "2027-01-02", { onDuplicate: "skip", onReforward: "skip", dryRun: false }).added).toBe(2);
    expect(m.writes("shipments")).toBe(2);
    expect(store.all().map((r) => r.commission).sort()).toEqual([75, null].sort());
    expect(m.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='shipments_akey'").all()).toEqual([]);
  });
  it("removes the duplicate index from an existing customer database", () => {
    const m = made(); new ShipStore(m.sql); m.db.exec("CREATE INDEX shipments_akey ON shipments(akey)");
    new ShipStore(m.sql);
    expect(m.db.prepare("SELECT name FROM sqlite_master WHERE name='shipments_akey'").all()).toEqual([]);
  });
});

describe("one confirmed dispatch (EPOST-LAUNCH-001B)", () => {
  it("keeps only the indexes that protect the record", () => {
    const m = made(); m.db.exec("CREATE TABLE marker(x)"); new ShipStore(m.sql);
    const extra = m.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='shipments' AND sql IS NOT NULL").all();
    expect(extra).toEqual([]);
    const unique = m.db.prepare("SELECT COUNT(*) n FROM pragma_index_list('shipments') WHERE \"unique\"=1").all()[0]!.n;
    expect(unique).toBe(2); // the record id and the article with its dispatch number
  });
});
