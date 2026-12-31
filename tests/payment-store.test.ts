// EPOST-007: the payment history in the real storage code on real SQLite, including a customer database created before it existed. Fictional data only.
// EPOST-MO-003: the mechanics below use COD articles (no deduction); the VPL/VPP net rule has its own tests at the end.
import { describe, expect, it } from "vitest";
import { ShipStore } from "../worker/shipments";

type Db = { prepare(q: string): { all(...p: unknown[]): Record<string, unknown>[]; columns(): unknown[]; run(...p: unknown[]): unknown }; exec(q: string): void };
const { DatabaseSync } = (process as unknown as { getBuiltinModule(n: string): { DatabaseSync: new (p: string) => Db } }).getBuiltinModule("node:sqlite");
/** The small part of the Durable Object SQL interface that the store uses. */
const wrap = (db: Db) => ({ exec(q: string, ...p: unknown[]) {
  if (!p.length && /;\s*\S/u.test(q)) { db.exec(q); return { toArray: () => [], one: () => ({}) }; }
  const st = db.prepare(q), rows = st.columns().length ? st.all(...p) : (st.run(...p), []); return { toArray: () => rows, one: () => rows[0] };
} }) as never;
const T = "2026-12-28", ship = (o = {}) => ({ article: "COD00000001", booked: "2026-12-01", amount: "1000", ...o });
const made = () => { const db = new DatabaseSync(":memory:"), store = new ShipStore(wrap(db)); const r = store.add(ship(), T, false); if (!r.ok) throw new Error(r.error); return { db, store, id: r.record.id }; };
const pay = (s: ShipStore, id: string, input: Record<string, unknown>) => s.pay(id, input, T);
const state = (s: ShipStore, id: string) => s.payment(id, T, [7, 14, 21, 30])!.record.money;

