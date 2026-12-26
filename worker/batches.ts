/// <reference types="@cloudflare/workers-types" />
// Saved import batches of ONE customer (runs inside that customer's Account Durable Object only). A batch is stored only when the customer asks
// for it; it holds the normalised records the services need (site/batch-schema.js), never the original workbook. Batch records are drafts: a
// shipment exists only once the customer confirms the dispatch (worker/shipments.ts).
import { BATCH_CHUNK, BATCH_ID, MAX_BATCH_ROWS, MAX_SAVED_BATCHES, MAX_SAVED_ROWS, cleanChunk } from "../site/batch-schema.js";
import { clean } from "./util";

const now = () => Math.floor(Date.now() / 1000);
export type BatchMeta = { id: string; name: string; total: number; invalid: number; complete: boolean; createdAt: number; updatedAt: number };
type Row = Record<string, SqlStorageValue>;
const toMeta = (r: Row): BatchMeta => ({ id: String(r.id), name: String(r.name), total: Number(r.total), invalid: Number(r.invalid), complete: Number(r.stored) >= Number(r.total), createdAt: Number(r.created), updatedAt: Number(r.updated) });
export type BatchFail = { ok: false; error: string; code?: string };

export class BatchStore {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, name TEXT NOT NULL, total INTEGER NOT NULL, invalid INTEGER NOT NULL DEFAULT 0, consent_at INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS batch_chunks(batch TEXT NOT NULL, seq INTEGER NOT NULL, n INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(batch,seq)) WITHOUT ROWID;`);
  }
  private select = "SELECT b.*, (SELECT COALESCE(SUM(n),0) FROM batch_chunks c WHERE c.batch=b.id) stored FROM batches b";
  list(): BatchMeta[] { return this.sql.exec(`${this.select} ORDER BY b.updated DESC, b.created DESC`).toArray().map(toMeta); }
  get(id: string): BatchMeta | null { const r = this.sql.exec(`${this.select} WHERE b.id=?`, id).toArray()[0]; return r ? toMeta(r) : null; }
  /** Creates the batch or updates its description. The consent must be stated in the request that creates it. */
  put(id: string, input: Record<string, unknown>): { ok: true; batch: BatchMeta } | BatchFail {
    if (!BATCH_ID.test(id)) return { ok: false, error: "Invalid batch." };
    const total = Number(input.total), invalid = Number(input.invalid ?? 0), name = clean(input.name, 120) || "Batch";
    if (!Number.isInteger(total) || total < 1 || total > MAX_BATCH_ROWS) return { ok: false, error: `A batch holds between 1 and ${MAX_BATCH_ROWS} records.` };
    if (!Number.isInteger(invalid) || invalid < 0 || invalid > total) return { ok: false, error: "Invalid batch." };
    const current = this.get(id), t = now();
    if (!current) {
      if (input.consent !== true) return { ok: false, error: "Saving a batch in your account needs your agreement.", code: "consent" };
      const used = this.sql.exec("SELECT COUNT(*) n, COALESCE(SUM(total),0) rows FROM batches").one();
      if (Number(used.n) >= MAX_SAVED_BATCHES || Number(used.rows) + total > MAX_SAVED_ROWS) return { ok: false, error: `Your account keeps up to ${MAX_SAVED_BATCHES} batches and ${MAX_SAVED_ROWS} records. Delete an older batch first.`, code: "limit" };
      this.sql.exec("INSERT INTO batches(id,name,total,invalid,consent_at,created,updated) VALUES(?,?,?,?,?,?,?)", id, name, total, invalid, t, t, t);
    } else {
      if (current.total !== total) return { ok: false, error: "The number of records in a saved batch cannot change.", code: "conflict" };
      this.sql.exec("UPDATE batches SET name=?, invalid=?, updated=? WHERE id=?", name, invalid, t, id);
    }
    return { ok: true, batch: this.get(id)! };
  }
  /** Stores one chunk. Sending the same chunk again replaces it, so an interrupted upload can simply be repeated without creating duplicates. */
  putChunk(id: string, seq: number, rows: unknown): { ok: true } | BatchFail {
    const batch = this.get(id); if (!batch) return { ok: false, error: "Not found.", code: "notfound" };
    const chunks = Math.ceil(batch.total / BATCH_CHUNK), records = cleanChunk(rows);
    if (!Number.isInteger(seq) || seq < 0 || seq >= chunks || !records) return { ok: false, error: "Invalid batch data." };
    if (records.length !== (seq === chunks - 1 ? batch.total - seq * BATCH_CHUNK : BATCH_CHUNK)) return { ok: false, error: "Invalid batch data." };
    this.sql.exec("INSERT OR REPLACE INTO batch_chunks(batch,seq,n,json) VALUES(?,?,?,?)", id, seq, records.length, JSON.stringify(records));
    this.sql.exec("UPDATE batches SET updated=? WHERE id=?", now(), id);
    return { ok: true };
  }
  /** Up to 8 chunks (2,000 records) per request, as ready JSON text: nothing is parsed again on the way out. */
  read(id: string, from: number, count = 8): { chunks: string[]; next: number | null } | null {
    const batch = this.get(id); if (!batch) return null;
    const n = Math.min(8, Math.max(1, count)), rows = this.sql.exec("SELECT json FROM batch_chunks WHERE batch=? AND seq>=? AND seq<? ORDER BY seq", id, from, from + n).toArray();
    const next = from + n < Math.ceil(batch.total / BATCH_CHUNK) ? from + n : null;
    return { chunks: rows.map((r) => String(r.json)), next };
  }
  remove(id: string): boolean {
    const had = this.get(id) !== null;
    this.sql.exec("DELETE FROM batch_chunks WHERE batch=?", id); this.sql.exec("DELETE FROM batches WHERE id=?", id);
    return had;
  }
  exportAll(): (BatchMeta & { records: unknown[] })[] {
    return this.list().map((b) => ({ ...b, records: this.sql.exec("SELECT json FROM batch_chunks WHERE batch=? ORDER BY seq", b.id).toArray().flatMap((r) => JSON.parse(String(r.json))) }));
  }
}
