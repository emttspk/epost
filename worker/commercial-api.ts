/// <reference types="@cloudflare/workers-types" />
// Plans, usage, duplicate files, registered business identity and their administration (EPOST-MO-005). The account always comes from the session;
// a customer can read their plan and ask for changes, and only a verified administrator can change a plan, an allowance or a registered detail.
import { LIMIT_KEYS, allows, cleanPlan, dayPK, periodOf, type Effective, type Sub } from "../site/plans.js";
import type { ApiEnv, Principal } from "./api";
import { BUSINESS_FIELDS, type Business } from "./commerce";
import type { Account } from "./account";
import type { Directory } from "./directory";
import { mayRegister, sendMail } from "./mail";
import { USAGE_KEY } from "./usage";
import { EMAIL, clean, json } from "./util";

export const LOCKED = "Available on paid plans.";
export const MAX_CLAIM = 60_000; // a technical ceiling per job, above any plan's print job
type Body = (request: Request, max?: number) => Promise<Record<string, unknown> | Response>;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const CNIC = /\d{5}[-\s]?\d{7}[-\s]?\d/u;
export const testMode = (env: ApiEnv) => env.MAIL_MODE === "outbox" || env.MAIL_MODE === "outbox+send";
/** New and unassigned accounts are on Free. In the command-line test modes only, test accounts are on Platinum unless their address starts with "free-". */
export const fallbackPlan = (env: ApiEnv, email: string) => (testMode(env) && !email.startsWith("free-") ? "platinum" : "free");
/** Owner, 2027-01-01: an administrator (a confirmed address listed in the ADMIN_EMAILS secret; never written in the code) has every feature and no allowance. */
const ADMIN_PLAN: Effective = { id: "admin", name: "Administrator (no limits)", price: 0, labelsBatch: null, labelsMonth: null, moneyBatch: null, moneyMonth: null, trackedMonth: null, complaintsMonth: null, payments: true, priority: true, fairUse: false, active: true, expired: false, trial: false, expires: "" };
const isAdmin = (env: ApiEnv, user: { email: string; verified: boolean | number }) => Boolean(user.verified) && (env.ADMIN_EMAILS ?? "").toLowerCase().split(",").some((a) => a.trim() === user.email.toLowerCase());
export const entitlementOf = async (env: ApiEnv, dir: DurableObjectStub<Directory>, user: { id: string; email: string; verified: boolean | number }): Promise<Effective> => (isAdmin(env, user) ? ADMIN_PLAN : ((await dir.entitlement(user.id, fallbackPlan(env, user.email))) as Effective));

/** The registered details as the customer may state them, or a message saying what is missing. */
export function cleanBusiness(input: Record<string, unknown>, name: string): Business | string {
  const out: Business = { name: name.trim().slice(0, 80), address: clean(input.address, 200), city: clean(input.city, 60), province: clean(input.province, 60), postalCode: clean(input.postalCode, 10), phone: clean(input.phone, 20), whatsapp: clean(input.whatsapp ?? input.messaging, 20) };
  if (!out.name) return "Enter the registered business name.";
  if (!out.address || !out.city) return "Enter the registered business address and city.";
  if (!/^\+?[\d\s-]{10,20}$/u.test(out.phone)) return "Enter the business contact number.";
  if (out.whatsapp && !/^\+?[\d\s-]{10,20}$/u.test(out.whatsapp)) return "The WhatsApp number is not a telephone number.";
  if (Object.values(out).some((v) => CNIC.test(v.replace(/^\+?92/u, "")))) return "Do not enter a national ID number (CNIC).";
  return out;
}
/** Every sender profile of a registered business prints the registered identity, whatever was typed or stored before. */
export function lockProfiles(value: unknown, business: Business, email: string): { activeId: string; profiles: Record<string, unknown>[] } {
  const stored = (value ?? {}) as { activeId?: string; profiles?: Record<string, unknown>[] };
  const list = stored.profiles?.length ? stored.profiles : [{ id: "registered", title: business.name }];
  const profiles = list.map((p) => ({ id: p.id, title: p.title ?? business.name, businessName: business.name, senderName: business.name, address: business.address, city: business.city, district: "", province: business.province, postalCode: business.postalCode, telephone: business.phone, email, custom: [] }));
  return { activeId: profiles.some((p) => p.id === stored.activeId) ? String(stored.activeId) : String(profiles[0].id), profiles };
}
/** Which paid feature an API path belongs to (undefined: open to every signed-in customer). */
export function featureOf(path: string): "tracking" | "complaints" | "payments" | undefined {
  if (path === "complaints" || path.startsWith("complaints/")) return "complaints";
  if (path === "payments" || path.startsWith("payments/")) return "payments";
  if (path === "shipments" || path.startsWith("shipments/") || path === "data/shipments") return "tracking";
  return undefined;
}

