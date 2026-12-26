// EPOST-006C shared batches, dispatch confirmation, complaint eligibility, credential-free URLs and administrator access against a LOCAL Worker
// (real Durable Objects) or private staging. Fictional data only.
import "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { apiCustomer } from "./lib/account.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { BATCH_CHUNK, packRecord } from "../site/batch-schema.js";

const REMOTE = process.env.TARGET_URL?.replace(/\/$/u, ""), PORT = 8798;
const headers = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {}, log: () => "" } : await startWorker({ port: PORT, name: "batches", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "new-admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
if (REMOTE) assert.equal((await new Client(w.base, headers).req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const RUN = Math.random().toString(36).slice(2, 7), id = () => crypto.randomUUID();
const day = (offset) => new Date(Date.now() + 5 * 3600000 - offset * 86400000).toISOString().slice(0, 10);
const record = (i, over = {}) => packRecord({ orderId: `00${i}`, name: `Receiver ${i}`, phone: `0300${String(i).padStart(7, "0")}`, address: `${i} Example Road`, tracking: `VPL${String(i).padStart(8, "0")}`, cod: "1,250", city: "Lahore", province: "Punjab", ...over });
const put = (c, path, body) => c.req(`/api/${path}`, { method: "PUT", body });
const post = (c, path, body = {}) => c.req(`/api/${path}`, { method: "POST", body });
async function save(c, records, name = "orders.xlsx") {
  const batch = id(); assert.equal((await put(c, `batches/${batch}`, { name, total: records.length, invalid: 0, consent: true })).status, 200);
  for (let i = 0; i * BATCH_CHUNK < records.length; i++) assert.equal((await put(c, `batches/${batch}/chunks/${i}`, { rows: records.slice(i * BATCH_CHUNK, (i + 1) * BATCH_CHUNK) })).status, 200);
  return batch;
}
async function readAll(c, batch) { const out = []; for (let from = 0; from !== null;) { const r = await c.req(`/api/batches/${batch}/chunks?from=${from}`); if (r.status !== 200) return r.status; out.push(...r.data.chunks.flat()); from = r.data.next; } return out; }

try {
  const [alice, bob, admin] = await Promise.all([apiCustomer(w.base, `alice-${RUN}@example.com`, { headers }), apiCustomer(w.base, `bob-${RUN}@example.com`, { headers }), apiCustomer(w.base, REMOTE ? `carol-${RUN}@example.com` : "new-admin@example.com", { headers })]);

  // B01 consent
  const refused = id(); let r = await put(alice, `batches/${refused}`, { name: "a.csv", total: 1 });
  assert.equal(r.status, 409); assert.equal(r.data.code, "consent"); assert.equal((await alice.req("/api/batches")).data.batches.length, 0);
  assert.equal((await put(alice, `batches/${refused}/chunks/0`, { rows: [record(1)] })).status, 404, "records of a refused batch are not stored");
  ok("B01 nothing is stored in the account without the customer's agreement");

  // B02 exact values, order, idempotent upload
  const records = Array.from({ length: 2600 }, (_, i) => record(i + 1)); records[0] = record(1, { orderId: "000071", tracking: "00012345678", cod: "0950.50", name: "محمد علی" });
  const batch = await save(alice, records);
  assert.equal((await put(alice, `batches/${batch}/chunks/0`, { rows: records.slice(0, BATCH_CHUNK) })).status, 200, "sending a part again is safe");
  assert.deepEqual(await readAll(alice, batch), records);
  const meta = (await alice.req("/api/batches")).data.batches; assert.equal(meta.length, 1); assert.deepEqual([meta[0].total, meta[0].complete, meta[0].name], [2600, true, "orders.xlsx"]);
  ok("B02 a saved batch returns exactly: article numbers, leading zeros, amounts, Urdu names, order; a repeated part creates no duplicate");

  // B03 bad input
  for (const rows of [[], "x", [["a", 1]], [Array(99).fill("x")], records.slice(0, 10), Array.from({ length: BATCH_CHUNK + 1 }, () => record(1))]) assert.equal((await put(alice, `batches/${batch}/chunks/0`, { rows })).status, 422);
  assert.equal((await put(alice, `batches/${batch}/chunks/99`, { rows: records.slice(0, BATCH_CHUNK) })).status, 422);
  for (const total of [0, -1, 1.5, 20001, "x"]) assert.equal((await put(alice, `batches/${id()}`, { name: "x", total, consent: true })).status, 422, String(total));
  assert.equal((await put(alice, `batches/${batch}`, { name: "x", total: 5 })).status, 409, "the size of a stored batch is fixed");
  assert.deepEqual((await readAll(alice, batch)).length, 2600);
  ok("B03 malformed, oversized and misplaced parts are refused and leave the batch unchanged");

  // B04 tenant isolation
  const mine = "/api/batches/" + batch;
  assert.equal((await bob.req("/api/batches")).data.batches.length, 0); assert.equal(await readAll(bob, batch), 404);
  assert.equal((await put(bob, `batches/${batch}/chunks/0`, { rows: records.slice(0, BATCH_CHUNK) })).status, 404); assert.equal((await bob.req(mine, { method: "DELETE" })).status, 404); assert.deepEqual((await bob.req(`${mine}/state`)).data.rows, []);
  const same = await put(bob, `batches/${batch}`, { name: "bob.csv", total: 1, consent: true }); assert.equal(same.status, 200); // the same id in another account is another batch
  assert.equal((await put(bob, `batches/${batch}/chunks/0`, { rows: [record(9)] })).status, 200); assert.equal((await readAll(alice, batch)).length, 2600);
  const anon = new Client(w.base, headers); for (const p of ["/api/batches", mine + "/chunks?from=0", mine + "/state", "/api/complaints/eligible"]) assert.equal((await anon.req(p)).status, 401, p);
  assert.equal((await alice.req(mine, { method: "DELETE", origin: "https://evil.example" })).status, 403);
  ok("B04 tenant isolation: another customer, a visitor or another site cannot list, read, change or delete a batch");

  // B05 import is not dispatch; confirming twice creates no duplicate
  assert.equal((await alice.req("/api/shipments")).data.total, 0, "an imported batch creates no shipment"); assert.equal((await alice.req("/api/complaints/eligible")).data.total, 0);
  const rows = records.slice(0, 6).map((x, i) => ({ article: x[6], booked: day(20), recipient: x[3], destination: x[10], amount: i === 0 ? "" : "1250" }));
  const send = () => post(alice, "shipments/import", { rows, onDuplicate: "skip", onReforward: "skip", batch });
  assert.equal((await send()).data.result.added, 6); r = (await send()).data.result; assert.deepEqual([r.added, r.duplicates], [0, 6]);
  assert.equal((await alice.req("/api/shipments")).data.total, 6); const state = (await alice.req(`${mine}/state`)).data.rows; assert.equal(state.length, 6);
  assert.ok((await alice.req(`/api/shipments?batch=${batch}`)).data.rows.some((s) => s.article === "00012345678"));
  r = (await post(alice, "shipments/import", { rows: [{ ...rows[0], booked: day(2) }], onReforward: "skip", batch })).data.result; assert.deepEqual([r.added, r.reforwardArticles], [0, ["00012345678"]]);
  assert.equal((await post(alice, "shipments/import", { rows: [{ ...rows[0], booked: day(2) }], onReforward: "add", batch })).data.result.added, 1);
  assert.deepEqual((await alice.req("/api/shipments?q=00012345678")).data.rows.map((s) => s.dispatchNo).sort(), [1, 2]);
  ok("B05 importing creates no shipment; confirming the dispatch twice creates no duplicate; a second dispatch date is asked for, then kept as its own dispatch");

  // B06 pending-only complaints, on the server
  const all = (await alice.req("/api/shipments?size=50&sort=article&dir=asc")).data.rows, set = (s, status) => alice.req(`/api/shipments/${s.id}`, { method: "PATCH", body: { status } });
  const [delivered, returned, cancelled, transit, open] = all.filter((s) => s.article.startsWith("VPL"));
  for (const [s, status] of [[delivered, "delivered"], [returned, "returned"], [cancelled, "cancelled"], [transit, "transit"]]) assert.equal((await set(s, status)).status, 200, status);
  const eligible = async () => (await alice.req("/api/complaints/eligible?size=50")).data; let e = await eligible();
  const ids = () => new Set(e.rows.map((s) => s.id)); for (const s of [delivered, returned, cancelled]) assert.ok(!ids().has(s.id)); for (const s of [transit, open]) assert.ok(ids().has(s.id));
  assert.deepEqual([e.excluded.delivered, e.excluded.returned, e.excluded.cancelled], [1, 1, 1]);
  for (const s of [delivered, returned, cancelled]) { r = await post(alice, "complaints", { kind: "delay", shipmentIds: [s.id] }); assert.equal(r.status, 409); assert.equal(r.data.code, "ineligible"); }
  assert.equal((await post(alice, "complaints", { kind: "delay", shipmentIds: [open.id, delivered.id] })).status, 409, "one ineligible article refuses the whole draft");
  assert.equal((await post(alice, "complaints", { kind: "delay", shipmentIds: [batch] })).status, 422, "a batch record is not a shipment");
  ok("B06 only confirmed, still undelivered dispatches are eligible: delivered, returned, cancelled and draft records are refused by the server");

  // B07 duplicates and re-check on approval
  const made = await post(alice, "complaints", { kind: "delay", shipmentIds: [open.id] }); assert.equal(made.status, 201); const cid = made.data.complaint.id;
  assert.equal((await post(alice, "complaints", { kind: "nodelivery", shipmentIds: [open.id] })).status, 409); e = await eligible(); assert.ok(!ids().has(open.id)); assert.equal(e.excluded.active, 1);
  const first = all.find((s) => s.article === "00012345678" && s.dispatchNo === 1), second = all.find((s) => s.article === "00012345678" && s.dispatchNo === 2);
  assert.equal((await post(alice, "complaints", { kind: "delay", shipmentIds: [first.id] })).status, 201); assert.equal((await post(alice, "complaints", { kind: "delay", shipmentIds: [second.id] })).status, 201, "another dispatch of the same article is a separate case");
  await set(open, "delivered"); r = await post(alice, `complaints/${cid}/approve`); assert.equal(r.status, 409); assert.equal(r.data.code, "ineligible");
  assert.equal((await alice.req(`/api/complaints/${cid}`, { method: "DELETE" })).status, 200);
  const raced = await Promise.all([1, 2, 3, 4].map(() => post(alice, "complaints", { kind: "delay", shipmentIds: [transit.id] }))); assert.deepEqual(raced.map((x) => x.status).sort(), [201, 409, 409, 409]);
  assert.equal((await post(bob, "complaints", { kind: "delay", shipmentIds: [transit.id] })).status, 422);
  ok("B07 one active complaint per dispatch (also when requested at the same moment); an article delivered meanwhile cannot be approved; other customers cannot use it");

  // B08 export and deletion
  const mineExport = (await alice.req("/api/me/export")).data.data; assert.equal(mineExport.savedBatches.length, 1); assert.equal(mineExport.savedBatches[0].records.length, 2600);
  assert.equal((await alice.req(mine, { method: "DELETE" })).status, 200); assert.equal(await readAll(alice, batch), 404); assert.equal((await alice.req("/api/shipments")).data.total, 7, "confirmed dispatches stay");
  ok("B08 the account export contains saved batches; deleting a batch removes its records and keeps confirmed dispatches");

  // B09 credentials never stay in an address
  for (const path of ["/login/", "/register/", "/", "/workspace/"]) {
    const x = await anon.req(`${path}?email=a%40example.com&password=Example-pass-1&confirm=Example-pass-1&next=%2Fworkspace%2Flabels%2F`); assert.equal(x.status, 302, path);
    const to = x.headers.get("location"); assert.equal(to, `${path}?next=%2Fworkspace%2Flabels%2F`); assert.equal(x.headers.get("cache-control"), "no-store"); assert.ok(!x.headers.get("referrer-policy") || x.headers.get("referrer-policy") === "no-referrer");
  }
  assert.equal((await anon.req("/login/?Password=x&next=//evil.example")).headers.get("location"), "/login/");
  for (const path of ["/login/", "/register/", "/forgot/", "/reset/"]) { const html = (await anon.req(path)).data; for (const form of html.match(/<form[^>]*data-auth[^>]*>/gu) ?? []) assert.match(form, /method="post"/u, path); }
  const viaForm = await anon.req("/login/", { method: "POST", body: {} }); assert.ok(viaForm.status >= 400 && !viaForm.headers.get("location"), "a form posted without JavaScript is not echoed anywhere");
  ok("B09 an address carrying a password is replaced at once by the clean address; sign-in forms can only POST");

  if (!REMOTE) {
    // B10 administrator access follows the configuration only
    assert.equal((await admin.req("/api/admin/stats")).status, 200); assert.equal((await alice.req("/api/admin/stats")).status, 404);
    const all2 = JSON.stringify([(await admin.req("/api/admin/overview")).data, (await admin.req("/api/admin/users")).data]); assert.doesNotMatch(all2, /VPL0000|00012345678|Example Road|orders\.xlsx/u, "the administrator sees no batch content");
    ok("B10 the administrator console opens for the configured administrator only and shows no batch content");
  }
  console.log(`BATCHES API: ${n} checks passed`);
} catch (error) { console.error("FAIL", error); console.error(w.log().slice(-600)); process.exitCode = 1; } finally { w.stop(); }
