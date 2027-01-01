// EPOST-006 shipment tracking, aging, complaints and administration against a LOCAL Worker (real Durable Objects). Fictional data only.
import "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { Client, startWorker } from "./lib/local-worker.mjs";

const REMOTE = process.env.TARGET_URL?.replace(/\/$/, "");
const PORT = 8795;
const stageHeaders = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {} } : await startWorker({ port: PORT, vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const NewClient = (headers = {}, opts) => new Client(w.base, { ...stageHeaders, ...headers }, opts);
if (REMOTE) assert.equal((await NewClient().req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const PW = "Correct-horse-9", RUN = Math.random().toString(36).slice(2, 7);
const day = (offset) => new Date(Date.now() + 5 * 3600000 - offset * 86400000).toISOString().slice(0, 10);
async function login(email, name = "Test Person") {
  const c = NewClient();
  assert.equal((await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type: "individual", name, terms: true } })).status, 200);
  const msgs = (await c.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages;
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token: /token=([\w-]+)/.exec(msgs[0].body)[1] } })).status, 200);
  assert.equal((await c.req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 200);
  return c;
}
const add = (c, o) => c.req("/api/shipments", { method: "POST", body: { booked: day(3), ...o } });
try {
  const alice = await login(`alice-${RUN}@example.com`), bob = await login(`bob-${RUN}@example.com`);

  // T01-T03 individual entry, validation, duplicates, reforwards
  let r = await add(alice, { article: "00012345678", recipient: "Test Receiver", destination: "Lahore", service: "VPL", amount: "Rs. 2,500", notes: "fictional" });
  assert.equal(r.status, 201); assert.equal(r.data.record.article, "00012345678"); assert.equal(r.data.record.amount, 2500); assert.equal(r.data.record.dispatchNo, 1); assert.equal(r.data.record.payment, "pending"); assert.equal(r.data.record.status, "unverified");
  const first = r.data.record;
  ok("T01 individual entry keeps the article number and its leading zeros exactly; pending payment inferred from an amount");
  for (const bad of [{ article: "" }, { article: "<b>x</b>" }, { article: "ART-1", booked: day(-5) }, { article: "ART-1", booked: "31/02/2026" }, { article: "ART-1", amount: "12abc" }, { article: "ART-1", status: "teleported" }]) assert.equal((await add(alice, bad)).status, 422, JSON.stringify(bad));
  assert.equal((await alice.req("/api/shipments", { method: "POST", body: [], })).status, 400);
  ok("T02 invalid article, impossible/future date, bad amount and unknown status are refused (422)");
  r = await add(alice, { article: "000 123 45678", booked: first.booked }); assert.equal(r.status, 409); assert.equal(r.data.code, "duplicate");
  r = await add(alice, { article: "00012345678", booked: day(1) }); assert.equal(r.status, 409); assert.equal(r.data.code, "reforward");
  r = await add(alice, { article: "00012345678", booked: day(1), reforward: true }); assert.equal(r.status, 201); assert.equal(r.data.record.dispatchNo, 2);
  const reforwarded = r.data.record;
  ok("T03 duplicates are refused; the same article on a new date needs confirmation and becomes a separate dispatch record (dispatch 2)");

  // T04 bulk import
  const rows = [{ article: "0099887766", booked: day(10), recipient: "A", destination: "Karachi", amount: "1000" }, { article: "0099887766", booked: day(10) }, { article: "RGL-77", booked: day(40), amount: "500", status: "transit" }, { article: "00012345678", booked: day(2) }, { article: "", booked: day(1) }, { article: "BAD<>", booked: day(1) }];
  let imp = await alice.req("/api/shipments/import", { method: "POST", body: { rows, dryRun: true } });
  assert.equal(imp.status, 200); assert.deepEqual([imp.data.result.added, imp.data.result.duplicates, imp.data.result.reforwards, imp.data.result.invalid], [2, 1, 1, 2]);
  assert.equal((await alice.req("/api/shipments")).data.total, 2, "dry run writes nothing");
  imp = await alice.req("/api/shipments/import", { method: "POST", body: { rows, onReforward: "add" } });
  assert.deepEqual([imp.data.result.added, imp.data.result.skipped], [3, 1]);
  const list = (await alice.req("/api/shipments?size=200&sort=article&dir=asc")).data;
  assert.equal(list.total, 5); assert.ok(list.rows.some((x) => x.article === "0099887766")); assert.deepEqual(list.rows.filter((x) => x.article === "00012345678").map((x) => x.dispatchNo).sort(), [1, 2, 3]);
  assert.equal((await alice.req("/api/shipments/import", { method: "POST", body: { rows: [] } })).status, 422);
  assert.equal((await alice.req("/api/shipments/import", { method: "POST", body: { rows: Array.from({ length: 501 }, () => ({})) } })).status, 422);
  ok("T04 bulk import: dry run changes nothing; duplicates skipped, reforwards added as separate dispatches, bad rows reported, batch size limited");

  // T05 search / filters / export
  assert.equal((await alice.req("/api/shipments?q=0099887766")).data.total, 1);
  assert.equal((await alice.req("/api/shipments?q=karachi")).data.total, 1);
  assert.equal((await alice.req("/api/shipments?status=transit")).data.total, 1);
  assert.equal((await alice.req("/api/shipments?band=4")).data.rows[0].article, "RGL-77");
  assert.equal((await alice.req("/api/shipments?reforwarded=1")).data.total, 2);
  assert.equal((await alice.req(`/api/shipments?from=${day(12)}&to=${day(9)}`)).data.total, 1);
  assert.equal((await alice.req("/api/shipments?size=2&page=2")).data.rows.length, 2);
  await add(alice, { article: "ART-FORMULA", recipient: "=HYPERLINK(\"http://x\")" });
  const csv = (await alice.req("/api/shipments/export?q=formula", { raw: true })); const csvText = await csv.text();
  assert.match(csv.headers.get("content-type"), /text\/csv/); assert.match(csvText, /"'=HYPERLINK/); assert.match(csvText, /EPTrack_Live\.aspx\?ArticleIDz=ART-FORMULA/);
  const ex = await (await alice.req("/api/shipments/export", { raw: true })).text(); assert.match(ex, /"00012345678"/);
  ok("T05 search, status/aging/date/reforward filters, paging and CSV export (formula-safe, leading zeros kept, official link column)");

  // T06 manual status updates and transitions, customer-supplied tracking import
  let p = await alice.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { status: "delivered", asOf: day(1) } });
  assert.equal(p.status, 200); assert.equal(p.data.record.status, "delivered"); assert.equal(p.data.record.statusSource, "manual"); assert.match(p.data.record.statusAt, /^\d{4}-\d{2}-\d{2}T/);
  p = await alice.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { status: "transit" } }); assert.equal(p.status, 409); assert.equal(p.data.code, "transition");
  p = await alice.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { status: "transit", correction: true } }); assert.equal(p.status, 200);
  assert.equal((await alice.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { status: "delivered", asOf: day(-3) } })).status, 422);
  assert.equal((await alice.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { article: "CHANGED-1" } })).status, 422);
  assert.equal((await alice.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { amount: "1,800", payment: "received", notes: "paid by cash" } })).data.record.payment, "received");
  const si = await alice.req("/api/shipments/status-import", { method: "POST", body: { updates: [{ article: "0099887766", status: "delivered", asOf: day(2) }, { article: "NOT-MINE-1", status: "delivered" }, { article: "00012345678", status: "delivered" }, { article: "VPL77", status: "weird" }] } });
  assert.equal(si.data.result.updated, 1); assert.deepEqual(si.data.result.unmatched, ["NOT-MINE-1"]); assert.deepEqual(si.data.result.ambiguous, ["00012345678"]);
  const imported = (await alice.req("/api/shipments?q=0099887766")).data.rows[0]; assert.equal(imported.status, "delivered"); assert.equal(imported.statusSource, "customer_import");
  assert.equal((await alice.req("/api/shipments?q=ART-FORMULA")).data.rows[0].status, "unverified", "no status is ever invented");
  ok("T06 manual status updates carry source and time; closed shipments need a confirmed correction; customer tracking imports match by article only and never guess");

  // T07 aging settings, dashboard figures, payment independent of status
  assert.equal((await alice.req("/api/data/settings", { method: "PUT", body: { value: { bands: [7, 7, 21, 30] } } })).status, 422);
  assert.equal((await alice.req("/api/data/settings", { method: "PUT", body: { value: { bands: [7, 14, 21] } } })).status, 422);
  assert.equal((await alice.req("/api/data/settings", { method: "PUT", body: { value: { bands: [2, 5, 9, 20], emailSummary: true } } })).status, 200);
  let d = (await alice.req("/api/dashboard?aging=15")).data.dashboard;
  assert.deepEqual(d.tracking.bands4, [2, 5, 9, 20]); assert.equal(d.tracking.total, 6); assert.equal(d.tracking.delivered, 1);
  assert.deepEqual(d.tracking.bands, [2, 2, 0, 0, 1]); assert.equal(d.tracking.awaiting + d.tracking.delivered + d.tracking.returned, d.tracking.total);
  assert.deepEqual([d.tracking.outstanding.count, d.tracking.outstanding.amount], [2, 1500], "payment is independent of status: a delivered shipment can still be unpaid");
  await alice.req("/api/data/settings", { method: "PUT", body: { value: { bands: [7, 14, 21, 30] } } });
  d = (await alice.req("/api/dashboard?aging=15")).data.dashboard;
  assert.equal(d.shipments.aging, 1, "legacy aging-by-days still counts open shipments only"); assert.equal(d.tracking.alerts, 1);
  ok("T07 configurable aging thresholds (validated), band counts, alerts exclude delivered/returned, payment totals independent of status");

  // T08 complaints
  const delayed = (await alice.req("/api/shipments?band=4&size=50")).data.rows.concat((await alice.req("/api/shipments?band=2")).data.rows);
  const ids = [delayed[0].id];
  assert.equal((await alice.req("/api/complaints", { method: "POST", body: { kind: "delay", shipmentIds: [] } })).status, 422);
  assert.equal((await alice.req("/api/complaints", { method: "POST", body: { kind: "delay", shipmentIds: ["does-not-exist-1"] } })).status, 422);
  let c = await alice.req("/api/complaints", { method: "POST", body: { kind: "delay", shipmentIds: [...ids, reforwarded.id], reason: "Not delivered." } });
  assert.equal(c.status, 201); const cid = c.data.complaint.id; assert.equal(c.data.complaint.status, "draft"); assert.equal(c.data.complaint.reference, ""); assert.match(c.data.complaint.draft, /Article /); assert.match(c.data.complaint.draft, /Not delivered\./);
  assert.equal((await alice.req(`/api/complaints/${cid}/record`, { method: "POST", body: { reference: "CMP-1", submittedAt: day(1) } })).status, 422, "cannot record before approval");
  assert.equal((await alice.req(`/api/complaints/${cid}`, { method: "PATCH", body: { draft: "Edited draft text that is long enough to approve." } })).status, 200);
  assert.equal((await alice.req(`/api/complaints/${cid}/approve`, { method: "POST", body: {} })).data.complaint.status, "approved");
  assert.equal((await alice.req(`/api/complaints/${cid}`, { method: "PATCH", body: { draft: "changed after approval" } })).status, 422);
  for (const bad of [{}, { reference: "A", submittedAt: day(1) }, { reference: "CMP-778" }, { reference: "CMP-778", submittedAt: day(-2) }]) assert.equal((await alice.req(`/api/complaints/${cid}/record`, { method: "POST", body: bad })).status, 422, JSON.stringify(bad));
  c = await alice.req(`/api/complaints/${cid}/record`, { method: "POST", body: { reference: "CMP-778-TEST", submittedAt: day(9), channel: "phone" } });
  assert.equal(c.status, 200); assert.equal(c.data.complaint.status, "submitted"); assert.equal(c.data.complaint.reference, "CMP-778-TEST"); assert.equal(c.data.complaint.followUp, day(2), "follow-up defaults to 7 days after submission");
  assert.ok(c.data.complaint.history.length >= 3);
  const cl = (await alice.req("/api/complaints")).data; assert.equal(cl.due, 1); assert.equal((await alice.req("/api/dashboard")).data.dashboard.tracking.followUpsDue, 1);
  assert.equal((await alice.req(`/api/complaints/${cid}`, { method: "DELETE" })).status, 409, "submitted complaints are kept");
  const again = await alice.req("/api/complaints", { method: "POST", body: { kind: "nodelivery", shipmentIds: ids } }); assert.equal(again.status, 409, "no second active complaint for the same dispatch (EPOST-006C)"); assert.equal(again.data.code, "ineligible");
  assert.equal((await alice.req(`/api/complaints/${cid}/close`, { method: "POST", body: { note: "Resolved" } })).data.complaint.status, "closed");
  const draft2 = (await alice.req("/api/complaints", { method: "POST", body: { kind: "nodelivery", shipmentIds: ids } })).data.complaint.id;
  assert.equal((await alice.req(`/api/complaints/${draft2}`, { method: "DELETE" })).status, 200);
  ok("T08 complaints: drafts from selected shipments, approval, a real reference + date required to record a submission, follow-up reminders, history, closing");

  // T09 isolation
  assert.equal((await bob.req("/api/shipments")).data.total, 0); assert.equal((await bob.req("/api/complaints")).data.complaints.length, 0);
  assert.equal((await bob.req(`/api/shipments/${first.id}`, { method: "PATCH", body: { notes: "x" } })).status, 404);
  assert.equal((await bob.req(`/api/shipments/${first.id}`, { method: "DELETE" })).status, 404);
  assert.equal((await bob.req("/api/complaints", { method: "POST", body: { kind: "delay", shipmentIds: [first.id] } })).status, 422);
  assert.equal((await bob.req(`/api/complaints/${cid}/close`, { method: "POST", body: {} })).status, 404);
  assert.equal((await bob.req("/api/shipments/status-import", { method: "POST", body: { updates: [{ article: "0099887766", status: "returned" }] } })).data.result.unmatched[0], "0099887766");
  assert.equal((await add(bob, { article: "00012345678" })).status, 201, "the same article number in another account is independent");
  assert.equal((await NewClient().req("/api/shipments")).status, 401); assert.equal((await NewClient().req("/api/complaints")).status, 401);
  assert.equal((await alice.req("/api/shipments", { method: "POST", body: { article: "ART-9", booked: day(1) }, origin: "https://evil.example" })).status, 403);
  ok("T09 data isolation: another customer cannot read, change, delete, complain about or status-update these records; anonymous and cross-origin refused");

  // T10 legacy document compatibility and migration
  const carol = await login(`carol-${RUN}@example.com`);
  assert.equal((await carol.req("/api/data/shipments", { method: "PUT", body: { value: [{ id: "legacy1", article: "OLD-0001", booked: day(5), amount: "300", status: "transit", payment: "pending" }] } })).status, 200);
  const cl1 = (await carol.req("/api/shipments")).data.rows; assert.equal(cl1.length, 1); assert.equal(cl1[0].article, "OLD-0001"); assert.equal(cl1[0].amount, 300);
  await add(carol, { article: "NEW-RICH-1" });
  assert.equal((await carol.req("/api/data/shipments", { method: "PUT", body: { value: [] } })).status, 200);
  const cl2 = (await carol.req("/api/shipments")).data.rows; assert.deepEqual(cl2.map((x) => x.article), ["NEW-RICH-1"], "the earlier document only replaces records that came from it");
  ok("T10 the earlier shipments document still works and never deletes records created by the new tracker");

  // T11 summary e-mails are OFF (owner decision EPOST-006A): the endpoint is gone for signed-in customers too, and nothing is sent.
  const before = (await alice.req(`/api/_test/outbox?to=${encodeURIComponent(`alice-${RUN}@example.com`)}`)).data.messages.length;
  for (let i = 0; i < 4; i++) assert.equal((await alice.req("/api/summary/email", { method: "POST", body: {} })).status, 410);
  const box = (await alice.req(`/api/_test/outbox?to=${encodeURIComponent(`alice-${RUN}@example.com`)}`)).data.messages;
  assert.equal(box.length, before); assert.ok(!box.some((m) => /shipment summary/i.test(m.subject)));
  assert.equal((await alice.req("/api/data/settings")).data.value.emailSummary, false);
  ok("T11 shipment summary e-mails are switched off: 410 for every request, no message sent, the setting is stored as off");

  // T12 administration
  const admin = await login("admin@example.com", "Site Admin");
  const ov = await admin.req("/api/admin/overview"); assert.equal(ov.status, 200); assert.equal(ov.data.billing, false); assert.ok(ov.data.usage.shipments >= 8); assert.ok(ov.data.usage.customers >= 4); assert.ok(ov.data.usage.complaintsPrepared >= 2);
  const users = (await admin.req(`/api/admin/users?q=alice-${RUN}`)).data.users; assert.equal(users.length, 1); assert.ok(users[0].usage.shipments >= 6); assert.ok(users[0].usage.complaints >= 2);
  const raw = JSON.stringify([ov.data, users]); assert.doesNotMatch(raw, /0099887766|RGL-77|Test Receiver|CMP-778|Not delivered|fictional|Karachi/);
  for (const [path, method] of [["/api/admin/overview", "GET"], ["/api/admin/audit", "GET"], ["/api/admin/users", "GET"], ["/api/admin/stats", "GET"]]) assert.equal((await bob.req(path, { method })).status, 404, `customer ${path}`);
  assert.equal((await NewClient().req("/api/admin/overview")).status, 401);
  const uid = users[0].id;
  assert.equal((await bob.req(`/api/admin/users/${uid}/signout`, { method: "POST", body: {} })).status, 404);
  assert.equal((await admin.req(`/api/admin/users/${uid}/resend`, { method: "POST", body: {} })).status, 409, "already confirmed");
  const so = await admin.req(`/api/admin/users/${uid}/signout`, { method: "POST", body: {} }); assert.equal(so.status, 200); assert.ok(so.data.sessionsEnded >= 1);
  assert.equal((await alice.req("/api/shipments")).status, 401, "support sign-out ended the customer's session");
  const adminId = (await admin.req("/api/me")).data.user.id; assert.equal((await admin.req(`/api/admin/users/${adminId}/status`, { method: "POST", body: { status: "suspended" } })).status, 400);
  const audit = (await admin.req("/api/admin/audit")).data.entries; const actions = audit.map((e) => e.action);
  for (const a of ["view_overview", "view_users", "signout_user"]) assert.ok(actions.includes(a), a);
  assert.ok(audit.every((e) => e.admin === "admin@example.com")); assert.ok(audit.find((e) => e.action === "signout_user").target.startsWith("alice-"));
  ok("T12 admin console: aggregate usage without customer content, support tools, every action in the audit log, customers/anonymous refused, admins protected");

  // T13 export, deletion and large volume
  const bobExport = (await bob.req("/api/me/export")).data.data; assert.equal(bobExport.shipmentRecords.length, 1); assert.ok(Array.isArray(bobExport.complaints));
  const big = await login(`big-${RUN}@example.com`);
  const t0 = Date.now(); let added = 0;
  // 4000 rows locally (the unit test covers 20,000 in the shared core). 500 on staging: it shares the account's daily row-write limit with production.
  const VOLUME = REMOTE ? 500 : 4000;
  for (let b = 0; b < VOLUME / 500; b++) {
    const res = await big.req("/api/shipments/import", { method: "POST", body: { rows: Array.from({ length: 500 }, (_, i) => ({ article: `${String(b * 500 + i).padStart(10, "0")}`, booked: day(i % 60), recipient: `R ${i}`, destination: `City ${i % 40}`, amount: i % 3 ? "" : "1500" })) } });
    assert.equal(res.status, 200); added += res.data.result.added;
  }
  assert.equal(added, VOLUME); const t1 = Date.now() - t0;
  const q0 = Date.now(); const page = (await big.req(`/api/shipments?q=${String(VOLUME - 1).padStart(10, "0")}&size=50`)).data; const qMs = Date.now() - q0;
  assert.equal(page.total, 1); assert.equal(page.summary.total, VOLUME); assert.equal(page.rows[0].article, String(VOLUME - 1).padStart(10, "0"));
  assert.ok(t1 < 90_000, `import took ${t1} ms`); assert.ok(qMs < 5000, `search took ${qMs} ms`);
  console.log(`   (${VOLUME}-row import ${t1} ms, search+summary ${qMs} ms)`);
  const gone = await login(`gone-${RUN}@example.com`); await add(gone, { article: "GONE-0001" });
  assert.equal((await gone.req("/api/me/delete", { method: "POST", body: { password: PW } })).status, 200);
  const gone2 = await login(`gone-${RUN}@example.com`); assert.equal((await gone2.req("/api/shipments")).data.total, 0);
  ok(`T13 export includes the new records, deletion removes them, ${VOLUME}-row import and search stay fast`);
  console.log(`TRACKING API: ${n} checks passed`);
} catch (error) { console.error("FAIL", error); process.exitCode = 1; } finally { w.stop(); }
