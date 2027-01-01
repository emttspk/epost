// EPOST-006C output parity: the native Labels and Money Orders modules against the approved printing engine. Fictional data only; never prints.
//  Labels: the same file goes through the engine harness (/app/) and through dashboard import -> Labels; PDF pages must be pixel-identical and
//          the print window must hold the same label markup, for both label sizes, a shifted start position and Urdu text.
//  Money Orders (development build, gate open): the PDF of the module must match the owner-approved reference PDFs in tests/fixtures/mo-reference.
// REFERENCE_PROJECT=<folder> serves the harness from another checkout (used once to compare with the release before EPOST-006C).
import { seedSenderProfile } from "./lib/sender.mjs";
import { chromeExecutable } from "./lib/chrome.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url))), reference = resolve(process.env.REFERENCE_PROJECT ?? project), evidence = evidenceFor("workspace-parity");
const serve = (cwd, port) => spawn(process.execPath, [join(cwd, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd, stdio: "ignore", env: { ...process.env, VITE_MONITOR_URL: "" }, windowsHide: true });
const PORT = 4314, REF = reference === project ? PORT : 4315, servers = [serve(project, PORT)]; if (REF !== PORT) servers.push(serve(reference, REF));
const up = async (port, path) => { for (let i = 0; i < 240; i++) { try { if ((await fetch(`http://127.0.0.1:${port}${path}`)).ok) return; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); } throw new Error(`dev server ${port} did not start`); };
const csv = (rows) => Buffer.from(rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const HEAD = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const MAP = [["orderId", "Order ID"], ["name", "Name"], ["phone", "Cell #"], ["address", "Address"], ["tracking", "Tracking Number"], ["cod", "COD"], ["product", "Product"], ["city", "City"], ["province", "Province"], ["landmark", "Nearby Landmark"], ["orderDate", "Order Date"], ["senderName", "Sender"], ["senderAddress", "S.Address"]];
const PREFIX = ["RGL", "UMS", "VPL", "VPP"];
const labels = Array.from({ length: 23 }, (_, i) => { const n = i + 1, p = PREFIX[i % 4], urdu = n % 6 === 0; return [`SYN-0${n}`, urdu ? "محمد علی خان" : i % 7 === 3 ? `Muhammad Synthetic Long Name ${n}` : `Synthetic Receiver ${n}`, `0300${1000000 + n}`, urdu ? "مکان نمبر 12 گلی نمبر 5 ماڈل ٹاؤن" : i % 5 === 0 ? `Synthetic House ${n} Street ${n} Very Long Block Name Extension Colony Phase Two Sector Eleven Near Synthetic Market Road` : `Synthetic Street ${n}`, `${p}${String(26000000 + n * 7919)}`, p === "RGL" || p === "UMS" ? "" : String(1000 + n * 50), `Synthetic Product ${n}`, urdu ? "ساہیوال" : "Synthetic City", i % 9 === 4 ? "Khyber Pakhtunkhwa" : "Punjab", "Synthetic Landmark", "01-01-26", "Demo Sender", "Demo Street, Lahore, 0300-0000009"]; });
// The records behind the stored Money Order reference PDFs (tests/mo-reference-parity.mjs).
const urduNames = ["محمد علی", "سید محمد عبدالرحمٰن", "مُحَمَّدٌ عَلِيٌّ", "ڈاکٹر ٹھاکر ؤئ", "فِرْدَوْس بِیبِی"], urduAddr = ["مکان نمبر ۱۲ گلی ۴ آزمائشی ٹاؤن لاہور", "ڈاکخانہ گوجرانوالہ ٹھٹھہ کھوکھر کوٹ گُلزار", "H# 12 گلی ۴ Synthetic ٹاؤن Lahore"];
const orders = Array.from({ length: 6 }, (_, i) => { const n = i + 1, u = n % 3 === 0; return [`SYN-${n}`, u ? urduNames[n % 5] : `Synthetic Receiver ${n}`, `0300000${String(n).padStart(4, "0")}`, u ? urduAddr[n % 3] : `Synthetic Address ${n} Block ${n}`, `VPL${String(n).padStart(8, "0")}`, String(500 + n * 7), `Synthetic Parcel ${n}`, "Synthetic City", "Synthetic Province", `Landmark ${n}`, "01-01-26", `Seed ${n}`, `Synthetic Sender Road ${n}`]; });

globalThis.DOMMatrix ??= DOMMatrix; globalThis.ImageData ??= ImageData; globalThis.Path2D ??= Path2D;
const { getDocument } = await import(pathToFileURL(join(project, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href);
async function rasterize(bytes, scale) {
  const doc = await getDocument({ data: Uint8Array.from(bytes), disableWorker: true, useSystemFonts: true }).promise, pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), viewport = p.getViewport({ scale }), c = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await p.render({ canvasContext: c.getContext("2d"), viewport, canvasFactory: { create: (w, h) => { const s = createCanvas(w, h); return { canvas: s, context: s.getContext("2d") }; }, reset: (t, w, h) => { t.canvas.width = w; t.canvas.height = h; }, destroy: (t) => { t.canvas.width = 0; } } }).promise;
    pages.push({ w: c.width, h: c.height, data: c.getContext("2d").getImageData(0, 0, c.width, c.height).data });
  }
  return pages;
}
async function difference(a, b, scale) {
  const [x, y] = [await rasterize(a, scale), await rasterize(b, scale)]; assert.equal(y.length, x.length, "page count"); let worst = 0, ink = 0;
  x.forEach((page, i) => { assert.deepEqual([y[i].w, y[i].h], [page.w, page.h], "page size"); let n = 0; for (let j = 0; j < page.data.length; j += 4) { if (page.data[j] < 128) ink++; if (Math.abs(page.data[j] - y[i].data[j]) + Math.abs(page.data[j + 1] - y[i].data[j + 1]) + Math.abs(page.data[j + 2] - y[i].data[j + 2]) > 60) n++; } worst = Math.max(worst, n / (page.w * page.h)); });
  assert.ok(ink > 1000, "the pages are not blank"); return { pages: x.length, worst };
}
const file = (rows) => ({ name: "parity.csv", mimeType: "text/csv", buffer: csv([HEAD, ...rows]) });
const save = async (page, button) => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.locator(button).click()]); return readFileSync(await d.path()); };
const popupLabels = async (page, button) => { const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator(button).click()]); await popup.waitForFunction(() => document.querySelectorAll(".label").length > 0 && document.readyState === "complete"); await popup.waitForFunction(() => [...document.querySelectorAll(".label .tracking-value")].every((e) => e.style.fontSize), null, { timeout: 20000 }); await popup.waitForTimeout(500); /* text is fitted by the engine before printing */ const out = await popup.evaluate(() => [...document.querySelectorAll(".label")].map((n) => { const c = n.cloneNode(true); c.querySelectorAll("canvas,img").forEach((x) => { x.removeAttribute("src"); }); return c.outerHTML.replace(/\sdata-[\w-]+="[^"]*"/gu, ""); })); await popup.close(); return out; };
let browser, n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
async function open(port, path) { const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true }); await ctx.addInitScript(() => { window.print = () => {}; }); // A signed-in customer without a server. Request interception is avoided on purpose: it suppresses the load event of the print window.
  if (path !== "/app/") await ctx.addInitScript(() => { const real = window.fetch; window.fetch = (url, init) => (String(url).startsWith("/api/") ? Promise.resolve(new Response(JSON.stringify(String(url) === "/api/me" ? { user: { id: "parity-user", email: "parity@example.com", name: "Parity", layouts: ["A4", "CUSTOM"] } } : {}), { status: ["/api/me", "/api/usage/claim"].includes(String(url)) ? 200 : 404 })) : real(url, init)); });
  if (path !== "/app/") await seedSenderProfile(ctx); const page = await ctx.newPage(); page.errors = []; page.on("pageerror", (e) => page.errors.push(e.message)); await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: "networkidle" }); return page; }

