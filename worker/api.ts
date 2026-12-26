/// <reference types="@cloudflare/workers-types" />
// Customer account API (/api/*). Every route that reads or writes customer data derives the account from the session cookie only.
import type { Account } from "./account";
import type { Directory, UserRow } from "./directory";
import { earlyKey } from "./forms";
import { existsMail, mailReady, mayRegister, registrationMode, resetMail, sendMail, verifyMail, welcomeMail, type MailEnv } from "./mail";
import { EMAIL, SECURITY_HEADERS, SESSION_COOKIE, clean, cookie, json, sameOrigin, sessionCookie, sha256 } from "./util";
import { BATCH_ID } from "../site/batch-schema.js";
import * as core from "../site/ship-core.js";
import { usageFor } from "./admin-usage";
import { BLOB_NAMES, MAX_BLOB_BYTES, ValidationError, validateBlob, type BlobName } from "./validate";

export interface ApiEnv extends MailEnv {
  EPOST_FORMS?: KVNamespace;
  ACCOUNT: DurableObjectNamespace<Account>;
  /** Comma-separated administrator e-mail addresses (Worker secret, never in Git). Administrators must also have a verified address. */
  ADMIN_EMAILS?: string;
  PUBLIC_ORIGIN?: string;
}
export type Principal = UserRow & { role: "customer" | "admin" };
const directory = (env: ApiEnv) => env.DIRECTORY.get(env.DIRECTORY.idFromName("main"));
const accountOf = (env: ApiEnv, user: UserRow) => env.ACCOUNT.get(env.ACCOUNT.idFromName(user.id));
const isAdminEmail = (env: ApiEnv, email: string) => (env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean).includes(email.toLowerCase());
const roleOf = (env: ApiEnv, user: { email: string; verified: boolean }): "customer" | "admin" => (user.verified && isAdminEmail(env, user.email) ? "admin" : "customer");
const publicUser = (user: Principal) => ({ id: user.id, email: user.email, name: user.name, type: user.type, role: user.role, verified: user.verified, createdAt: user.created_at });
const GENERIC_REGISTER = "If this address can be registered, we have sent a confirmation email. Open the link in it to finish. Check your spam folder too.";

export const SUMMARY_EMAILS_OFF = "Shipment summary emails are switched off. Your dashboard shows aging notifications instead.";

export async function principal(request: Request, env: ApiEnv): Promise<{ user: Principal; token: string } | null> {
  const token = cookie(request, SESSION_COOKIE);
  if (!token || token.length < 20 || token.length > 100) return null;
  const user = await directory(env).session(token);
  if (!user) return null;
  return { user: { ...user, role: roleOf(env, user) }, token };
}
const origin = (env: ApiEnv, url: URL) => ((env.MAIL_MODE === "outbox" || env.MAIL_MODE === "outbox+send") ? url.origin : (env.PUBLIC_ORIGIN ?? url.origin));
async function body(request: Request, max = 8000): Promise<Record<string, unknown> | Response> {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return json({ error: "Unsupported request." }, 415);
  const raw = await request.text();
  if (raw.length > max) return json({ error: "The request is too large." }, 413);
  try { const parsed = JSON.parse(raw); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : json({ error: "Invalid request." }, 400); } catch { return json({ error: "Invalid request." }, 400); }
}
const isResponse = (value: unknown): value is Response => value instanceof Response;

