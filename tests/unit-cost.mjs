// EPOST-LAUNCH-001B unit cost audit: what one Label, Money Order, imported shipment, tracked shipment and complaint use, measured in the local
// Workers runtime. Fictional data only. Usage: node tests/unit-cost.mjs <out.json> [sizes, e.g. 25,100]
import "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { apiCustomer } from "./lib/account.mjs";
import { startWorker } from "./lib/local-worker.mjs";
import { BATCH_CHUNK, packRecord } from "../site/batch-schema.js";
const IMPORT_BATCH = 500; // site/ship-core.js (not importable in plain Node)

const OUT = process.argv[2] ?? "unit-cost.json", SIZES = (process.argv[3] ?? "25,100,250,500,1000,20000").split(",").map(Number), PORT = 8873, CONFIG = ".unit-cost.wrangler.json";
const source = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gmu, ""));
const { env: _env, routes: _routes, ...top } = source;
writeFileSync(CONFIG, JSON.stringify({ ...top, main: "tests/lib/metered-entry.js" }));
const day = (ago) => new Date(Date.now() + 5 * 3600000 - ago * 86400000).toISOString().slice(0, 10);
const keys = (n) => Array.from({ length: n }, () => randomBytes(8).toString("hex"));
const article = (i) => `VPL${String(i).padStart(8, "0")}`;
const slices = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const results = [];
let w;
try {
  w = await startWorker({ port: PORT, name: "unit-cost", config: CONFIG, vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
  const read = async () => (await (await fetch(`${w.base}/api/_meter`)).json());
  async function measure(operation, records, run) {
    const before = await read(), started = performance.now();
    await run();
    const ms = Math.round(performance.now() - started), after = await read();
    const row = { operation, records, ms, ...Object.fromEntries(["worker", "durable", "read", "written", "kv", "bytes"].map((k) => [k, after[k] - before[k]])) };
    results.push(row); console.log(JSON.stringify(row));
    return row;
  }
  const expect = async (promise, ...status) => { const r = await promise; assert.ok(status.includes(r.status), `${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
  const post = (c, path, body = {}) => c.req(`/api/${path}`, { method: "POST", body });
  const put = (c, path, body) => c.req(`/api/${path}`, { method: "PUT", body });
  const get = (c, path) => c.req(`/api/${path}`);

  const admin = await apiCustomer(w.base, "admin@example.com");
  let free;
  await measure("account: register, confirm, sign in", 1, async () => { free = await apiCustomer(w.base, "free@example.com"); });
  await measure("account: one dashboard visit (Free)", 1, async () => { for (const p of ["me", "me/plan", "dashboard", "batches"]) await expect(get(free, p), 200); });
  await measure("account: Free print job of 25 Labels and 25 Money Orders with its visit", 25, async () => {
    for (const p of ["me", "me/plan", "batches"]) await expect(get(free, p), 200);
    await expect(post(free, "files/check", { name: "free.csv", hash: `0:${"a".repeat(64)}` }), 200);
    await expect(post(free, "files", { name: "free.csv", hash: `0:${"a".repeat(64)}`, batch: crypto.randomUUID() }), 200);
    for (const kind of ["labels", "money"]) await expect(post(free, "usage/claim", { kind, keys: keys(25) }), 200);
  });

  for (const n of SIZES) {
    const c = await apiCustomer(w.base, `unit-${n}@example.com`), id = (await get(c, "me")).data.user.id;
    await expect(post(admin, `admin/users/${id}/plan`, { plan: "platinum" }), 200);
    await measure("label: count one print job", n, async () => { await expect(post(c, "usage/claim", { kind: "labels", keys: keys(n) }), 200); });
    await measure("money order: count one print job", n, async () => { await expect(post(c, "usage/claim", { kind: "money", keys: keys(n) }), 200); });
    const records = Array.from({ length: n }, (_, i) => packRecord({ orderId: `00${i}`, name: `Receiver ${i}`, phone: `0300${String(i).padStart(7, "0")}`, address: `${i} Example Road, Sample Colony`, city: "Lahore", tracking: article(i + 1), cod: "950", weight: "250" }));
    const batch = crypto.randomUUID();
    await measure("batch: save in the account (optional)", n, async () => {
      await expect(put(c, `batches/${batch}`, { name: "orders.xlsx", total: n, invalid: 0, consent: true }), 200);
      for (const [i, part] of slices(records, BATCH_CHUNK).entries()) await expect(put(c, `batches/${batch}/chunks/${i}`, { rows: part }), 200);
    });
    const rows = Array.from({ length: n }, (_, i) => ({ article: article(i + 1), booked: day(5), amount: "950", recipient: `Receiver ${i}`, destination: "Lahore" }));
    await measure("shipment: import (record dispatch and track)", n, async () => {
      for (const part of slices(rows, IMPORT_BATCH)) { const d = await expect(post(c, "shipments/import", { rows: part, batch }), 200); assert.equal(d.result.added, part.length, JSON.stringify(d.result).slice(0, 300)); }
    });
    await measure("shipment: one status update for each", n, async () => {
      for (const part of slices(rows, IMPORT_BATCH)) await expect(post(c, "shipments/status-import", { updates: part.map((r) => ({ article: r.article, booked: r.booked, status: "transit", asOf: day(1) })) }), 200);
    });
    let ship;
    await measure("shipment: open the tracking list once", n, async () => { ship = (await expect(get(c, "shipments"), 200)).rows[0]; });
    await measure("shipment: open the dashboard once", n, async () => { await expect(get(c, "dashboard"), 200); });
    await measure("shipment: one manual edit", n, async () => { await expect(c.req(`/api/shipments/${ship.id}`, { method: "PATCH", body: { notes: "Checked." } }), 200); });
    let complaint;
    await measure("complaint: prepare one", n, async () => { complaint = (await expect(post(c, "complaints", { kind: "payment", shipmentIds: [ship.id], reason: "Fictional test." }), 201)).complaint; });
    await measure("complaint: one follow-up", n, async () => { await expect(c.req(`/api/complaints/${complaint.id}`, { method: "PATCH", body: { reason: "Follow-up." } }), 200); await expect(get(c, "complaints"), 200); });
    writeFileSync(OUT, JSON.stringify({ measured: new Date().toISOString(), results }, null, 1));
  }
  assert.ok(results.some((r) => r.written > 0 && r.durable > 0), "the meter counted nothing");
  console.log("UNIT COST: measured");
} catch (error) { console.error(error); console.error(w?.log().slice(-1500)); process.exitCode = 1; }
finally { w?.stop(); rmSync(CONFIG, { force: true }); }
