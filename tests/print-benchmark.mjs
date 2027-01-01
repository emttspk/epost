// EPOST-MO-004 printing performance: label PDF and Money Order output for fictional records, in a real browser on a built site with Money Orders on.
// Records time, file size, transferred bytes, browser heap and API (database) requests. DIST=<folder> OUT=<name> SIZES=10,100,500,1000,5000.
import { seedSenderProfile } from "./lib/sender.mjs";
import { chromeExecutable } from "./lib/chrome.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

const SIZES = (process.env.SIZES ?? "10,100,500,1000,5000").split(",").map(Number), DIST = resolve(process.env.DIST ?? "dist"), OUT = process.env.OUT ?? "benchmark";
const evidence = evidenceFor("print-benchmark"), MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const HEAD = ["Order ID", "Name", "Cell #", "Address", "City", "Province", "Tracking Number", "COD", "Product", "Weight (g)"], PREFIX = ["VPL", "VPP", "COD", "VPL"];
const row = (i) => [`A-${i}`, `Synthetic Receiver ${i}`, `03${String(i).padStart(9, "0")}`, `House ${i}, Street ${i % 90}, Example Town`, "Lahore", i % 3 ? "Punjab" : "پنجاب", `${PREFIX[i % 4]}${String(i).padStart(8, "0")}`, String(500 + (i % 900) * 7), `Item ${i % 50}`, String(200 + (i % 9) * 150)];
const file = (n) => Buffer.from("﻿" + [HEAD, ...Array.from({ length: n }, (_, i) => row(i + 1))].map((r) => r.map((v) => `"${v}"`).join(",")).join("\r\n"));
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path === "/api/dashboard" || path === "/api/me/plan") return res.writeHead(404, { "content-type": "application/json" }).end("{}");
  if (path.startsWith("/api/")) { const body = path === "/api/me" ? { user: { id: "bench", email: "bench@example.com", name: "Bench" } } : path.endsWith("/state") ? { rows: [] } : path === "/api/batches" ? { batches: [] } : {}; return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body)); }
  let f = join(DIST, path); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html"); if (!existsSync(f)) return res.writeHead(404).end();
  const type = MIME[extname(f)] ?? "application/octet-stream", raw = readFileSync(f), zip = /html|javascript|css|svg/u.test(type);
  res.writeHead(200, { "content-type": type, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000" : "no-cache", ...(zip ? { "content-encoding": "gzip" } : {}) }).end(zip ? gzipSync(raw) : raw);
});
await new Promise((done) => server.listen(4328, "127.0.0.1", done));
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true, args: ["--enable-precise-memory-info"] });
const report = { date: new Date().toISOString().slice(0, 10), browser: browser.version(), results: [] };

async function run(n) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL: "http://127.0.0.1:4328", acceptDownloads: true });
  await seedSenderProfile(ctx); await ctx.addInitScript(() => { window.print = () => { window.__printed = performance.now(); }; });
  const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page), errors = []; await cdp.send("Network.enable"); await cdp.send("HeapProfiler.enable");
  page.on("pageerror", (e) => errors.push(e.message));
  let bytes = 0, api = 0; cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; }); page.on("request", (r) => { if (new URL(r.url()).pathname.startsWith("/api/")) api += 1; });
  const heap = async () => Math.round((await page.evaluate(() => performance.memory.usedJSHeapSize)) / 104857.6) / 10;
  const take = () => { const out = { kB: Math.round(bytes / 1024), api }; bytes = api = 0; return out; };
  const ready = () => page.waitForFunction(() => performance.getEntriesByName("epost:module-ready").length > 0, null, { timeout: 120000 }).then(() => page.evaluate(() => Math.round(performance.getEntriesByName("epost:module-ready")[0].duration)));
  const save = async (click, name) => { const started = Date.now(), [download] = await Promise.all([page.waitForEvent("download", { timeout: 900000 }), click()]); const path = join(evidence, `${OUT}-${name}-${n}.pdf`); await download.saveAs(path); return { ms: Date.now() - started, kB: Math.round(statSync(path).size / 1024) }; };
  const out = { records: n };
  await page.goto("/workspace/", { waitUntil: "networkidle" }); take();
  let t = Date.now(); await page.locator("#batchFile").setInputFiles({ name: `print-${n}.csv`, mimeType: "text/csv", buffer: file(n) }); await confirmImport(page); await page.locator("#importStatus", { hasText: "imported" }).waitFor({ timeout: 120000 });
  out.import = { ms: Date.now() - t, ...take() };

  t = Date.now(); await page.goto("/workspace/labels/"); const moduleMs = await ready(); await page.locator("#sheet .label").first().waitFor();
  out.labels = { moduleMs, firstPreviewMs: Date.now() - t };
  await page.waitForFunction(() => !document.querySelector("#labelsPdf").disabled && !document.querySelector("#checkNote").textContent, null, { timeout: 600000 });
  out.labels.layoutCheckMs = Date.now() - t;
  out.labels.pdf = await save(() => page.locator("#labelsPdf").click(), "labels");
  Object.assign(out.labels, { heapMB: await heap() }, take());

  t = Date.now(); await page.goto("/workspace/money-orders/"); const moModule = await ready(); await page.locator("#moForms tbody tr").first().waitFor({ timeout: 120000 });
  out.money = { moduleMs: moModule, listMs: Date.now() - t };
  t = Date.now(); await page.locator("#moForms tbody button", { hasText: "Preview" }).first().click(); await page.frameLocator(".ws-mo-face iframe >> nth=0").locator(".mo-line").first().waitFor({ state: "attached" });
  out.money.firstPreviewMs = Date.now() - t;
  if (await page.locator("#moPdf").count()) out.money.pdf = await save(() => page.locator("#moPdf").click(), "money");
  else {
    t = Date.now(); const [popup] = await Promise.all([page.waitForEvent("popup", { timeout: 900000 }), page.locator("#moPrint").click()]);
    await popup.waitForFunction(() => window.__printed, null, { timeout: 900000 }); const printMs = Date.now() - t;
    const path = join(evidence, `${OUT}-money-${n}.pdf`); await popup.pdf({ path, preferCSSPageSize: true, printBackground: true, timeout: 900000 });
    out.money.print = { printMs, ms: Date.now() - t, kB: Math.round(statSync(path).size / 1024), forms: Math.min(n, 100) }; await popup.close();
  }
  Object.assign(out.money, { heapMB: await heap() }, take());
  if (errors.length) out.errors = errors.slice(0, 3);
  await ctx.close(); return out;
}

try {
  for (const n of SIZES) { const result = await run(n).catch((e) => ({ records: n, failed: String(e).slice(0, 300) })); report.results.push(result); console.log(JSON.stringify(result)); }
  writeFileSync(join(evidence, `${OUT}.json`), JSON.stringify(report, null, 1));
  const planning = resolve("../planning/EPOST-MO-004/benchmarks"); mkdirSync(planning, { recursive: true }); copyFileSync(join(evidence, `${OUT}.json`), join(planning, `${OUT}.json`));
} finally { await browser.close(); server.close(); }