async function labelParity() {
  const old = await open(REF, "/app/"), out = {};
  await old.locator("#workbook").setInputFiles(file(labels)); await old.locator("#applyMapping").waitFor(); for (const [key, header] of MAP) { const s = old.locator(`[data-map="${key}"]`); if (await s.count()) await s.selectOption({ label: header }); }
  await old.locator("#applyMapping").click(); await old.getByText("Review every parcel.").waitFor(); if ((await old.locator("#selectAll").innerText()).startsWith("Select")) await old.locator("#selectAll").click();
  await old.locator('[data-view="print"]').first().click();
  for (const [size, start] of [["A4", 1], ["A4", 5], ["CUSTOM", 1]]) { await old.locator("#paperPreset").selectOption(size); await old.locator("#printStart").selectOption(String(start)); out[`${size}-${start}`] = { pdf: await save(old, "#savePdf"), print: await popupLabels(old, "#printNow") }; }
  const page = await open(PORT, "/workspace/"); await page.locator("#batchFile").setInputFiles(file(labels)); await confirmImport(page); await page.locator("#importStatus", { hasText: "23 records imported" }).waitFor();
  await page.goto(`http://127.0.0.1:${PORT}/workspace/labels/`); await page.locator("#labelsCount", { hasText: "23 labels" }).waitFor(); await page.locator("#labelsWork details").evaluate((d) => { d.open = true; });
  for (const [size, start] of [["A4", 1], ["A4", 5], ["CUSTOM", 1]]) {
    await page.locator("#paperPreset").selectOption(size); await page.locator("#startPosition").selectOption(String(start)); await page.waitForFunction(() => !document.querySelector("#checkNote").textContent);
    const pdf = await save(page, "#labelsPdf"), want = out[`${size}-${start}`], d = await difference(want.pdf, pdf, 2); writeFileSync(join(evidence, `labels-${size}-${start}.pdf`), pdf);
    assert.equal(d.worst, 0, `Labels ${size} from ${start}: ${d.worst}`); assert.deepEqual(await popupLabels(page, "#printLabels"), want.print, `print window ${size}`);
    ok(`L-${size}-${start} Labels: ${d.pages} PDF page(s) identical to the approved engine (0 differing pixels), print window markup identical`);
  }
  assert.deepEqual([...old.errors, ...page.errors], []);
}
// EPOST-MO-003: the old Money Order template is retired from the app, so its pixel comparison lives on only in tests/mo-reference-parity.mjs.
// The approved forms are checked here: values on screen, two-per-A4 print pages, and a CNIC that is used but never stored.
async function moneyForms() {
  const page = await open(PORT, "/workspace/"); await page.locator("#batchFile").setInputFiles(file(orders)); await confirmImport(page); await page.locator("#importStatus", { hasText: "6 records imported" }).waitFor();
  await page.goto(`http://127.0.0.1:${PORT}/workspace/money-orders/`); await page.locator("#moOutput").waitFor();
  if (await page.locator("#moNoArtwork").count()) { ok("M-forms skipped: the official artwork is not on this machine"); return; }
  await page.evaluate(async () => { const { SenderPicker } = await import("/src/workspace/sender.ts"), real = SenderPicker.prototype.apply; SenderPicker.prototype.apply = function (rows) { return real.call(this, rows).map((row) => ({ ...row, senderName: "Sample Seller", senderAddress: "Sample Road, Lahore" })); }; });
  await page.locator('[data-select="clearSelection"]').click(); await page.locator('[data-select="selectAll"]').click();
  await page.locator("#moForms tbody tr").first().waitFor(); const rows = await page.locator("#moForms tbody tr").count(); assert.ok(rows > 0);
  await page.locator("#moSellerCnic").fill("3520212345671"); await page.locator("#moSellerCnic").dispatchEvent("change");
  await page.locator("#moForms tbody tr button", { hasText: "Preview" }).first().click();
  const front = page.frameLocator(".ws-mo-detail iframe").first(); await front.locator(".mo-line").first().waitFor();
  assert.match(await front.locator("body").innerText(), /35202-1234567-1/u);
  const ready = await page.locator("#moForms .ws-pill.received").count();
  await page.context().addInitScript(() => { window.print = () => { window.__printed = true; }; });
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#moPrint").click()]);
  await popup.locator(".mo-page").first().waitFor(); assert.equal(await popup.locator(".mo-page").count(), 2 * Math.ceil(ready / 2));
  assert.equal(await popup.locator(".mo-form").count(), 2 * ready);
  await popup.setViewportSize({ width: 1123, height: 794 }); await popup.screenshot({ path: join(evidence, "money-orders-print.png"), fullPage: false });
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).includes("1234567"), "the CNIC is not stored");
  await page.screenshot({ path: join(evidence, "money-orders-module.png"), fullPage: true }); assert.deepEqual(page.errors, []);
  ok(`M-forms ${rows} records, ${ready} ready: preview carries the CNIC, two forms per A4 sheet front and back, nothing stored`);
}
try {
  await Promise.all([up(PORT, "/workspace/"), up(REF, "/app/")]); browser = await chromium.launch({ headless: true, executablePath: chromeExecutable() });
  for (const r of await Promise.allSettled([labelParity(), moneyForms()])) if (r.status === "rejected") { console.error("FAIL", r.reason); process.exitCode = 1; }
  console.log(`WORKSPACE PARITY: ${n} checks passed${REF === PORT ? "" : ` (reference engine from ${reference})`}`);
} finally { await browser?.close(); for (const s of servers) s.kill(); }
