// EPOST-005A-CLOSE Money Order parity: the SAME fictional records, mapping, layout and CNIC go through
//   (A) the owner-approved reference build (read-only static copy served from MO_REFERENCE_DIST) and
//   (B) this project's Money Orders workspace (vite dev server, Money Orders enabled),
// then the two PDFs are compared page by page (size, count, pixels) and a comparison PDF is written.
// Strictly read-only toward the reference: files are only READ and served from memory over 127.0.0.1; the browser profile is temporary and
// outside both projects. Skipped unless MO_REFERENCE_DIST is set. Fictional data only. Not a claim of physical printing.
import { chromeExecutable } from "./lib/chrome.mjs";
import { evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { chromium } from "playwright-core";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const refDist = process.env.MO_REFERENCE_DIST;
if (!refDist) { console.log("SKIP MO reference parity (set MO_REFERENCE_DIST to the approved reference build folder)"); process.exit(0); }
const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const out = resolve(process.env.MO_PARITY_OUT ?? evidenceFor("mo-parity"));
const RECORDS = Number(process.env.MO_PARITY_RECORDS ?? 12);
const REF_PORT = 4311, APP_PORT = 4312;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf" };

// ---- read-only static server for the reference build
const files = new Map();
(function load(dir, rel = "") { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) load(p, `${rel}/${e.name}`); else files.set(`${rel}/${e.name}`, readFileSync(p)); } })(refDist);
const refServer = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const body = files.get(path === "/" ? "/index.html" : path) ?? (path.startsWith("/api/") ? undefined : files.get("/index.html"));
  if (!body) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[extname(path)] ?? "text/html", "cache-control": "no-store" }); res.end(body);
}).listen(REF_PORT, "127.0.0.1");
const refJs = [...files].filter(([k]) => k.endsWith(".js")).map(([, v]) => v.toString("utf8")).join("\n");
const refKey = /"([a-z0-9-]+-layout-v1)"/u.exec(refJs)?.[1];
assert.ok(refKey, "reference layout storage key found in its build");

const app = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(APP_PORT), "--strictPort"], { cwd: project, stdio: "ignore", env: { ...process.env, VITE_MONITOR_URL: "" }, windowsHide: true });

