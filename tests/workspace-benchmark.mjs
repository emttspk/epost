// EPOST-006C performance: one import and module switching at 100, 1,000, 4,000 and 20,000 fictional records, in a real browser on the built site.
// BASELINE_DIST=<dist of an earlier release> measures the earlier label application with the same files for comparison.
// Limits are generous guards against regressions, not targets; the measured numbers are written to the evidence folder.
import { seedSenderProfile } from "./lib/sender.mjs";
import { chromeExecutable } from "./lib/chrome.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { BATCH_CHUNK, packRecord } from "../site/batch-schema.js";

const SIZES = (process.env.SIZES ?? "100,1000,4000,20000").split(",").map(Number), evidence = evidenceFor("benchmark"), MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const HEAD = ["Order ID", "Name", "Cell #", "Address", "City", "Province", "Tracking Number", "COD", "Product", "Sender", "S.Address"], PREFIX = ["RGL", "VPL", "UMS", "VPP"];
const row = (i) => [`00${i}`, `Synthetic Receiver ${i}`, `03${String(i).padStart(9, "0")}`, `House ${i}, Street ${i % 90}, Example Town`, "Lahore", "Punjab", `${PREFIX[i % 4]}${String(i).padStart(8, "0")}`, i % 2 ? String(500 + (i % 900)) : "", `Item ${i % 50}`, "Demo Sender", "Demo Street, Lahore"];
const file = (n) => Buffer.from([HEAD, ...Array.from({ length: n }, (_, i) => row(i + 1))].map((r) => r.map((v) => `"${v}"`).join(",")).join("\r\n"));
async function site(dist, port) {
  assert.ok(existsSync(join(dist, "index.html")), `${dist} missing: run npm run build`);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.startsWith("/api/")) { const body = path === "/api/me" ? { user: { id: "bench", email: "bench@example.com", name: "Bench" } } : path.endsWith("/state") ? { rows: [] } : path === "/api/batches" ? { batches: [] } : path === "/api/complaints/eligible" ? { rows: [], total: 0, excluded: {} } : path === "/api/complaints" ? { complaints: [], due: 0 } : null; return res.writeHead(body ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(body ?? {})); }
    let f = join(dist, path); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html"); if (!existsSync(f)) return res.writeHead(404).end();
    const type = MIME[extname(f)] ?? "application/octet-stream", raw = readFileSync(f), zip = /html|javascript|css|svg/u.test(type);
    res.writeHead(200, { "content-type": type, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000" : "no-cache", ...(zip ? { "content-encoding": "gzip" } : {}) }).end(zip ? gzipSync(raw) : raw);
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done)); return { base: `http://127.0.0.1:${port}`, stop: () => server.close() };
}
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true, args: ["--enable-precise-memory-info"] });
async function session(base) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL: base }), page = (await seedSenderProfile(ctx), await ctx.newPage()), cdp = await ctx.newCDPSession(page); await cdp.send("Network.enable"); await cdp.send("HeapProfiler.enable");
  let bytes = 0, sent = 0; cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; }); page.on("request", (r) => {
    const data = r.postData() ?? "";
    // EPOST-MO-005: an import sends the file name and a fingerprint for duplicate detection, and nothing else of the file.
    if (data && /\/api\/files(\/check)?$/u.test(r.url())) { assert.ok(Object.keys(JSON.parse(data)).every((k) => ["name", "hash", "batch"].includes(k)) && data.length < 300, `file record only: ${data.slice(0, 120)}`); return; }
    sent += data.length;
  });
  const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return Math.round((await page.evaluate(() => performance.memory.usedJSHeapSize)) / 104857.6) / 10; };
  return { ctx, page, heap, take: () => { const out = { kB: Math.round(bytes / 1024), sent }; bytes = sent = 0; return out; } };
}
const marks = (page) => page.evaluate(() => Object.fromEntries(performance.getEntriesByType("measure").filter((m) => m.name.startsWith("epost:")).map((m) => [m.name.slice(6), Math.round(m.duration)])));
async function current(base, n) {
  const errors = [];
  const { ctx, page, heap, take } = await session(base), out = { records: n };
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/workspace/", { waitUntil: "networkidle" }); out.dashboardKB = take().kB;
  const t = Date.now(); await page.locator("#batchFile").setInputFiles({ name: `bench-${n}.csv`, mimeType: "text/csv", buffer: file(n) }); await confirmImport(page);
  await page.waitForFunction(() => performance.getEntriesByName("epost:first-preview").length > 0, null, { timeout: 60000 }); await page.locator("#importStatus", { hasText: "imported" }).waitFor(); out.importToPreviewMs = Date.now() - t;
  const m = await marks(page); out.parseMs = m.parse; out.validateMs = m.validate; out.firstPreviewMs = m["first-preview"]; const net = take(); out.importKB = net.kB; out.importSentBytes = net.sent; out.dashboardHeapMB = await heap();
  out.modules = {};
  for (const module of ["labels", "money-orders", "tracking", "complaints"]) { take(); await page.goto(`/workspace/${module}/`); await page.waitForFunction(() => performance.getEntriesByName("epost:module-ready").length > 0, null, { timeout: 15000 }).catch((e) => { throw new Error(`${module}: ${errors.join(" | ")}`, { cause: e }); }); const ready = (await marks(page))["module-ready"]; await page.waitForLoadState("networkidle"); out.modules[module] = { readyMs: ready, kB: take().kB, heapMB: await heap() }; }
  await page.goto("/workspace/labels/"); await page.waitForFunction(() => performance.getEntriesByName("epost:module-ready").length > 0); const c = Date.now(); await page.waitForFunction(() => !document.querySelector("#checkNote").textContent && document.querySelector("#labelsCount").textContent.includes("label"), null, { timeout: 90000 }); out.layoutCheckMs = Date.now() - c;
  assert.equal(out.importSentBytes, 0, "an import sends nothing"); await ctx.close(); return out;
}
async function earlier(base, n) {
  const { ctx, page, heap, take } = await session(base), out = { records: n }; await page.goto("/workspace/labels/", { waitUntil: "networkidle" }); out.pageKB = take().kB;
  await page.locator('[data-view="upload"]').first().click(); let t = Date.now(); await page.locator("#workbook").setInputFiles({ name: `bench-${n}.csv`, mimeType: "text/csv", buffer: file(n) }); await page.locator("#applyMapping").waitFor({ timeout: 90000 }); out.readMs = Date.now() - t;
  t = Date.now(); await page.locator("#applyMapping").click({ timeout: 90000 }); await page.getByText("Review every parcel.").waitFor({ timeout: 90000 }); out.reviewMs = Date.now() - t;
  t = Date.now(); await page.locator('[data-view="preview"]').first().click({ timeout: 90000 }); await page.waitForFunction(() => document.querySelectorAll('.sheet canvas[data-verified="true"]').length > 0, null, { timeout: 90000 }); out.previewMs = Date.now() - t; out.totalMs = out.readMs + out.reviewMs + out.previewMs; out.heapMB = await heap(); await ctx.close(); return out;
}
const report = { date: new Date().toISOString().slice(0, 10), browser: browser.version(), current: [], earlier: [], accountCopy: [] };
try {
  const now = await site(resolve("dist"), 4320), old = process.env.BASELINE_DIST ? await site(resolve(process.env.BASELINE_DIST), 4321) : undefined;
  for (const n of SIZES) { // one after the other: parallel runs would disturb the timing
    const r = await current(now.base, n); report.current.push(r); console.log("new", JSON.stringify(r));
    if (old) { const o = await earlier(old.base, n).catch((e) => ({ records: n, failed: String(e).slice(0, 160) })); report.earlier.push(o); console.log("earlier", JSON.stringify(o)); }
    const f = HEAD.reduce((m, h, i) => m.set(h, i), new Map()), records = Array.from({ length: n }, (_, i) => { const c = row(i + 1), g = (h) => c[f.get(h)]; return packRecord({ orderId: g("Order ID"), name: g("Name"), phone: g("Cell #"), address: g("Address"), city: g("City"), province: g("Province"), tracking: g("Tracking Number"), cod: g("COD"), product: g("Product"), senderName: g("Sender"), senderAddress: g("S.Address") }); });
    let sent = 0; for (let i = 0; i < n; i += BATCH_CHUNK) sent += Buffer.byteLength(JSON.stringify({ rows: records.slice(i, i + BATCH_CHUNK) })); report.accountCopy.push({ records: n, requests: Math.ceil(n / BATCH_CHUNK) + 1, kB: Math.round(sent / 1024) });
  }
  const limit = { 100: 3000, 1000: 4000, 4000: 6000, 20000: 20000 };
  for (const r of report.current) { assert.ok(r.importToPreviewMs < (limit[r.records] ?? 20000), `${r.records} records: ${r.importToPreviewMs} ms`); for (const [m, v] of Object.entries(r.modules)) assert.ok(v.readyMs < 6000, `${m} with ${r.records}: ${v.readyMs} ms`); }
  writeFileSync(join(evidence, "benchmark.json"), JSON.stringify(report, null, 1)); console.log(`PASS benchmark ${SIZES.join(", ")} records`); now.stop(); old?.stop();
} catch (e) { console.error("FAIL", e); process.exitCode = 1; } finally { await browser.close(); }
