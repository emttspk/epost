/// <reference types="@cloudflare/workers-types" />
// Per-customer shipment and complaint storage (runs inside that customer's Account Durable Object only). Uses the shared core in site/ship-core.js,
// so the browser preview, the tests and the server apply exactly the same rules. Nothing here contacts any postal system.
import * as core from "../site/ship-core.js";
import type { ShipRecord } from "../site/ship-core.js";

const now = () => Math.floor(Date.now() / 1000);
export const MAX_COMPLAINTS = 2000;
export type Rec = ShipRecord & { id: string; dispatchNo: number; createdAt: number; updatedAt: number };
type Row = Record<string, SqlStorageValue>;
const toRec = (r: Row): Rec => ({ id: String(r.id), article: String(r.article), dispatchNo: Number(r.dno), booked: String(r.booked), recipient: String(r.recipient), destination: String(r.destination), service: String(r.service), amount: r.amount === null ? null : Number(r.amount), payment: String(r.payment), notes: String(r.notes), status: String(r.status), statusSource: String(r.ssource), statusAt: r.sat === null ? null : String(r.sat), batch: String(r.batch ?? ""), received: r.received === null || r.received === undefined ? null : Number(r.received), accepted: Number(r.accepted ?? 0) === 1, commission: r.commission === null || r.commission === undefined ? null : Number(r.commission), createdAt: Number(r.created), updatedAt: Number(r.updated) });
const newId = () => crypto.randomUUID();
export type PaymentEvent = { id: number; at: number; kind: string; amount: number; day: string; ref: string; note: string; source: string; undoes: number | null; undone: boolean };
export const TRACK_LIMIT = "Your plan's tracked-article allowance for this month is used up.", COMPLAINT_LIMIT = "Your plan's complaint allowance for this month is used up.";
/** Says whether one more new record may be counted (and counts it). */
export type Gate = (key: string) => boolean;
export type Fail = { ok: false; error: string; code?: string; duplicate?: Rec; reforward?: Rec[] };

