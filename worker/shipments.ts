/// <reference types="@cloudflare/workers-types" />
// Per-customer shipment and complaint storage (runs inside that customer's Account Durable Object only). Uses the shared core in site/ship-core.js,
// so the browser preview, the tests and the server apply exactly the same rules. Nothing here contacts any postal system.
import * as core from "../site/ship-core.js";
import type { ShipRecord } from "../site/ship-core.js";

const now = () => Math.floor(Date.now() / 1000);
export const MAX_COMPLAINTS = 2000;
export type Rec = ShipRecord & { id: string; dispatchNo: number; createdAt: number; updatedAt: number };
type Row = Record<string, SqlStorageValue>;
const toRec = (r: Row): Rec => ({ id: String(r.id), article: String(r.article), dispatchNo: Number(r.dno), booked: String(r.booked), recipient: String(r.recipient), destination: String(r.destination), service: String(r.service), amount: r.amount === null ? null : Number(r.amount), payment: String(r.payment), notes: String(r.notes), status: String(r.status), statusSource: String(r.ssource), statusAt: r.sat === null ? null : String(r.sat), batch: String(r.batch ?? ""), createdAt: Number(r.created), updatedAt: Number(r.updated) });
const newId = () => crypto.randomUUID();
export type Fail = { ok: false; error: string; code?: string; duplicate?: Rec; reforward?: Rec[] };

