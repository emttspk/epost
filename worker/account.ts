/// <reference types="@cloudflare/workers-types" />
// Account Durable Object: one instance PER CUSTOMER (addressed only by the user id taken from the verified session, never from the request).
// That makes cross-account access structurally impossible: a request can only ever reach its own session's object.
import { DurableObject } from "cloudflare:workers";
import * as core from "../site/ship-core.js";
import { BatchStore } from "./batches";
import { ShipStore } from "./shipments";
import { FileStore, UsageStore, type Claim } from "./usage";
import { periodOf } from "../site/plans.js";
import { BLOB_NAMES, MAX_BLOB_BYTES, type BlobName } from "./validate";

const now = () => Math.floor(Date.now() / 1000);
/** A 16-digit key of a record (two 32-bit FNV-1a passes): stable, and synchronous so that counting happens in one step. */
export function fingerprint(text: string): string {
  const pass = (seed: number) => { let h = seed >>> 0; for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, "0"); };
  return pass(0x811c9dc5) + pass(0x01000193);
}
export const ACTIVITY_TYPES = ["labels_printed", "labels_pdf", "profile_saved", "mapping_saved", "shipment_added", "shipment_removed", "business_saved", "login", "shipments_imported", "shipments_exported", "complaint_prepared", "complaint_recorded", "money_orders_printed", "summary_emailed", "money_orders_pdf", "payments_recorded"] as const;

export type Tracking = ReturnType<typeof core.summarize> & { bandNames: string[]; bands4: number[]; complaints: Record<string, number>; followUpsDue: number };
export type Dashboard = {
  tracking: Tracking;
  shipments: { total: number; inTransit: number; delivered: number; returned: number; notChecked: number; aging: number; agingDays: number };
  payments: { pendingCount: number; pendingAmount: number };
  labels: { printedTotal: number; printedLast30Days: number; batches: number };
  senderProfiles: number; savedMappings: number;
  recent: { at: number; type: string; count: number }[];
  hasData: { shipments: boolean; labels: boolean; activity: boolean };
};

