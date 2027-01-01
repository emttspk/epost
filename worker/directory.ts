/// <reference types="@cloudflare/workers-types" />
// Directory Durable Object: the single source of truth for logins. Users, one-time tokens, sessions, rate-limit counters and the audit log.
// Strongly consistent (SQLite). Holds NO customer business data: that lives in one Account object per user.
import { DurableObject } from "cloudflare:workers";
import { CommerceStore, type Business, type Change } from "./commerce";
import type { Plan, Sub } from "../site/plans.js";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { EMAIL, randomToken, sha256 } from "./util";

export type UserRow = { id: string; email: string; type: string; name: string; status: string; verified: boolean; created_at: number; last_login_at: number | null; early_access: boolean; layouts: string[] };
const HOUR = 3600, DAY = 86400;
const SESSION_TTL = 14 * DAY, VERIFY_TTL = 2 * DAY, RESET_TTL = HOUR, USED_TTL = 365 * DAY;
const now = () => Math.floor(Date.now() / 1000);
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; status?: number; code?: string };
const DUMMY_HASH = "scrypt$32768$8$1$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000";

export class Directory extends DurableObject {
  private sql: SqlStorage;
  private commerce!: CommerceStore;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
          verified_at INTEGER, created_at INTEGER NOT NULL, last_login_at INTEGER, early_access INTEGER NOT NULL DEFAULT 0, tos_at INTEGER);
        CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL, expires_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, seen_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
        CREATE TABLE IF NOT EXISTS rate(key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user_id TEXT, event TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS admin_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, admin_id TEXT, action TEXT NOT NULL, target TEXT);
        CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, to_email TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL);
      `);
      this.sql.exec("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)");
      // Columns added after the first release. token.state: open | used (confirmed the address) | old (a newer confirmation e-mail replaced it).
      for (const add of ["outbox ADD COLUMN provider_id TEXT", "tokens ADD COLUMN state TEXT NOT NULL DEFAULT 'open'", "users ADD COLUMN layouts TEXT NOT NULL DEFAULT ''"])
        try { this.sql.exec(`ALTER TABLE ${add}`); } catch { /* column already exists */ }
      try { this.sql.exec("ALTER TABLE admin_audit ADD COLUMN detail TEXT NOT NULL DEFAULT ''"); } catch { /* column already exists */ }
      this.commerce = new CommerceStore(this.sql);
    });
  }

  private audit(event: string, userId: string | null) { this.sql.exec("INSERT INTO audit(at,user_id,event) VALUES(?,?,?)", now(), userId, event); this.sql.exec("DELETE FROM audit WHERE id < (SELECT MAX(id) FROM audit) - 2000"); }
  private row(sqlRow: Record<string, SqlStorageValue>): UserRow {
    return { id: String(sqlRow.id), email: String(sqlRow.email), type: String(sqlRow.type), name: String(sqlRow.name), status: String(sqlRow.status), verified: sqlRow.verified_at !== null, created_at: Number(sqlRow.created_at), last_login_at: sqlRow.last_login_at === null ? null : Number(sqlRow.last_login_at), early_access: Number(sqlRow.early_access) === 1, layouts: String(sqlRow.layouts ?? "").split(",").filter(Boolean) };
  }
  private userById(id: string) { const r = this.sql.exec("SELECT * FROM users WHERE id=?", id).toArray()[0]; return r ? this.row(r) : undefined; }
  // Tokens and session identifiers are random 256-bit values: only their SHA-256 is stored, so a database read never reveals a usable token.
  private async issue(userId: string, purpose: "verify" | "reset" | "email", ttl: number): Promise<string> {
    const token = randomToken(), hash = await sha256(token);
    // A replaced confirmation link is remembered as "old", so opening it explains what to do instead of looking broken.
    if (purpose === "verify") this.sql.exec("UPDATE tokens SET state='old' WHERE user_id=? AND purpose='verify' AND state='open'", userId);
    else this.sql.exec("DELETE FROM tokens WHERE user_id=? AND purpose=?", userId, purpose);
    this.sql.exec("INSERT INTO tokens(hash,user_id,purpose,expires_at,state) VALUES(?,?,?,?,'open')", hash, userId, purpose, now() + ttl);
    return token;
  }

  /** Fixed-window counter. Returns true when the call is allowed. */
  async allow(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const hashed = await sha256(key);
    const row = this.sql.exec("SELECT count, reset_at FROM rate WHERE key=?", hashed).toArray()[0];
    if (!row || Number(row.reset_at) <= now()) { this.sql.exec("INSERT OR REPLACE INTO rate(key,count,reset_at) VALUES(?,?,?)", hashed, 1, now() + windowSeconds); return true; }
    if (Number(row.count) >= limit) return false;
    this.sql.exec("UPDATE rate SET count=count+1 WHERE key=?", hashed);
    return true;
  }
  private cleanup() { const t = now(); this.sql.exec("DELETE FROM rate WHERE reset_at<?", t); this.sql.exec("DELETE FROM tokens WHERE expires_at<?", t); this.sql.exec("DELETE FROM sessions WHERE expires_at<?", t); }

  async register(input: { email: string; password: string; type: string; name: string; earlyAccess: boolean; business?: Business }): Promise<Result<{ userId: string; token?: string; existing?: "verified" | "pending" }>> {
    this.cleanup();
    const email = input.email.trim().toLowerCase();
    if (!EMAIL.test(email)) return { ok: false, error: "Please enter a valid email address.", status: 400 };
    if (!["individual", "business"].includes(input.type)) return { ok: false, error: "Choose an account type.", status: 400 };
    const problem = passwordProblem(input.password, email);
    if (problem) return { ok: false, error: problem, status: 400 };
    // Always hash, before looking the address up: the response time does not depend on whether it is known, and two simultaneous submissions
    // cannot both miss the row (nothing below waits between the lookup and the write).
    const id = randomToken(12), pw = await hashPassword(input.password), name = input.name.slice(0, 80);
    const existing = this.sql.exec("SELECT * FROM users WHERE email=?", email).toArray()[0];
    if (existing) {
      const user = this.row(existing);
      if (user.verified) return { ok: true, userId: user.id, existing: "verified" };
      // Not confirmed yet: the latest application counts, so the password the customer just chose is the one that works.
      this.sql.exec("UPDATE users SET pw=?, type=?, name=?, tos_at=? WHERE id=? AND verified_at IS NULL", pw, input.type, name, now(), user.id);
      this.commerce.wipe(user.id); if (input.business) this.commerce.setBusiness(user.id, input.business);
      return { ok: true, userId: user.id, existing: "pending", token: await this.issue(user.id, "verify", VERIFY_TTL) };
    }
    this.sql.exec("INSERT INTO users(id,email,pw,type,name,status,created_at,early_access,tos_at) VALUES(?,?,?,?,?,'active',?,?,?)", id, email, pw, input.type, name, now(), input.earlyAccess ? 1 : 0, now());
    if (input.business) this.commerce.setBusiness(id, input.business);
    this.audit("register", id);
    return { ok: true, userId: id, token: await this.issue(id, "verify", VERIFY_TTL) };
  }
  async resend(email: string): Promise<{ userId: string; token: string } | null> {
    const r = this.sql.exec("SELECT * FROM users WHERE email=? AND verified_at IS NULL", email.trim().toLowerCase()).toArray()[0];
    return r ? { userId: String(r.id), token: await this.issue(String(r.id), "verify", VERIFY_TTL) } : null;
  }
  /** Confirms an address. Atomic: nothing waits between reading the token and marking it used. Repeating a confirmation that already succeeded
   *  answers "already" and changes nothing. It never signs anybody in and never grants a role. */
  async verify(token: string): Promise<Result<{ email: string; name: string; already: boolean }>> {
    const hash = await sha256(token);
    const t = this.sql.exec("SELECT * FROM tokens WHERE hash=? AND purpose='verify'", hash).toArray()[0];
    const user = t ? this.userById(String(t.user_id)) : undefined;
    if (t && user?.verified) return { ok: true, email: user.email, name: user.name, already: true };
    if (t && user && String(t.state) === "old") return { ok: false, error: "A newer confirmation email was sent. Open the link in the latest email.", status: 400, code: "replaced" };
    if (!t || !user || String(t.state) !== "open" || Number(t.expires_at) < now()) return { ok: false, error: "This confirmation link is not valid or has expired. Request a new one.", status: 400, code: "expired" };
    this.sql.exec("UPDATE users SET verified_at=? WHERE id=? AND verified_at IS NULL", now(), user.id);
    this.sql.exec("UPDATE tokens SET state='used', expires_at=? WHERE user_id=? AND purpose='verify'", now() + USED_TTL, user.id);
    this.audit("verify", user.id);
    return { ok: true, email: user.email, name: user.name, already: false };
  }
  async login(email: string, password: string): Promise<Result<{ token: string; user: UserRow }>> {
    const r = this.sql.exec("SELECT * FROM users WHERE email=?", email.trim().toLowerCase()).toArray()[0];
    const valid = await verifyPassword(password, r ? String(r.pw) : DUMMY_HASH); // always hash: no timing difference for unknown addresses
    if (!r || !valid) { this.audit("login_failed", r ? String(r.id) : null); return { ok: false, error: "The email address or password is not correct.", status: 401 }; }
    const user = this.row(r);
    if (user.status !== "active") return { ok: false, error: "This account is suspended. Contact support.", status: 403 };
    if (!user.verified) return { ok: false, error: "Please verify your email address first. Check your inbox or request a new link.", status: 403 };
    const token = randomToken();
    this.sql.exec("INSERT INTO sessions(hash,user_id,created_at,expires_at,seen_at) VALUES(?,?,?,?,?)", await sha256(token), user.id, now(), now() + SESSION_TTL, now());
    this.sql.exec("UPDATE users SET last_login_at=? WHERE id=?", now(), user.id);
    this.audit("login", user.id);
    return { ok: true, token, user };
  }
  async session(token: string): Promise<UserRow | null> {
    const hash = await sha256(token);
    const s = this.sql.exec("SELECT * FROM sessions WHERE hash=?", hash).toArray()[0];
    if (!s || Number(s.expires_at) < now()) return null;
    const user = this.userById(String(s.user_id));
    if (!user || user.status !== "active" || !user.verified) return null;
    if (now() - Number(s.seen_at) > HOUR) this.sql.exec("UPDATE sessions SET seen_at=?, expires_at=? WHERE hash=?", now(), now() + SESSION_TTL, hash);
    return user;
  }
  async logout(token: string): Promise<void> { this.sql.exec("DELETE FROM sessions WHERE hash=?", await sha256(token)); }
  async forgot(email: string): Promise<{ userId: string; token: string } | null> {
    const r = this.sql.exec("SELECT * FROM users WHERE email=? AND verified_at IS NOT NULL AND status='active'", email.trim().toLowerCase()).toArray()[0];
    if (!r) return null;
    this.audit("reset_requested", String(r.id));
    return { userId: String(r.id), token: await this.issue(String(r.id), "reset", RESET_TTL) };
  }
  async reset(token: string, password: string): Promise<Result> {
    const t = this.sql.exec("SELECT * FROM tokens WHERE hash=? AND purpose='reset'", await sha256(token)).toArray()[0];
    if (!t || Number(t.expires_at) < now()) return { ok: false, error: "This reset link is invalid or has expired. Request a new one.", status: 400 };
    const user = this.userById(String(t.user_id));
    const problem = passwordProblem(password, user?.email);
    if (problem) return { ok: false, error: problem, status: 400 };
    this.sql.exec("UPDATE users SET pw=? WHERE id=?", await hashPassword(password), String(t.user_id));
    this.sql.exec("DELETE FROM tokens WHERE user_id=? AND purpose='reset'", String(t.user_id));
    this.sql.exec("DELETE FROM sessions WHERE user_id=?", String(t.user_id)); // every device is signed out
    this.audit("reset", String(t.user_id));
    return { ok: true };
  }
  async passwordMatches(userId: string, password: string): Promise<boolean> {
    const r = this.sql.exec("SELECT pw FROM users WHERE id=?", userId).toArray()[0];
    return Boolean(r) && verifyPassword(password, String(r!.pw));
  }
  async changePassword(userId: string, current: string, next: string, keepToken: string): Promise<Result> {
    const r = this.sql.exec("SELECT * FROM users WHERE id=?", userId).toArray()[0];
    if (!r || !(await verifyPassword(current, String(r.pw)))) return { ok: false, error: "Your current password is not correct.", status: 403 };
    const problem = passwordProblem(next, String(r.email));
    if (problem) return { ok: false, error: problem, status: 400 };
    this.sql.exec("UPDATE users SET pw=? WHERE id=?", await hashPassword(next), userId);
    this.sql.exec("DELETE FROM sessions WHERE user_id=? AND hash<>?", userId, await sha256(keepToken));
    this.audit("password_changed", userId);
    return { ok: true };
  }
  async updateUser(userId: string, patch: { name?: string; type?: string }): Promise<UserRow | null> {
    if (patch.name !== undefined) this.sql.exec("UPDATE users SET name=? WHERE id=?", patch.name.slice(0, 80), userId);
    if (patch.type && ["individual", "business"].includes(patch.type)) this.sql.exec("UPDATE users SET type=? WHERE id=?", patch.type, userId);
    return this.userById(userId) ?? null;
  }
  async deleteUser(userId: string, password?: string): Promise<Result<{ email: string }>> {
    const r = this.sql.exec("SELECT * FROM users WHERE id=?", userId).toArray()[0];
    if (!r) return { ok: false, error: "Not found.", status: 404 };
    if (password !== undefined && !(await verifyPassword(password, String(r.pw)))) return { ok: false, error: "Your password is not correct.", status: 403 };
    for (const table of ["sessions", "tokens"]) this.sql.exec(`DELETE FROM ${table} WHERE user_id=?`, userId);
    this.sql.exec("DELETE FROM users WHERE id=?", userId);
    this.commerce.wipe(userId);
    this.sql.exec("UPDATE audit SET user_id=NULL WHERE user_id=?", userId);
    this.sql.exec("UPDATE admin_audit SET admin_id=NULL WHERE admin_id=?", userId);
    this.sql.exec("UPDATE admin_audit SET target=NULL WHERE target=?", userId);
    this.audit("account_deleted", null);
    return { ok: true, email: String(r.email) };
  }
  // ---- administration ----
  async listUsers(query: string, limit: number, offset: number): Promise<{ users: UserRow[]; total: number }> {
    const like = `%${query.replace(/[%_]/gu, "")}%`;
    const rows = this.sql.exec("SELECT * FROM users WHERE email LIKE ? OR name LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?", like, like, Math.min(limit, 100), offset).toArray();
    const total = Number(this.sql.exec("SELECT COUNT(*) AS n FROM users WHERE email LIKE ? OR name LIKE ?", like, like).one().n);
    return { users: rows.map((r) => this.row(r)), total };
  }
  async setStatus(userId: string, status: "active" | "suspended"): Promise<UserRow | null> {
    this.sql.exec("UPDATE users SET status=? WHERE id=?", status, userId);
    if (status === "suspended") this.sql.exec("DELETE FROM sessions WHERE user_id=?", userId);
    this.audit(`admin_${status}`, userId);
    return this.userById(userId) ?? null;
  }
  /** Extra label layouts of one customer (the standard A4 layout needs no permission). */
  async setLayouts(userId: string, layouts: string[]): Promise<UserRow | null> { this.sql.exec("UPDATE users SET layouts=? WHERE id=?", layouts.join(","), userId); return this.userById(userId) ?? null; }
  // ---- administrators: every listed address (owner, 2027-01-01: more than one). Access ends when an address is removed from the list. ----
  async activeAdmins(listed: string[]): Promise<string[]> { return listed; }
  /** Called when the owner's own verified session reads the console. Returns true the first time. */
  async proveOwner(email: string): Promise<boolean> {
    const hash = await sha256(email), old = this.sql.exec("SELECT v FROM meta WHERE k='owner_proven'").toArray()[0];
    if (old && String(old.v) === hash) return false;
    this.sql.exec("INSERT OR REPLACE INTO meta(k,v) VALUES('owner_proven',?)", hash);
    return true;
  }
  /** Daily budget (UTC day) for large writes, so they can never use up the capacity sign-in needs. Returns false when `rows` no longer fits. */
  async spend(rows: number, limit: number): Promise<boolean> {
    const day = new Date().toISOString().slice(0, 10), r = this.sql.exec("SELECT v FROM meta WHERE k='budget'").toArray()[0];
    const [d, n] = r ? String(r.v).split(" ") : ["", "0"], used = d === day ? Number(n) : 0;
    if (used + rows > limit) return false;
    this.sql.exec("INSERT OR REPLACE INTO meta(k,v) VALUES('budget',?)", `${day} ${used + rows}`);
    return true;
  }
  /** Administrator access log: who looked at or changed what. Holds ids and action names only, never customer content. Newest 1000 kept. */
  async adminLog(adminId: string, action: string, target: string | null = null, detail = ""): Promise<void> {
    this.sql.exec("INSERT INTO admin_audit(at,admin_id,action,target,detail) VALUES(?,?,?,?,?)", now(), adminId, action.slice(0, 40), target, detail.slice(0, 600));
    this.sql.exec("DELETE FROM admin_audit WHERE id < (SELECT MAX(id) FROM admin_audit) - 1000");
  }
  async adminLogList(limit: number): Promise<{ at: number; admin: string | null; action: string; target: string | null; detail: string }[]> {
    return this.sql.exec("SELECT a.at, u.email AS admin, a.action, t.email AS target, a.detail FROM admin_audit a LEFT JOIN users u ON u.id=a.admin_id LEFT JOIN users t ON t.id=a.target ORDER BY a.id DESC LIMIT ?", Math.min(200, Math.max(1, limit)))
      .toArray().map((r) => ({ at: Number(r.at), admin: r.admin === null ? null : String(r.admin), action: String(r.action), target: r.target === null ? null : String(r.target), detail: String(r.detail) }));
  }
  async userById2(userId: string): Promise<UserRow | null> { return this.userById(userId) ?? null; }
  async signOutEverywhere(userId: string): Promise<number> { const n = Number(this.sql.exec("SELECT COUNT(*) n FROM sessions WHERE user_id=?", userId).one().n); this.sql.exec("DELETE FROM sessions WHERE user_id=?", userId); this.audit("admin_signout", userId); return n; }
  async userIds(limit: number): Promise<string[]> { return this.sql.exec("SELECT id FROM users ORDER BY created_at DESC LIMIT ?", Math.min(500, limit)).toArray().map((r) => String(r.id)); }
  async userExists(userId: string): Promise<boolean> { return !!this.userById(userId); }
  async stats(): Promise<{ users: number; verified: number; suspended: number; earlyLinked: number; sessions: number }> {
    const n = (q: string) => Number(this.sql.exec(q).one().n);
    return { users: n("SELECT COUNT(*) n FROM users"), verified: n("SELECT COUNT(*) n FROM users WHERE verified_at IS NOT NULL"), suspended: n("SELECT COUNT(*) n FROM users WHERE status='suspended'"), earlyLinked: n("SELECT COUNT(*) n FROM users WHERE early_access=1"), sessions: n("SELECT COUNT(*) n FROM sessions WHERE expires_at>strftime('%s','now')") };
  }
  async registeredEmails(): Promise<string[]> { return this.sql.exec("SELECT email FROM users").toArray().map((r) => String(r.email)); }
  // ---- plans, subscriptions and business identity (EPOST-MO-005); every check of who may call these is in the Worker ----
  async plans(): Promise<Plan[]> { return this.commerce.plans(); }
  async savePlan(plan: Plan): Promise<void> { this.commerce.savePlan(plan); }
  async entitlement(userId: string, fallback?: string) { return this.commerce.entitlement(userId, fallback); }
  async subscription(userId: string) { return { sub: this.commerce.sub(userId), history: this.commerce.history(userId) }; }
  async setSubscription(userId: string, value: Sub): Promise<void> { this.commerce.setSub(userId, value); }
  async planCounts() { return this.commerce.counts(this.sql.exec("SELECT id FROM users").toArray().map((r) => String(r.id))); }
  async requestUpgrade(userId: string, plan: string, note: string): Promise<void> { this.commerce.requestUpgrade(userId, plan, note); }
  async upgradeOf(userId: string) { return this.commerce.upgrade(userId); }
  async upgradeList() { return this.commerce.upgrades() as unknown as { userId: string; email: string; name: string; plan: string; note: string; at: number }[]; }
  async dismissUpgrade(userId: string): Promise<void> { this.commerce.dismissUpgrade(userId); }
  async business(userId: string): Promise<Business | null> { return this.commerce.business(userId); }
  /** The first registration of a business identity. Afterwards only an approved request changes it, and the name never. */
  async lockBusiness(userId: string, value: Business): Promise<boolean> {
    if (this.commerce.business(userId) || !this.userById(userId)) return false;
    this.commerce.setBusiness(userId, value); this.sql.exec("UPDATE users SET type='business', name=? WHERE id=?", value.name.slice(0, 80), userId); this.audit("business_locked", userId); return true;
  }
  async changesOf(userId: string): Promise<Change[]> { return this.commerce.changesOf(userId); }
  async pendingChanges(): Promise<Change[]> { return this.commerce.pendingChanges(); }
  /** Returns the token that proves ownership of a new e-mail address, when one is asked for. */
  async requestChange(userId: string, current: Record<string, string>, proposed: Record<string, string>): Promise<{ id: string; token?: string }> {
    const id = randomToken(12); this.commerce.addChange(id, userId, current, proposed); this.audit("change_requested", userId);
    this.sql.exec("DELETE FROM tokens WHERE user_id=? AND purpose='email'", userId);
    return { id, token: proposed.email ? await this.issue(userId, "email", VERIFY_TTL) : undefined };
  }
  async confirmNewEmail(token: string): Promise<Change | null> {
    const t = this.sql.exec("SELECT * FROM tokens WHERE hash=? AND purpose='email'", await sha256(token)).toArray()[0];
    if (!t || Number(t.expires_at) < now()) return null;
    const open = this.commerce.changesOf(String(t.user_id)).find((c) => c.status === "pending" && c.proposed.email);
    if (!open) return null;
    this.commerce.markEmailVerified(open.id); this.sql.exec("DELETE FROM tokens WHERE user_id=? AND purpose='email'", String(t.user_id)); this.audit("new_email_confirmed", open.userId);
    return this.commerce.change(open.id);
  }
  /** Applies or refuses a pending request, once. */
  async decideChange(id: string, approve: boolean, reason: string): Promise<Result<{ change: Change }>> {
    const change = this.commerce.change(id);
    if (!change || change.status !== "pending") return { ok: false, error: "This request is no longer open.", status: 409 };
    if (approve) {
      const { email, ...details } = change.proposed;
      if (email) {
        if (!change.emailVerified) return { ok: false, error: "The customer has not confirmed the new email address yet.", status: 409 };
        if (this.sql.exec("SELECT 1 FROM users WHERE email=? AND id<>?", email, change.userId).toArray().length) return { ok: false, error: "That email address belongs to another account.", status: 409 };
        this.sql.exec("UPDATE users SET email=? WHERE id=?", email, change.userId); this.sql.exec("DELETE FROM tokens WHERE user_id=?", change.userId);
      }
      const current = this.commerce.business(change.userId);
      if (current && Object.keys(details).length) this.commerce.setBusiness(change.userId, { ...current, ...details, name: current.name });
    }
    this.commerce.close(id, approve ? "approved" : "rejected", reason); this.audit(approve ? "change_approved" : "change_rejected", change.userId);
    return { ok: true, change: this.commerce.change(id)! };
  }
  // ---- test-mode mail outbox (only reachable when the Worker runs with MAIL_MODE=outbox) ----
  async outboxPut(to: string, subject: string, body: string, providerId?: string): Promise<void> { this.sql.exec("INSERT INTO outbox(at,to_email,subject,body,provider_id) VALUES(?,?,?,?,?)", now(), to, subject, body, providerId ?? null); this.sql.exec("DELETE FROM outbox WHERE id < (SELECT MAX(id) FROM outbox) - 200"); }
  async outboxList(to: string): Promise<{ subject: string; body: string; providerId: string | null }[]> { return this.sql.exec("SELECT subject, body, provider_id FROM outbox WHERE to_email=? ORDER BY id DESC LIMIT 5", to.toLowerCase()).toArray().map((r) => ({ subject: String(r.subject), body: String(r.body), providerId: r.provider_id === null ? null : String(r.provider_id) })); }
  /** Test mode only: make every one-time link and session expired, to test expiry handling. */
  /** Test modes only: forget every fictional account so a remote test run starts clean. */
  async testReset(): Promise<void> { for (const t of ["users", "tokens", "sessions", "rate", "audit", "admin_audit", "outbox"]) this.sql.exec(`DELETE FROM ${t}`); this.sql.exec("DELETE FROM meta WHERE k<>'budget'"); this.commerce.reset(); }
  async testExpire(): Promise<void> { this.sql.exec("UPDATE tokens SET expires_at=1"); this.sql.exec("UPDATE sessions SET expires_at=1"); }
}