export async function planSummary(env: ApiEnv, dir: DurableObjectStub<Directory>, account: DurableObjectStub<Account>, user: Principal) {
  const plan = await entitlementOf(env, dir, user);
  return { plan, period: periodOf(), usage: await account.usageNow(), plans: (await dir.plans()).filter((p) => p.active), upgrade: await dir.upgradeOf(user.id), locked: (["tracking", "complaints", "payments"] as const).filter((f) => !allows(plan, f)) };
}

/** Customer routes. Returns undefined when the path is not one of them. */
export async function commercialApi(request: Request, env: ApiEnv, url: URL, path: string, user: Principal, dir: DurableObjectStub<Directory>, account: DurableObjectStub<Account>, body: Body): Promise<Response | undefined> {
  const method = request.method, is = (r: unknown): r is Response => r instanceof Response;
  if (path === "me/plan" && method === "GET") return json(await planSummary(env, dir, account, user));
  if (path === "me/upgrade" && method === "POST") {
    const b = await body(request, 1000); if (is(b)) return b;
    const plan = (await dir.plans()).find((p) => p.id === b.plan && p.active && p.price > 0);
    if (!plan) return json({ error: "Choose a plan." }, 422);
    if (!(await dir.allow(`upgrade:${user.id}`, 5, 3600))) return json({ error: "Too many requests. Please try again later." }, 429);
    await dir.requestUpgrade(user.id, plan.id, clean(b.note, 200));
    return json({ message: `Your request for the ${plan.name} plan was sent. Nothing is charged here; the administrator will contact you.` });
  }
  if (path === "usage/claim" && method === "POST") {
    const b = await body(request, 1_200_000); if (is(b)) return b;
    const kind = b.kind === "labels" || b.kind === "money" ? b.kind : undefined, keys = Array.isArray(b.keys) ? b.keys : [];
    if (!kind || !keys.length || keys.length > MAX_CLAIM || !keys.every((k) => typeof k === "string" && USAGE_KEY.test(k))) return json({ error: "Invalid request." }, 422);
    if (!(await dir.allow(`claim:${user.id}`, 600, 3600))) return json({ error: "Too many requests. Please try again later." }, 429);
    const plan = await entitlementOf(env, dir, user), noun = kind === "labels" ? "labels" : "Money Orders";
    const batch = kind === "labels" ? plan.labelsBatch : plan.moneyBatch, month = kind === "labels" ? plan.labelsMonth : plan.moneyMonth;
    if (batch !== null && keys.length > batch) return json({ error: `The ${plan.name} plan prints up to ${batch.toLocaleString("en-PK")} ${noun} at a time, and this job has ${keys.length.toLocaleString("en-PK")}. Select fewer, or request an upgrade on the Plan page.`, code: "batch" }, 403);
    const result = await account.claim(kind, keys as string[], month);
    if (!result.ok) return json({ error: `This job needs ${result.asked.toLocaleString("en-PK")} ${noun}, and ${Math.max(0, (month ?? 0) - result.used).toLocaleString("en-PK")} of your ${(month ?? 0).toLocaleString("en-PK")} for this month are left. Select fewer, or request an upgrade on the Plan page.`, code: "month" }, 403);
    return json({ charged: result.charged, used: result.used, allowance: month });
  }
  if (path === "files/check" && method === "POST") {
    const b = await body(request, 1000); if (is(b)) return b;
    const name = clean(b.name, 160), hash = clean(b.hash, 80);
    if (!name || !/^[0-9a-f:]{10,80}$/u.test(hash)) return json({ error: "Invalid request." }, 422);
    return json({ found: await account.fileFind(name, hash) });
  }
  if (path === "files" && method === "POST") {
    const b = await body(request, 1000); if (is(b)) return b;
    const name = clean(b.name, 160), hash = clean(b.hash, 80), batch = clean(b.batch, 64);
    if (!name || !/^[0-9a-f:]{10,80}$/u.test(hash) || !/^[A-Za-z0-9-]{8,64}$/u.test(batch)) return json({ error: "Invalid request." }, 422);
    if (!(await dir.allow(`file:${user.id}`, 200, 3600))) return json({ error: "Too many requests. Please try again later." }, 429);
    await account.fileAdd(name, hash, batch); return json({ ok: true });
  }
  if (path === "files" && method === "DELETE") { await account.fileRemove(clean(url.searchParams.get("batch"), 64)); return json({ ok: true }); }

  if (path === "me/business" && method === "GET") return json({ type: user.type, business: await dir.business(user.id), requests: await dir.changesOf(user.id) });
  if (path === "me/business" && method === "POST") { // first registration only
    const b = await body(request, 2000); if (is(b)) return b;
    const value = cleanBusiness(b, clean(b.name, 80)); if (typeof value === "string") return json({ error: value }, 422);
    return (await dir.lockBusiness(user.id, value)) ? json({ business: value }) : json({ error: "Your business is already registered. Request a profile change instead.", code: "locked" }, 409);
  }
  if (path === "me/changes" && method === "POST") {
    const b = await body(request, 2000); if (is(b)) return b;
    if (!(await dir.allow(`change:${user.id}`, 5, 3600))) return json({ error: "Too many requests. Please try again later." }, 429);
    const business = await dir.business(user.id), proposed: Record<string, string> = {}, current: Record<string, string> = {};
    if (b.name !== undefined && business && clean(b.name, 80) !== business.name) return json({ error: "The registered business name cannot be changed.", code: "locked" }, 403);
    if (business) for (const key of BUSINESS_FIELDS) { const next = b[key] === undefined ? business[key] : clean(b[key], 200); if (next !== business[key]) { proposed[key] = next; current[key] = business[key]; } }
    if (business && Object.keys(proposed).length) { const check = cleanBusiness({ ...business, ...proposed }, business.name); if (typeof check === "string") return json({ error: check }, 422); }
    const email = clean(b.email, 160).toLowerCase();
    if (email && email !== user.email.toLowerCase()) {
      if (!EMAIL.test(email)) return json({ error: "Please enter a valid email address." }, 400);
      if (user.role === "admin" || (env.ADMIN_EMAILS ?? "").toLowerCase().includes(email)) return json({ error: "This address cannot be used." }, 403);
      if (!mayRegister(env, email)) return json({ error: "Email changes are not available right now." }, 503);
      proposed.email = email; current.email = user.email;
    }
    if (!Object.keys(proposed).length) return json({ error: "Nothing is different from your registered details." }, 422);
    const made = await dir.requestChange(user.id, current, proposed);
    if (made.token) {
      const link = `${testMode(env) ? url.origin : env.PUBLIC_ORIGIN ?? url.origin}/verify/?change=${made.token}`;
      await sendMail(env, { to: email, subject: "Confirm your new ePost.pk email address", text: `Open this link to confirm that this address is yours:\n${link}\n\nIf you did not ask for this, ignore this message.`, html: `<p>Confirm that this address is yours:</p><p><a href="${link}">Confirm my new email address</a></p><p>If you did not ask for this, ignore this message.</p>` });
    }
    return json({ message: made.token ? "Request sent. Confirm the new address from the email we sent to it; the change then goes ahead." : "Request sent. An administrator will approve or reject it, and you will be told by email.", emailOnly: Boolean(made.token) && !business });
  }
  return undefined;
}