const tuples = [
  ["tracking", 91.53136, 42.75603, 36, 5.6, 11, true, "left", false], ["declaredPrincipal", 13.76159, 44.01608, 43.36996, 12.23327, 26.5, true, "center", false],
  ["senderName", 7.65, 112.8, 100.72, 4.8, 12, true, "left", false], ["senderAddress", 7.65, 118.59731, 100.72, 4.8, 10, true, "left", false],
  ["name", 7.65, 85.78, 100.72, 4.8, 10, false, "left", true], ["address", 7.65, 91.82665, 102.14836, 12.90402, 7.5, false, "left", true],
  ["declaredPrincipal", 87.17705, 151.85334, 41.42332, 3.04002, 9, false, "center", false], ["tracking", 39.22, 174.67, 89.61, 4.8, 9, true, "center", false],
  ["phone", 59.80969, 183.05864, 28.81312, 4.8, 9, true, "left", false], ["sourceAmount", 86.00376, 168.494, 37.43994, 4.21334, 10, true, "left", false],
  ["name", 39.65998, 178.27735, 67.5, 4.8, 10, false, "left", false], ["senderCnic", 8.18251, 131, 42, 5, 10, false, "left", false],
  ["senderName", 2.80483, 180.98287, 33.11459, 9.99196, 17, false, "center", true], ["tracking", 0, 191.70407, 41.28752, 7.748, 13, false, "center", false],
];
const layoutFor = (keep) => ({ version: 2, partyPositionVersion: 2, fields: tuples.filter(([source]) => keep(source)).map(([source, xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap], i) => ({ id: `parity_${i + 1}`, source, face: "front", xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap })) });
const urduNames = ["محمد علی", "سید محمد عبدالرحمٰن", "مُحَمَّدٌ عَلِيٌّ", "ڈاکٹر ٹھاکر ؤئ", "فِرْدَوْس بِیبِی"];
const urduAddr = ["مکان نمبر ۱۲ گلی ۴ آزمائشی ٹاؤن لاہور", "ڈاکخانہ گوجرانوالہ ٹھٹھہ کھوکھر کوٹ گُلزار", "H# 12 گلی ۴ Synthetic ٹاؤن Lahore"];
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const rows = Array.from({ length: RECORDS }, (_, i) => { const n = i + 1, urdu = n % 3 === 0; return [`SYN-${n}`, urdu ? urduNames[n % urduNames.length] : `Synthetic Receiver ${n}`, `0300000${String(n).padStart(4, "0")}`, urdu ? urduAddr[n % urduAddr.length] : `Synthetic Address ${n} Block ${n}`, `VPL${String(n).padStart(6, "0")}`, String(500 + n * 7), `Synthetic Parcel ${n}`, "Synthetic City", "Synthetic Province", `Landmark ${n}`, "01-01-26", `Seed ${n}`, `Synthetic Sender Road ${n}`]; });
const csv = Buffer.from([headers, ...rows].map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const mapping = [["orderId", "Order ID"], ["name", "Name"], ["phone", "Cell #"], ["address", "Address"], ["tracking", "Tracking Number"], ["cod", "COD"], ["product", "Product"], ["city", "City"], ["province", "Province"], ["landmark", "Nearby Landmark"], ["orderDate", "Order Date"], ["senderName", "Sender"], ["senderAddress", "S.Address"]];

async function generate(browser, { base, path, storageKey, label, layout, cnic }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true });
  await context.addInitScript(() => { window.print = () => {}; });
  await context.route("**/*", (route) => { const u = route.request().url(); return u.startsWith(`${base}/`) || u.startsWith("data:") || u.startsWith("blob:") ? route.continue() : route.abort(); });
  const page = await context.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(([k, l]) => localStorage.setItem(k, JSON.stringify(l)), [storageKey, layout]);
  await page.locator("#workbook").setInputFiles({ name: "parity.csv", mimeType: "text/csv", buffer: csv });
  await page.locator("#applyMapping").waitFor({ timeout: 30000 });
  for (const [key, header] of mapping) { const el = page.locator(`[data-map="${key}"]`); if (await el.count()) await el.selectOption({ label: header }); }
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor({ timeout: 30000 });
  await page.locator('[data-view="mo"]').click();
  await page.locator("#moLayoutEditor").waitFor({ timeout: 30000 });
  await page.locator("#moLayoutReload").click();
  await page.waitForFunction(() => { const t = document.querySelector("#moMappingFitError")?.textContent ?? ""; return t.includes("require attention") || t.includes("validation failed") || t.startsWith("PASS ·"); }, null, { timeout: 120000 }).catch(async (e) => {
    const shown = await page.locator("#moMappingFitError").textContent({ timeout: 2000 }).catch(() => "(no element)");
    const body = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 400);
    throw new Error(`${label}: no fit status. fit-error element: ${JSON.stringify(shown)}; page: ${body}`);
  });
  if (cnic) { await page.locator("#moSenderCnic").fill(cnic); await page.locator("#moSenderCnic").blur(); await page.waitForTimeout(2500); await page.waitForFunction(() => (document.querySelector("#moMappingFitError")?.textContent ?? "").startsWith("PASS ·"), null, { timeout: 120000 }); }
  const status = (await page.locator("#moMappingFitError").innerText()).split("\n")[0];
  assert.match(status, /^PASS ·/u, `${label}: ${status}`);
  const event = page.waitForEvent("download", { timeout: 300000 });
  await page.locator("#downloadMoLayoutPdf").click();
  const bytes = await (await import("node:fs/promises")).readFile(await (await event).path());
  assert.deepEqual(errors, [], `${label} page errors`);
  await context.close();
  return { bytes, status };
}
async function rasterize(bytes, scale) {
  globalThis.DOMMatrix ??= DOMMatrix; globalThis.ImageData ??= ImageData; globalThis.Path2D ??= Path2D;
  const { getDocument } = await import(pathToFileURL(join(project, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href);
  const doc = await getDocument({ data: Uint8Array.from(bytes), disableWorker: true, useSystemFonts: true }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const p = await doc.getPage(i); const viewport = p.getViewport({ scale });
    const c = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await p.render({ canvasContext: c.getContext("2d"), viewport, canvasFactory: { create: (w, h) => { const s = createCanvas(w, h); return { canvas: s, context: s.getContext("2d") }; }, reset: (t, w, h) => { t.canvas.width = w; t.canvas.height = h; }, destroy: (t) => { t.canvas.width = 0; t.canvas.height = 0; } } }).promise;
    pages.push(c);
  }
  return pages;
}

let browser;
async function scenario(name, layout, cnic) {
    const ref = await generate(browser, { base: `http://127.0.0.1:${REF_PORT}`, path: "/", storageKey: refKey, label: "reference", layout, cnic });
    const mine = await generate(browser, { base: `http://127.0.0.1:${APP_PORT}`, path: "/app/", storageKey: "epost-money-orders-layout-v1", label: "ePost", layout, cnic });
    await writeFile(join(out, `${name}-reference-money-orders.pdf`), ref.bytes); await writeFile(join(out, `${name}-epost-money-orders.pdf`), mine.bytes);
    const a = await PDFDocument.load(ref.bytes), b = await PDFDocument.load(mine.bytes);
    assert.equal(b.getPageCount(), a.getPageCount(), "same page count");
    assert.equal(a.getPageCount(), RECORDS, "one front and one back per pair of records");
    for (let i = 0; i < a.getPageCount(); i += 1) { const sa = a.getPage(i).getSize(), sb = b.getPage(i).getSize(); assert.ok(Math.abs(sa.width - sb.width) < 0.5 && Math.abs(sa.height - sb.height) < 0.5, `page ${i + 1} size`); assert.ok(Math.abs(sa.width - 841.89) < 1 && Math.abs(sa.height - 595.28) < 1, "A4 landscape"); }
    const ra = await rasterize(ref.bytes, 1.5), rb = await rasterize(mine.bytes, 1.5);
    const cmp = await PDFDocument.create(); const font = await cmp.embedFont(StandardFonts.Helvetica);
    const report = [];
    for (let i = 0; i < ra.length; i += 1) {
      const { width: w, height: h } = ra[i];
      const da = ra[i].getContext("2d").getImageData(0, 0, w, h).data, db = rb[i].getContext("2d").getImageData(0, 0, w, h).data;
      const diffCanvas = createCanvas(w, h), dctx = diffCanvas.getContext("2d"), dimg = dctx.createImageData(w, h);
      let sum = 0, differing = 0;
      for (let j = 0; j < da.length; j += 4) { const d = Math.abs(da[j] - db[j]) + Math.abs(da[j + 1] - db[j + 1]) + Math.abs(da[j + 2] - db[j + 2]); sum += d; if (d > 60) differing += 1; dimg.data[j] = 255; dimg.data[j + 1] = 255 - Math.min(255, d); dimg.data[j + 2] = 255 - Math.min(255, d); dimg.data[j + 3] = 255; }
      dctx.putImageData(dimg, 0, 0);
      const mean = sum / (w * h * 3 * 255), share = differing / (w * h);
      report.push({ page: i + 1, meanNormalizedDifference: Number(mean.toFixed(6)), differingPixelShare: Number(share.toFixed(6)) });
      const page = cmp.addPage([841.89, 595.28]); const pw = 270, ph = (pw * h) / w;
      for (const [k, canvas] of [ra[i], rb[i], diffCanvas].entries()) { const img = await cmp.embedPng(canvas.toBuffer("image/png")); page.drawImage(img, { x: 12 + k * (pw + 6), y: 595.28 - 60 - ph, width: pw, height: ph }); }
      page.drawText(`Page ${i + 1} | approved reference | ePost Money Orders | difference (white = identical) | mean diff ${mean.toFixed(6)}`, { x: 12, y: 595.28 - 30, size: 9, font, color: rgb(0.1, 0.1, 0.1) });
      page.drawText("Generated from fictional records. Screen/PDF comparison only: this is NOT evidence of physical printing.", { x: 12, y: 18, size: 8, font, color: rgb(0.4, 0.1, 0.1) });
    }
    await writeFile(join(out, `${name}-money-orders-comparison.pdf`), await cmp.save());
    const worst = Math.max(...report.map((r) => r.differingPixelShare));
    await writeFile(join(out, `${name}-money-orders-parity-report.json`), JSON.stringify({ scenario: name, cnicFilled: Boolean(cnic), records: RECORDS, pages: a.getPageCount(), reference: ref.status, epost: mine.status, perPage: report, worstDifferingPixelShare: worst }, null, 1));
    console.log(JSON.stringify({ scenario: name, pages: a.getPageCount(), worstDifferingPixelShare: worst, status: [ref.status, mine.status] }));
    assert.ok(worst < 0.0005, `Money Order output differs from the approved reference (worst page ${worst})`);
    return worst;
}
try {
  await mkdir(out, { recursive: true });
  for (let n = 0; n < 240; n += 1) { try { if ((await fetch(`http://127.0.0.1:${APP_PORT}/app/`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); if (n === 239) throw new Error("project dev server did not start"); }
  browser = await chromium.launch({ headless: true, executablePath: chromeExecutable(), args: ["--no-sandbox"] });
  const worst = [];
  worst.push(await scenario("full-layout", layoutFor(() => true), undefined));            // the saved 14-field production layout, CNIC left blank
  worst.push(await scenario("with-cnic", layoutFor((s) => !["senderName", "senderAddress", "senderCnic"].includes(s)), "35202-1234567-1")); // fictional CNIC printed at its fixed position
  console.log(`MO PARITY: PDF output matches the approved reference in ${worst.length} scenarios (worst differing-pixel share ${Math.max(...worst)})`);
} catch (error) { console.error(error); process.exitCode = 1; }
finally { await browser?.close(); app.kill(); refServer.close(); }
