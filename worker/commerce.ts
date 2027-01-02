/// <reference types="@cloudflare/workers-types" />
// Plans, subscriptions, registered business identity, change requests and upgrade requests (EPOST-MO-005). Runs inside the Directory Durable Object,
// so only the Worker's own checks decide who may read or write. No payment is collected or recorded anywhere.
import { DEFAULT_PLANS, FREE, effectivePlan, type Effective, type Plan, type Sub } from "../site/plans.js";

export type Business = { name: string; address: string; city: string; province: string; postalCode: string; phone: string; whatsapp: string };
export const BUSINESS_FIELDS = ["address", "city", "province", "postalCode", "phone", "whatsapp"] as const;
export type Change = { id: string; userId: string; email: string; name: string; current: Record<string, string>; proposed: Record<string, string>; status: string; reason: string; emailVerified: boolean; createdAt: number; decidedAt: number | null };
const now = () => Math.floor(Date.now() / 1000);
type Row = Record<string, SqlStorageValue>;

export class CommerceStore {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS subs(user_id TEXT PRIMARY KEY, plan TEXT NOT NULL, start TEXT NOT NULL DEFAULT '', expires TEXT NOT NULL DEFAULT '', trial INTEGER NOT NULL DEFAULT 0, overrides TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS sub_history(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS business(user_id TEXT PRIMARY KEY, json TEXT NOT NULL, locked_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS changes(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, current TEXT NOT NULL, proposed TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reason TEXT NOT NULL DEFAULT '', email_verified INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, decided INTEGER);
      CREATE TABLE IF NOT EXISTS upgrades(user_id TEXT PRIMARY KEY, plan TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS plan_changes(id TEXT PRIMARY KEY);`);
    this.freeAllowance100();
  }
  /** EPOST-LAUNCH-001B, applied once: a saved Free plan that still has the old 1,000 a month gets 100. Any other figure the administrator
   *  chose stays, and so does everything saved later. Subscriptions, usage and records are not touched. */
  private freeAllowance100(): void {
    const id = "free-month-100";
    if (this.sql.exec("SELECT id FROM plan_changes WHERE id=?", id).toArray().length) return;
    const row = this.sql.exec("SELECT json FROM plans WHERE id=?", FREE).toArray()[0];
    if (row) {
      const saved = JSON.parse(String(row.json)) as Plan, next = { ...saved };
      for (const key of ["labelsMonth", "moneyMonth"] as const) if (saved[key] === 1000) next[key] = 100;
      if (next.labelsMonth !== saved.labelsMonth || next.moneyMonth !== saved.moneyMonth) this.sql.exec("UPDATE plans SET json=? WHERE id=?", JSON.stringify(next), FREE);
    }
    this.sql.exec("INSERT INTO plan_changes(id) VALUES(?)", id);
  }
  plans(): Plan[] {
    const saved = new Map(this.sql.exec("SELECT id,json FROM plans").toArray().map((r) => [String(r.id), JSON.parse(String(r.json)) as Plan]));
    const known = DEFAULT_PLANS.map((p) => saved.get(p.id) ?? p), extra = [...saved.values()].filter((p) => !DEFAULT_PLANS.some((d) => d.id === p.id));
    return [...known, ...extra].sort((a, b) => a.price - b.price);
  }
  savePlan(plan: Plan): void { this.sql.exec("INSERT OR REPLACE INTO plans(id,json) VALUES(?,?)", plan.id, JSON.stringify(plan.id === FREE ? { ...plan, active: true } : plan)); }
  sub(userId: string): Sub | null {
    const r = this.sql.exec("SELECT * FROM subs WHERE user_id=?", userId).toArray()[0];
    return r ? { plan: String(r.plan), start: String(r.start), expires: String(r.expires), trial: Number(r.trial) === 1, overrides: JSON.parse(String(r.overrides)), note: String(r.note) } : null;
  }
  setSub(userId: string, sub: Sub): void {
    this.sql.exec("INSERT OR REPLACE INTO subs(user_id,plan,start,expires,trial,overrides,note) VALUES(?,?,?,?,?,?,?)", userId, sub.plan, sub.start, sub.expires, sub.trial ? 1 : 0, JSON.stringify(sub.overrides), sub.note ?? "");
    this.sql.exec("INSERT INTO sub_history(user_id,at,json) VALUES(?,?,?)", userId, now(), JSON.stringify(sub));
    this.sql.exec("DELETE FROM upgrades WHERE user_id=?", userId);
  }
  history(userId: string): { at: number; sub: Sub }[] { return this.sql.exec("SELECT at,json FROM sub_history WHERE user_id=? ORDER BY id DESC LIMIT 50", userId).toArray().map((r) => ({ at: Number(r.at), sub: JSON.parse(String(r.json)) as Sub })); }
  /** `fallback` is the plan of an account nobody assigned one to: Free (test modes may name another). */
  entitlement(userId: string, fallback = FREE): Effective { return effectivePlan(this.plans(), this.sub(userId) ?? (fallback === FREE ? null : { plan: fallback, start: "", expires: "", trial: false, overrides: {} })); }
  counts(userIds: readonly string[]): Record<string, number> {
    const out: Record<string, number> = Object.fromEntries(this.plans().map((p) => [p.id, 0]));
    for (const id of userIds) { const plan = this.entitlement(id).id; out[plan] = (out[plan] ?? 0) + 1; }
    return out;
  }
  requestUpgrade(userId: string, plan: string, note: string): void { this.sql.exec("INSERT OR REPLACE INTO upgrades(user_id,plan,note,at) VALUES(?,?,?,?)", userId, plan, note, now()); }
  upgrade(userId: string): { plan: string; at: number } | null { const r = this.sql.exec("SELECT plan,at FROM upgrades WHERE user_id=?", userId).toArray()[0]; return r ? { plan: String(r.plan), at: Number(r.at) } : null; }
  upgrades() { return this.sql.exec("SELECT g.user_id AS userId, u.email, u.name, g.plan, g.note, g.at FROM upgrades g JOIN users u ON u.id=g.user_id ORDER BY g.at").toArray(); }
  dismissUpgrade(userId: string): void { this.sql.exec("DELETE FROM upgrades WHERE user_id=?", userId); }

  business(userId: string): Business | null { const r = this.sql.exec("SELECT json FROM business WHERE user_id=?", userId).toArray()[0]; return r ? (JSON.parse(String(r.json)) as Business) : null; }
  setBusiness(userId: string, value: Business): void { this.sql.exec("INSERT OR REPLACE INTO business(user_id,json,locked_at) VALUES(?,?,?)", userId, JSON.stringify(value), now()); }
  private toChange(r: Row): Change { return { id: String(r.id), userId: String(r.user_id), email: String(r.email ?? ""), name: String(r.name ?? ""), current: JSON.parse(String(r.current)), proposed: JSON.parse(String(r.proposed)), status: String(r.status), reason: String(r.reason), emailVerified: Number(r.email_verified) === 1, createdAt: Number(r.created), decidedAt: r.decided === null ? null : Number(r.decided) }; }
  private select = "SELECT c.*, u.email, u.name FROM changes c LEFT JOIN users u ON u.id=c.user_id";
  changesOf(userId: string): Change[] { return this.sql.exec(`${this.select} WHERE c.user_id=? ORDER BY c.created DESC LIMIT 20`, userId).toArray().map((r) => this.toChange(r)); }
  pendingChanges(): Change[] { return this.sql.exec(`${this.select} WHERE c.status='pending' ORDER BY c.created LIMIT 100`).toArray().map((r) => this.toChange(r)); }
  change(id: string): Change | null { const r = this.sql.exec(`${this.select} WHERE c.id=?`, id).toArray()[0]; return r ? this.toChange(r) : null; }
  /** One open request per customer: a newer one replaces it. */
  addChange(id: string, userId: string, current: Record<string, string>, proposed: Record<string, string>): void {
    this.sql.exec("UPDATE changes SET status='replaced', decided=? WHERE user_id=? AND status='pending'", now(), userId);
    this.sql.exec("INSERT INTO changes(id,user_id,current,proposed,created) VALUES(?,?,?,?,?)", id, userId, JSON.stringify(current), JSON.stringify(proposed), now());
  }
  markEmailVerified(id: string): void { this.sql.exec("UPDATE changes SET email_verified=1 WHERE id=?", id); }
  close(id: string, status: "approved" | "rejected", reason: string): void { this.sql.exec("UPDATE changes SET status=?, reason=?, decided=? WHERE id=?", status, reason, now(), id); }
  wipe(userId: string): void { for (const t of ["subs", "sub_history", "business", "changes", "upgrades"]) this.sql.exec(`DELETE FROM ${t} WHERE user_id=?`, userId); }
  reset(): void { for (const t of ["plans", "subs", "sub_history", "business", "changes", "upgrades"]) this.sql.exec(`DELETE FROM ${t}`); }
}