const notify = (env: ApiEnv, to: string, approved: boolean, reason: string) => sendMail(env, { to, subject: `Your ePost.pk profile change was ${approved ? "approved" : "rejected"}`, text: approved ? "Your requested profile change was approved and now applies." : `Your requested profile change was rejected. Reason: ${reason}`, html: approved ? "<p>Your requested profile change was approved and now applies.</p>" : `<p>Your requested profile change was rejected. Reason: ${reason.replace(/[<>&]/gu, "")}</p>` });

/** Confirms ownership of a new address. For an individual account the change then applies; a business change still waits for the administrator. */
export async function confirmEmailChange(env: ApiEnv, dir: DurableObjectStub<Directory>, token: string): Promise<Response> {
  const change = await dir.confirmNewEmail(token);
  if (!change) return json({ error: "This link is not valid or has expired. Send the request again." }, 400);
  if (await dir.business(change.userId)) return json({ message: "Your new address is confirmed. An administrator still has to approve the change." });
  const done = await dir.decideChange(change.id, true, "");
  return done.ok ? json({ message: "Your email address was changed. Use it to sign in from now on." }) : json({ error: done.error }, done.status ?? 409);
}

/** Administrator routes (the caller is already a verified administrator). Every change is written to the administrator log. */
export async function commercialAdmin(request: Request, env: ApiEnv, path: string, admin: Principal, dir: DurableObjectStub<Directory>, body: Body): Promise<Response | undefined> {
  const method = request.method, is = (r: unknown): r is Response => r instanceof Response;
  if (path === "admin/commerce" && method === "GET") { await dir.adminLog(admin.id, "view_plans"); return json({ plans: await dir.plans(), counts: await dir.planCounts(), upgrades: await dir.upgradeList(), changes: await dir.pendingChanges(), billing: false }); }
  if (path === "admin/plans" && method === "POST") {
    const b = await body(request, 2000); if (is(b)) return b;
    const plan = cleanPlan(b); if (typeof plan === "string") return json({ error: plan }, 422);
    await dir.savePlan(plan); await dir.adminLog(admin.id, "save_plan", null, JSON.stringify(plan)); return json({ plan });
  }
  const target = /^admin\/users\/([A-Za-z0-9_-]{1,40})\/plan$/u.exec(path);
  if (target) {
    const subject = await dir.userById2(target[1]); if (!subject) return json({ error: "Not found." }, 404);
    const account = env.ACCOUNT.get(env.ACCOUNT.idFromName(subject.id));
    if (method === "GET") await dir.adminLog(admin.id, "view_user_plan", subject.id);
    if (method === "GET") return json({ ...(await dir.subscription(subject.id)), effective: await entitlementOf(env, dir, subject), usage: await account.usageNow(), usageHistory: await account.usageHistory(), business: await dir.business(subject.id) });
    if (method === "POST") {
      const b = await body(request, 3000); if (is(b)) return b;
      const plan = (await dir.plans()).find((p) => p.id === b.plan);
      const start = clean(b.start, 10) || dayPK(), expires = clean(b.expires, 10);
      if (!plan) return json({ error: "Choose a plan." }, 422);
      if (!DAY.test(start) || (expires && (!DAY.test(expires) || expires < start))) return json({ error: "Enter the dates as YYYY-MM-DD, with the expiry on or after the start." }, 422);
      if (b.trial === true && !expires) return json({ error: "A trial needs an expiry date." }, 422);
      const overrides: Sub["overrides"] = {}, given = (b.overrides ?? {}) as Record<string, unknown>;
      for (const key of LIMIT_KEYS) if (key in given) { const n = given[key]; if (n !== null && !(Number.isInteger(n) && (n as number) >= 0)) return json({ error: "Allowances are whole numbers." }, 422); overrides[key] = n as number | null; }
      const sub: Sub = { plan: plan.id, start, expires, trial: b.trial === true, overrides, note: clean(b.note, 200) };
      await dir.setSubscription(subject.id, sub); await dir.adminLog(admin.id, "set_plan", subject.id, JSON.stringify(sub));
      return json({ sub, effective: await entitlementOf(env, dir, subject) });
    }
  }
  const upgrade = /^admin\/upgrades\/([A-Za-z0-9_-]{1,40})\/dismiss$/u.exec(path);
  if (upgrade && method === "POST") { await dir.dismissUpgrade(upgrade[1]); await dir.adminLog(admin.id, "dismiss_upgrade", upgrade[1]); return json({ ok: true }); }
  const change = /^admin\/changes\/([A-Za-z0-9_-]{1,40})$/u.exec(path);
  if (change && method === "POST") {
    const b = await body(request, 1000); if (is(b)) return b;
    const approve = b.decision === "approve", reason = clean(b.reason, 300);
    if (!approve && b.decision !== "reject") return json({ error: "Invalid decision." }, 422);
    if (!approve && !reason) return json({ error: "Give a reason for rejecting." }, 422);
    const done = await dir.decideChange(change[1], approve, reason); if (!done.ok) return json({ error: done.error }, done.status ?? 409);
    await dir.adminLog(admin.id, approve ? "approve_change" : "reject_change", done.change.userId, JSON.stringify({ current: done.change.current, proposed: done.change.proposed, reason }));
    // The decision goes to the address the customer had, so a wrong change cannot hide itself.
    await notify(env, done.change.current.email ?? done.change.email, approve, reason);
    return json({ change: done.change });
  }
  return undefined;
}