export async function handleApi(request: Request, env: ApiEnv, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/api\//u, "").replace(/\/+$/u, "");
  const method = request.method;
  const dir = directory(env);
  // Test mode only (MAIL_MODE=outbox): lets an automated run present many distinct client addresses. Never honoured otherwise.
  const ip = await sha256((env.MAIL_MODE === "outbox" || env.MAIL_MODE === "outbox+send" ? request.headers.get("x-test-client-ip") : null) ?? request.headers.get("cf-connecting-ip") ?? "unknown");
  if (method !== "GET" && method !== "HEAD") {
    if (!sameOrigin(request)) return json({ error: "Request not allowed." }, 403);
  }

  // EPOST-006A owner decision (permanent protocol): shipment summary e-mails are OFF — no on-demand or scheduled summaries, for anyone.
  if (path === "summary" || path.startsWith("summary/")) return json({ error: SUMMARY_EMAILS_OFF }, 410);
  if (path === "config" && method === "GET") return json({ registration: mailReady(env) && registrationMode(env) !== "closed", billing: false });

  // ---------- public authentication endpoints ----------
  if (path === "auth/register" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (clean(b.website, 50)) return json({ message: GENERIC_REGISTER }); // honeypot
    const email = clean(b.email, 160).toLowerCase();
    if (!mayRegister(env, email)) return json({ error: "Registration is not open yet. Join early access and we will tell you when it opens." }, 503);
    if (b.terms !== true) return json({ error: "Please accept the terms and privacy policy." }, 400);
    if (!(await dir.allow(`reg:${ip}`, 5, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    if (!EMAIL.test(email)) return json({ error: "Please enter a valid email address." }, 400);
    const earlyRecord = env.EPOST_FORMS ? await env.EPOST_FORMS.get(await earlyKey(email)) : null;
    const result = await dir.register({ email, password: typeof b.password === "string" ? b.password : "", type: clean(b.type, 20), name: clean(b.name, 80), earlyAccess: Boolean(earlyRecord) });
    if (!result.ok) return json({ error: result.error }, result.status ?? 400);
    const site = origin(env, url);
    if (result.existing === "verified") await sendMail(env, { to: email, ...existsMail(site) });
    else if (result.token) await sendMail(env, { to: email, ...verifyMail(site, result.token) });
    if (earlyRecord && env.EPOST_FORMS && !result.existing) await env.EPOST_FORMS.put(await earlyKey(email), JSON.stringify({ ...JSON.parse(earlyRecord), accountLinkedAt: new Date().toISOString() }));
    return json({ message: GENERIC_REGISTER });
  }
  if (path === "auth/resend" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!mailReady(env)) return json({ error: "Email is not available right now." }, 503);
    if (!(await dir.allow(`resend:${ip}`, 5, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const email = clean(b.email, 160).toLowerCase();
    if (EMAIL.test(email) && (await dir.allow(`resend-to:${await sha256(email)}`, 3, 3600))) { const r = await dir.resend(email); if (r) await sendMail(env, { to: email, ...verifyMail(origin(env, url), r.token) }); }
    return json({ message: "If that address has an unconfirmed account, we have sent a new confirmation email." });
  }
  if (path === "auth/verify" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`verify:${ip}`, 20, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const result = await dir.verify(typeof b.token === "string" ? b.token.slice(0, 100) : "");
    if (!result.ok) return json({ error: result.error }, result.status ?? 400);
    await sendMail(env, { to: result.email, ...welcomeMail(origin(env, url), result.name) });
    return json({ message: "Your email address is confirmed. You can sign in now." });
  }
  if (path === "auth/login" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    const email = clean(b.email, 160).toLowerCase();
    if (!(await dir.allow(`login:${ip}`, 20, 900)) || !(await dir.allow(`login-user:${await sha256(email + ip)}`, 6, 900))) return json({ error: "Too many sign-in attempts. Please wait 15 minutes and try again." }, 429);
    const result = await dir.login(email, typeof b.password === "string" ? b.password.slice(0, 200) : "");
    if (!result.ok) return json({ error: result.error }, result.status ?? 401);
    await accountOf(env, result.user).addActivity("login");
    const user: Principal = { ...result.user, role: roleOf(env, result.user) };
    return json({ user: publicUser(user) }, 200, { "set-cookie": sessionCookie(result.token, 14 * 86400) });
  }
  if (path === "auth/forgot" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!mailReady(env)) return json({ error: "Email is not available right now." }, 503);
    if (!(await dir.allow(`forgot:${ip}`, 5, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const email = clean(b.email, 160).toLowerCase();
    if (EMAIL.test(email) && (await dir.allow(`forgot-to:${await sha256(email)}`, 3, 3600))) { const r = await dir.forgot(email); if (r) await sendMail(env, { to: email, ...resetMail(origin(env, url), r.token) }); }
    return json({ message: "If an account exists for that address, we have sent a password-reset email." });
  }
  if (path === "auth/reset" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`reset:${ip}`, 10, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const result = await dir.reset(typeof b.token === "string" ? b.token.slice(0, 100) : "", typeof b.password === "string" ? b.password : "");
    return result.ok ? json({ message: "Your password was changed. Sign in with the new password." }) : json({ error: result.error }, result.status ?? 400);
  }

  // Test-mode mail outbox: exists only when the Worker is started locally with MAIL_MODE=outbox (never in a deployed configuration).
  const testMode = env.MAIL_MODE === "outbox" || env.MAIL_MODE === "outbox+send";
  if (testMode && path === "_test/outbox" && method === "GET") return json({ messages: await dir.outboxList(clean(url.searchParams.get("to"), 160)) });
  if (testMode && path === "_test/reset" && method === "POST") { await dir.testReset(); return json({ ok: true }); }
  if (testMode && path === "_test/expire" && method === "POST") { await dir.testExpire(); return json({ ok: true }); }

  // ---------- everything below needs a valid session ----------
  const session = await principal(request, env);
  if (path === "auth/logout" && method === "POST") {
    if (session) await dir.logout(session.token);
    return json({ message: "Signed out." }, 200, { "set-cookie": sessionCookie("", 0) });
  }
  if (path === "me" && method === "GET" && !session) return json({ user: null });
  if (!session) return json({ error: "Please sign in." }, 401);
  const { user } = session;
  const account = accountOf(env, user);

  if (path === "me" && method === "GET") return json({ user: publicUser(user) });
  if (path === "me" && method === "PATCH") {
    const b = await body(request); if (isResponse(b)) return b;
    const updated = await dir.updateUser(user.id, { name: typeof b.name === "string" ? clean(b.name, 80) : undefined, type: typeof b.type === "string" ? b.type : undefined });
    return json({ user: updated ? publicUser({ ...updated, role: user.role }) : null });
  }
  if (path === "me/password" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`pw:${user.id}`, 5, 900))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const result = await dir.changePassword(user.id, typeof b.current === "string" ? b.current : "", typeof b.next === "string" ? b.next : "", session.token);
    return result.ok ? json({ message: "Password changed. Other devices were signed out." }) : json({ error: result.error }, result.status ?? 400);
  }
  if (path === "me/delete" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`del:${user.id}`, 5, 900))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const result = await dir.deleteUser(user.id, typeof b.password === "string" ? b.password : "");
    if (!result.ok) return json({ error: result.error }, result.status ?? 400);
    await account.wipe();
    if (env.EPOST_FORMS) await env.EPOST_FORMS.delete(await earlyKey(result.email));
    return json({ message: "Your account and its data were deleted." }, 200, { "set-cookie": sessionCookie("", 0) });
  }
  if (path === "me/export" && method === "GET") return json({ user: publicUser(user), data: await account.exportAll() }, 200, { "content-disposition": 'attachment; filename="epost-my-data.json"' });

  if (path.startsWith("data/")) {
    const name = path.slice(5) as BlobName;
    if (!BLOB_NAMES.includes(name)) return json({ error: "Not found." }, 404);
    if (method === "GET") return json({ value: await account.getBlob(name) });
    if (method === "PUT") {
      const b = await body(request, MAX_BLOB_BYTES); if (isResponse(b)) return b;
      try {
        const value = validateBlob(name, b.value);
        if (!(await account.putBlob(name, value))) return json({ error: "Too much data." }, 413);
        if (name === "profiles") await account.addActivity("profile_saved");
        if (name === "business") await account.addActivity("business_saved");
        return json({ value });
      } catch (error) { return error instanceof ValidationError ? json({ error: error.message }, 422) : json({ error: "Invalid data." }, 400); }
    }
    return json({ error: "Method not allowed." }, 405);
  }
  // ---------- shipments, tracking records, complaints (this customer's own Account object only) ----------
  const failure = (r: { error: string; code?: string; duplicate?: unknown; reforward?: unknown }) => json({ error: r.error, code: r.code, duplicate: r.duplicate, reforward: r.reforward }, r.code === "notfound" ? 404 : r.code ? 409 : 422);
  const query = () => Object.fromEntries([...url.searchParams.entries()].map(([k, v]) => [k, v.slice(0, 80)]));
  if (path === "shipments" && method === "GET") return json(await account.shipList({ ...query(), reforwarded: url.searchParams.get("reforwarded") === "1" }));
  if (path === "shipments/export" && method === "GET") {
    if (!(await dir.allow(`exp:${user.id}`, 30, 3600))) return json({ error: "Too many exports. Please try again later." }, 429);
    const csv = core.toCsv(core.SHIPMENT_HEADER, await account.shipExport({ ...query(), reforwarded: url.searchParams.get("reforwarded") === "1" }) as unknown[][]);
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="epost-shipments.csv"', "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  if (path === "shipments" && method === "POST") {
    const b = await body(request, 4000); if (isResponse(b)) return b;
    if (!(await dir.allow(`ship:${user.id}`, 600, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const r = await account.shipAdd(b, b.reforward === true);
    return r.ok ? json({ record: r.record }, 201) : failure(r);
  }
  if (path === "shipments/import" && method === "POST") {
    const b = await body(request, 600_000); if (isResponse(b)) return b;
    if (!Array.isArray(b.rows) || b.rows.length === 0 || b.rows.length > core.IMPORT_BATCH) return json({ error: `Send between 1 and ${core.IMPORT_BATCH} rows per request.` }, 422);
    if (!(await dir.allow(`imp:${user.id}`, 400, 3600))) return json({ error: "Too many imports. Please try again later." }, 429);
    return json({ result: await account.shipImport(b.rows, { onDuplicate: String(b.onDuplicate ?? "skip"), onReforward: String(b.onReforward ?? "skip"), dryRun: b.dryRun === true, batch: typeof b.batch === "string" && BATCH_ID.test(b.batch) ? b.batch : undefined }) });
  }
  if (path === "shipments/status-import" && method === "POST") {
    const b = await body(request, 300_000); if (isResponse(b)) return b;
    if (!Array.isArray(b.updates) || b.updates.length === 0 || b.updates.length > core.IMPORT_BATCH) return json({ error: `Send between 1 and ${core.IMPORT_BATCH} rows per request.` }, 422);
    const updates = (b.updates as Record<string, unknown>[]).map((u) => ({ article: clean(u.article, 40), status: clean(u.status, 20), asOf: clean(u.asOf, 10), booked: clean(u.booked, 10) })).filter((u) => u.article && core.STATUSES.includes(u.status));
    return json({ result: await account.shipStatusImport(updates, b.dryRun === true) });
  }
  // ---------- saved import batches (this customer's own Account object only) ----------
  if (path === "batches" && method === "GET") return json({ batches: await account.batchList() });
  const batch = /^batches\/([A-Za-z0-9-]{8,64})(?:\/(chunks|state)(?:\/(\d{1,3}))?)?$/u.exec(path);
  if (batch) {
    const [, id, part, seq] = batch;
    if (!part && method === "PUT") {
      const b = await body(request, 1000); if (isResponse(b)) return b;
      if (!(await dir.allow(`batch:${user.id}`, 200, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
      const r = await account.batchPut(id, b);
      return r.ok ? json({ batch: r.batch }) : json({ error: r.error, code: r.code }, r.code ? 409 : 422);
    }
    if (!part && method === "DELETE") return (await account.batchRemove(id)) ? json({ ok: true }) : json({ error: "Not found." }, 404);
    if (part === "state" && !seq && method === "GET") return json({ rows: await account.batchState(id) });
    if (part === "chunks" && seq && method === "PUT") {
      const b = await body(request, 700_000); if (isResponse(b)) return b;
      if (!(await dir.allow(`chunk:${user.id}`, 2000, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
      const r = await account.batchPutChunk(id, Number(seq), b.rows);
      return r.ok ? json({ ok: true }) : json({ error: r.error, code: r.code }, r.code === "notfound" ? 404 : 422);
    }
    if (part === "chunks" && !seq && method === "GET") {
      const r = await account.batchRead(id, Math.max(0, Math.floor(Number(url.searchParams.get("from")) || 0)));
      return r ? new Response(`{"chunks":[${r.chunks.join(",")}],"next":${r.next}}`, { headers: { "content-type": "application/json; charset=utf-8", ...SECURITY_HEADERS } }) : json({ error: "Not found." }, 404);
    }
    return json({ error: "Method not allowed." }, 405);
  }
  const ship = /^shipments\/([A-Za-z0-9_-]{8,64})$/u.exec(path);
  if (ship && method === "PATCH") {
    const b = await body(request, 4000); if (isResponse(b)) return b;
    const r = await account.shipUpdate(ship[1], b);
    return r.ok ? json({ record: r.record }) : failure(r);
  }
  if (ship && method === "DELETE") return (await account.shipRemove(ship[1])) ? json({ ok: true }) : json({ error: "Not found." }, 404);
  if (path === "complaints/eligible" && method === "GET") return json(await account.complaintEligible(query()));
  if (path === "complaints" && method === "GET") return json(await account.complaintList());
  if (path === "complaints" && method === "POST") {
    const b = await body(request, 8000); if (isResponse(b)) return b;
    const r = await account.complaintCreate({ kind: clean(b.kind, 20), shipmentIds: Array.isArray(b.shipmentIds) ? b.shipmentIds.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{8,64}$/u.test(x)) : [], reason: typeof b.reason === "string" ? b.reason : "" });
    return r.ok ? json({ complaint: r.complaint }, 201) : failure(r);
  }
  const cmp = /^complaints\/([A-Za-z0-9_-]{8,64})(?:\/(approve|record|close))?$/u.exec(path);
  if (cmp) {
    const [, id, action] = cmp;
    if (!action && method === "DELETE") return (await account.complaintDelete(id)) ? json({ ok: true }) : json({ error: "Only a draft can be deleted." }, 409);
    if (method === "PATCH" && !action) { const b = await body(request, 8000); if (isResponse(b)) return b; const r = await account.complaintEdit(id, b); return r.ok ? json({ complaint: r.complaint }) : failure(r); }
    if (method === "POST" && action) {
      const b = await body(request, 2000); if (isResponse(b)) return b;
      const r = action === "approve" ? await account.complaintApprove(id) : action === "record" ? await account.complaintRecord(id, b) : await account.complaintClose(id, clean(b.note, 300));
      return r.ok ? json({ complaint: r.complaint }) : failure(r);
    }
  }
  if (path === "dashboard" && method === "GET") return json({ dashboard: await account.dashboard(Math.min(365, Math.max(1, Number(url.searchParams.get("aging")) || 15))) });
  if (path === "activity" && method === "POST") {
    const b = await body(request, 500); if (isResponse(b)) return b;
    if (!(await dir.allow(`act:${user.id}`, 120, 3600))) return json({ error: "Too many attempts." }, 429);
    await account.addActivity(clean(b.type, 30), Number(b.count) || 0);
    return json({ ok: true });
  }

  // ---------- administration (verified administrator addresses only; every request is rate-limited and logged) ----------
  if (path.startsWith("admin/")) {
    if (user.role !== "admin" || !user.verified) return json({ error: "Not found." }, 404);
    if (!(await dir.allow(`admin:${user.id}`, 600, 3600))) return json({ error: "Too many requests." }, 429);
    const usageOf = (id: string) => usageFor(env.ACCOUNT, id);
    if (path === "admin/stats" && method === "GET") return json({ stats: await dir.stats() });
    if (path === "admin/overview" && method === "GET") {
      await dir.adminLog(user.id, "view_overview");
      const ids = await dir.userIds(500), total = { customers: ids.length, withShipments: 0, active30d: 0, shipments: 0, labelsPrepared: 0, moneyOrdersPrepared: 0, complaintsPrepared: 0, complaintsSubmitted: 0 };
      for (let i = 0; i < ids.length; i += 25) for (const u of await Promise.all(ids.slice(i, i + 25).map(usageOf))) {
        total.shipments += u.shipments; total.labelsPrepared += u.labelsPrepared; total.moneyOrdersPrepared += u.moneyOrdersPrepared; total.complaintsPrepared += u.complaintsPrepared; total.complaintsSubmitted += u.complaints.submitted ?? 0;
        if (u.shipments > 0) total.withShipments++; if (u.lastActivityAt && u.lastActivityAt > Date.now() / 1000 - 30 * 86400) total.active30d++;
      }
      return json({ stats: await dir.stats(), usage: total, billing: false, limited: ids.length >= 500 });
    }
    if (path === "admin/users" && method === "GET") {
      await dir.adminLog(user.id, "view_users");
      const { users, total } = await dir.listUsers(clean(url.searchParams.get("q"), 80), Number(url.searchParams.get("limit")) || 25, Number(url.searchParams.get("offset")) || 0);
      const usage = await Promise.all(users.map((u) => usageOf(u.id)));
      return json({ total, users: users.map((u, i) => ({ id: u.id, email: u.email, name: u.name, type: u.type, status: u.status, verified: u.verified, createdAt: u.created_at, lastLoginAt: u.last_login_at, earlyAccess: u.early_access, admin: isAdminEmail(env, u.email), usage: { shipments: usage[i].shipments, labels: usage[i].labelsPrepared, moneyOrders: usage[i].moneyOrdersPrepared, complaints: usage[i].complaintsPrepared } })) });
    }
    if (path === "admin/audit" && method === "GET") { await dir.adminLog(user.id, "view_audit"); return json({ entries: await dir.adminLogList(100) }); }
    const target = /^admin\/users\/([A-Za-z0-9_-]{1,40})\/(status|resend|signout)$/u.exec(path);
    if (target && method === "POST") {
      const [, id, action] = target;
      const subject = await dir.userById2(id);
      if (!subject) return json({ error: "Not found." }, 404);
      if (id === user.id) return json({ error: "You cannot change your own account here." }, 400);
      if (isAdminEmail(env, subject.email)) return json({ error: "Administrator accounts cannot be changed from the console." }, 403);
      if (action === "status") {
        const b = await body(request); if (isResponse(b)) return b;
        if (b.status !== "active" && b.status !== "suspended") return json({ error: "Invalid status." }, 400);
        const updated = await dir.setStatus(id, b.status);
        await dir.adminLog(user.id, b.status === "suspended" ? "suspend_user" : "restore_user", id);
        return updated ? json({ ok: true, status: updated.status }) : json({ error: "Not found." }, 404);
      }
      if (action === "signout") { const n = await dir.signOutEverywhere(id); await dir.adminLog(user.id, "signout_user", id); return json({ ok: true, sessionsEnded: n }); }
      if (!mailReady(env)) return json({ error: "Email is not available right now." }, 503);
      if (subject.verified) return json({ error: "This address is already confirmed." }, 409);
      if (!(await dir.allow(`resend-to:${await sha256(subject.email)}`, 3, 3600))) return json({ error: "Too many attempts for this address." }, 429);
      const r = await dir.resend(subject.email); if (r) await sendMail(env, { to: subject.email, ...verifyMail(origin(env, url), r.token) });
      await dir.adminLog(user.id, "resend_verification", id);
      return json({ ok: true });
    }
    if (path === "admin/early" && method === "GET") {
      if (!env.EPOST_FORMS) return json({ entries: [] });
      const registered = new Set((await dir.registeredEmails()).map((e) => e.toLowerCase()));
      const list = await env.EPOST_FORMS.list({ prefix: "early:", limit: 200 });
      const entries = [];
      for (const key of list.keys) { const value = await env.EPOST_FORMS.get(key.name); if (value) { const r = JSON.parse(value) as Record<string, string>; entries.push({ email: r.email, business: r.business, interest: r.interest, consentAt: r.consentAt, registered: registered.has(String(r.email).toLowerCase()) }); } }
      return json({ entries });
    }
  }
  return json({ error: "Not found." }, 404);
}
