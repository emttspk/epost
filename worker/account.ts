/// <reference types="@cloudflare/workers-types" />
// Account Durable Object: one instance PER CUSTOMER (addressed only by the user id taken from the verified session, never from the request).
// That makes cross-account access structurally impossible: a request can only ever reach its own session's object.
import { DurableObject } from "cloudflare:workers";
import { BLOB_NAMES, MAX_BLOB_BYTES, type BlobName } from "./validate";

const now = () => Math.floor(Date.now() / 1000);
export const ACTIVITY_TYPES = ["labels_printed", "labels_pdf", "profile_saved", "mapping_saved", "shipment_added", "shipment_removed", "business_saved", "login"] as const;

export type Dashboard = {
  shipments: { total: number; inTransit: number; delivered: number; returned: number; notChecked: number; aging: number; agingDays: number };
  payments: { pendingCount: number; pendingAmount: number };
  labels: { printedTotal: number; printedLast30Days: number; batches: number };
  senderProfiles: number; savedMappings: number;
  recent: { at: number; type: string; count: number }[];
  hasData: { shipments: boolean; labels: boolean; activity: boolean };
};

export class Account extends DurableObject {
  private sql: SqlStorage;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS blobs(name TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, type TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0);`);
    });
  }
  async getBlob(name: BlobName): Promise<unknown | null> {
    if (!BLOB_NAMES.includes(name)) return null;
    const row = this.sql.exec("SELECT json FROM blobs WHERE name=?", name).toArray()[0];
    return row ? JSON.parse(String(row.json)) : null;
  }
  /** `value` was already validated by the Worker. The size is checked again here as the last line of defence. */
  async putBlob(name: BlobName, value: unknown): Promise<boolean> {
    if (!BLOB_NAMES.includes(name)) return false;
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
  async dashboard(agingDays = 15): Promise<Dashboard> {
    const shipments = ((await this.getBlob("shipments")) ?? []) as { booked: string; amount: string; status: string; payment: string }[];
    const profiles = ((await this.getBlob("profiles")) ?? { profiles: [] }) as { profiles: unknown[] };
    const templates = ((await this.getBlob("templates")) ?? []) as unknown[];
    const day = 86400000, today = Date.now();
    let inTransit = 0, delivered = 0, returned = 0, notChecked = 0, aging = 0, pendingCount = 0, pendingAmount = 0;
    for (const s of shipments) {
      if (s.status === "transit") inTransit++; else if (s.status === "delivered") delivered++; else if (s.status === "returned") returned++; else notChecked++;
      const age = Math.floor((today - new Date(`${s.booked}T00:00:00Z`).getTime()) / day);
      if (s.status !== "delivered" && s.status !== "returned" && age >= agingDays) aging++;
      const amount = Number(s.amount) || 0;
      if (amount > 0 && s.payment !== "received" && s.payment !== "none") { pendingCount++; pendingAmount += amount; }
    }
    const sum = (where: string, ...args: number[]) => Number(this.sql.exec(`SELECT COALESCE(SUM(count),0) n FROM activity WHERE type IN ('labels_printed','labels_pdf') ${where}`, ...args).one().n);
    const batches = Number(this.sql.exec("SELECT COUNT(*) n FROM activity WHERE type IN ('labels_printed','labels_pdf')").one().n);
    const recent = this.sql.exec("SELECT at,type,count FROM activity WHERE type<>'login' ORDER BY id DESC LIMIT 10").toArray().map((r) => ({ at: Number(r.at), type: String(r.type), count: Number(r.count) }));
    const printedTotal = sum("");
    return {
      shipments: { total: shipments.length, inTransit, delivered, returned, notChecked, aging, agingDays },
      payments: { pendingCount, pendingAmount },
      labels: { printedTotal, printedLast30Days: sum("AND at>?", now() - 30 * 86400), batches },
      senderProfiles: profiles.profiles?.length ?? 0, savedMappings: templates.length, recent,
      hasData: { shipments: shipments.length > 0, labels: batches > 0, activity: recent.length > 0 },
    };
  }
  /** Account deletion: removes every stored row of this customer. */
  async wipe(): Promise<void> { await this.ctx.storage.deleteAll(); }
  /** Data export (the customer's own copy). */
  async exportAll(): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const name of BLOB_NAMES) out[name] = await this.getBlob(name);
    out.activity = this.sql.exec("SELECT at,type,count FROM activity ORDER BY id").toArray();
    return out;
  }
}
