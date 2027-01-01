// EPOST-004/005 account system integration test against a LOCAL Worker (real Durable Objects + KV). Fictional data only.
import "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { Client, startWorker } from "./lib/local-worker.mjs";

// TARGET_URL (+ STAGING_KEY): run against a deployed PRIVATE staging Worker that was started in test mode instead of a local one.
const REMOTE = process.env.TARGET_URL?.replace(/\/$/, "");
const PORT = Number(process.env.ACCOUNT_API_PORT ?? 8791), GATE_PORT = PORT + 1; // another local project may hold the default ports
const stageHeaders = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {}, log: () => "" } : await startWorker({ port: PORT, vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
// "gate": a staging-style Worker that HAS a mail key but no REGISTRATION_MODE (an API key alone must not open registration).
const g = REMOTE ? { base: REMOTE, stop() {}, log: () => "" } : await startWorker({ port: GATE_PORT, name: "gate", vars: { STAGING_KEY: "gate-test-key-123456", RESEND_API_KEY: "re_test_not_a_real_key", MAIL_FROM: "ePost.pk <no-reply@example.com>" } });
// "mode": controlled allow-list registration, as used for the first production test.
const m = REMOTE ? undefined : await startWorker({ port: GATE_PORT + 1, name: "mode", vars: { MAIL_MODE: "outbox", REGISTRATION_MODE: "allowlist", REGISTRATION_ALLOWLIST: "Allowed.Tester@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${GATE_PORT + 1}` } });
const NewClient = (base, headers = {}, opts) => new Client(base, { ...stageHeaders, ...headers }, opts);
if (REMOTE) { const r = await NewClient(w.base).req("/api/_test/reset", { method: "POST", body: {} }); if (r.status !== 200) throw new Error(`test reset failed: ${r.status}`); } // private staging only: start from an empty fictional directory
let n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;
const PW = "Correct-horse-9";
const mail = async (c, to) => (await c.req(`/api/_test/outbox?to=${encodeURIComponent(to)}`)).data.messages;
const tokenFrom = (msg) => /token=([\w-]+)/.exec(msg.body)?.[1];
async function register(email, type = "individual", name = "Test Person") {
  const c = NewClient(w.base);
  const r = await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type, name, terms: true } });
  assert.equal(r.status, 200, `register ${email}: ${JSON.stringify(r.data)}`);
  const token = tokenFrom((await mail(c, email))[0]);
  assert.ok(token, "verification token in mail");
  return { c, token };
}
async function fullLogin(email, type, name) {
  const { c, token } = await register(email, type, name);
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token } })).status, 200);
  const l = await c.req("/api/auth/login", { method: "POST", body: { email, password: PW } });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  return c;
}
try {
  const anon = NewClient(w.base, {}, { rotateIp: true });
  // ---- configuration, CSRF, validation
  { const cfg = await anon.req("/api/config"); assert.equal(cfg.data.registration, true, `config: ${cfg.status} ${JSON.stringify(cfg.data).slice(0, 200)}`); } ok("A01 registration enabled when mail is ready");
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: {}, origin: null })).status, 403);
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: {}, origin: "https://evil.example" })).status, 403); ok("A02 cross-origin and origin-less writes refused");
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: { email: "a@example.com", password: "short", type: "individual", name: "A", terms: true } })).status, 400);
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: { email: "a@example.com", password: "password123", type: "individual", name: "A", terms: true } })).status, 400);
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: { email: "a@example.com", password: PW, type: "individual", name: "A" } })).status, 400);
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: { email: "bad", password: PW, type: "individual", name: "A", terms: true } })).status, 400);
  assert.equal((await anon.req("/api/auth/register", { method: "POST", body: { email: "a@example.com", password: PW, type: "admin", name: "A", terms: true } })).status, 400); ok("A03 weak/common password, missing terms, bad email, bad type rejected");

  // ---- register / verify / login
  const alice = "alice@example.com";
  const { c: ac, token: aTok } = await register(alice, "individual", "Alice Traders");
  const dup = await anon.req("/api/auth/register", { method: "POST", body: { email: alice, password: PW, type: "individual", name: "X", terms: true } });
  const fresh = await anon.req("/api/auth/register", { method: "POST", body: { email: "never@example.com", password: PW, type: "individual", name: "X", terms: true } });
  assert.equal(dup.status, 200); assert.equal(dup.data.message, fresh.data.message); ok("A04 registering an existing address gives the same generic answer (no enumeration)");
  const early = await ac.req("/api/auth/login", { method: "POST", body: { email: alice, password: PW } });
  assert.equal(early.status, 403); assert.match(early.data.error, /verify/i); ok("A05 unverified account cannot sign in");
  assert.equal((await ac.req("/api/auth/verify", { method: "POST", body: { token: "not-a-real-token-1234567890" } })).status, 400);
  const aliceMails = await mail(ac, alice);
  const newest = tokenFrom(aliceMails[0]);
  assert.equal((await ac.req("/api/auth/verify", { method: "POST", body: { token: newest } })).data.already, false);
  const repeat = await ac.req("/api/auth/verify", { method: "POST", body: { token: newest } }); assert.equal(repeat.status, 200); assert.equal(repeat.data.already, true); ok("A06 email verification takes effect once; repeating it is harmless; bad token refused");
  void aTok;
  const bad = await ac.req("/api/auth/login", { method: "POST", body: { email: alice, password: "Wrong-password-1" } });
  const nouser = await ac.req("/api/auth/login", { method: "POST", body: { email: "ghost@example.com", password: "Wrong-password-1" } });
  assert.equal(bad.status, 401); assert.equal(bad.data.error, nouser.data.error); ok("A07 wrong password and unknown user are indistinguishable");
  const login = await ac.req("/api/auth/login", { method: "POST", body: { email: alice, password: PW } });
  assert.equal(login.status, 200);
  const sc = login.setCookie[0];
  assert.match(sc, /^__Host-epost_session=/); assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Lax/); assert.match(sc, /Path=\//); assert.doesNotMatch(sc, /Domain=/); ok("A08 session cookie is __Host-, HttpOnly, Secure, SameSite=Lax");
  assert.doesNotMatch(JSON.stringify(login.data), /pw|hash|scrypt/i); ok("A09 login response exposes no hash");
  assert.equal((await ac.req("/api/me")).data.user.email, alice);
  assert.equal((await anon.req("/api/me")).data.user, null);
  assert.equal((await anon.req("/api/dashboard")).status, 401);
  assert.equal((await anon.req("/api/data/profiles")).status, 401); ok("A10 anonymous requests to private routes get 401 / null user");

  // ---- profiles, mappings, shipments, validation
  const profiles = { activeId: "p1", profiles: [{ id: "p1", title: "Main", businessName: "Alice Traders", senderName: "Alice", address: "1 Test Road", city: "Lahore", district: "", province: "Punjab", postalCode: "54000", telephone: "0300 0000000", email: "", custom: [] }] };
  assert.equal((await ac.req("/api/data/profiles", { method: "PUT", body: { value: profiles } })).status, 200);
  assert.deepEqual((await ac.req("/api/data/profiles")).data.value.profiles[0].city, "Lahore");
  const withCnic = structuredClone(profiles); withCnic.profiles[0].custom = [{ label: "ID", value: "35202-1234567-1" }];
  assert.equal((await ac.req("/api/data/profiles", { method: "PUT", body: { value: withCnic } })).status, 422); ok("A11 sender profiles save/load; CNIC is refused");
  assert.equal((await ac.req("/api/data/business", { method: "PUT", body: { value: { businessName: "Alice Traders", phone: "0300 1111111", city: "Lahore" } } })).status, 200);
  assert.equal((await ac.req("/api/data/templates", { method: "PUT", body: { value: [{ name: "Daraz export", mapping: { name: "Customer" }, binding: { nameSource: "PROFILE_FIELD" }, captions: { order: "Order ID" } }] } })).status, 200);
  assert.equal((await ac.req("/api/data/templates", { method: "PUT", body: { value: [{ nope: 1 }] } })).status, 422);
  assert.equal((await ac.req("/api/data/unknown")).status, 404);
  assert.equal((await ac.req("/api/data/shipments", { method: "PUT", body: { value: [{ id: "s1", article: "<script>x</script>", booked: "2020-01-01", amount: "abc", status: "transit", payment: "pending" }] } })).status, 422);
  const day = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
  const ship = [
    { id: "s1", article: "ART-1", booked: day(20), amount: "2500", status: "transit", payment: "pending" },
    { id: "s2", article: "ART-2", booked: day(2), amount: "1000", status: "delivered", payment: "received" },
    { id: "s3", article: "ART-3", booked: day(30), amount: "", status: "unverified", payment: "none" },
  ];
  assert.equal((await ac.req("/api/data/shipments", { method: "PUT", body: { value: ship } })).status, 200);
  await ac.req("/api/activity", { method: "POST", body: { type: "labels_pdf", count: 40 } });
  await ac.req("/api/activity", { method: "POST", body: { type: "evil_type", count: 99 } });
  const dash = (await ac.req("/api/dashboard?aging=15")).data.dashboard;
  assert.equal(dash.shipments.total, 3); assert.equal(dash.shipments.aging, 2); assert.equal(dash.shipments.inTransit, 1);
  assert.equal(dash.payments.pendingCount, 1); assert.equal(dash.payments.pendingAmount, 2500);
  assert.equal(dash.labels.printedTotal, 40); assert.equal(dash.senderProfiles, 1); assert.equal(dash.savedMappings, 1);
  assert.ok(dash.hasData.shipments && dash.hasData.labels); assert.ok(!dash.recent.some((r) => r.type === "evil_type")); ok("A12 dashboard figures are computed from the customer's own records only");

  // ---- tenant isolation
  const bob = await fullLogin("bob@example.com", "individual", "Bob");
  const bd = (await bob.req("/api/dashboard")).data.dashboard;
  assert.equal(bd.shipments.total, 0); assert.equal(bd.senderProfiles, 0); assert.equal(bd.hasData.shipments, false); assert.equal(bd.hasData.labels, false);
  for (const name of ["profiles", "templates", "lastMapping", "shipments", "business"]) assert.equal((await bob.req(`/api/data/${name}`)).data.value, null, `bob sees ${name}`);
  assert.equal((await bob.req("/api/data/profiles", { method: "PUT", body: { value: { activeId: "", profiles: [] } } })).status, 200);
  assert.equal((await ac.req("/api/data/profiles")).data.value.profiles.length, 1); ok("A13 a second account sees none of the first account's data and cannot overwrite it");
  const forged = NewClient(w.base); forged.cookies.set("__Host-epost_session", "A".repeat(43));
  assert.equal((await forged.req("/api/me")).data.user, null); assert.equal((await forged.req("/api/data/profiles")).status, 401);
  const stolen = NewClient(w.base); stolen.cookies.set("__Host-epost_session", [...bob.cookies.values()][0]);
  assert.equal((await stolen.req("/api/me")).data.user.email, "bob@example.com"); ok("A14 forged session ids are rejected; the session identifies exactly one account");
  assert.equal((await bob.req("/api/admin/users")).status, 404); assert.equal((await bob.req("/api/admin/stats")).status, 404); ok("A15 admin API is invisible to customers");
  const exp = (await ac.req("/api/me/export")).data; assert.equal(exp.data.shipments.length, 3); assert.doesNotMatch(JSON.stringify(exp), /bob@/);

  // ---- private pages
  const pageAnon = await anon.req("/workspace/", { raw: true });
  assert.equal(pageAnon.status, 302); assert.match(pageAnon.headers.get("location"), /^\/login\/\?next=/);
  for (const m of ["labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings"]) assert.match((await anon.req(`/workspace/${m}/`, { raw: true })).headers.get("location") ?? "", /^\/login\/\?next=%2Fworkspace%2F/);
  assert.equal((await anon.req("/admin/", { raw: true })).status, 302);
  assert.equal((await anon.req("/account/", { raw: true })).headers.get("location"), "/workspace/settings/"); assert.equal((await anon.req("/dashboard/", { raw: true })).headers.get("location"), "/workspace/");
  const pageAlice = await ac.req("/workspace/", { raw: true });
  assert.equal(pageAlice.status, 200); assert.equal(pageAlice.headers.get("cache-control"), "no-store, no-transform"); assert.match(pageAlice.headers.get("x-robots-tag"), /noindex/);
  assert.equal((await bob.req("/admin/", { raw: true })).status, 404); ok("A16 private pages redirect when signed out, are no-store/noindex, and /admin/ is hidden from customers");
  assert.equal((await anon.req("/app/", { raw: true })).headers.get("location"), "/workspace/labels/");
  const appHtml = await (await anon.req("/labels/", { raw: true })).text();
  assert.doesNotMatch(appHtml, /alice|bob|@example/i); const loginHtml = await (await anon.req("/login/", { raw: true })).text(); assert.match((await anon.req("/login/", { raw: true })).headers.get("cache-control"), /no-transform/); void loginHtml; ok("A17 public /labels/ and /login/ carry no customer data; /app/ moved into the workspace; HTML is no-transform");

  // ---- password change, reset, sessions
  assert.equal((await bob.req("/api/me/password", { method: "POST", body: { current: "nope-nope-nope", next: "Another-pass-77" } })).status, 403);
  const bob2 = NewClient(w.base); await bob2.req("/api/auth/login", { method: "POST", body: { email: "bob@example.com", password: PW } });
  assert.equal((await bob.req("/api/me/password", { method: "POST", body: { current: PW, next: "Another-pass-77" } })).status, 200);
  assert.equal((await bob2.req("/api/me")).data.user, null); assert.equal((await bob.req("/api/me")).data.user.email, "bob@example.com"); ok("A18 password change signs out the other devices only");
  const rf = await anon.req("/api/auth/forgot", { method: "POST", body: { email: "bob@example.com" } });
  const rf2 = await anon.req("/api/auth/forgot", { method: "POST", body: { email: "ghost2@example.com" } });
  assert.equal(rf.data.message, rf2.data.message);
  const resetMsg = (await mail(anon, "bob@example.com")).find((m) => /Reset/.test(m.subject)); const rtok = tokenFrom(resetMsg);
  assert.equal((await anon.req("/api/auth/reset", { method: "POST", body: { token: rtok, password: "short" } })).status, 400);
  assert.equal((await anon.req("/api/auth/reset", { method: "POST", body: { token: rtok, password: "Brand-new-pass-5" } })).status, 200);
  assert.equal((await anon.req("/api/auth/reset", { method: "POST", body: { token: rtok, password: "Brand-new-pass-6" } })).status, 400);
  assert.equal((await bob.req("/api/me")).data.user, null);
  assert.equal((await anon.req("/api/auth/login", { method: "POST", body: { email: "bob@example.com", password: "Another-pass-77" } })).status, 401);
  assert.equal((await anon.req("/api/auth/login", { method: "POST", body: { email: "bob@example.com", password: "Brand-new-pass-5" } })).status, 200); ok("A19 password recovery: generic answer, single-use token, all sessions revoked, new password works");

  // ---- early access link without duplicates or silent enrolment
  const early1 = await anon.req("/api/early-access", { method: "POST", body: { email: "carol@example.com", business: "Carol Shop", interest: "Labels", consent: true, source: "t" } });
  assert.equal(early1.status, 200);
  assert.equal((await anon.req("/api/auth/login", { method: "POST", body: { email: "carol@example.com", password: PW } })).status, 401); ok("A20 an early-access sign-up does not create an account");
  await anon.req("/api/early-access", { method: "POST", body: { email: "carol@example.com", business: "Carol Shop 2", consent: true, source: "t" } });
  const carol = await fullLogin("carol@example.com", "individual", "Carol");
  void carol;
  const admin = await fullLogin("admin@example.com", "individual", "Admin");
  assert.equal((await admin.req("/api/me")).data.user.role, "admin");
  // Workers KV is eventually consistent across the edge (up to ~60 s): on the real runtime wait for the updated record instead of reading a stale copy.
  let earlyList = [];
  for (let attempt = 0; attempt < (REMOTE ? 12 : 1); attempt++) {
    earlyList = (await admin.req("/api/admin/early")).data.entries;
    if (earlyList.find((e) => e.email === "carol@example.com")?.business === "Carol Shop 2" || !REMOTE) break;
    await new Promise((r) => setTimeout(r, 10000));
  }
  const carols = earlyList.filter((e) => e.email === "carol@example.com");
  assert.equal(carols.length, 1); assert.equal(carols[0].registered, true); assert.equal(carols[0].business, "Carol Shop 2");
  const users = (await admin.req("/api/admin/users")).data;
  assert.equal(users.users.find((u) => u.email === "carol@example.com").earlyAccess, true);
  assert.equal(users.users.find((u) => u.email === "alice@example.com").earlyAccess, false); ok("A21 registration links the existing early-access record: one record, flagged, never duplicated");

  // ---- admin
  assert.ok((await admin.req("/api/admin/stats")).data.stats.users >= 4);
  assert.equal((await admin.req("/admin/", { raw: true })).status, 200);
  const aliceId = users.users.find((u) => u.email === "alice@example.com").id;
  assert.equal((await admin.req(`/api/admin/users/${aliceId}/status`, { method: "POST", body: { status: "suspended" } })).status, 200);
  assert.equal((await ac.req("/api/me")).data.user, null);
  assert.equal((await anon.req("/api/auth/login", { method: "POST", body: { email: alice, password: PW } })).status, 403);
  assert.equal((await admin.req(`/api/admin/users/${aliceId}/status`, { method: "POST", body: { status: "active" } })).status, 200);
  assert.equal((await anon.req("/api/auth/login", { method: "POST", body: { email: alice, password: PW } })).status, 200);
  const adminId = users.users.find((u) => u.email === "admin@example.com").id;
  assert.equal((await admin.req(`/api/admin/users/${adminId}/status`, { method: "POST", body: { status: "suspended" } })).status, 400);
  assert.doesNotMatch(JSON.stringify(users), /ART-1|Lahore|1 Test Road|businessName/); ok("A22 admin lists and suspends customers; suspension revokes sessions; no business records exposed; self-suspend refused");

  // ---- deletion
  const del = await fullLogin("dave@example.com", "individual", "Dave");
  await del.req("/api/data/shipments", { method: "PUT", body: { value: [{ id: "d1", article: "D-1", booked: day(1), amount: "10", status: "transit", payment: "pending" }] } });
  assert.equal((await del.req("/api/me/delete", { method: "POST", body: { password: "wrong-wrong-1" } })).status, 403);
  assert.equal((await del.req("/api/me/delete", { method: "POST", body: { password: PW } })).status, 200);
  assert.equal((await del.req("/api/me")).data.user, null);
  assert.equal((await anon.req("/api/auth/login", { method: "POST", body: { email: "dave@example.com", password: PW } })).status, 401);
  const dave2 = await fullLogin("dave@example.com", "individual", "Dave Again");
  assert.equal((await dave2.req("/api/dashboard")).data.dashboard.shipments.total, 0); ok("A23 account deletion removes login and stored data (a re-registered address starts empty)");

  // ---- rate limits
  const rl = NewClient(w.base); let last;
  for (let i = 0; i < 8; i++) last = await rl.req("/api/auth/login", { method: "POST", body: { email: "rate@example.com", password: "Wrong-password-1" } });
  assert.equal(last.status, 429); ok("A24 repeated failed sign-ins are rate limited");

  if (!REMOTE) {
  // ---- staging gate
  const gate = NewClient(g.base);
  assert.equal((await gate.req("/", { raw: true, origin: null })).status, 401);
  assert.equal((await gate.req("/api/config", { origin: null })).status, 401);
  assert.equal((await gate.req("/", { raw: true, origin: null, headers: { "x-epost-staging-key": "wrong" } })).status, 401);
  assert.equal((await gate.req("/", { raw: true, origin: null, headers: { "x-epost-staging-key": "gate-test-key-123456" } })).status, 200);
  const via = await gate.req("/?stagekey=gate-test-key-123456", { raw: true, origin: null });
  assert.equal(via.status, 302); assert.equal(via.headers.get("location"), "/"); assert.match(via.headers.get("set-cookie"), /HttpOnly/);
  const cookiePair = via.headers.get("set-cookie").split(";")[0]; gate.cookies.set(cookiePair.split("=")[0], cookiePair.split("=").slice(1).join("="));
  assert.equal((await gate.req("/", { raw: true, origin: null })).status, 200); ok("A25 private staging: refused without the key, accepted by header or one-time link cookie");
  // a mail key without REGISTRATION_MODE: registration stays closed
  assert.equal((await gate.req("/api/config", { origin: null })).data.registration, false);
  assert.equal((await gate.req("/api/auth/register", { method: "POST", body: { email: "x@example.com", password: PW, type: "individual", name: "X", terms: true } })).status, 503); ok("A26 a mail key alone does not open registration: closed with a clear message");
  // ---- allow-list mode, expired links, welcome mail (local only)
  const mc = new Client(m.base, {}, { rotateIp: true });
  assert.equal((await mc.req("/api/config")).data.registration, true, "allow-list mode shows the form (the server still refuses strangers)");
  const no = await mc.req("/api/auth/register", { method: "POST", body: { email: "stranger@example.com", password: PW, type: "individual", name: "S", terms: true } });
  assert.equal(no.status, 503); assert.deepEqual((await mc.req("/api/_test/outbox?to=stranger@example.com")).data.messages, []);
  assert.equal((await mc.req("/api/auth/register", { method: "POST", body: { email: "allowed.tester@example.com", password: PW, type: "individual", name: "T", terms: true } })).status, 200);
  assert.equal((await mc.req("/api/_test/outbox?to=allowed.tester@example.com")).data.messages.length, 1); ok("A27 allow-list mode admits only the approved test address");
  const ex = await fullLogin("expiry@example.com", "individual", "Expiry");
  await anon.req("/api/auth/forgot", { method: "POST", body: { email: "expiry@example.com" } });
  const rt = tokenFrom((await mail(anon, "expiry@example.com")).find((x) => /Reset/.test(x.subject)));
  const { c: pend, token: vt } = await register("pending@example.com");
  await anon.req("/api/_test/expire", { method: "POST", body: {} });
  const v = await pend.req("/api/auth/verify", { method: "POST", body: { token: vt } }); assert.equal(v.status, 400); assert.equal(v.data.code, "expired"); assert.match(v.data.error, /not valid or has expired/);
  const rr = await anon.req("/api/auth/reset", { method: "POST", body: { token: rt, password: "Brand-new-pass-9" } }); assert.equal(rr.status, 400); assert.match(rr.data.error, /invalid or has expired/);
  assert.equal((await ex.req("/api/me")).data.user, null);
  assert.equal((await pend.req("/api/auth/login", { method: "POST", body: { email: "pending@example.com", password: PW } })).status, 403);
  await pend.req("/api/auth/resend", { method: "POST", body: { email: "pending@example.com" } });
  const fresh2 = tokenFrom((await mail(pend, "pending@example.com"))[0]);
  assert.equal((await pend.req("/api/auth/verify", { method: "POST", body: { token: fresh2 } })).status, 200); ok("A28 expired verification, reset and session are refused; resend issues a working link");
  const welcome = (await mail(pend, "pending@example.com"))[0]; assert.match(welcome.subject, /Welcome to ePost\.pk/); assert.match(welcome.body, /\/workspace\//); assert.doesNotMatch(welcome.body, /\/dashboard\/|\/app\//); assert.match(welcome.body, /Not affiliated with Pakistan Post/);
  const verifyMsg = (await mail(pend, "pending@example.com")).find((x) => /Confirm/.test(x.subject)); assert.match(verifyMsg.body, /token=[\w-]+/); ok("A29 welcome email is sent once after confirmation and carries the disclaimer");
  const dupMail = await anon.req("/api/auth/register", { method: "POST", body: { email: "pending@example.com", password: PW, type: "individual", name: "T", terms: true } });
  assert.equal(dupMail.status, 200); assert.match((await mail(pend, "pending@example.com"))[0].subject, /already have an ePost\.pk account/); ok("A30 duplicate registration sends an 'account exists' notice instead of a second account");
  }
  console.log(`ACCOUNT API: ${n} checks passed${REMOTE ? " (remote)" : ""}`);
} catch (error) {
  console.error(error); console.error(w.log().slice(-1500)); process.exitCode = 1;
} finally { w.stop(); g.stop(); m?.stop(); }