export class ShipStore {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS shipments(id TEXT PRIMARY KEY, article TEXT NOT NULL, akey TEXT NOT NULL, dno INTEGER NOT NULL DEFAULT 1, booked TEXT NOT NULL, recipient TEXT NOT NULL DEFAULT '', destination TEXT NOT NULL DEFAULT '',
        service TEXT NOT NULL DEFAULT '', amount REAL, payment TEXT NOT NULL DEFAULT 'none', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unverified', ssource TEXT NOT NULL DEFAULT 'manual', sat TEXT,
        origin TEXT NOT NULL DEFAULT 'api', created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(akey,dno));
      DROP INDEX IF EXISTS shipments_akey;
      CREATE TABLE IF NOT EXISTS complaints(id TEXT PRIMARY KEY, status TEXT NOT NULL, json TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS shipment_meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
    // EPOST-006C: which import batch a confirmed dispatch came from ('' = recorded on its own). Added in place; existing rows are untouched.
    if (!sql.exec("SELECT name FROM pragma_table_info('shipments') WHERE name='batch'").toArray().length) sql.exec("ALTER TABLE shipments ADD COLUMN batch TEXT NOT NULL DEFAULT ''");
    // EPOST-LAUNCH-001B: no index on batch. It cost one more row written for every imported record and served one lookup, which now reads the
    // customer's own records as the list and the dashboard already do. Uniqueness of a dispatch is still UNIQUE(akey,dno).
    sql.exec("DROP INDEX IF EXISTS shipments_batch");
    // EPOST-007: payment history. Append-only: entries are never changed or deleted, a mistake is reversed by a new entry. `received` and `accepted` are
    // the current position on the shipment row (received NULL = no history yet, the earlier payment mark counts). ekey makes a repeated request harmless.
    if (!sql.exec("SELECT name FROM pragma_table_info('shipments') WHERE name='received'").toArray().length) { sql.exec("ALTER TABLE shipments ADD COLUMN received REAL"); sql.exec("ALTER TABLE shipments ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0"); }
    // EPOST-MO-003: the commission deducted from a VPL/VPP collection (net = amount - commission). NULL = recorded before the net rule, or no deduction.
    if (!sql.exec("SELECT name FROM pragma_table_info('shipments') WHERE name='commission'").toArray().length) sql.exec("ALTER TABLE shipments ADD COLUMN commission REAL");
    sql.exec(`CREATE TABLE IF NOT EXISTS payment_events(id INTEGER PRIMARY KEY, ship TEXT NOT NULL, ekey TEXT, at INTEGER NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, day TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual', undoes INTEGER, UNIQUE(ship,ekey));
      CREATE TRIGGER IF NOT EXISTS payment_events_fixed BEFORE UPDATE ON payment_events BEGIN SELECT RAISE(ABORT,'payment history is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS payment_events_kept BEFORE DELETE ON payment_events BEGIN SELECT RAISE(ABORT,'payment history is append-only'); END;`);
  }
  /** The one exception to the append-only history (owner, 2027-01-02): an administrator erases every record of their own account. */
  clear(): void {
    this.sql.exec(`DROP TRIGGER IF EXISTS payment_events_kept;
      DELETE FROM payment_events; DELETE FROM complaints; DELETE FROM shipments;
      CREATE TRIGGER payment_events_kept BEFORE DELETE ON payment_events BEGIN SELECT RAISE(ABORT,'payment history is append-only'); END;`);
  }
  all(): Rec[] { return this.sql.exec("SELECT * FROM shipments").toArray().map(toRec); }
  count(): number { return Number(this.sql.exec("SELECT COUNT(*) n FROM shipments").one().n); }
  byId(id: string): Rec | null { const r = this.sql.exec("SELECT * FROM shipments WHERE id=?", id).toArray()[0]; return r ? toRec(r) : null; }
  private byKey(key: string): Rec[] { return this.sql.exec("SELECT * FROM shipments WHERE akey=? ORDER BY dno", key).toArray().map(toRec); }
  private insert(rec: ShipRecord, origin: string, id = newId()): Rec {
    const t = now(), status = rec.status, src = status === "unverified" ? "manual" : core.statusSource(rec.statusSource), at = status === "unverified" ? null : (rec.statusAt ?? null);
    // A new dispatch takes the net rule. The earlier notebook's records are older than the rule and wait for the customer's review.
    // Written once (EPOST-LAUNCH-001A): a second statement for the commission cost one more row written per record.
    this.sql.exec("INSERT INTO shipments(id,article,akey,dno,booked,recipient,destination,service,amount,payment,notes,status,ssource,sat,origin,batch,commission,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      id, rec.article, core.articleKey(rec.article), rec.dispatchNo ?? 1, rec.booked, rec.recipient, rec.destination, rec.service, rec.amount, rec.payment, rec.notes, status, src, at, origin, rec.batch ?? "", origin === "legacy" ? null : core.commissionFor(rec.article, rec.amount), t, t);
    return this.byId(id)!;
  }

  // ---- one-time carry-over of the earlier browser/sync notebook (`shipments` document) ----
  migrateLegacy(legacy: unknown): void {
    if (this.sql.exec("SELECT v FROM shipment_meta WHERE k='legacy'").toArray().length) return;
    this.sql.exec("INSERT INTO shipment_meta(k,v) VALUES('legacy','1')");
    if (!Array.isArray(legacy) || this.count() > 0) return;
    for (const raw of legacy.slice(0, 2000) as Record<string, string>[]) this.legacyUpsert(raw);
  }
  private legacyUpsert(raw: Record<string, string>) {
    const amount = raw.amount ? Number(raw.amount) : null, status = core.STATUSES.includes(raw.status) ? raw.status : "unverified", payment = core.PAYMENTS.includes(raw.payment) ? raw.payment : "none";
    const existing = this.byId(raw.id);
    if (existing && existing.received !== null) return; // it has a payment history: the earlier notebook no longer changes it
    if (existing) { this.sql.exec("UPDATE shipments SET article=?, akey=?, booked=?, amount=?, commission=?, status=?, payment=?, updated=? WHERE id=?", raw.article, core.articleKey(raw.article), raw.booked, amount, existing.commission == null ? null : core.commissionFor(raw.article, amount), status, payment, now(), raw.id); return; }
    const key = core.articleKey(raw.article), dno = Number(this.sql.exec("SELECT COALESCE(MAX(dno),0)+1 n FROM shipments WHERE akey=?", key).one().n);
    this.insert({ article: raw.article, booked: raw.booked, recipient: "", destination: "", service: core.suggestService(raw.article), amount: Number.isFinite(amount) ? amount : null, payment, notes: "", status, statusSource: "manual", statusAt: null, dispatchNo: dno }, "legacy", raw.id);
  }
  /** Compatibility for the earlier `data/shipments` document: the list replaces the records that came from it; richer records are untouched. */
  legacyReplace(list: Record<string, string>[]): void {
    const keep = new Set(list.map((r) => r.id));
    for (const r of this.sql.exec("SELECT id FROM shipments WHERE origin='legacy'").toArray()) if (!keep.has(String(r.id)) && !this.hasHistory(String(r.id))) this.sql.exec("DELETE FROM shipments WHERE id=?", r.id);
    for (const raw of list) this.legacyUpsert(raw);
  }
  legacyView(): Record<string, string>[] {
    return this.all().slice(0, 2000).map((r) => ({ id: r.id, article: r.article, booked: r.booked, amount: r.amount === null ? "" : String(r.amount), status: r.status, payment: r.payment }));
  }

  // ---- shipments ----
  list(query: Record<string, unknown>, today: string, bands: number[]) {
    const all = this.all();
    const rows = core.sortRecords(core.filterRecords(all, query, today, bands), String(query.sort ?? "booked"), String(query.dir ?? "desc") === "asc" ? "asc" : "desc");
    const size = Math.min(200, Math.max(1, Number(query.size) || 50)), page = Math.max(1, Number(query.page) || 1), active = this.activeIds();
    return { total: rows.length, page, size, rows: rows.slice((page - 1) * size, page * size).map((r) => ({ ...this.view(r, today, bands), block: core.complaintBlock(r, active, today) })), summary: core.summarize(all, today, bands) };
  }
  view(r: ShipRecord, today: string, bands: number[]) { const a = core.aging(r, today, bands); return { ...r, money: core.moneyOf(r), age: a.age, band: a.band, bandName: a.name, alert: a.alert, officialUrl: core.officialTrackUrl(r.article) }; }
  exportRows(query: Record<string, unknown>, today: string, bands: number[]) { return core.shipmentRows(core.sortRecords(core.filterRecords(this.all(), query, today, bands), "booked", "desc"), today, bands); }

  add(raw: unknown, today: string, allowReforward: boolean, gate?: Gate): { ok: true; record: Rec } | Fail {
    if (this.count() >= core.MAX_SHIPMENTS) return { ok: false, error: `The limit of ${core.MAX_SHIPMENTS} shipments is reached.` };
    const parsed = core.normalizeInput(raw, { today });
    if (!parsed.ok) return { ok: false, error: parsed.errors.join(" ") };
    const group = this.byKey(core.articleKey(parsed.record.article));
    const same = group.find((g) => g.booked === parsed.record.booked);
    if (same) return { ok: false, error: "This article is already recorded with the same dispatch date.", code: "duplicate", duplicate: same };
    if (group.length && !allowReforward) return { ok: false, error: "This article is already recorded with another dispatch date. Confirm to add it as a re-forwarded dispatch.", code: "reforward", reforward: group };
    if (gate && !gate(`${core.articleKey(parsed.record.article)}|${parsed.record.booked}`)) return { ok: false, error: TRACK_LIMIT, code: "limit" };
    const status = parsed.record.status, stamped = { ...parsed.record, statusSource: "manual", statusAt: status === "unverified" ? null : new Date().toISOString(), dispatchNo: group.reduce((n, g) => Math.max(n, g.dispatchNo), 0) + 1 };
    return { ok: true, record: this.insert(stamped, "api") };
  }
  /** Bulk import of rows the browser already parsed. Every row is validated again here; `dryRun` reports without writing. */
  import(rows: unknown[], today: string, opts: { onDuplicate: string; onReforward: string; dryRun: boolean; batch?: string; room?: number; gate?: Gate }) {
    const valid: ShipRecord[] = [], errors: { index: number; message: string }[] = [];
    rows.forEach((raw, index) => { const p = core.normalizeInput(raw, { today }); if (p.ok) valid.push(p.record); else errors.push({ index, message: p.errors.join(" ") }); });
    const keys = new Set(valid.map((v) => core.articleKey(v.article)));
    const existing: Rec[] = []; for (const k of keys) existing.push(...this.byKey(k));
    const plan = core.planImport(existing, valid, { onDuplicate: opts.onDuplicate === "update" ? "update" : "skip", onReforward: opts.onReforward === "add" ? "add" : "skip" });
    const room = Math.min(core.MAX_SHIPMENTS - this.count(), opts.dryRun ? opts.room ?? Infinity : Infinity);
    const result = { added: 0, updated: 0, duplicates: plan.duplicates.length, reforwards: plan.reforwards.length, skipped: plan.skipped, invalid: errors.length, errors: errors.slice(0, 50), duplicateExamples: plan.duplicates.slice(0, 20), reforwardExamples: plan.reforwards.slice(0, 20), reforwardArticles: plan.reforwards.map((r) => r.article), limitReached: false };
    const toAdd = plan.add.slice(0, Math.max(0, room)); result.limitReached = toAdd.length < plan.add.length;
    if (opts.dryRun) { result.added = toAdd.length; result.updated = plan.update.length; return result; }
    const stamp = new Date().toISOString();
    // Articles already recorded with the same date are linked to the batch, never copied, so confirming a batch twice creates nothing new.
    if (opts.batch) for (const d of plan.duplicates) if (d.existingId) this.sql.exec("UPDATE shipments SET batch=? WHERE id=? AND batch=''", opts.batch, d.existingId);
    for (const rec of toAdd) { if (opts.gate && !opts.gate(`${core.articleKey(rec.article)}|${rec.booked}`)) { result.limitReached = true; continue; } this.insert({ ...rec, batch: opts.batch ?? "", statusSource: "customer_import", statusAt: rec.status === "unverified" ? null : stamp }, "api"); result.added++; }
    for (const u of plan.update) {
      this.sql.exec("UPDATE shipments SET recipient=?, destination=?, service=?, notes=?, updated=? WHERE id=?", u.record.recipient, u.record.destination, u.record.service, u.record.notes, now(), u.id);
      if (u.record.amount !== null) this.setAmount(u.id, u.record.amount); // a file without an amount never erases the expected amount
      if (u.record.payment === "received") this.markPaid(u.id, true); // a file can report a payment, it never takes one back
      result.updated++;
    }
    return result;
  }
  update(id: string, patch: Record<string, unknown>, today: string): { ok: true; record: Rec } | Fail {
    const cur = this.byId(id); if (!cur) return { ok: false, error: "Not found.", code: "notfound" };
    const merged: Record<string, unknown> = { ...cur };
    for (const k of ["recipient", "destination", "service", "amount", "payment", "notes", "booked"] as const) if (k in patch) merged[k] = patch[k];
    if (patch.article !== undefined && String(patch.article) !== cur.article) return { ok: false, error: "The article number cannot be changed. Remove the record and add the correct one." };
    const parsed = core.normalizeInput({ ...merged, status: cur.status }, { today, keepAmount: !("amount" in patch) && !("service" in patch) });
    if (!parsed.ok) return { ok: false, error: parsed.errors.join(" ") };
    const r = parsed.record;
    if (r.booked !== cur.booked && this.byKey(core.articleKey(cur.article)).some((g) => g.booked === r.booked && g.id !== id)) return { ok: false, error: "Another dispatch of this article already has that date.", code: "duplicate" };
    this.sql.exec("UPDATE shipments SET recipient=?, destination=?, service=?, notes=?, booked=?, updated=? WHERE id=?", r.recipient, r.destination, r.service, r.notes, r.booked, now(), id);
    if ("amount" in patch) this.setAmount(id, r.amount);
    if ("payment" in patch) this.markPaid(id, r.payment === "received");
    if (typeof patch.status === "string" && patch.status !== cur.status) { const s = this.setStatus(id, patch.status, "manual", patch.asOf as string | undefined, patch.correction === true, today); if (!s.ok) return s; }
    return { ok: true, record: this.byId(id)! };
  }
  setStatus(id: string, status: string, source: string, asOf: string | undefined, correction: boolean, today: string): { ok: true } | Fail {
    const cur = this.byId(id); if (!cur) return { ok: false, error: "Not found.", code: "notfound" };
    if (!core.STATUSES.includes(status)) return { ok: false, error: "Unknown status." };
    if (!core.canTransition(cur.status, status, correction)) return { ok: false, error: `A ${cur.status} shipment cannot be changed to ${status} without confirming a correction.`, code: "transition" };
    const day = asOf ? core.parseDate(asOf) : "";
    if (asOf && !day) return { ok: false, error: "The status date is not valid." };
    if (day && core.daysBetween(today, day) > 0) return { ok: false, error: "The status date cannot be in the future." };
    const at = status === "unverified" ? null : (day ? `${day}T00:00:00.000Z` : new Date().toISOString());
    // A decision about a payment belongs to the status it was made for: a changed status asks again if there still is a conflict.
    this.sql.exec("UPDATE shipments SET status=?, ssource=?, sat=?, accepted=?, updated=? WHERE id=?", status, status === "unverified" ? "manual" : core.statusSource(source), at, cur.accepted && cur.status === status ? 1 : 0, now(), id);
    if (cur.accepted && cur.status !== status) this.sql.exec("UPDATE shipments SET payment=? WHERE id=?", core.paymentMark(this.byId(id)!), id);
    return { ok: true };
  }
  /** Customer-supplied tracking results (a file the customer exported or typed from the official page). Matches by article; never creates shipments or guesses. */
  statusImport(updates: { article: string; status: string; asOf: string; booked: string }[], today: string, dryRun: boolean) {
    const out = { updated: 0, unchanged: 0, unmatched: [] as string[], blocked: [] as { article: string; reason: string }[], ambiguous: [] as string[] };
    for (const u of updates.slice(0, core.IMPORT_BATCH)) {
      const group = this.byKey(core.articleKey(u.article));
      if (!group.length) { out.unmatched.push(u.article); continue; }
      let target = u.booked ? group.find((g) => g.booked === u.booked) : undefined;
      if (!target) { if (group.length > 1) { out.ambiguous.push(u.article); continue; } target = group[0]; } // several dispatches: never guess which one
      if (target.status === u.status) { out.unchanged++; continue; }
      if (!core.canTransition(target.status, u.status, false)) { out.blocked.push({ article: u.article, reason: `already ${target.status}` }); continue; }
      if (!dryRun) { const r = this.setStatus(target.id, u.status, "customer_import", u.asOf || undefined, false, today); if (!r.ok) { out.blocked.push({ article: u.article, reason: r.error }); continue; } }
      out.updated++;
    }
    return out;
  }
  /** "history": a shipment with a payment history stays (it can be cancelled instead), so the history always has its shipment. */
  remove(id: string): boolean | "history" { const had = this.byId(id); if (!had) return false; if (this.hasHistory(id)) return "history"; this.sql.exec("DELETE FROM shipments WHERE id=?", id); return true; }

  // ---- payments (EPOST-007) ----
  /** Money was recorded (an amount correction alone does not count). */
  private hasHistory(id: string): boolean { return this.sql.exec("SELECT 1 FROM payment_events WHERE ship=? AND kind NOT IN ('amount','commission') LIMIT 1", id).toArray().length > 0; }
  private event(ship: string, e: { kind: string; key?: string | null; amount?: number; day?: string; ref?: string; note?: string; source?: string; undoes?: number }): void {
    this.sql.exec("INSERT INTO payment_events(ship,ekey,at,kind,amount,day,ref,note,source,undoes) VALUES(?,?,?,?,?,?,?,?,?,?)", ship, e.key ?? null, now(), e.kind, e.amount ?? 0, e.day ?? "", e.ref ?? "", e.note ?? "", e.source ?? "manual", e.undoes ?? null);
  }
  private known(ship: string, key: string): boolean { return this.sql.exec("SELECT 1 FROM payment_events WHERE ship=? AND ekey=?", ship, key).toArray().length > 0; }
  /** Before the first entry: a payment that was marked earlier becomes the first line of the history. */
  private opening(cur: Rec): void { if (cur.received === null && cur.payment === "received" && core.netOf(cur) > 0 && !this.known(cur.id, "earlier")) this.event(cur.id, { kind: "received", key: "earlier", amount: core.netOf(cur), note: "Marked as received earlier", source: "earlier" }); }
  /** Writes the position that follows from the history onto the shipment. */
  private settle(id: string, accepted = false): Rec {
    const received = Number(this.sql.exec("SELECT COALESCE(SUM(CASE kind WHEN 'received' THEN amount WHEN 'undo' THEN -amount ELSE 0 END),0) n FROM payment_events WHERE ship=?", id).one().n);
    const next = { ...this.byId(id)!, received: Math.round(received * 100) / 100, accepted };
    this.sql.exec("UPDATE shipments SET received=?, accepted=?, payment=?, updated=? WHERE id=?", next.received, accepted ? 1 : 0, core.paymentMark(next), now(), id);
    return this.byId(id)!;
  }
  private setAmount(id: string, amount: number | null): void {
    const cur = this.byId(id)!; if (cur.amount === amount) return;
    if (cur.amount === null && !this.hasHistory(id)) { this.sql.exec("UPDATE shipments SET amount=?, commission=?, payment=? WHERE id=?", amount, core.commissionFor(cur.article, amount), amount ? (cur.payment === "received" ? "received" : "pending") : "none", id); return; }
    this.opening(cur); this.event(id, { kind: "amount", note: `From ${cur.amount ?? 0} to ${amount ?? 0}` });
    // A record from before the net rule keeps expecting its gross amount until the customer reviews it.
    this.sql.exec("UPDATE shipments SET amount=?, commission=? WHERE id=?", amount, cur.commission == null ? null : core.commissionFor(cur.article, amount), id); this.settle(id);
  }
  /** The simple "payment received / pending" switch: records the missing amount, or reverses every receipt. */
  private markPaid(id: string, paid: boolean): void {
    const cur = this.byId(id)!, rest = Math.round((core.netOf(cur) - core.moneyOf(cur).received) * 100) / 100;
    if (paid) { if (rest > 0 && !cur.accepted) { this.opening(cur); this.event(id, { kind: "received", amount: rest }); this.settle(id); } return; }
    if (core.moneyOf(cur).received <= 0) return;
    this.opening(cur); for (const e of this.history(id)) if (e.kind === "received" && !e.undone) this.event(id, { kind: "undo", key: `undo:${e.id}`, amount: e.amount, undoes: e.id, note: "Marked as pending" });
    this.settle(id);
  }
  history(id: string): PaymentEvent[] {
    const rows = this.sql.exec("SELECT * FROM payment_events WHERE ship=? ORDER BY id", id).toArray(), undone = new Set(rows.map((r) => Number(r.undoes ?? 0)));
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), kind: String(r.kind), amount: Number(r.amount), day: String(r.day), ref: String(r.ref), note: String(r.note), source: String(r.source), undoes: r.undoes === null ? null : Number(r.undoes), undone: undone.has(Number(r.id)) }));
  }
  payment(id: string, today: string, bands: number[]) { const r = this.byId(id); return r ? { record: this.view(r, today, bands), events: this.history(id) } : null; }
  /** One entry by the customer. `key` comes from the open form, so a double click or a repeated request records it once. */
  pay(id: string, input: Record<string, unknown>, today: string): { ok: true; record: Rec } | Fail {
    const cur = this.byId(id); if (!cur) return { ok: false, error: "Not found.", code: "notfound" };
    const key = typeof input.key === "string" && /^[A-Za-z0-9-]{8,64}$/u.test(input.key) ? `form:${input.key}` : null, note = String(input.note ?? "").replace(/\s+/gu, " ").trim().slice(0, 300), m = core.moneyOf(cur);
    if (key && this.known(id, key)) return { ok: true, record: cur };
    if (input.type === "receive") {
      const p = core.normalizeReceipt({ ...input, note }, today); if (!p.ok) return { ok: false, error: p.errors.join(" ") };
      if (cur.amount === null) return { ok: false, error: "Enter the amount receivable of this shipment first." };
      if (input.confirm !== true && p.receipt.amount > Math.round((m.expected - m.received) * 100) / 100) return { ok: false, code: "over", error: `This is more than the open amount (Rs. ${Math.max(0, m.expected - m.received).toLocaleString("en-PK")}).` };
      this.opening(cur); this.event(id, { kind: "received", key, ...p.receipt }); return { ok: true, record: this.settle(id) };
    }
    // The explicit review of a record from before the net rule: nothing changes until the customer asks, and the step can be reversed.
    if (input.type === "net") {
      if (cur.commission != null) return { ok: true, record: cur };
      const fee = core.commissionFor(cur.article, cur.amount); if (fee === null) return { ok: false, error: "No commission applies to this shipment." };
      this.opening(cur); this.event(id, { kind: "commission", key, amount: fee, note: `Gross Rs. ${cur.amount}, commission Rs. ${fee}, net Rs. ${cur.amount! - fee}` });
      this.sql.exec("UPDATE shipments SET commission=? WHERE id=?", fee, id); return { ok: true, record: this.settle(id) };
    }
    if (input.type === "undo") {
      const e = this.history(id).find((x) => x.id === Number(input.event)); if (!e || (e.kind !== "received" && e.kind !== "accept" && e.kind !== "commission")) return { ok: false, error: "This entry cannot be reversed." };
      if (e.undone) return { ok: true, record: cur };
      this.event(id, { kind: "undo", key: `undo:${e.id}`, amount: e.kind === "received" ? e.amount : 0, undoes: e.id, note });
      if (e.kind === "commission") { this.sql.exec("UPDATE shipments SET commission=NULL WHERE id=?", id); return { ok: true, record: this.settle(id) }; }
      // Reversing an acceptance that a newer one has replaced does not touch the newer one.
      return { ok: true, record: this.settle(id, e.kind === "accept" && cur.accepted && this.history(id).some((x) => x.kind === "accept" && x.id > e.id && !x.undone)) };
    }
    if (input.type === "accept") {
      if (cur.accepted) return { ok: true, record: cur };
      if (m.state !== "part" && m.state !== "conflict") return { ok: false, error: "There is no difference to accept." };
      if (note.length < 3) return { ok: false, error: "Write a short reason for accepting this difference." };
      this.opening(cur); this.event(id, { kind: "accept", key, note }); return { ok: true, record: this.settle(id, true) };
    }
    return { ok: false, error: "Unknown payment entry." };
  }
  /** Receipts from a customer's file. Each belongs to exactly one dispatch; whatever is not clear is listed and not recorded. */
  payImport(rows: Record<string, unknown>[], today: string, dryRun: boolean) {
    const out = { recorded: 0, amount: 0, repeated: [] as string[], reversed: [] as string[], conflicts: 0, already: [] as string[], noAmount: [] as string[], over: [] as string[], unmatched: [] as string[], ambiguous: [] as string[], invalid: 0 }, seen = new Set<string>(), live = new Map<string, Rec>(), matched = new Set<number>();
    for (const raw of rows.slice(0, core.IMPORT_BATCH)) {
      const article = String(raw?.article ?? "").trim().slice(0, 40), p = core.normalizeReceipt(raw, today); if (!article || !p.ok || (String(raw.booked ?? "").trim() && !core.parseDate(raw.booked))) { out.invalid++; continue; }
      const group = this.byKey(core.articleKey(article)), booked = core.parseDate(raw.booked), hits = booked ? group.filter((g) => g.booked === booked) : group;
      if (!hits.length) { out.unmatched.push(article); continue; }
      if (hits.length > 1) { out.ambiguous.push(article); continue; }
      const id = hits[0].id, key = core.receiptKey(p.receipt); if (seen.has(id + key)) { out.repeated.push(article); continue; }
      const past = this.history(id), same = past.find((e) => e.source === "customer_import" && core.receiptKey(e) === key); if (same) { (same.undone ? out.reversed : out.repeated).push(article); continue; }
      // The customer may have typed this receipt already: same date and amount, and no different reference.
      const typed = past.find((e) => e.kind === "received" && e.source === "manual" && !e.undone && !matched.has(e.id) && e.amount === p.receipt.amount && (e.day || core.todayPK(e.at * 1000)) === (p.receipt.day || e.day) && (!e.ref || !p.receipt.ref || core.receiptKey(e) === core.receiptKey({ ...p.receipt, day: e.day })));
      if (typed) { matched.add(typed.id); out.repeated.push(article); continue; }
      let cur = live.get(id) ?? hits[0]; const m = core.moneyOf(cur), rest = Math.round((m.expected - m.received) * 100) / 100;
      if (cur.amount === null) { out.noAmount.push(article); continue; }
      if (m.expected > 0 && rest <= 0) { out.already.push(article); continue; }
      if (p.receipt.amount > rest) { out.over.push(article); continue; }
      const status = String(raw.status ?? ""); if (dryRun && core.STATUSES.includes(status) && core.canTransition(cur.status, status)) cur = { ...cur, status }; // the same file also changes the status
      seen.add(id + key); let next: Rec = { ...cur, received: Math.round((m.received + p.receipt.amount) * 100) / 100, accepted: false };
      if (!dryRun) { this.opening(cur); this.event(id, { kind: "received", key, ...p.receipt, source: "customer_import" }); next = this.settle(id); }
      live.set(id, next); out.recorded++; out.amount = Math.round((out.amount + p.receipt.amount) * 100) / 100; if (core.moneyOf(next).state === "conflict") out.conflicts++;
    }
    return out;
  }
  /** The whole payment history, oldest first (CSV export and the customer's own data export). */
  paymentRows(): unknown[][] {
    return this.sql.exec("SELECT e.*, s.article, s.dno, s.booked FROM payment_events e JOIN shipments s ON s.id=e.ship ORDER BY e.id").toArray().map((r) => [new Date(Number(r.at) * 1000).toISOString(), String(r.article), Number(r.dno), String(r.booked), core.EVENT_LABEL[String(r.kind)] ?? String(r.kind),
      r.kind === "received" ? Number(r.amount) : r.kind === "undo" && Number(r.amount) ? -Number(r.amount) : "", String(r.day), String(r.ref), String(r.note), r.source === "customer_import" ? "Your payments file" : r.source === "earlier" ? "Marked earlier" : "Recorded by you"]);
  }

  /** Compact state of the confirmed dispatches of one batch: [article key, dispatch date, status]. */
  batchState(batch: string): [string, string, string][] { return this.sql.exec("SELECT akey, booked, status FROM shipments WHERE batch=? ORDER BY booked", batch).toArray().map((r) => [String(r.akey), String(r.booked), String(r.status)]); }

  // ---- complaints ----
  /** Shipment ids inside complaints that are still open (draft, approved or submitted). */
  private activeIds(exceptId = ""): Set<string> { return core.activeComplaintIds(this.sql.exec("SELECT json FROM complaints WHERE status<>'closed'").toArray().map((r) => JSON.parse(String(r.json))), exceptId); }
  /** Shipments a complaint can be prepared for, oldest dispatch first, plus how many are left out and why. */
  eligible(query: Record<string, unknown>, today: string, bands: number[]) {
    const active = this.activeIds(), open: Rec[] = [], excluded: Record<string, number> = {};
    for (const r of core.filterRecords(this.all(), query, today, bands) as Rec[]) { const why = core.complaintBlock(r, active, today); if (why) excluded[why] = (excluded[why] ?? 0) + 1; else open.push(r); }
    const rows = core.sortRecords(open, "booked", "asc"), size = Math.min(200, Math.max(1, Number(query.size) || 25)), page = Math.max(1, Number(query.page) || 1);
    return { total: rows.length, page, size, excluded, rows: rows.slice((page - 1) * size, page * size).map((r) => this.view(r, today, bands)) };
  }
  private blocked(ships: Rec[], today: string, exceptId = ""): Fail | null {
    const active = this.activeIds(exceptId), bad = ships.map((s) => [s.article, core.complaintBlock(s, active, today)]).filter(([, why]) => why);
    if (!bad.length) return null;
    return { ok: false, code: "ineligible", error: `Only dispatched articles that are still awaiting delivery can go into a complaint, one active complaint at a time. Remove: ${bad.slice(0, 5).map(([a, why]) => `${a} (${core.COMPLAINT_BLOCK[why].toLowerCase()})`).join(", ")}${bad.length > 5 ? ` and ${bad.length - 5} more` : ""}.` };
  }
  private cget(id: string): Record<string, any> | null { const r = this.sql.exec("SELECT json FROM complaints WHERE id=?", id).toArray()[0]; return r ? JSON.parse(String(r.json)) : null; }
  private cput(c: Record<string, any>) { this.sql.exec("INSERT OR REPLACE INTO complaints(id,status,json,created,updated) VALUES(?,?,?,?,?)", c.id, c.status, JSON.stringify(c), c.createdAt, c.updatedAt); }
  complaints(): Record<string, any>[] { return this.sql.exec("SELECT json FROM complaints ORDER BY created DESC LIMIT 500").toArray().map((r) => JSON.parse(String(r.json))); }
  complaintCounts() { const o = { draft: 0, approved: 0, submitted: 0, closed: 0 } as Record<string, number>; for (const r of this.sql.exec("SELECT status, COUNT(*) n FROM complaints GROUP BY status").toArray()) o[String(r.status)] = Number(r.n); return o; }
  complaintCreate(input: { kind: string; shipmentIds: string[]; reason: string }, today: string, gate?: Gate): { ok: true; complaint: Record<string, any> } | Fail {
    if (Number(this.sql.exec("SELECT COUNT(*) n FROM complaints").one().n) >= MAX_COMPLAINTS) return { ok: false, error: "Too many complaints are stored. Close or delete some first." };
    const ids = [...new Set(input.shipmentIds)].slice(0, 51);
    if (!ids.length) return { ok: false, error: "Select at least one shipment." };
    if (ids.length > 50) return { ok: false, error: "Select at most 50 shipments for one complaint." };
    const ships = ids.map((id) => this.byId(id));
    if (ships.some((s) => !s)) return { ok: false, error: "A selected shipment was not found." };
    const block = this.blocked(ships as Rec[], today); if (block) return block;
    if (gate && !gate([...ids].sort().join("|"))) return { ok: false, error: COMPLAINT_LIMIT, code: "limit" };
    const articles = (ships as Rec[]).map((s) => ({ id: s.id, article: s.article, booked: s.booked, dispatchNo: s.dispatchNo, destination: s.destination, service: s.service }));
    const kind = input.kind in core.COMPLAINT_KINDS ? input.kind : "delay", t = now();
    const c = { id: newId(), kind, status: "draft", articles, reason: input.reason.slice(0, 1500), draft: core.buildComplaintDraft({ kind, shipments: articles, reason: input.reason, today }), createdAt: t, updatedAt: t, approvedAt: null, reference: "", submittedAt: "", channel: "", followUp: "", history: [{ at: t, event: "Draft prepared", note: "" }] };
    this.cput(c); return { ok: true, complaint: c };
  }
  complaintEdit(id: string, patch: Record<string, unknown>, today: string): { ok: true; complaint: Record<string, any> } | Fail {
    const c = this.cget(id); if (!c) return { ok: false, error: "Not found.", code: "notfound" };
    if (c.status === "draft") {
      if (typeof patch.kind === "string" && patch.kind in core.COMPLAINT_KINDS) c.kind = patch.kind;
      if (typeof patch.reason === "string") c.reason = patch.reason.slice(0, 1500);
      if (typeof patch.draft === "string") c.draft = patch.draft.slice(0, 4000);
      else if (typeof patch.reason === "string" || typeof patch.kind === "string") c.draft = core.buildComplaintDraft({ kind: c.kind, shipments: c.articles, reason: c.reason, today });
    } else if (patch.draft !== undefined || patch.reason !== undefined || patch.kind !== undefined) return { ok: false, error: "An approved complaint cannot be edited." };
    if (typeof patch.followUp === "string") { const d = patch.followUp === "" ? "" : core.parseDate(patch.followUp); if (patch.followUp && !d) return { ok: false, error: "The follow-up date is not valid." }; c.followUp = d; c.history.push({ at: now(), event: "Follow-up date set", note: d }); }
    c.updatedAt = now(); this.cput(c); return { ok: true, complaint: c };
  }
  complaintApprove(id: string, today: string): { ok: true; complaint: Record<string, any> } | Fail {
    const c = this.cget(id); if (!c) return { ok: false, error: "Not found.", code: "notfound" };
    const m = core.complaintMove(c, "approved"); if (!m.ok) return { ok: false, error: m.error ?? "Not allowed." };
    // The records may have changed since the draft was prepared (delivered, returned, cancelled or removed): check again before approval.
    const ships = (c.articles as { id: string }[]).map((a) => this.byId(a.id));
    if (ships.some((s) => !s)) return { ok: false, code: "ineligible", error: "An article in this draft is no longer in your shipments. Delete the draft and prepare a new one." };
    const block = this.blocked(ships as Rec[], today, id); if (block) return block;
    c.status = "approved"; c.approvedAt = now(); c.updatedAt = now(); c.history.push({ at: now(), event: "Draft approved by the customer", note: "" }); this.cput(c); return { ok: true, complaint: c };
  }
  complaintRecord(id: string, input: Record<string, unknown>): { ok: true; complaint: Record<string, any> } | Fail {
    const c = this.cget(id); if (!c) return { ok: false, error: "Not found.", code: "notfound" };
    const m = core.complaintMove(c, "submitted", input); if (!m.ok) return { ok: false, error: m.error ?? "Not allowed." };
    const follow = typeof input.followUp === "string" && core.parseDate(input.followUp) ? core.parseDate(input.followUp) : new Date(Date.parse(`${m.submittedAt}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
    Object.assign(c, { status: "submitted", reference: m.reference, submittedAt: m.submittedAt, channel: m.channel, followUp: follow, updatedAt: now() });
    c.history.push({ at: now(), event: "Submission recorded (reference typed by the customer)", note: `${m.reference} via ${m.channel}` }); this.cput(c); return { ok: true, complaint: c };
  }
  complaintClose(id: string, note: string): { ok: true; complaint: Record<string, any> } | Fail {
    const c = this.cget(id); if (!c) return { ok: false, error: "Not found.", code: "notfound" };
    if (c.status === "closed") return { ok: false, error: "Already closed." };
    c.status = "closed"; c.updatedAt = now(); c.history.push({ at: now(), event: "Closed", note: note.slice(0, 300) }); this.cput(c); return { ok: true, complaint: c };
  }
  complaintDelete(id: string): boolean { const c = this.cget(id); if (!c || c.status !== "draft") return false; this.sql.exec("DELETE FROM complaints WHERE id=?", id); return true; }
}
