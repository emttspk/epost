/// <reference types="@cloudflare/workers-types" />
// Usage accounting of ONE customer (EPOST-MO-005), inside that customer's Account Durable Object. Nothing here waits between reading and writing,
// so two requests at the same moment can never both spend the last credit. Each document is known by a key; a key that was already charged is
// never charged again. The keys are kept in 256 packed rows, so a large job writes few database rows.
export type Claim = { ok: true; charged: number; used: number } | { ok: false; used: number; asked: number };
export const USAGE_KEY = /^[0-9a-f]{16}$/u;

export class UsageStore {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS usage_seen(kind TEXT NOT NULL, bucket TEXT NOT NULL, keys TEXT NOT NULL, PRIMARY KEY(kind,bucket)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS usage_count(period TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(period,kind)) WITHOUT ROWID;`);
  }
  used(period: string, kind: string): number { return Number(this.sql.exec("SELECT n FROM usage_count WHERE period=? AND kind=?", period, kind).toArray()[0]?.n ?? 0); }
  /** All or nothing: when the new documents do not fit the allowance, nothing is recorded. `limit` null = no fixed limit. */
  claim(period: string, kind: string, keys: readonly string[], limit: number | null): Claim {
    const buckets = new Map<string, Set<string>>(), fresh = new Map<string, string[]>(); let charged = 0;
    for (const key of new Set(keys)) {
      const b = key.slice(0, 2);
      let seen = buckets.get(b);
      if (!seen) buckets.set(b, seen = new Set(String(this.sql.exec("SELECT keys FROM usage_seen WHERE kind=? AND bucket=?", kind, b).toArray()[0]?.keys ?? "").split(",").filter(Boolean)));
      if (seen.has(key)) continue;
      seen.add(key); charged += 1; const list = fresh.get(b); if (list) list.push(key); else fresh.set(b, [key]);
    }
    const used = this.used(period, kind);
    if (limit !== null && charged && used + charged > limit) return { ok: false, used, asked: charged };
    for (const b of fresh.keys()) this.sql.exec("INSERT OR REPLACE INTO usage_seen(kind,bucket,keys) VALUES(?,?,?)", kind, b, [...buckets.get(b)!].join(","));
    if (charged) this.sql.exec("INSERT OR REPLACE INTO usage_count(period,kind,n) VALUES(?,?,?)", period, kind, used + charged);
    return { ok: true, charged, used: used + charged };
  }
  /** Counting for one large job, with the same rule as claim(): the marks are written once at the end instead of two rows for every record
   *  (EPOST-LAUNCH-001A). The caller runs the whole job without waiting and always calls commit(). */
  batch(period: string, kind: string, limit: number | null): { take(key: string): boolean; commit(): void } {
    const buckets = new Map<string, Set<string>>(), changed = new Set<string>(); let used = this.used(period, kind), charged = 0;
    return {
      take: (key) => {
        const b = key.slice(0, 2);
        let seen = buckets.get(b);
        if (!seen) buckets.set(b, seen = new Set(String(this.sql.exec("SELECT keys FROM usage_seen WHERE kind=? AND bucket=?", kind, b).toArray()[0]?.keys ?? "").split(",").filter(Boolean)));
        if (seen.has(key)) return true;
        if (limit !== null && used + charged + 1 > limit) return false;
        seen.add(key); changed.add(b); charged += 1; return true;
      },
      commit: () => {
        for (const b of changed) this.sql.exec("INSERT OR REPLACE INTO usage_seen(kind,bucket,keys) VALUES(?,?,?)", kind, b, [...buckets.get(b)!].join(","));
        if (charged) this.sql.exec("INSERT OR REPLACE INTO usage_count(period,kind,n) VALUES(?,?,?)", period, kind, used + charged);
        used += charged; charged = 0; changed.clear();
      },
    };
  }
  history(): { period: string; kind: string; n: number }[] { return this.sql.exec("SELECT period,kind,n FROM usage_count ORDER BY period DESC, kind LIMIT 96").toArray().map((r) => ({ period: String(r.period), kind: String(r.kind), n: Number(r.n) })); }
}
/** Names and fingerprints of files already imported, so the same file is not imported twice from another device. No file content is kept. */
export class FileStore {
  constructor(private sql: SqlStorage) { sql.exec("CREATE TABLE IF NOT EXISTS files(name_key TEXT PRIMARY KEY, hash TEXT NOT NULL, batch TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL)"); }
  find(name: string, hash: string): { by: "name" | "content"; name: string; batch: string } | null {
    const byName = this.sql.exec("SELECT * FROM files WHERE name_key=?", fileKey(name)).toArray()[0];
    const row = byName ?? this.sql.exec("SELECT * FROM files WHERE hash=? ORDER BY at DESC LIMIT 1", hash).toArray()[0];
    // The unchanged file (same name and content) counts as a content match, so it can be read in again when its batch is gone everywhere.
    return row ? { by: byName && row.hash !== hash ? "name" : "content", name: String(row.name), batch: String(row.batch) } : null;
  }
  add(name: string, hash: string, batch: string): void {
    this.sql.exec("INSERT OR REPLACE INTO files(name_key,hash,batch,name,at) VALUES(?,?,?,?,?)", fileKey(name), hash, batch, name.slice(0, 160), Math.floor(Date.now() / 1000));
    this.sql.exec("DELETE FROM files WHERE name_key IN (SELECT name_key FROM files ORDER BY at DESC LIMIT -1 OFFSET 2000)");
  }
  removeBatch(batch: string): void { this.sql.exec("DELETE FROM files WHERE batch=?", batch); }
  list() { return this.sql.exec("SELECT name,batch,at FROM files ORDER BY at DESC").toArray(); }
}
/** One name, however it is written: same characters, no difference of case or spacing. */
export const fileKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase().slice(0, 160);