export class ShipStore {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS shipments(id TEXT PRIMARY KEY, article TEXT NOT NULL, akey TEXT NOT NULL, dno INTEGER NOT NULL DEFAULT 1, booked TEXT NOT NULL, recipient TEXT NOT NULL DEFAULT '', destination TEXT NOT NULL DEFAULT '',
        service TEXT NOT NULL DEFAULT '', amount REAL, payment TEXT NOT NULL DEFAULT 'none', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unverified', ssource TEXT NOT NULL DEFAULT 'manual', sat TEXT,
        origin TEXT NOT NULL DEFAULT 'api', created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(akey,dno));
      CREATE INDEX IF NOT EXISTS shipments_akey ON shipments(akey);
      CREATE TABLE IF NOT EXISTS complaints(id TEXT PRIMARY KEY, status TEXT NOT NULL, json TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS shipment_meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
    // EPOST-006C: which import batch a confirmed dispatch came from ('' = recorded on its own). Added in place; existing rows are untouched.
    if (!sql.exec("SELECT name FROM pragma_table_info('shipments') WHERE name='batch'").toArray().length) sql.exec("ALTER TABLE shipments ADD COLUMN batch TEXT NOT NULL DEFAULT ''");
    sql.exec("CREATE INDEX IF NOT EXISTS shipments_batch ON shipments(batch) WHERE batch<>''");
  }
  all(): Rec[] { return this.sql.exec("SELECT * FROM shipments").toArray().map(toRec); }
  count(): number { return Number(this.sql.exec("SELECT COUNT(*) n FROM shipments").one().n); }
  byId(id: string): Rec | null { const r = this.sql.exec("SELECT * FROM shipments WHERE id=?", id).toArray()[0]; return r ? toRec(r) : null; }
  private byKey(key: string): Rec[] { return this.sql.exec("SELECT * FROM shipments WHERE akey=? ORDER BY dno", key).toArray().map(toRec); }
  private insert(rec: ShipRecord, origin: string, id = newId()): Rec {
    const t = now(), status = rec.status, src = status === "unverified" ? "manual" : core.statusSource(rec.statusSource), at = status === "unverified" ? null : (rec.statusAt ?? null);
    this.sql.exec("INSERT INTO shipments(id,article,akey,dno,booked,recipient,destination,service,amount,payment,notes,status,ssource,sat,origin,batch,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      id, rec.article, core.articleKey(rec.article), rec.dispatchNo ?? 1, rec.booked, rec.recipient, rec.destination, rec.service, rec.amount, rec.payment, rec.notes, status, src, at, origin, rec.batch ?? "", t, t);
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
    if (existing) { this.sql.exec("UPDATE shipments SET article=?, akey=?, booked=?, amount=?, status=?, payment=?, updated=? WHERE id=?", raw.article, core.articleKey(raw.article), raw.booked, amount, status, payment, now(), raw.id); return; }
    const key = core.articleKey(raw.article), dno = Number(this.sql.exec("SELECT COALESCE(MAX(dno),0)+1 n FROM shipments WHERE akey=?", key).one().n);
    this.insert({ article: raw.article, booked: raw.booked, recipient: "", destination: "", service: core.suggestService(raw.article), amount: Number.isFinite(amount) ? amount : null, payment, notes: "", status, statusSource: "manual", statusAt: null, dispatchNo: dno }, "legacy", raw.id);
  }
  /** Compatibility for the earlier `data/shipments` document: the list replaces the records that came from it; richer records are untouched. */
  legacyReplace(list: Record<string, string>[]): void {
    const keep = new Set(list.map((r) => r.id));
    for (const r of this.sql.exec("SELECT id FROM shipments WHERE origin='legacy'").toArray()) if (!keep.has(String(r.id))) this.sql.exec("DELETE FROM shipments WHERE id=?", r.id);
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
  view(r: ShipRecord, today: string, bands: number[]) { const a = core.aging(r, today, bands); return { ...r, age: a.age, band: a.band, bandName: a.name, alert: a.alert, officialUrl: core.officialTrackUrl(r.article) }; }
  exportRows(query: Record<string, unknown>, today: string, bands: number[]) { return core.shipmentRows(core.sortRecords(core.filterRecords(this.all(), query, today, bands), "booked", "desc"), today, bands); }

  add(raw: unknown, today: string, allowReforward: boolean): { ok: true; record: Rec } | Fail {
    if (this.count() >= core.MAX_SHIPMENTS) return { ok: false, error: `The limit of ${core.MAX_SHIPMENTS} shipments is reached.` };
    const parsed = core.normalizeInput(raw, { today });
    if (!parsed.ok) return { ok: false, error: parsed.errors.join(" ") };
    const group = this.byKey(core.articleKey(parsed.record.article));
    const same = group.find((g) => g.booked === parsed.record.booked);
    if (same) return { ok: false, error: "This article is already recorded with the same dispatch date.", code: "duplicate", duplicate: same };
    if (group.length && !allowReforward) return { ok: false, error: "This article is already recorded with another dispatch date. Confirm to add it as a re-forwarded dispatch.", code: "reforward", reforward: group };
    const status = parsed.record.status, stamped = { ...parsed.record, statusSource: "manual", statusAt: status === "unverified" ? null : new Date().toISOString(), dispatchNo: group.reduce((n, g) => Math.max(n, g.dispatchNo), 0) + 1 };
    return { ok: true, record: this.insert(stamped, "api") };
  }
  /** Bulk import of rows the browser already parsed. Every row is validated again here; `dryRun` reports without writing. */
  import(rows: unknown[], today: string, opts: { onDuplicate: string; onReforward: string; dryRun: boolean; batch?: string }) {
    const valid: ShipRecord[] = [], errors: { index: number; message: string }[] = [];
    rows.forEach((raw, index) => { const p = core.normalizeInput(raw, { today }); if (p.ok) valid.push(p.record); else errors.push({ index, message: p.errors.join(" ") }); });
    const keys = new Set(valid.map((v) => core.articleKey(v.article)));
    const existing: Rec[] = []; for (const k of keys) existing.push(...this.byKey(k));
    const plan = core.planImport(existing, valid, { onDuplicate: opts.onDuplicate === "update" ? "update" : "skip", onReforward: opts.onReforward === "add" ? "add" : "skip" });
    const room = core.MAX_SHIPMENTS - this.count();
    const result = { added: 0, updated: 0, duplicates: plan.duplicates.length, reforwards: plan.reforwards.length, skipped: plan.skipped, invalid: errors.length, errors: errors.slice(0, 50), duplicateExamples: plan.duplicates.slice(0, 20), reforwardExamples: plan.reforwards.slice(0, 20), reforwardArticles: plan.reforwards.map((r) => r.article), limitReached: false };
    const toAdd = plan.add.slice(0, Math.max(0, room)); result.limitReached = toAdd.length < plan.add.length;
    if (opts.dryRun) { result.added = toAdd.length; result.updated = plan.update.length; return result; }
    const stamp = new Date().toISOString();
    // Articles already recorded with the same date are linked to the batch, never copied, so confirming a batch twice creates nothing new.
    if (opts.batch) for (const d of plan.duplicates) if (d.existingId) this.sql.exec("UPDATE shipments SET batch=? WHERE id=? AND batch=''", opts.batch, d.existingId);
    for (const rec of toAdd) { this.insert({ ...rec, batch: opts.batch ?? "", statusSource: "customer_import", statusAt: rec.status === "unverified" ? null : stamp }, "api"); result.added++; }
    for (const u of plan.update) { this.sql.exec("UPDATE shipments SET recipient=?, destination=?, service=?, amount=?, payment=?, notes=?, updated=? WHERE id=?", u.record.recipient, u.record.destination, u.record.service, u.record.amount, u.record.payment, u.record.notes, now(), u.id); result.updated++; }
    return result;
  }
  update(id: string, patch: Record<string, unknown>, today: string): { ok: true; record: Rec } | Fail {
    const cur = this.byId(id); if (!cur) return { ok: false, error: "Not found.", code: "notfound" };
    const merged: Record<string, unknown> = { ...cur };
    for (const k of ["recipient", "destination", "service", "amount", "payment", "notes", "booked"] as const) if (k in patch) merged[k] = patch[k];
    if (patch.article !== undefined && String(patch.article) !== cur.article) return { ok: false, error: "The article number cannot be changed. Remove the record and add the correct one." };
    const parsed = core.normalizeInput({ ...merged, status: cur.status }, { today });
    if (!parsed.ok) return { ok: false, error: parsed.errors.join(" ") };
    const r = parsed.record;
    if (r.booked !== cur.booked && this.byKey(core.articleKey(cur.article)).some((g) => g.booked === r.booked && g.id !== id)) return { ok: false, error: "Another dispatch of this article already has that date.", code: "duplicate" };
    this.sql.exec("UPDATE shipments SET recipient=?, destination=?, service=?, amount=?, payment=?, notes=?, booked=?, updated=? WHERE id=?", r.recipient, r.destination, r.service, r.amount, r.payment, r.notes, r.booked, now(), id);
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
    this.sql.exec("UPDATE shipments SET status=?, ssource=?, sat=?, updated=? WHERE id=?", status, status === "unverified" ? "manual" : core.statusSource(source), at, now(), id);
    return { ok: true };
  }
  /** Customer-supplied tracking results (a file the customer exported or typed from the official page). Matches by article; never creates shipments or guesses. */
  statusImport(updates: { article: string; status: string; asOf: string; booked: string }[], today: string, dryRun: boolean) {
    const out = { updated: 0, unchanged: 0, unmatched: [] as string[], blocked: [] as { article: string; reason: string }[], ambiguous: [] as string[] };
    for (const u of updates.slice(0, core.IMPORT_BATCH)) {
      const group = this.byKey(core.articleKey(u.article));
      if (!group.length) { out.unmatched.push(u.article); continue; }
      let target = u.booked ? group.find((g) => g.booked === u.booked) : undefined;
      if (!target) { if (group.length > 1 && !u.booked) { out.ambiguous.push(u.article); continue; } target = group[0]; }
      if (target.status === u.status) { out.unchanged++; continue; }
      if (!core.canTransition(target.status, u.status, false)) { out.blocked.push({ article: u.article, reason: `already ${target.status}` }); continue; }
      if (!dryRun) { const r = this.setStatus(target.id, u.status, "customer_import", u.asOf || undefined, false, today); if (!r.ok) { out.blocked.push({ article: u.article, reason: r.error }); continue; } }
      out.updated++;
    }
    return out;
  }
  remove(id: string): boolean { const had = this.byId(id); if (!had) return false; this.sql.exec("DELETE FROM shipments WHERE id=?", id); return true; }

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
  complaintCreate(input: { kind: string; shipmentIds: string[]; reason: string }, today: string): { ok: true; complaint: Record<string, any> } | Fail {
    if (Number(this.sql.exec("SELECT COUNT(*) n FROM complaints").one().n) >= MAX_COMPLAINTS) return { ok: false, error: "Too many complaints are stored. Close or delete some first." };
    const ids = [...new Set(input.shipmentIds)].slice(0, 51);
    if (!ids.length) return { ok: false, error: "Select at least one shipment." };
    if (ids.length > 50) return { ok: false, error: "Select at most 50 shipments for one complaint." };
    const ships = ids.map((id) => this.byId(id));
    if (ships.some((s) => !s)) return { ok: false, error: "A selected shipment was not found." };
    const block = this.blocked(ships as Rec[], today); if (block) return block;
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