export class Account extends DurableObject {
  private sql: SqlStorage;
  private store: ShipStore;
  private batches: BatchStore;
  private meter: UsageStore;
  private files: FileStore;
  private ready = false;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    this.store = new ShipStore(this.sql);
    this.batches = new BatchStore(this.sql);
    this.meter = new UsageStore(this.sql);
    this.files = new FileStore(this.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS blobs(name TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, type TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0);`);
    });
  }
  /** First use: carry the earlier `shipments` document into the shipment table (once), then serve it from the table. */
  private ensure(): void {
    if (this.ready) return;
    const row = this.sql.exec("SELECT json FROM blobs WHERE name='shipments'").toArray()[0];
    this.store.migrateLegacy(row ? JSON.parse(String(row.json)) : null);
    if (row) this.sql.exec("DELETE FROM blobs WHERE name='shipments'");
    this.ready = true;
  }
  async getBlob(name: BlobName): Promise<unknown | null> {
    if (!BLOB_NAMES.includes(name)) return null;
    if (name === "shipments") { this.ensure(); const v = this.store.legacyView(); return v.length ? v : null; }
    const row = this.sql.exec("SELECT json FROM blobs WHERE name=?", name).toArray()[0];
    return row ? JSON.parse(String(row.json)) : null;
  }
  /** `value` was already validated by the Worker. The size is checked again here as the last line of defence. */
  async putBlob(name: BlobName, value: unknown): Promise<boolean> {
    if (!BLOB_NAMES.includes(name)) return false;
    if (name === "shipments") { this.ensure(); this.store.legacyReplace(value as Record<string, string>[]); return true; }
    const text = JSON.stringify(value);
    if (text.length > MAX_BLOB_BYTES) return false;
    this.sql.exec("INSERT OR REPLACE INTO blobs(name,json,updated_at) VALUES(?,?,?)", name, text, now());
    return true;
  }
  async addActivity(type: string, count = 0): Promise<void> {
    if (!(ACTIVITY_TYPES as readonly string[]).includes(type)) return;
    this.sql.exec("INSERT INTO activity(at,type,count) VALUES(?,?,?)", now(), type, Math.max(0, Math.min(100000, Math.floor(count))));
    this.sql.exec("DELETE FROM activity WHERE id < (SELECT MAX(id) FROM activity) - 500");
  }
  async bands(): Promise<number[]> { const st = (await this.getBlob("settings")) as { bands?: number[] } | null; return st?.bands && core.validBands(st.bands) ? st.bands : core.DEFAULT_BANDS; }
  async dashboard(agingDays = 15, tracking = true): Promise<Dashboard> {
    this.ensure();
    // A plan without tracking is shown no shipment figures, so no shipment or complaint is read for it (EPOST-LAUNCH-001A).
    const bands = await this.bands(), today = core.todayPK(), shipments = tracking ? this.store.all() : [];
    const profiles = ((await this.getBlob("profiles")) ?? { profiles: [] }) as { profiles: unknown[] };
    const templates = ((await this.getBlob("templates")) ?? []) as unknown[];
    let inTransit = 0, delivered = 0, returned = 0, notChecked = 0, aging = 0, pendingCount = 0, pendingAmount = 0;
    for (const s of shipments) {
      if (s.status === "transit") inTransit++; else if (s.status === "delivered") delivered++; else if (s.status === "returned") returned++; else notChecked++;
      if (core.isOpen(s.status) && core.ageOf(s, today) >= agingDays) aging++;
      const { open } = core.moneyOf(s); if (open) { pendingCount++; pendingAmount += open; }
    }
    // The activity list is at most 500 rows: read once, then counted here (it was read four times).
    const log = this.sql.exec("SELECT at,type,count FROM activity ORDER BY id DESC").toArray().map((r) => ({ at: Number(r.at), type: String(r.type), count: Number(r.count) }));
    const prints = log.filter((r) => r.type === "labels_printed" || r.type === "labels_pdf"), since = now() - 30 * 86400;
    const total = (list: typeof prints) => list.reduce((n, r) => n + r.count, 0);
    const recent = log.filter((r) => r.type !== "login").slice(0, 10);
    const complaints = tracking ? this.store.complaints() : [];
    return {
      tracking: { ...core.summarize(shipments, today, bands), bandNames: core.BAND_NAMES, bands4: bands, complaints: tracking ? this.store.complaintCounts() : { draft: 0, approved: 0, submitted: 0, closed: 0 }, followUpsDue: core.complaintsDue(complaints as never, today).length },
      shipments: { total: shipments.length, inTransit, delivered, returned, notChecked, aging, agingDays },
      payments: { pendingCount, pendingAmount },
      labels: { printedTotal: total(prints), printedLast30Days: total(prints.filter((r) => r.at > since)), batches: prints.length },
      senderProfiles: profiles.profiles?.length ?? 0, savedMappings: templates.length, recent,
      hasData: { shipments: shipments.length > 0, labels: prints.length > 0, activity: recent.length > 0 },
    };
  }
  // ---- usage accounting (EPOST-MO-005) ----
  /** Charges one record the first time it is created; the same record added again is free. */
  private gate(kind: string, limit: number | null): (key: string) => boolean { return (key) => this.meter.claim(periodOf(), kind, [fingerprint(key)], limit).ok; }
  async claim(kind: "labels" | "money", keys: string[], limit: number | null): Promise<Claim> { return this.meter.claim(periodOf(), kind, keys, limit); }
  async usageNow(): Promise<Record<"labels" | "money" | "tracked" | "complaints", number>> { const p = periodOf(); return { labels: this.meter.used(p, "labels"), money: this.meter.used(p, "money"), tracked: this.meter.used(p, "tracked"), complaints: this.meter.used(p, "complaints") }; }
  async usageHistory() { return this.meter.history(); }
  async fileFind(name: string, hash: string) { const found = this.files.find(name, hash); return found ? { ...found, saved: this.batches.get(found.batch) !== null, dispatched: this.store.batchState(found.batch).length > 0 } : null; }
  async fileAdd(name: string, hash: string, batch: string): Promise<void> { this.files.add(name, hash, batch); }
  async fileRemove(batch: string): Promise<void> { this.files.removeBatch(batch); }
  // ---- shipments (all validation lives in ShipStore / the shared core) ----
  async shipList(query: Record<string, unknown>) { this.ensure(); return { ...this.store.list(query, core.todayPK(), await this.bands()), bands: await this.bands() }; }
  async shipExport(query: Record<string, unknown>) { this.ensure(); await this.addActivity("shipments_exported", 1); return this.store.exportRows(query, core.todayPK(), await this.bands()); }
  async shipAdd(raw: unknown, allowReforward: boolean, limit: number | null = null) { this.ensure(); const r = this.store.add(raw, core.todayPK(), allowReforward, this.gate("tracked", limit)); if (r.ok) await this.addActivity("shipment_added", 1); return r; }
  async shipImport(rows: unknown[], opts: { onDuplicate: string; onReforward: string; dryRun: boolean; batch?: string }, limit: number | null = null) {
    this.ensure();
    const meter = this.meter.batch(periodOf(), "tracked", limit);
    let r: ReturnType<ShipStore["import"]>;
    // No await between the first count and commit(): another request cannot spend the same allowance.
    try { r = this.store.import(rows, core.todayPK(), { ...opts, room: limit === null ? undefined : Math.max(0, limit - this.meter.used(periodOf(), "tracked")), gate: (key) => meter.take(fingerprint(key)) }); }
    finally { meter.commit(); }
    if (!opts.dryRun && r.added) await this.addActivity("shipments_imported", r.added);
    return r;
  }
  async shipUpdate(id: string, patch: Record<string, unknown>) { this.ensure(); return this.store.update(id, patch, core.todayPK()); }
  async shipRemove(id: string) { this.ensure(); const ok = this.store.remove(id); if (ok === true) await this.addActivity("shipment_removed", 1); return ok; }
  async shipStatusImport(updates: { article: string; status: string; asOf: string; booked: string }[], dryRun: boolean) { this.ensure(); return this.store.statusImport(updates, core.todayPK(), dryRun); }
  // ---- payments (records only, no money is moved) ----
  async payGet(id: string) { this.ensure(); return this.store.payment(id, core.todayPK(), await this.bands()); }
  async pay(id: string, input: Record<string, unknown>) { this.ensure(); return this.store.pay(id, input, core.todayPK()); }
  async payImport(rows: Record<string, unknown>[], dryRun: boolean) { this.ensure(); const r = this.store.payImport(rows, core.todayPK(), dryRun); if (!dryRun && r.recorded) await this.addActivity("payments_recorded", r.recorded); return r; }
  async payExport() { this.ensure(); return this.store.paymentRows(); }
  async batchState(batch: string) { this.ensure(); return this.store.batchState(batch); }
  // ---- saved import batches (only with the customer's consent; draft records, no dispatch is implied) ----
  async batchList() { return this.batches.list(); }
  async batchPut(id: string, input: Record<string, unknown>) { return this.batches.put(id, input); }
  async batchPutChunk(id: string, seq: number, rows: unknown) { return this.batches.putChunk(id, seq, rows); }
  async batchRead(id: string, from: number, count?: number) { return this.batches.read(id, from, count); }
  async batchRemove(id: string) { return this.batches.remove(id); }
  // ---- complaints ----
  async complaintEligible(query: Record<string, unknown>) { this.ensure(); return this.store.eligible(query, core.todayPK(), await this.bands()); }
  async complaintList() { this.ensure(); const list = this.store.complaints(); return { complaints: list, due: core.complaintsDue(list as never, core.todayPK()).length }; }
  async complaintCreate(input: { kind: string; shipmentIds: string[]; reason: string }, limit: number | null = null) { this.ensure(); const r = this.store.complaintCreate(input, core.todayPK(), this.gate("complaints", limit)); if (r.ok) await this.addActivity("complaint_prepared", 1); return r; }
  async complaintEdit(id: string, patch: Record<string, unknown>) { this.ensure(); return this.store.complaintEdit(id, patch, core.todayPK()); }
  async complaintApprove(id: string) { this.ensure(); return this.store.complaintApprove(id, core.todayPK()); }
  async complaintRecord(id: string, input: Record<string, unknown>) { this.ensure(); const r = this.store.complaintRecord(id, input); if (r.ok) await this.addActivity("complaint_recorded", 1); return r; }
  async complaintClose(id: string, note: string) { this.ensure(); return this.store.complaintClose(id, note); }
  async complaintDelete(id: string) { this.ensure(); return this.store.complaintDelete(id); }
  /** Minimum-necessary usage counts for the administrator console and for future per-customer usage measurement. No shipment or complaint content. */
  async usage() {
    this.ensure();
    const n = (types: string[]) => Number(this.sql.exec(`SELECT COALESCE(SUM(count),0) n FROM activity WHERE type IN (${types.map(() => "?").join(",")})`, ...types).one().n);
    const last = this.sql.exec("SELECT MAX(at) at FROM activity").toArray()[0]?.at;
    return { shipments: this.store.count(), shipmentsImported: n(["shipments_imported"]), labelsPrepared: n(["labels_printed", "labels_pdf"]), moneyOrdersPrepared: n(["money_orders_printed", "money_orders_pdf"]), complaints: this.store.complaintCounts(), complaintsPrepared: n(["complaint_prepared"]), summariesEmailed: n(["summary_emailed"]), lastActivityAt: last === null || last === undefined ? null : Number(last) };
  }
  /** Clears the records and keeps the account: shipments, payment history, complaints, saved batches, uploaded-file names and activity go;
   *  sender profiles, column matches, settings and the monthly usage counts stay. All or nothing. */
  async clearRecords(): Promise<void> {
    this.ensure();
    this.ctx.storage.transactionSync(() => {
      this.store.clear();
      for (const table of ["batch_chunks", "batches", "files", "activity"]) this.sql.exec(`DELETE FROM ${table}`);
    });
  }
  /** Account deletion: removes every stored row of this customer. */
  async wipe(): Promise<void> { await this.ctx.storage.deleteAll(); }
  /** Data export (the customer's own copy). */
  async exportAll(): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const name of BLOB_NAMES) out[name] = await this.getBlob(name);
    this.ensure();
    out.shipmentRecords = this.store.all();
    out.paymentHistory = [core.RECEIPT_HEADER, ...this.store.paymentRows()];
    out.complaints = this.store.complaints();
    out.savedBatches = this.batches.exportAll();
    out.usage = this.meter.history();
    out.importedFiles = this.files.list();
    out.activity = this.sql.exec("SELECT at,type,count FROM activity ORDER BY id").toArray();
    return out;
  }
}