describe("payment history", () => {
  it("cannot be changed or deleted, not even by the storage code", () => {
    const { db, store, id } = made(); pay(store, id, { type: "receive", amount: "400" });
    expect(() => db.exec("UPDATE payment_events SET amount=1")).toThrow(/append-only/u); expect(() => db.exec("DELETE FROM payment_events")).toThrow(/append-only/u);
    expect(store.remove(id)).toBe("history"); expect(store.history(id)).toHaveLength(1);
  });
  it("upgrades an older customer database in place: earlier payment marks count and become the first entry", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE shipments(id TEXT PRIMARY KEY, article TEXT NOT NULL, akey TEXT NOT NULL, dno INTEGER NOT NULL DEFAULT 1, booked TEXT NOT NULL, recipient TEXT NOT NULL DEFAULT '', destination TEXT NOT NULL DEFAULT '', service TEXT NOT NULL DEFAULT '', amount REAL, payment TEXT NOT NULL DEFAULT 'none', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unverified', ssource TEXT NOT NULL DEFAULT 'manual', sat TEXT, origin TEXT NOT NULL DEFAULT 'api', created INTEGER NOT NULL, updated INTEGER NOT NULL, batch TEXT NOT NULL DEFAULT '', UNIQUE(akey,dno));
      INSERT INTO shipments(id,article,akey,booked,service,amount,payment,created,updated) VALUES('old-0001','VPL00000009','VPL00000009','2026-11-01','VPL',700,'received',1,1),('old-0002','COD00000009','COD00000009','2026-11-01','COD',150000,'pending',1,1);`);
    new ShipStore(wrap(db)); const store = new ShipStore(wrap(db)); // opening it twice changes nothing
    expect(state(store, "old-0001")).toMatchObject({ state: "received", received: 700 }); expect(store.history("old-0001")).toEqual([]);
    expect(store.update("old-0001", { status: "returned" }, T).ok).toBe(true); expect(state(store, "old-0001")).toMatchObject({ state: "conflict", why: "returned" });
    expect(pay(store, "old-0001", { type: "accept", note: "Paid by the customer directly" }).ok).toBe(true); expect(store.history("old-0001").map((e) => [e.kind, e.source])).toEqual([["received", "earlier"], ["accept", "manual"]]);
    expect(store.update("old-0002", { notes: "still editable" }, T).ok).toBe(true); expect(store.update("old-0002", { amount: "150001" }, T).ok).toBe(false); // above today's COD limit
  });
  it("records a receipt once, reverses it once, and keeps both lines", () => {
    const { store, id } = made(), once = { type: "receive", amount: "1000", key: "form-key-0001" };
    pay(store, id, once); pay(store, id, once); expect(state(store, id)).toMatchObject({ state: "received", received: 1000, open: 0 });
    const e = store.history(id)[0].id; pay(store, id, { type: "undo", event: e }); pay(store, id, { type: "undo", event: e });
    expect(state(store, id)).toMatchObject({ state: "open", received: 0, open: 1000 }); expect(store.history(id).map((x) => x.kind)).toEqual(["received", "undo"]);
  });
  it("asks again when the status or the amount changes after a difference was accepted", () => {
    const { store, id } = made(); pay(store, id, { type: "receive", amount: "900" }); pay(store, id, { type: "accept", note: "Agreed discount" }); expect(state(store, id).state).toBe("received");
    store.update(id, { status: "returned" }, T); expect(state(store, id)).toMatchObject({ state: "conflict", why: "returned" }); expect(store.byId(id)!.payment).toBe("pending");
    const b = made(); pay(b.store, b.id, { type: "receive", amount: "1000" }); b.store.update(b.id, { amount: "800" }, T); expect(state(b.store, b.id)).toMatchObject({ state: "conflict", why: "over" }); expect(b.store.history(b.id).at(-1)!.note).toBe("From 1000 to 800");
  });
  it("a shipment with only an amount correction can still be removed", () => {
    const { store, id } = made(); store.update(id, { amount: "900" }, T); expect(store.history(id).map((e) => e.kind)).toEqual(["amount"]); expect(store.remove(id)).toBe(true); expect(store.paymentRows()).toEqual([]);
  });
  it("a repeated shipment file never takes a payment back", () => {
    const { store, id } = made(); pay(store, id, { type: "receive", amount: "1000" });
    store.import([ship({ recipient: "New name" })], T, { onDuplicate: "update", onReforward: "skip", dryRun: false }); expect(store.byId(id)).toMatchObject({ recipient: "New name", payment: "received", received: 1000 });
  });
  it("keeps the expected amount when a repeated file has none, and an earlier paid mark when the amount is added", () => {
    const { store, id } = made(); pay(store, id, { type: "receive", amount: "1000" });
    store.import([ship({ amount: "" })], T, { onDuplicate: "update", onReforward: "skip", dryRun: false }); expect(state(store, id)).toMatchObject({ state: "received", expected: 1000 });
    const r = store.add(ship({ article: "COD00000002", amount: "", payment: "received" }), T, false); if (!r.ok) throw new Error(r.error);
    store.update(r.record.id, { amount: "700" }, T); expect(state(store, r.record.id)).toMatchObject({ state: "received", received: 700 });
  });
  it("reversing a replaced acceptance leaves the newer one valid; reversing the newer one asks again", () => {
    const { store, id } = made(); pay(store, id, { type: "receive", amount: "900" }); pay(store, id, { type: "accept", note: "First reason" }); store.update(id, { status: "returned" }, T); pay(store, id, { type: "accept", note: "Second reason" });
    const [first, second] = store.history(id).filter((e) => e.kind === "accept"); pay(store, id, { type: "undo", event: first.id }); expect(state(store, id).state).toBe("received"); pay(store, id, { type: "undo", event: second.id }); expect(state(store, id).state).toBe("conflict");
  });
  it("recognises a receipt that was typed by hand, or reversed, when a file brings it again", () => {
    const { store, id } = made(), row = { article: "COD00000001", amount: "400", day: "2026-12-20", ref: "MO7" }; pay(store, id, { type: "receive", amount: "400", day: "2026-12-20", ref: "mo 7" });
    expect(store.payImport([row], T, false)).toMatchObject({ recorded: 0, repeated: ["COD00000001"] }); expect(store.payImport([{ ...row, ref: "MO8" }], T, false).recorded).toBe(1); expect(state(store, id).received).toBe(800);
    const file = store.history(id).find((e) => e.source === "customer_import")!; pay(store, id, { type: "undo", event: file.id }); expect(store.payImport([{ ...row, ref: "MO8" }], T, false)).toMatchObject({ recorded: 0, repeated: [], reversed: ["COD00000001"] });
  });
  it("previews exactly what it records, with paisa and with a status in the same file; unclear dispatch dates are never guessed", () => {
    const db = new DatabaseSync(":memory:"), store = new ShipStore(wrap(db)); store.add(ship({ amount: "0.30" }), T, false); const rows = [{ article: "COD00000001", amount: "0.10", ref: "a" }, { article: "COD00000001", amount: "0.20", ref: "b" }];
    expect(store.payImport(rows, T, true)).toEqual(store.payImport(rows, T, false));
    const b = made(); expect(b.store.payImport([{ article: "COD00000001", amount: "1000", status: "returned" }], T, true).conflicts).toBe(1); expect(b.store.payImport([{ article: "COD00000001", amount: "5", booked: "soon" }], T, true).invalid).toBe(1);
    b.store.add(ship({ booked: "2026-12-10" }), T, true); expect(b.store.statusImport([{ article: "COD00000001", status: "returned", asOf: "", booked: "2026-12-11" }], T, false)).toMatchObject({ updated: 0, ambiguous: ["COD00000001"] });
  });
  it("handles a full file part quickly and a dry run writes nothing", () => {
    const store = new ShipStore(wrap(new DatabaseSync(":memory:"))), n = 500, art = (i: number) => `COD${String(i).padStart(8, "0")}`;
    store.import(Array.from({ length: n }, (_, i) => ship({ article: art(i) })), T, { onDuplicate: "skip", onReforward: "skip", dryRun: false });
    const rows = Array.from({ length: n }, (_, i) => ({ article: art(i), amount: "1000", day: "2026-12-20" }));
    expect(store.payImport(rows, T, true).recorded).toBe(n); expect(store.paymentRows()).toHaveLength(0);
    expect(store.payImport(rows, T, false)).toMatchObject({ recorded: n, amount: 500000 }); expect(store.payImport(rows, T, false)).toMatchObject({ recorded: 0, repeated: { length: n } }); expect(store.paymentRows()).toHaveLength(n);
  });
});

describe("net remittance (EPOST-MO-003): gross, commission and net stay separate", () => {
  const add = (article: string, amount: string, payment = "") => { const db = new DatabaseSync(":memory:"), store = new ShipStore(wrap(db)); const r = store.add({ article, booked: "2026-12-01", amount, payment }, T, false); if (!r.ok) throw new Error(r.error); return { db, store, id: r.record.id }; };
  it.each([["VPL00000001", "10000", 75, 9925], ["VPP00000001", "10001", 100, 9901], ["VPL00000001", "20000", 100, 19900], ["VPL00000001", "50000", 275, 49725], ["COD00000001", "10000", null, 10000]] as const)("%s of %s expects the net amount", (article, amount, fee, net) => {
    const { store, id } = add(article, amount); expect(store.byId(id)).toMatchObject({ amount: Number(amount), commission: fee }); expect(state(store, id)).toMatchObject({ expected: net, open: net });
    pay(store, id, { type: "receive", amount: String(net) }); expect(state(store, id)).toMatchObject({ state: "received", open: 0 });
  });
  it("never deducts twice: an amount change recalculates, a repeated file changes nothing", () => {
    const { store, id } = add("VPL00000001", "10000"); store.update(id, { amount: "20000" }, T); expect(state(store, id).expected).toBe(19900);
    store.import([{ article: "VPL00000001", booked: "2026-12-01", amount: "20000" }], T, { onDuplicate: "update", onReforward: "skip", dryRun: false }); expect(store.byId(id)).toMatchObject({ amount: 20000, commission: 100 });
  });
  it("leaves an earlier record at its gross amount until the customer reviews it, and the review can be reversed", () => {
    const { db, store, id } = add("VPL00000001", "1000"); db.exec("UPDATE shipments SET commission=NULL, payment='received'"); // as recorded before the rule
    expect(state(store, id)).toMatchObject({ state: "received", expected: 1000, received: 1000 });
    expect(pay(store, id, { type: "net", key: "form-key-0002" }).ok).toBe(true); pay(store, id, { type: "net", key: "form-key-0002" });
    expect(state(store, id)).toMatchObject({ state: "conflict", why: "over", expected: 925, received: 1000 }); expect(store.history(id).map((e) => e.kind)).toEqual(["received", "commission"]);
    pay(store, id, { type: "undo", event: store.history(id)[1].id }); expect(store.byId(id)!.commission).toBeNull(); expect(state(store, id)).toMatchObject({ state: "received", expected: 1000 });
  });
  it("adds the column to an older database without changing its records", () => {
    const db = new DatabaseSync(":memory:"), first = new ShipStore(wrap(db)); db.exec("ALTER TABLE shipments DROP COLUMN commission");
    db.exec("INSERT INTO shipments(id,article,akey,booked,service,amount,payment,created,updated) VALUES('old-0001','VPL00000009','VPL00000009','2026-11-01','VPL',700,'pending',1,1)");
    const store = new ShipStore(wrap(db)); expect(first).toBeTruthy(); expect(store.byId("old-0001")).toMatchObject({ amount: 700, commission: null }); expect(state(store, "old-0001").expected).toBe(700);
  });
});
