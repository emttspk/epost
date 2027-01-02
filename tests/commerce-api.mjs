// EPOST-MO-005 acceptance: plans, limits, usage accounting, duplicate files, registered business identity and administration, on a LOCAL Worker
// (or private staging with TARGET_URL, which skips the volume checks so that the shared free plan is not used up). Fictional data only.
import { Client, startWorker } from "./lib/local-worker.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const REMOTE = process.env.TARGET_URL?.replace(/\/$/, ""), PORT = 8861, stage = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {} } : await startWorker({ port: PORT, name: "commerce", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com,second-admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const client = () => new Client(w.base, stage, { rotateIp: true }), PW = "Correct-horse-9", RUN = Math.random().toString(36).slice(2, 7);
if (REMOTE) assert.equal((await client().req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
let n = 0; const ok = (id) => { n++; console.log(`PASS ${id}`); };
const day = (o) => new Date(Date.now() + 5 * 3600000 - o * 86400000).toISOString().slice(0, 10);
const keys = (count) => Array.from({ length: count }, () => randomBytes(8).toString("hex"));
const post = (c, path, body = {}) => c.req(`/api/${path}`, { method: "POST", body });
const get = (c, path) => c.req(`/api/${path}`);
const mailTo = async (c, to) => (await get(c, `_test/outbox?to=${encodeURIComponent(to)}`)).data.messages;
const BIZ = { address: "Shop 1, Sample Market", city: "Lahore", province: "Punjab", postalCode: "54000", phone: "03000000000", whatsapp: "" };
async function account(email, extra = { type: "individual", name: "Test Person" }) {
  const c = client(), r = await post(c, "auth/register", { email, password: PW, terms: true, ...extra }); assert.equal(r.status, 200, JSON.stringify(r.data));
  const token = /token=([\w-]+)/.exec((await mailTo(c, email))[0].body)[1];
  assert.equal((await post(c, "auth/verify", { token })).status, 200);
  assert.equal((await post(c, "auth/login", { email, password: PW })).status, 200);
  c.id = (await get(c, "me")).data.user.id; return c;
}
const claim = (c, kind, list) => post(c, "usage/claim", { kind, keys: list });

try {
  const admin = await account("admin@example.com");
  const setPlan = async (c, plan, extra = {}) => { const r = await post(admin, `admin/users/${c.id}/plan`, { plan, ...extra }); assert.equal(r.status, 200, `${JSON.stringify(r.data)} ${JSON.stringify((await get(admin, "me")).data)} ${c.id}`); return r.data.effective; };

  const own = (await get(admin, "me/plan")).data;
  assert.deepEqual([own.plan.id, own.plan.labelsBatch, own.plan.labelsMonth, own.plan.moneyMonth, own.locked], ["admin", null, null, null, []]);
  assert.equal((await claim(admin, "labels", keys(1500))).status, 200); assert.equal((await get(admin, "payments/export")).status, 200);
  if (!REMOTE) { // staging is deployed with one test address
    const second = await account("second-admin@example.com"), mine = (await get(second, "me/plan")).data;
    assert.deepEqual([mine.plan.id, mine.plan.labelsBatch, mine.plan.labelsMonth, mine.plan.moneyMonth, mine.locked], ["admin", null, null, null, []]);
    assert.equal((await claim(second, "money", keys(1500))).status, 200); assert.equal((await get(second, "admin/commerce")).status, 200);
  }
  ok("C00 an administrator has every module and no allowance");
  const plans = (await get(client(), "plans")).data.plans, row = (p) => [p.id, p.price, p.labelsBatch, p.labelsMonth, p.moneyBatch, p.moneyMonth, p.trackedMonth, p.complaintsMonth, p.payments, p.priority];
  assert.deepEqual(plans.map(row), [["free", 0, 25, 1000, 25, 1000, 0, 0, false, false], ["business", 1500, 250, 2500, 250, 2500, 2500, 250, true, false], ["premium", 2500, 500, 5000, 500, 5000, 5000, 500, true, false], ["platinum", 15000, null, 25000, null, 25000, 25000, 2500, true, true]]);
  ok("C01 the four plans, prices and allowances come from one configuration");

  const free = await account(`free-a-${RUN}@example.com`), other = await account(`free-b-${RUN}@example.com`);
  let mine = (await get(free, "me/plan")).data; assert.equal(mine.plan.id, "free"); assert.deepEqual(mine.locked, ["tracking", "complaints", "payments"]);
  for (const [method, path, body] of [["GET", "shipments"], ["POST", "shipments", { article: "RGL00000001", booked: day(3) }], ["POST", "shipments/import", { rows: [] }], ["GET", "shipments/export"], ["GET", "payments"], ["GET", "complaints"], ["POST", "complaints", { kind: "delay", shipmentIds: [] }], ["GET", "data/shipments"]]) {
    const r = await free.req(`/api/${path}`, { method, body }); assert.equal(r.status, 403, `${method} ${path} ${r.status}`); assert.equal(r.data.code, "plan"); assert.equal(r.data.error, "Available on paid plans.");
  }
  assert.equal((await get(free, "dashboard")).data.dashboard.locked, true);
  for (const path of ["me/plan", "me/business", "dashboard", "admin/commerce"]) assert.ok([401, 404].includes((await get(client(), path)).status), path);
  assert.equal((await claim(client(), "labels", keys(1))).status, 401);
  for (const path of ["admin/commerce", `admin/users/${free.id}/plan`]) assert.equal((await get(free, path)).status, 404, path);
  for (const [path, body] of [["admin/plans", { id: "free", name: "Free", price: 0 }], [`admin/users/${free.id}/plan`, { plan: "platinum" }], ["admin/changes/x", { decision: "approve" }]]) assert.equal((await post(free, path, body)).status, 404, path);
  assert.equal((await free.req("/api/me", { method: "PATCH", body: { plan: "platinum", role: "admin" } })).data.user?.role ?? "customer", "customer");
  assert.equal((await get(free, "me/plan")).data.plan.id, "free");
  ok("C02 a free account is refused by the server on every paid route; no customer can reach plan management; signed out gets nothing");

  const first = keys(25);
  assert.equal((await claim(free, "labels", keys(26))).data.code, "batch");
  assert.equal((await claim(free, "labels", first)).data.used, 25);
  assert.deepEqual([(await claim(free, "labels", first)).data.charged, (await get(free, "me/plan")).data.usage.labels], [0, 25]);
  assert.equal((await claim(free, "money", keys(25))).data.used, 25); assert.equal((await claim(free, "money", keys(26))).data.code, "batch");
  assert.equal((await claim(free, "labels", ["not-a-key"])).status, 422);
  ok("C03 batch limit 25 exactly; the same documents again are not charged");

  for (let i = 0; i < 38; i++) assert.equal((await claim(free, "labels", keys(25))).status, 200);
  assert.equal((await get(free, "me/plan")).data.usage.labels, 975);
  const race = await Promise.all(Array.from({ length: 5 }, () => claim(free, "labels", keys(25))));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 403, 403, 403, 403]); assert.equal((await get(free, "me/plan")).data.usage.labels, 1000);
  assert.equal((await claim(free, "labels", keys(1))).data.code, "month"); assert.equal((await claim(free, "labels", first)).status, 200);
  const same = keys(25); await Promise.all([1, 2, 3].map(() => claim(other, "money", same))); assert.equal((await get(other, "me/plan")).data.usage.money, 25);
  ok("C04 monthly limit 1,000 exactly, also under concurrent requests; a repeated concurrent job is charged once; accounts are separate");

  const paid = await account(`biz-${RUN}@example.com`);
  assert.equal((await setPlan(paid, "business")).id, "business");
  assert.equal((await claim(paid, "labels", keys(251))).data.code, "batch"); assert.equal((await claim(paid, "labels", keys(250))).status, 200); assert.equal((await claim(paid, "money", keys(250))).status, 200);
  assert.equal((await get(paid, "payments/export")).status, 200); assert.equal((await get(paid, "complaints")).status, 200);
  await setPlan(paid, "premium"); assert.equal((await claim(paid, "labels", keys(501))).data.code, "batch"); assert.equal((await claim(paid, "labels", keys(500))).status, 200);
  await setPlan(paid, "platinum");
  if (!REMOTE) { assert.equal((await claim(paid, "money", keys(20000))).status, 200); assert.equal((await claim(paid, "money", keys(4751))).data.code, "month"); assert.equal((await claim(paid, "money", keys(4750))).data.used, 25000); }
  ok("C05 Business 250 and Premium 500 per job; Platinum takes a large job and stops at the fair-use 25,000");

  await setPlan(paid, "business", { overrides: { trackedMonth: 3, complaintsMonth: 1 } });
  const add = (article, ago = 5) => post(paid, "shipments", { article, booked: day(ago), amount: "" });
  const ids = []; for (const a of ["RGL00000011", "RGL00000012", "RGL00000013"]) { const r = await add(a); assert.equal(r.status, 201, JSON.stringify(r.data)); ids.push(r.data.record.id); }
  assert.equal((await add("RGL00000014")).data.code, "limit"); assert.equal((await add("RGL00000011")).data.code, "duplicate");
  for (let i = 0; i < 3; i++) await get(paid, "shipments");
  assert.equal((await paid.req(`/api/shipments/${ids[2]}`, { method: "DELETE" })).status, 200); assert.equal((await add("RGL00000013")).status, 201, "the same dispatch record is not charged again");
  assert.equal((await get(paid, "me/plan")).data.usage.tracked, 3);
  const complaint = await post(paid, "complaints", { kind: "delay", shipmentIds: [ids[0]], reason: "Not delivered." }); assert.equal(complaint.status, 201, JSON.stringify(complaint.data));
  assert.equal((await post(paid, "complaints", { kind: "delay", shipmentIds: [ids[1]] })).data.code, "limit");
  assert.equal((await paid.req(`/api/complaints/${complaint.data.complaint.id}`, { method: "PATCH", body: { reason: "Still not delivered." } })).status, 200);
  assert.equal((await get(paid, "me/plan")).data.usage.complaints, 1);
  ok("C06 tracked articles and complaint cases are counted once each; views and edits are free; own allowances apply");

  const expired = await setPlan(paid, "business", { start: day(40), expires: day(1) }); assert.deepEqual([expired.id, expired.expired], ["free", true]);
  assert.equal((await get(paid, "shipments")).data.code, "plan"); assert.equal((await claim(paid, "labels", keys(26))).data.code, "batch");
  assert.equal((await setPlan(paid, "business", { start: day(-2) })).id, "free", "not started yet");
  assert.equal((await post(admin, `admin/users/${paid.id}/plan`, { plan: "business", trial: true })).status, 422);
  assert.equal((await setPlan(paid, "business", { trial: true, expires: day(-7) })).trial, true);
  assert.equal((await get(paid, "shipments")).data.total, 3, "nothing was deleted by the downgrade");
  await setPlan(paid, "free"); assert.equal((await get(paid, "payments")).data.code, "plan");
  assert.equal((await get(paid, "me/export")).data.data.shipmentRecords.length, 3, "the export still holds every record");
  assert.equal((await post(admin, "admin/plans", { ...plans[0], labelsBatch: 30 })).status, 200); assert.equal((await claim(free, "money", keys(26))).data.code, "batch");
  assert.equal((await get(free, "me/plan")).data.plan.labelsBatch, 30); assert.equal((await post(admin, "admin/plans", plans[0])).status, 200);
  assert.equal((await post(admin, "admin/plans", { ...plans[0], price: -1 })).status, 422);
  ok("C07 trial, start and expiry dates, downgrade and an edited plan take effect; stored records stay and come back");

  assert.match((await post(free, "me/upgrade", { plan: "premium", note: "Please" })).data.message, /Premium/u);
  let book = (await get(admin, "admin/commerce")).data; assert.equal(book.billing, false); assert.equal(book.upgrades.find((u) => u.userId === free.id)?.plan, "premium"); assert.equal(book.counts.free >= 2, true);
  await setPlan(free, "premium"); book = (await get(admin, "admin/commerce")).data; assert.ok(!book.upgrades.some((u) => u.userId === free.id)); await setPlan(free, "free");
  assert.equal((await post(admin, `admin/users/${free.id}/status`, { status: "suspended" })).status, 200); assert.equal((await get(free, "me/plan")).status, 401);
  assert.equal((await post(admin, `admin/users/${free.id}/status`, { status: "active" })).status, 200);
  assert.equal((await get(admin, `admin/users/${free.id}/plan`)).status, 200);
  const log = (await get(admin, "admin/audit")).data.entries; for (const action of ["set_plan", "save_plan", "suspend", "view_plans", "view_user_plan"]) assert.ok(log.some((e) => e.action.includes(action)), action);
  assert.match(log.find((e) => e.action === "set_plan").detail, /"plan"/u);
  ok("C08 upgrade requests, plan counts, suspension and an audit entry for every change");

  const name = `Orders ${RUN}.csv`, hash = `0:${randomBytes(32).toString("hex")}`, batch = crypto.randomUUID();
  assert.equal((await post(paid, "files/check", { name, hash })).data.found, null);
  assert.equal((await post(paid, "files", { name, hash, batch })).status, 200);
  for (const again of [name, `  ${name.toUpperCase()} `]) assert.equal((await post(paid, "files/check", { name: again, hash: `0:${"1".repeat(64)}` })).data.found?.by, "name");
  assert.equal((await post(paid, "files/check", { name: "renamed.csv", hash })).data.found?.by, "content");
  assert.equal((await post(paid, "files/check", { name, hash })).data.found?.by, "content", "the unchanged file may rebuild a lost batch");
  assert.equal((await post(paid, "files/check", { name: "corrected.csv", hash: `0:${"2".repeat(64)}` })).data.found, null);
  assert.equal((await post(other, "files/check", { name, hash })).data.found, null);
  assert.equal((await paid.req(`/api/files?batch=${batch}`, { method: "DELETE" })).status, 200); assert.equal((await post(paid, "files/check", { name, hash })).data.found, null);
  ok("C09 a file name or content already in the account is recognised, a corrected file under a new name is not, and accounts never see each other");

  assert.equal((await post(client(), "auth/register", { email: `x-${RUN}@example.com`, password: PW, terms: true, type: "business", name: "No Address Traders" })).status, 400);
  const shopMail = `shop-${RUN}@example.com`, shop = await account(shopMail, { type: "business", name: "Sample Traders", ...BIZ });
  assert.equal((await get(shop, "me/business")).data.business.name, "Sample Traders");
  assert.equal((await shop.req("/api/me", { method: "PATCH", body: { name: "Other Name" } })).status, 403);
  assert.equal((await shop.req("/api/me", { method: "PATCH", body: { type: "individual" } })).data.user.type, "business");
  const fake = { id: "p1", title: "Main", businessName: "Other Name", senderName: "Somebody", address: "Elsewhere", city: "Karachi", district: "X", province: "Sindh", postalCode: "11111", telephone: "03119999999", email: "", custom: [{ label: "Brand", value: "Other" }] };
  assert.equal((await shop.req("/api/data/profiles", { method: "PUT", body: { value: { activeId: "p1", profiles: [fake] } } })).status, 200);
  const printed = (await get(shop, "data/profiles")).data.value.profiles[0];
  assert.deepEqual([printed.businessName, printed.senderName, printed.address, printed.city, printed.telephone, printed.custom], ["Sample Traders", "Sample Traders", BIZ.address, BIZ.city, BIZ.phone, []]);
  assert.equal((await shop.req("/api/data/business", { method: "PUT", body: { value: { businessName: "Other Name", phone: "03119999999", city: "Karachi" } } })).status, 200);
  assert.equal((await get(shop, "data/business")).data.value.businessName, "Sample Traders");
  assert.equal((await post(shop, "me/business", { name: "Other Name", ...BIZ })).status, 409);
  assert.equal((await post(shop, "me/changes", { name: "Other Name" })).status, 403);
  ok("C10 the registered business name and details cannot be changed directly, through sender profiles or business data");

  assert.equal((await post(shop, "me/changes", { address: "Shop 2, New Market", phone: "03001111111" })).status, 200);
  let waiting = (await get(admin, "admin/commerce")).data.changes.find((c) => c.userId === shop.id);
  assert.deepEqual([waiting.current.address, waiting.proposed.address], [BIZ.address, "Shop 2, New Market"]);
  assert.equal((await get(shop, "me/business")).data.business.address, BIZ.address);
  assert.equal((await post(shop, `admin/changes/${waiting.id}`, { decision: "approve" })).status, 404);
  assert.equal((await post(admin, `admin/changes/${waiting.id}`, { decision: "reject" })).status, 422);
  assert.equal((await post(admin, `admin/changes/${waiting.id}`, { decision: "reject", reason: "Send proof of address." })).status, 200);
  assert.match((await mailTo(admin, shopMail))[0].body, /rejected.*Send proof/u);
  await post(shop, "me/changes", { address: "Shop 2, New Market" }); waiting = (await get(admin, "admin/commerce")).data.changes.find((c) => c.userId === shop.id);
  assert.equal((await post(admin, `admin/changes/${waiting.id}`, { decision: "approve" })).status, 200);
  assert.equal((await get(shop, "me/business")).data.business.address, "Shop 2, New Market"); assert.equal((await get(shop, "data/profiles")).data.value.profiles[0].address, "Shop 2, New Market");
  assert.match((await mailTo(admin, shopMail))[0].body, /approved/u);
  ok("C11 a profile change waits for the administrator, who sees both values; rejection needs a reason; the customer is told");

  const next = `shop-new-${RUN}@example.com`;
  assert.equal((await post(shop, "me/changes", { email: next })).status, 200);
  waiting = (await get(admin, "admin/commerce")).data.changes.find((c) => c.userId === shop.id);
  assert.equal((await post(admin, `admin/changes/${waiting.id}`, { decision: "approve" })).status, 409, "not before the new address is confirmed");
  const change = /change=([\w-]+)/u.exec((await mailTo(shop, next))[0].body)[1];
  assert.equal((await post(client(), "auth/email-change", { token: change })).status, 200); assert.equal((await post(client(), "auth/email-change", { token: change })).status, 400);
  assert.equal((await get(shop, "me")).data.user.email, shopMail, "still waiting for approval");
  assert.equal((await post(admin, `admin/changes/${waiting.id}`, { decision: "approve" })).status, 200);
  assert.equal((await post(client(), "auth/login", { email: next, password: PW })).status, 200);
  const personMail = `person-${RUN}@example.com`, person = await account(personMail);
  await post(person, "me/changes", { email: `person-new-${RUN}@example.com` });
  assert.equal((await post(client(), "auth/email-change", { token: /change=([\w-]+)/u.exec((await mailTo(person, `person-new-${RUN}@example.com`))[0].body)[1] })).status, 200);
  assert.equal((await post(client(), "auth/login", { email: `person-new-${RUN}@example.com`, password: PW })).status, 200);
  ok("C12 an email change needs the new address to be confirmed, and for a business also approval");

  const artwork = "/workspace/mo-artwork.json";
  for (const path of [artwork, "/workspace%2fmo-artwork.json", "//workspace/mo-artwork.json", "/WORKSPACE/MO-ARTWORK.JSON"]) { const r = await client().req(path, { raw: true }); assert.ok(r.status !== 200 || !(await r.text()).includes("POSTAL"), `signed out: ${path} ${r.status}`); }
  const signed = await other.req(artwork, { raw: true }); if (signed.status === 200) assert.match(signed.headers.get("cache-control"), /private/u);
  ok(`C13 the form artwork is not given to a signed-out visitor (signed in: ${signed.status})`);

  { // C14 an administrator clears their own records; nobody else can, and other accounts are untouched
    const mine = async () => (await get(admin, "shipments")).data.summary.total;
    const add = (c, article) => post(c, "shipments", { article, booked: day(3), amount: "1000" });
    const first = await add(admin, "VPL00009001"); assert.equal(first.status, 201, JSON.stringify(first.data));
    const other = await account(`clear-${RUN}@example.com`); await setPlan(other, "business"); assert.equal((await add(other, "VPL00009002")).status, 201);
    assert.equal((await post(admin, `payments/${first.data.record.id}`, { type: "receive", amount: 500, day: day(1), key: `k-${RUN}-clear1` })).status, 200);
    await admin.req("/api/data/profiles", { method: "PUT", body: { value: { activeId: "p1", profiles: [{ id: "p1", title: "Main", senderName: "Sender", address: "1 Road", city: "Lahore", telephone: "0300-0000000", businessName: "", district: "", province: "", postalCode: "", email: "", custom: [] }] } } });
    const usage = (await get(admin, "me/plan")).data.usage, before = await mine();
    assert.ok(before >= 1);
    assert.equal((await post(other, "me/clear-records", { password: PW })).status, 404);
    assert.equal((await post(client(), "me/clear-records", { password: PW })).status, 401);
    assert.equal((await post(admin, "me/clear-records", { password: "wrong-password-1" })).status, 403); assert.equal(await mine(), before);
    const done = await post(admin, "me/clear-records", { password: PW }); assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(await mine(), 0);
    assert.equal((await get(admin, "dashboard")).data.dashboard.recent.filter((x) => x.type !== "login").length, 0);
    assert.equal((await get(admin, "data/profiles")).data.value.profiles.length, 1);
    assert.deepEqual((await get(admin, "me/plan")).data.usage, usage);
    assert.equal((await get(other, "shipments")).data.summary.total, 1);
    const again = await add(admin, "VPL00009001"); assert.equal(again.status, 201); // and the payment history is protected again
    assert.ok((await get(admin, "admin/audit")).data.entries.some((e) => e.action === "clear_own_records"));
    ok("C14 an administrator clears only their own records; account, sender profile and usage counts stay");
  }

  console.log(`COMMERCE: ${n} checks passed${REMOTE ? " (remote)" : ""}`);
} finally { w.stop(); }
