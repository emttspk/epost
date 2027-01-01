// EPOST-006D API checks against a LOCAL Worker (real Durable Objects): one-click confirmation, repeated and simultaneous requests, registration
// without address enumeration, label layout permission, remembered label preferences, daily budget for large writes. Fictional data only.
import assert from "node:assert/strict";
import { PW } from "./lib/account.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";

const PORT = 8803, vars = { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` };
let w = await startWorker({ port: PORT, name: "experience", vars }), n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const anon = () => new Client(w.base, {}, { rotateIp: true });
const post = (c, path, body) => c.req(`/api/${path}`, { method: "POST", body });
const mails = async (email) => (await anon().req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages;
const tokens = async (email) => (await mails(email)).map((m) => /verify\/\?token=([\w-]+)/.exec(m.body)?.[1]).filter(Boolean);
const apply = (email, extra = {}) => post(anon(), "auth/register", { email, password: PW, type: "individual", name: "Test Person", terms: true, ...extra });
const login = async (email, password = PW) => { const c = anon(); return { c, r: await post(c, "auth/login", { email, password }) }; };
const customer = async (email) => { await apply(email); await post(anon(), "auth/verify", { token: (await tokens(email))[0] }); return (await login(email)).c; };
try {
  // registration
  const first = await apply("one@example.com"); assert.equal(first.status, 200); assert.equal(first.data.message, "Application submitted successfully. Check your email to verify your ePost account."); assert.equal(first.data.mail, true);
  const token = (await tokens("one@example.com"))[0];
  // the page itself (what a mail scanner fetches) confirms nothing
  for (let i = 0; i < 3; i++) assert.equal((await anon().req(`/verify/?token=${token}`, { raw: true })).status, 200);
  assert.equal((await login("one@example.com")).r.status, 403); ok("X01 opening the link without running the page (mail scanners) does not confirm the address");
  const many = await Promise.all(Array.from({ length: 8 }, () => post(anon(), "auth/verify", { token })));
  assert.deepEqual(many.map((r) => r.status), Array(8).fill(200)); assert.equal(many.filter((r) => r.data.already === false).length, 1);
  assert.equal((await mails("one@example.com")).filter((m) => /Welcome/.test(m.subject)).length, 1); ok("X02 eight simultaneous confirmations: all succeed, exactly one takes effect, one welcome email");
  for (let i = 0; i < 3; i++) { const c = anon(), r = await post(c, "auth/verify", { token }); assert.equal(r.status, 200); assert.equal(r.data.already, true); assert.equal((await c.req("/api/me")).data.user, null); }
  ok("X03 a confirmation that already succeeded is never shown as a failure, and it never signs anybody in");
  const again = await apply("one@example.com"), fresh = await apply("two@example.com");
  assert.deepEqual([again.status, again.data], [fresh.status, fresh.data]); assert.match((await mails("one@example.com"))[0].subject, /already have/); ok("X04 existing and new addresses get the identical answer; only the mailbox owner learns the difference");
  const old = (await tokens("two@example.com"))[0]; await post(anon(), "auth/resend", { email: "two@example.com" }); const newest = (await tokens("two@example.com"))[0]; assert.notEqual(old, newest);
  const replaced = await post(anon(), "auth/verify", { token: old }); assert.equal(replaced.status, 400); assert.equal(replaced.data.code, "replaced"); assert.equal((await login("two@example.com")).r.status, 403);
  assert.equal((await post(anon(), "auth/verify", { token: newest })).status, 200); assert.equal((await post(anon(), "auth/verify", { token: old })).data.already, true); ok("X05 a resent email replaces the older link; after confirmation the older link reports success, not an error");
  await apply("three@example.com", { password: "First-choice-77" }); await apply("three@example.com", { password: "Second-choice-88", type: "individual", name: "Three Traders" });
  await post(anon(), "auth/verify", { token: (await tokens("three@example.com"))[0] }); assert.equal((await login("three@example.com", "First-choice-77")).r.status, 401);
  const three = await login("three@example.com", "Second-choice-88"); assert.equal(three.r.status, 200); assert.equal(three.r.data.user.name, "Three Traders"); assert.equal(three.r.data.user.role, "customer"); ok("X06 registering again before confirming uses the latest password and name");
  const race = await Promise.all(Array.from({ length: 4 }, () => apply("race@example.com"))); assert.deepEqual(race.map((r) => r.status), [200, 200, 200, 200]); await post(anon(), "auth/verify", { token: (await tokens("race@example.com"))[0] }); assert.equal((await login("race@example.com")).r.status, 200); ok("X07 four simultaneous submissions create one account");
  await apply("late@example.com"); const late = (await tokens("late@example.com"))[0]; await post(anon(), "_test/expire", {}); const expired = await post(anon(), "auth/verify", { token: late }); assert.equal(expired.status, 400); assert.equal(expired.data.code, "expired");
  const known = await post(anon(), "auth/resend", { email: "late@example.com" }), unknown = await post(anon(), "auth/resend", { email: "nobody@example.com" }); assert.deepEqual(known.data, unknown.data); assert.equal((await mails("nobody@example.com")).length, 0);
  assert.equal((await post(anon(), "auth/verify", { token: (await tokens("late@example.com"))[0] })).data.already, false); ok("X08 an expired link is refused; the resend answer reveals nothing and the new link works");

  // label layouts
  const admin = await customer("admin@example.com"), c = await customer("shop@example.com"), other = await customer("other@example.com");
  assert.deepEqual((await c.req("/api/me")).data.user.layouts, ["A4"]); const put = (who, value) => who.req("/api/data/labelPrefs", { method: "PUT", body: { value } });
  assert.equal((await put(c, { layout: "CUSTOM" })).status, 403); assert.equal((await put(c, { layout: "A4", accent: true, product: false })).status, 200); assert.equal((await put(c, { layout: "HUGE" })).status, 422); ok("X09 the custom sheet is refused by the server without a permission");
  const users = (await admin.req("/api/admin/users?limit=50")).data.users, id = users.find((u) => u.email === "shop@example.com").id, setLayouts = (who, layouts) => post(who, `admin/users/${id}/layouts`, { layouts });
  assert.equal((await setLayouts(c, ["CUSTOM"])).status, 404); assert.equal((await setLayouts(admin, ["A3"])).status, 400); assert.equal((await setLayouts(admin, ["CUSTOM"])).status, 200);
  assert.deepEqual((await c.req("/api/me")).data.user.layouts, ["A4", "CUSTOM"]); assert.deepEqual((await other.req("/api/me")).data.user.layouts, ["A4"]); assert.equal((await put(c, { layout: "CUSTOM", safe: false })).status, 200); assert.equal((await put(other, { layout: "CUSTOM" })).status, 403);
  assert.ok((await admin.req("/api/admin/audit")).data.entries.some((e) => e.action === "allow_custom_layout" && e.target === "shop@example.com")); ok("X10 the administrator allows it for one customer only; customers cannot; the change is logged");
  assert.deepEqual((await (await login("shop@example.com")).c.req("/api/data/labelPrefs")).data.value, { layout: "CUSTOM", safe: false, accent: false, product: true, sender: "" }); assert.equal((await other.req("/api/data/labelPrefs")).data.value, null); ok("X11 label preferences return in a new session and stay private to the account");
  await setLayouts(admin, []); assert.equal((await c.req("/api/data/labelPrefs")).data.value.layout, "A4"); assert.equal((await put(c, { layout: "CUSTOM" })).status, 403); ok("X12 withdrawing the permission returns the customer to A4");

  // daily budget
  w.stop(); await new Promise((r) => setTimeout(r, 1500)); w = await startWorker({ port: PORT, name: "experience", keep: true, vars: { ...vars, DAILY_BULK_ROWS: 60 } });
  const ship = (a, count) => post(c, "shipments/import", { rows: Array.from({ length: count }, (_, i) => ({ article: `RGL${a}${String(i).padStart(4, "0")}`, booked: "2026-12-01", recipient: "Test", destination: "Lahore" })), dryRun: false });
  assert.equal((await ship("1", 10)).data.result.added, 10); const refused = await ship("2", 10); assert.equal(refused.status, 503); assert.equal(refused.data.code, "quota"); assert.match(refused.data.error, /Nothing was lost/); assert.equal((await c.req("/api/shipments")).data.total, 10); ok("X13 a large write beyond the daily budget is refused completely with a clear message");
  assert.equal((await login("shop@example.com")).r.status, 200); assert.equal((await apply("new@example.com")).status, 200); assert.equal((await c.req("/api/dashboard")).status, 200); assert.equal((await post(c, "shipments", { article: "RGL99990000", booked: "2026-12-01" })).status, 201); ok("X14 sign-in, registration, the dashboard and single records keep working");
  w.stop(); await new Promise((r) => setTimeout(r, 1500)); w = await startWorker({ port: PORT, name: "experience", keep: true, vars: { ...vars, DAILY_BULK_ROWS: 80, STAGING_KEY: "local-test-stage-key" } });
  const stage = new Client(w.base, { "x-epost-staging-key": "local-test-stage-key" }); const codes = []; for (let i = 0; i < 12; i++) codes.push((await post(stage, "auth/logout", {})).status); assert.ok(codes.includes(503) && codes[0] === 200, codes.join()); ok("X15 on staging every write counts against its own small budget, so a test run stops before it can affect the live site");
  console.log(`EXPERIENCE API: ${n}/15 passed`);
} catch (error) { console.error(error); console.error(w.log().slice(-1200)); process.exitCode = 1; } finally { w.stop(); }
