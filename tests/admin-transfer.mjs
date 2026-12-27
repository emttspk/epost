// EPOST-006B administrator transfer, against a LOCAL Worker (real Durable Objects + KV) restarted on the SAME stored state with a new
// ADMIN_EMAILS value each time, exactly like the production procedure (docs/PROJECT_ISOLATION.md):
//   1. old administrator only  ->  2. old + new (the new owner proves access first)  ->  3. new owner only (old access revoked).
// Fictional addresses only; the real administrator address lives only in the ADMIN_EMAILS Worker secret, never in Git.
import "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { Client, startWorker } from "./lib/local-worker.mjs";

const PORT = 8796;
const OLD = "previous-admin@example.com", NEW = "new-owner@example.com", CUSTOMER = "customer@example.com";
const PW = "Correct-horse-9";
const base = { MAIL_MODE: "outbox", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` };
let w, n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;
const start = async (admins, keep) => { w?.stop(); await new Promise((r) => setTimeout(r, 1500)); w = await startWorker({ port: PORT, name: "admin-transfer", keep, vars: { ...base, ADMIN_EMAILS: admins } }); };
const client = () => new Client(`http://127.0.0.1:${PORT}`);
async function account(email) {
  const c = client();
  assert.equal((await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type: "individual", name: "Test Person", terms: true } })).status, 200);
  const token = /token=([\w-]+)/.exec((await c.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages[0].body)?.[1];
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token } })).status, 200);
  assert.equal((await c.req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 200);
  return c;
}
const role = async (c) => (await c.req("/api/me")).data.user?.role;
const adminOpen = async (c) => (await c.req("/api/admin/stats")).status === 200 && (await c.req("/admin/", { raw: true })).status === 200;
const adminHidden = async (c) => (await c.req("/api/admin/stats")).status === 404 && (await c.req("/api/admin/users")).status === 404 && (await c.req("/admin/", { raw: true })).status === 404;

try {
  // 1. before: the previous administrator only
  await start(OLD, false);
  const oldC = await account(OLD), cust = await account(CUSTOMER);
  assert.equal(await role(oldC), "admin"); assert.ok(await adminOpen(oldC)); assert.ok(await adminHidden(cust)); ok("T01 before: previous administrator has the console; a customer does not");
  // the new owner registers and confirms as an ordinary account BEFORE any privilege is granted
  const newC = await account(NEW);
  assert.equal(await role(newC), "customer"); assert.ok(await adminHidden(newC)); ok("T02 new owner registered and confirmed; no privilege until listed");

  // 2. transition: both listed; the new owner must work before the old access is removed
  await start(`${NEW},${OLD}`, true);
  assert.equal(await role(newC), "admin"); assert.ok(await adminOpen(newC)); assert.equal(await role(oldC), "admin"); ok("T03 transition: new owner's existing session opens the console (verified before removal)");
  const listed = (await newC.req("/api/admin/users")).data.users;
  assert.ok(listed.find((u) => u.email === NEW).admin && listed.find((u) => u.email === OLD).admin); ok("T04 both administrators shown as administrators during the transition");
  // EPOST-006D: the transfer completes itself the moment the owner (first address) really opens the console
  assert.equal((await oldC.req("/api/admin/overview")).status, 200); assert.equal(await role(oldC), "admin"); ok("T04a the previous administrator opening the console does not complete the transfer");
  assert.equal((await newC.req("/api/admin/overview")).status, 200);
  assert.equal(await role(oldC), "customer"); assert.ok(await adminHidden(oldC)); assert.equal(await role(newC), "admin"); assert.ok(await adminOpen(newC));
  assert.ok((await newC.req("/api/admin/audit")).data.entries.some((e) => e.action === "ownership_confirmed" && e.admin === NEW)); ok("T04b the owner opening the console removes the previous administrator at once and is logged");
  assert.ok((await oldC.req("/api/me")).data.user.id); assert.equal((await oldC.req("/api/dashboard")).status, 200); ok("T04c the previous administrator keeps the ordinary customer account and records");
  await start(`${NEW},${OLD}`, true); assert.equal(await role(oldC), "customer"); assert.equal(await role(newC), "admin"); ok("T04d the completed transfer survives a restart even while both addresses are still listed");

  // 3. after: the previous administrator is removed from ADMIN_EMAILS
  await start(NEW, true);
  assert.equal(await role(oldC), "customer"); assert.ok(await adminHidden(oldC)); ok("T05 removed administrator: existing session loses the console immediately (404, no hint)");
  const relog = client(); assert.equal((await relog.req("/api/auth/login", { method: "POST", body: { email: OLD, password: PW } })).status, 200);
  assert.equal(await role(relog), "customer"); assert.ok(await adminHidden(relog)); ok("T06 removed administrator signing in again is an ordinary customer");
  assert.equal(await role(newC), "admin"); assert.ok(await adminOpen(newC)); ok("T07 new owner keeps the console");
  const users = (await newC.req("/api/admin/users")).data.users;
  const oldRow = users.find((u) => u.email === OLD);
  assert.equal(oldRow.admin, false); assert.equal(users.filter((u) => u.admin).length, 1); ok("T08 exactly one administrator after the transfer");
  assert.equal((await relog.req("/api/admin/users/x/status", { method: "POST", body: { status: "active" } })).status, 404); ok("T09 a former administrator cannot call admin actions");
  assert.equal((await newC.req(`/api/admin/users/${oldRow.id}/status`, { method: "POST", body: { status: "suspended" } })).status, 200);
  assert.equal((await oldC.req("/api/me")).data.user, null); ok("T10 the former administrator account can now be managed (suspension revokes its sessions)");

  // an address listed but not confirmed never gets the console
  await start(`${NEW},unconfirmed@example.com`, true);
  const u = client(); await u.req("/api/auth/register", { method: "POST", body: { email: "unconfirmed@example.com", password: PW, type: "individual", name: "U", terms: true } });
  assert.equal((await u.req("/api/auth/login", { method: "POST", body: { email: "unconfirmed@example.com", password: PW } })).status, 403);
  assert.equal((await u.req("/api/admin/stats")).status, 401); assert.equal((await u.req("/admin/", { raw: true })).status, 302); assert.equal(await role(u), undefined); ok("T11 a listed but unconfirmed address cannot open the console");
  console.log(`ADMIN TRANSFER: ${n}/15 passed`);
} catch (error) {
  console.error(error); console.error(w?.log().slice(-1500)); process.exitCode = 1;
} finally { w?.stop(); }
