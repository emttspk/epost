/// <reference types="@cloudflare/workers-types" />
// Customer account API (/api/*). Every route that reads or writes customer data derives the account from the session cookie only.
import type { Account } from "./account";
import type { Directory, UserRow } from "./directory";
import { earlyKey } from "./forms";
import { existsMail, mailReady, mayRegister, registrationMode, resetMail, sendMail, verifyMail, welcomeMail, type MailEnv } from "./mail";
import { EMAIL, SESSION_COOKIE, clean, cookie, json, sameOrigin, sessionCookie, sha256 } from "./util";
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
const isAdmin = (env: ApiEnv, email: string) => (env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean).includes(email.toLowerCase());
const publicUser = (user: Principal) => ({ id: user.id, email: user.email, name: user.name, type: user.type, role: user.role, verified: user.verified, createdAt: user.created_at });
const GENERIC_REGISTER = "If this address can be registered, we have sent a confirmation email. Open the link in it to finish. Check your spam folder too.";

export async function principal(request: Request, env: ApiEnv): Promise<{ user: Principal; token: string } | null> {
  const token = cookie(request, SESSION_COOKIE);
  if (!token || token.length < 20 || token.length > 100) return null;
  const user = await directory(env).session(token);
  if (!user) return null;
  return { user: { ...user, role: isAdmin(env, user.email) ? "admin" : "customer" }, token };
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
    const user: Principal = { ...result.user, role: isAdmin(env, result.user.email) ? "admin" : "customer" };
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
  if (path === "dashboard" && method === "GET") return json({ dashboard: await account.dashboard(Math.min(365, Math.max(1, Number(url.searchParams.get("aging")) || 15))) });
  if (path === "activity" && method === "POST") {
    const b = await body(request, 500); if (isResponse(b)) return b;
    if (!(await dir.allow(`act:${user.id}`, 120, 3600))) return json({ error: "Too many attempts." }, 429);
    await account.addActivity(clean(b.type, 30), Number(b.count) || 0);
    return json({ ok: true });
  }

  // ---------- administration (verified administrator addresses only) ----------
  if (path.startsWith("admin/")) {
    if (user.role !== "admin") return json({ error: "Not found." }, 404);
    if (path === "admin/stats" && method === "GET") return json({ stats: await dir.stats() });
    if (path === "admin/users" && method === "GET") {
      const { users, total } = await dir.listUsers(clean(url.searchParams.get("q"), 80), Number(url.searchParams.get("limit")) || 25, Number(url.searchParams.get("offset")) || 0);
      return json({ total, users: users.map((u) => ({ id: u.id, email: u.email, name: u.name, type: u.type, status: u.status, verified: u.verified, createdAt: u.created_at, lastLoginAt: u.last_login_at, earlyAccess: u.early_access })) });
    }
    const status = /^admin\/users\/([A-Za-z0-9_-]{1,40})\/status$/u.exec(path);
    if (status && method === "POST") {
      const b = await body(request); if (isResponse(b)) return b;
      if (status[1] === user.id) return json({ error: "You cannot change your own status." }, 400);
      if (b.status !== "active" && b.status !== "suspended") return json({ error: "Invalid status." }, 400);
      const updated = await dir.setStatus(status[1], b.status);
      return updated ? json({ ok: true, status: updated.status }) : json({ error: "Not found." }, 404);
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
