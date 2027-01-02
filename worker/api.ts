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
import { LOCKED, cleanBusiness, commercialAdmin, commercialApi, confirmEmailChange, entitlementOf, featureOf, lockProfiles } from "./commercial-api";
import { allows } from "../site/plans.js";
import { BLOB_NAMES, EXTRA_LAYOUTS, MAX_BLOB_BYTES, STANDARD_LAYOUT, ValidationError, validateBlob, type BlobName } from "./validate";

export interface ApiEnv extends MailEnv {
  EPOST_FORMS?: KVNamespace;
  ACCOUNT: DurableObjectNamespace<Account>;
  /** Comma-separated administrator e-mail addresses (Worker secret, never in Git). Administrators must also have a verified address. */
  ADMIN_EMAILS?: string;
  PUBLIC_ORIGIN?: string;
  STAGING_KEY?: string;
  /** Rows per UTC day that large writes may use (staging: every write). The rest of the account's daily limit stays free for sign-in. */
  DAILY_BULK_ROWS?: string;
}
export type Principal = UserRow & { role: "customer" | "admin" };
const directory = (env: ApiEnv) => env.DIRECTORY.get(env.DIRECTORY.idFromName("main"));
const accountOf = (env: ApiEnv, user: UserRow) => env.ACCOUNT.get(env.ACCOUNT.idFromName(user.id));
const listedAdmins = (env: ApiEnv) => (env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
async function roleOf(env: ApiEnv, user: { email: string; verified: boolean }): Promise<"customer" | "admin"> {
  const email = user.email.toLowerCase(), listed = listedAdmins(env);
  return user.verified && listed.includes(email) && (await directory(env).activeAdmins(listed)).includes(email) ? "admin" : "customer";
}
const layoutsOf = (user: UserRow): string[] => [STANDARD_LAYOUT, ...EXTRA_LAYOUTS.filter((id) => user.layouts.includes(id))];
const publicUser = (user: Principal) => ({ id: user.id, email: user.email, name: user.name, type: user.type, role: user.role, verified: user.verified, createdAt: user.created_at, layouts: layoutsOf(user) });
/** The same answer for new, waiting and existing addresses: the e-mail itself tells its owner which case applies. */
const GENERIC_REGISTER = "Application submitted successfully. Check your email to verify your ePost account.";
const QUOTA_MESSAGE = "Today's capacity for large uploads is used up. Nothing was lost; please continue after 5:00 am Pakistan time.";

export const SUMMARY_EMAILS_OFF = "Shipment summary emails are switched off. Your dashboard shows aging notifications instead.";

export async function principal(request: Request, env: ApiEnv): Promise<{ user: Principal; token: string } | null> {
  const token = cookie(request, SESSION_COOKIE);
  if (!token || token.length < 20 || token.length > 100) return null;
  const user = await directory(env).session(token);
  if (!user) return null;
  return { user: { ...user, role: await roleOf(env, user) }, token };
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

  const quota = () => json({ error: QUOTA_MESSAGE, code: "quota" }, 503, { "retry-after": "3600" });
  const mayWrite = (rows: number) => dir.spend(rows, Number(env.DAILY_BULK_ROWS) || 75_000);
  // Private staging shares the daily limit of the account with the live site, so there every write counts against its own small budget.
  if (env.STAGING_KEY && method !== "GET" && method !== "HEAD" && !(await mayWrite(4))) return quota();

  // EPOST-006A owner decision (permanent protocol): shipment summary e-mails are OFF — no on-demand or scheduled summaries, for anyone.
  if (path === "summary" || path.startsWith("summary/")) return json({ error: SUMMARY_EMAILS_OFF }, 410);
  if (path === "config" && method === "GET") return json({ registration: mailReady(env) && registrationMode(env) !== "closed", billing: false });
  if (path === "plans" && method === "GET") return json({ plans: (await dir.plans()).filter((p) => p.active), billing: false });

  // ---------- public authentication endpoints ----------
  if (path === "auth/register" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (clean(b.website, 50)) return json({ message: GENERIC_REGISTER, mail: true }); // honeypot
    const email = clean(b.email, 160).toLowerCase();
    if (!mayRegister(env, email)) return json({ error: "Registration is not open yet. Join early access and we will tell you when it opens." }, 503);
    if (b.terms !== true) return json({ error: "Please accept the terms and privacy policy." }, 400);
    if (!(await dir.allow(`reg:${ip}`, 5, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    if (!EMAIL.test(email)) return json({ error: "Please enter a valid email address." }, 400);
    const earlyRecord = env.EPOST_FORMS ? await env.EPOST_FORMS.get(await earlyKey(email)) : null;
    const business = b.type === "business" ? cleanBusiness(b, clean(b.name, 80)) : undefined;
    if (typeof business === "string") return json({ error: business }, 400);
    const result = await dir.register({ email, password: typeof b.password === "string" ? b.password : "", type: clean(b.type, 20), name: clean(b.name, 80), earlyAccess: Boolean(earlyRecord), business });
    if (!result.ok) return json({ error: result.error }, result.status ?? 400);
    const site = origin(env, url);
    // Every accepted application hands exactly one message to the mail service, so `mail` says nothing about the address.
    const sent = await sendMail(env, { to: email, ...(result.token ? verifyMail(site, result.token) : existsMail(site)) });
    if (earlyRecord && env.EPOST_FORMS && !result.existing) await env.EPOST_FORMS.put(await earlyKey(email), JSON.stringify({ ...JSON.parse(earlyRecord), accountLinkedAt: new Date().toISOString() }));
    return json({ message: GENERIC_REGISTER, mail: sent.ok });
  }
  if (path === "auth/resend" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!mailReady(env)) return json({ error: "Email is not available right now." }, 503);
    if (!(await dir.allow(`resend:${ip}`, 5, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const email = clean(b.email, 160).toLowerCase();
    if (EMAIL.test(email) && (await dir.allow(`resend-to:${await sha256(email)}`, 3, 3600))) { const r = await dir.resend(email); if (r) await sendMail(env, { to: email, ...verifyMail(origin(env, url), r.token) }); }
    return json({ message: "If this address is waiting for confirmation, a new email is on its way. Only the link in the newest email works." });
  }
  if (path === "auth/verify" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`verify:${ip}`, 20, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const result = await dir.verify(typeof b.token === "string" ? b.token.slice(0, 100) : "");
    if (!result.ok) return json({ error: result.error, code: result.code }, result.status ?? 400);
    if (!result.already) await sendMail(env, { to: result.email, ...welcomeMail(origin(env, url), result.name) });
    return json({ message: "Your email address is confirmed. You can sign in now.", already: result.already });
  }
  if (path === "auth/login" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    const email = clean(b.email, 160).toLowerCase();
    if (!(await dir.allow(`login:${ip}`, 20, 900)) || !(await dir.allow(`login-user:${await sha256(email + ip)}`, 6, 900))) return json({ error: "Too many sign-in attempts. Please wait 15 minutes and try again." }, 429);
    const result = await dir.login(email, typeof b.password === "string" ? b.password.slice(0, 200) : "");
    if (!result.ok) return json({ error: result.error }, result.status ?? 401);
    await accountOf(env, result.user).addActivity("login");
    const user: Principal = { ...result.user, role: await roleOf(env, result.user) };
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

  if (path === "auth/email-change" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`verify:${ip}`, 20, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    return confirmEmailChange(env, dir, typeof b.token === "string" ? b.token.slice(0, 100) : "");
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
    // The account type is fixed at registration, and a registered business name never changes (EPOST-MO-005).
    const name = typeof b.name === "string" ? clean(b.name, 80) : undefined;
    if (user.type === "business" && name !== undefined && name !== user.name) return json({ error: "The registered business name cannot be changed.", code: "locked" }, 403);
    const updated = await dir.updateUser(user.id, { name: name || undefined });
    return json({ user: updated ? publicUser({ ...updated, role: user.role }) : null });
  }
  if (path === "me/password" && method === "POST") {
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`pw:${user.id}`, 5, 900))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const result = await dir.changePassword(user.id, typeof b.current === "string" ? b.current : "", typeof b.next === "string" ? b.next : "", session.token);
    return result.ok ? json({ message: "Password changed. Other devices were signed out." }) : json({ error: result.error }, result.status ?? 400);
  }
  // An administrator may clear the records of their own account, never another's; the password is asked again.
  if (path === "me/clear-records" && method === "POST") {
    if (user.role !== "admin" || !user.verified) return json({ error: "Not found." }, 404);
    const b = await body(request); if (isResponse(b)) return b;
    if (!(await dir.allow(`clear:${user.id}`, 5, 900))) return json({ error: "Too many attempts. Please try again later." }, 429);
    if (!(await dir.passwordMatches(user.id, typeof b.password === "string" ? b.password : ""))) return json({ error: "Your password is not correct." }, 403);
    await account.clearRecords();
    await dir.adminLog(user.id, "clear_own_records");
    return json({ message: "Your records were cleared. Your account, sender profiles and column matches are kept." });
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

  const handled = await commercialApi(request, env, url, path, user, dir, account, body);
  if (handled) return handled;
  // Paid features are refused here, whatever the page shows. Nothing is deleted: the records are there again when the plan allows them.
  const feature = featureOf(path), plan = feature || path === "dashboard" || /^batches\/[^/]+\/state$/u.test(path) ? await entitlementOf(env, dir, user) : undefined;
  if (feature && plan && !allows(plan, feature)) return json({ error: LOCKED, code: "plan" }, 403);
  if (path.startsWith("data/")) {
    const name = path.slice(5) as BlobName;
    if (!BLOB_NAMES.includes(name)) return json({ error: "Not found." }, 404);
    const mayUse = (value: unknown) => name !== "labelPrefs" || value === null || layoutsOf(user).includes(String((value as { layout?: string }).layout));
    if (method === "GET") {
      const registered = name === "profiles" || name === "business" ? await dir.business(user.id) : null;
      let value: unknown = await account.getBlob(name);
      if (registered && name === "profiles") value = lockProfiles(value, registered, user.email);
      if (registered && name === "business") value = { ...(value as object), businessName: registered.name, phone: registered.phone, city: registered.city, province: registered.province };
      return json({ value: mayUse(value) ? value : { ...(value as object), layout: STANDARD_LAYOUT } }); // a permission that was withdrawn
    }
    if (method === "PUT") {
      const b = await body(request, MAX_BLOB_BYTES); if (isResponse(b)) return b;
      try {
        let value: unknown = validateBlob(name, b.value);
        const registered = name === "profiles" || name === "business" ? await dir.business(user.id) : null;
        if (registered && name === "profiles") value = lockProfiles(value, registered, user.email);
        if (registered && name === "business") value = { ...(value as object), businessName: registered.name, phone: registered.phone, city: registered.city, province: registered.province };
        if (!mayUse(value)) return json({ error: "This label size is not enabled for your account." }, 403);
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
    const r = await account.shipAdd(b, b.reforward === true, plan!.trackedMonth);
    return r.ok ? json({ record: r.record }, 201) : failure(r);
  }
  if (path === "shipments/import" && method === "POST") {
    const b = await body(request, 600_000); if (isResponse(b)) return b;
    if (!Array.isArray(b.rows) || b.rows.length === 0 || b.rows.length > core.IMPORT_BATCH) return json({ error: `Send between 1 and ${core.IMPORT_BATCH} rows per request.` }, 422);
    if (!(await dir.allow(`imp:${user.id}`, 400, 3600))) return json({ error: "Too many imports. Please try again later." }, 429);
    if (b.dryRun !== true && !(await mayWrite((b.onDuplicate === "update" ? 12 : 4) * b.rows.length + 4))) return quota();
    return json({ result: await account.shipImport(b.rows, { onDuplicate: String(b.onDuplicate ?? "skip"), onReforward: String(b.onReforward ?? "skip"), dryRun: b.dryRun === true, batch: typeof b.batch === "string" && BATCH_ID.test(b.batch) ? b.batch : undefined }, plan!.trackedMonth) });
  }
  if (path === "shipments/status-import" && method === "POST") {
    const b = await body(request, 300_000); if (isResponse(b)) return b;
    if (!Array.isArray(b.updates) || b.updates.length === 0 || b.updates.length > core.IMPORT_BATCH) return json({ error: `Send between 1 and ${core.IMPORT_BATCH} rows per request.` }, 422);
    const updates = (b.updates as Record<string, unknown>[]).map((u) => ({ article: clean(u.article, 40), status: clean(u.status, 20), asOf: clean(u.asOf, 10), booked: clean(u.booked, 10) })).filter((u) => u.article && core.STATUSES.includes(u.status));
    if (b.dryRun !== true && !(await mayWrite(4 * updates.length + 4))) return quota();
    return json({ result: await account.shipStatusImport(updates, b.dryRun === true) });
  }
  // ---------- payments (records only: nothing here moves money) ----------
  if (path === "payments/import" && method === "POST") {
    const b = await body(request, 300_000); if (isResponse(b)) return b;
    if (!Array.isArray(b.rows) || b.rows.length === 0 || b.rows.length > core.IMPORT_BATCH) return json({ error: `Send between 1 and ${core.IMPORT_BATCH} rows per request.` }, 422);
    if (!(await dir.allow(`imp:${user.id}`, 400, 3600))) return json({ error: "Too many imports. Please try again later." }, 429);
    if (b.dryRun !== true && !(await mayWrite(5 * b.rows.length + 4))) return quota();
    return json({ result: await account.payImport(b.rows as Record<string, unknown>[], b.dryRun === true) });
  }
  if (path === "payments/export" && method === "GET") {
    if (!(await dir.allow(`exp:${user.id}`, 30, 3600))) return json({ error: "Too many exports. Please try again later." }, 429);
    return new Response(core.toCsv(core.RECEIPT_HEADER, await account.payExport() as unknown[][]), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="epost-payment-history.csv"', "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  const pay = /^payments\/([A-Za-z0-9_-]{8,64})$/u.exec(path);
  if (pay && method === "GET") { const r = await account.payGet(pay[1]); return r ? json(r) : json({ error: "Not found." }, 404); }
  if (pay && method === "POST") {
    const b = await body(request, 2000); if (isResponse(b)) return b;
    if (!(await dir.allow(`ship:${user.id}`, 600, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
    const r = await account.pay(pay[1], b);
    return r.ok ? json({ record: r.record }) : failure(r);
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
    if (part === "state" && !seq && method === "GET") return json({ rows: allows(plan!, "tracking") ? await account.batchState(id) : [] });
    if (part === "chunks" && seq && method === "PUT") {
      const b = await body(request, 700_000); if (isResponse(b)) return b;
      if (!(await dir.allow(`chunk:${user.id}`, 2000, 3600))) return json({ error: "Too many attempts. Please try again later." }, 429);
      if (!(await mayWrite(4))) return quota();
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
  if (ship && method === "DELETE") {
    const r = await account.shipRemove(ship[1]);
    return r === "history" ? json({ error: "This shipment has a payment history and is kept. Set its status to Cancelled instead.", code: "history" }, 409) : r ? json({ ok: true }) : json({ error: "Not found." }, 404);
  }
  if (path === "complaints/eligible" && method === "GET") return json(await account.complaintEligible(query()));
  if (path === "complaints" && method === "GET") return json(await account.complaintList());
  if (path === "complaints" && method === "POST") {
    const b = await body(request, 8000); if (isResponse(b)) return b;
    const r = await account.complaintCreate({ kind: clean(b.kind, 20), shipmentIds: Array.isArray(b.shipmentIds) ? b.shipmentIds.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{8,64}$/u.test(x)) : [], reason: typeof b.reason === "string" ? b.reason : "" }, plan!.complaintsMonth);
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
  if (path === "dashboard" && method === "GET") {
    const dashboard = await account.dashboard(Math.min(365, Math.max(1, Number(url.searchParams.get("aging")) || 15)), allows(plan!, "tracking"));
    // A plan without tracking shows no figures from stored shipments (they are kept, not shown).
    if (allows(plan!, "tracking")) return json({ dashboard });
    const none = { count: 0, amount: 0 }, t = dashboard.tracking;
    return json({ dashboard: { ...dashboard, locked: true, shipments: { total: 0, inTransit: 0, delivered: 0, returned: 0, notChecked: 0, aging: 0, agingDays: dashboard.shipments.agingDays }, payments: { pendingCount: 0, pendingAmount: 0 }, hasData: { ...dashboard.hasData, shipments: false }, tracking: { ...t, total: 0, awaiting: 0, delivered: 0, returned: 0, pendingVerification: 0, alerts: 0, followUpsDue: 0, bands: t.bands.map(() => 0), outstanding: none, received: none, conflict: none, complaints: { draft: 0, approved: 0, submitted: 0, closed: 0 } } } });
  }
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
    const managed = await commercialAdmin(request, env, path, user, dir, body);
    if (managed) return managed;
    const admins = await dir.activeAdmins(listedAdmins(env)), isAdminEmail = (email: string) => admins.includes(email.toLowerCase());
    if (path === "admin/stats" && method === "GET") return json({ stats: await dir.stats() });
    if (path === "admin/overview" && method === "GET") {
      await dir.adminLog(user.id, "view_overview");
      // The owner's verified session has really opened the console: from now on every other listed administrator is an ordinary customer.
      if (user.email.toLowerCase() === listedAdmins(env)[0] && (await dir.proveOwner(user.email.toLowerCase()))) {
        await dir.adminLog(user.id, "ownership_confirmed");
        await env.EPOST_FORMS?.put("ops:owner-proven", new Date().toISOString()); // a time stamp only, readable from the command line
      }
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
      const plans = await Promise.all(users.map(async (u) => { const p = await entitlementOf(env, dir, u); return { id: p.id, name: p.name, expires: p.expires, trial: p.trial, expired: p.expired }; }));
      return json({ total, users: users.map((u, i) => ({ id: u.id, email: u.email, name: u.name, type: u.type, status: u.status, verified: u.verified, createdAt: u.created_at, lastLoginAt: u.last_login_at, earlyAccess: u.early_access, admin: isAdminEmail(u.email), layouts: layoutsOf(u), plan: plans[i], usage: { shipments: usage[i].shipments, labels: usage[i].labelsPrepared, moneyOrders: usage[i].moneyOrdersPrepared, complaints: usage[i].complaintsPrepared } })) });
    }
    if (path === "admin/audit" && method === "GET") { await dir.adminLog(user.id, "view_audit"); return json({ entries: await dir.adminLogList(100) }); }
    const target = /^admin\/users\/([A-Za-z0-9_-]{1,40})\/(status|resend|signout|layouts)$/u.exec(path);
    if (target && method === "POST") {
      const [, id, action] = target;
      const subject = await dir.userById2(id);
      if (!subject) return json({ error: "Not found." }, 404);
      if (action === "layouts") { // a print option, not a privilege: allowed for every account
        const b = await body(request); if (isResponse(b)) return b;
        if (!Array.isArray(b.layouts) || b.layouts.some((l) => !EXTRA_LAYOUTS.includes(l as never))) return json({ error: "Unknown label layout." }, 400);
        const updated = await dir.setLayouts(id, EXTRA_LAYOUTS.filter((l) => (b.layouts as unknown[]).includes(l)));
        await dir.adminLog(user.id, b.layouts.length ? "allow_custom_layout" : "remove_custom_layout", id);
        return updated ? json({ ok: true, layouts: layoutsOf(updated) }) : json({ error: "Not found." }, 404);
      }
      if (id === user.id) return json({ error: "You cannot change your own account here." }, 400);
      if (isAdminEmail(subject.email)) return json({ error: "Administrator accounts cannot be changed from the console." }, 403);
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
