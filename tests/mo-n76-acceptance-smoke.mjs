// LP-081 N76 acceptance on the full saved 14-field layout (geometry sanitized in LP-080; synthetic records only).
// MODE=fit     : Intimation SenderName keeps the approved 17pt and receives values that fit the saved box -> full PDF/print acceptance.
// MODE=long    : same layout, long synthetic sender values -> must stay BLOCKED (genuine geometry conflict, never silently shrunk).
import { evidenceFor } from "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, Path2D, loadImage } from "@napi-rs/canvas";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";

const mode = process.env.MODE ?? "fit";
const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const evidence = resolve(process.env.LP_TEST_EVIDENCE_DIR ?? evidenceFor("mo-n76"));
const port = "4197", baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const tuples = [
  ["tracking", 91.53136, 42.75603, 36, 5.6, 11, true, "left", false],
  ["declaredPrincipal", 13.76159, 44.01608, 43.36996, 12.23327, 26.5, true, "center", false],
  ["senderName", 7.65, 112.8, 100.72, 4.8, 12, true, "left", false],
  ["senderAddress", 7.65, 118.59731, 100.72, 4.8, 10, true, "left", false],
  ["name", 7.65, 85.78, 100.72, 4.8, 10, false, "left", true],
  ["address", 7.65, 91.82665, 102.14836, 12.90402, 7.5, false, "left", true],
  ["declaredPrincipal", 87.17705, 151.85334, 41.42332, 3.04002, 9, false, "center", false],
  ["tracking", 39.22, 174.67, 89.61, 4.8, 9, true, "center", false],
  ["phone", 59.80969, 183.05864, 28.81312, 4.8, 9, true, "left", false],
  ["sourceAmount", 86.00376, 168.494, 37.43994, 4.21334, 10, true, "left", false],
  ["name", 39.65998, 178.27735, 67.5, 4.8, 10, false, "left", false],
  ["senderCnic", 8.18251, 122.67338, 42, 5, 10, false, "left", false],
  ["senderName", 2.80483, 180.98287, 33.11459, 9.99196, 17, false, "center", true],
  ["tracking", 0, 191.70407, 41.28752, 7.748, 13, false, "center", false],
];
const layout = { version: 2, partyPositionVersion: 2, fields: tuples.map(([source, xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap], i) => ({ id: `synthetic_${i + 1}`, source, face: "front", xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap })) };
const urduNames = ["محمد علی", "سید محمد عبدالرحمٰن", "مُحَمَّدٌ عَلِيٌّ", "ڈاکٹر ٹھاکر ؤئ", "فِرْدَوْس بِیبِی"];
const urduAddr = ["مکان نمبر ۱۲ گلی ۴ آزمائشی ٹاؤن ساہیوال", "ڈاکخانہ گوجرانوالہ ٹھٹھہ کھوکھر کوٹ گُلزار", "H# 12 گلی ۴ Synthetic ٹاؤن Sahiwal"];
const rows = Array.from({ length: 76 }, (_, i) => {
  const n = i + 1;
  const urdu = n % 3 === 0;
  const name = n === 8 ? urduNames[2] : urdu ? urduNames[n % urduNames.length] : `Synthetic Receiver ${n}`;
  const address = n === 8 ? "مُحَمَّدٌ عَلِيٌّ ڈاکٹر ٹھاکر پتہ" : urdu ? urduAddr[n % urduAddr.length] : `Synthetic Address ${n} Block ${n}`;
  const sender = mode === "fit" ? `Seed ${n}` : `Synthetic Sender ${n}`;
  return [`SYN-${n}`, name, `0300000${String(n).padStart(4, "0")}`, address, `VPL${String(n).padStart(6, "0")}`, String(500 + n), `Synthetic Parcel ${n}`, "Synthetic City", "Synthetic Province", `Synthetic Landmark ${n}`, "01-01-26", sender, `Synthetic Sender Address ${n}`];
});
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, VITE_MONITOR_URL: "" }, windowsHide: true });
let browser;
const errors = [];
try {
  await mkdir(evidence, { recursive: true });
  for (let n = 0; n < 200; n += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch (e) { if (n % 40 === 0) console.error("fetch", String(e.cause ?? e)); } await new Promise((r) => setTimeout(r, 250)); if (n === 199) throw new Error("SERVER_TIMEOUT"); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true });
  await seedSenderProfile(context);
  await context.addInitScript(() => { window.print = () => { window.__moPrintRequested = true; }; });
  await context.route("**/*", (route) => { const u = route.request().url(); return u.startsWith(`${baseUrl}/`) || u.startsWith("data:") || u.startsWith("blob:") ? route.continue() : route.abort(); });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.evaluate((l) => localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify(l)), layout);
  const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
  const csv = [headers, ...rows].map((row) => row.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  await page.locator("#workbook").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").waitFor({ timeout: 30000 });
  for (const [key, header] of [["orderId", "Order ID"], ["name", "Name"], ["phone", "Cell #"], ["address", "Address"], ["tracking", "Tracking Number"], ["cod", "COD"], ["product", "Product"], ["city", "City"], ["province", "Province"], ["landmark", "Nearby Landmark"], ["orderDate", "Order Date"], ["senderName", "Sender"], ["senderAddress", "S.Address"]]) {
    const el = page.locator(`[data-map="${key}"]`); if (await el.count()) await el.selectOption({ label: header });
  }
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor({ timeout: 30000 });
  await page.locator('[data-view="mo"]').click();
  await page.locator("#moLayoutEditor").waitFor({ timeout: 30000 });
  await page.locator("#moLayoutReload").click();
  await page.waitForFunction(() => { const t = document.querySelector("#moMappingFitError")?.textContent ?? ""; return t.includes("Mapped layout fields require attention") || t.includes("Full-batch validation failed") || t.startsWith("PASS ·"); }, null, { timeout: 180000 });
  const result = await page.evaluate(() => ({ status: document.querySelector("#moMappingFitError")?.innerText, dl: document.querySelector("#downloadMoLayoutPdf")?.disabled, pr: document.querySelector("#printMoBatch")?.disabled, stored: JSON.parse(localStorage.getItem("epost-money-orders-layout-v1")) }));
  assert.deepEqual(result.stored, layout, "approved saved layout must never be rewritten");
  if (mode === "long") {
    assert.equal(result.dl, true); assert.equal(result.pr, true);
    assert.match(result.status, /exceeds its printable field bounds|overlaps/u);
    console.log(JSON.stringify({ n76Mode: "long", blocked: true, firstLines: result.status.split("\n").slice(0, 4).map((s) => s.slice(0, 220)), layoutUnchanged: true }));
  } else {
    assert.match(result.status, /^PASS · 76 eligible records checked/u, result.status);
    assert.equal(result.dl, false); assert.equal(result.pr, false);
    const previews = [];
    await page.locator("#moPreviewFinal").click();
    for (const [index, expected] of [[0, [1, 39]], [75, [38, 76]]]) {
      if (index) await page.locator("#moLayoutSampleRecord").selectOption(String(index));
      for (const face of ["front", "back"]) {
        await page.locator("#moCleanPreviewFace").selectOption(face);
        await page.waitForFunction(({ face: f, expected: e }) => { const d = document.querySelector("#moFinalPreview")?.contentDocument; const h = [...(d?.querySelectorAll(".mo-half[data-mo-source-index]") ?? [])]; return d?.querySelector(`.mo-sheet[data-mo-face="${f}"]`) && JSON.stringify(h.map((x) => Number(x.dataset.moSourceIndex) + 1)) === JSON.stringify(e); }, { face, expected }, { timeout: 30000 });
        const structure = await page.frameLocator("#moFinalPreview").locator(".mo-sheet").evaluate((sheet) => [...sheet.querySelectorAll(".mo-half[data-mo-slot]")].map((half) => { const f = [...half.querySelectorAll(":scope > .mo-layout-field")]; const keys = f.map((x) => `${x.dataset.moLayoutSource}|${x.style.left}|${x.style.top}`); return { count: f.length, duplicates: keys.length - new Set(keys).size }; }));
        for (const s of structure) assert.equal(s.duplicates, 0, "no duplicate fields");
        previews.push({ face, expected, structure, bytes: await page.frameLocator("#moFinalPreview").locator(".mo-sheet").screenshot() });
      }
    }
    const start = performance.now();
    const event = page.waitForEvent("download", { timeout: 300000 });
    await page.locator("#downloadMoLayoutPdf").click();
    const download = await event;
    const downloadMs = performance.now() - start;
    const bytes = await readFile(await download.path());
    await writeFile(join(evidence, "n76.pdf"), bytes);
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 76);
    const sizes = pdf.getPages().map((p) => p.getSize());
    assert.ok(sizes.every((s) => Math.abs(s.width - 841.89) < 1 && Math.abs(s.height - 595.28) < 1), "A4 landscape on every page");
    globalThis.DOMMatrix ??= DOMMatrix; globalThis.ImageData ??= ImageData; globalThis.Path2D ??= Path2D;
    const { getDocument } = await import(pathToFileURL(join(project, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href);
    const doc = await getDocument({ data: Uint8Array.from(bytes), disableWorker: true, useSystemFonts: true }).promise;
    const raster = [];
    for (let i = 0; i < 4; i += 1) {
      const number = [1, 2, 75, 76][i];
      const p = await doc.getPage(number); const viewport = p.getViewport({ scale: 2 });
      const c = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await p.render({ canvasContext: c.getContext("2d"), viewport, canvasFactory: { create: (w, h) => { const s = createCanvas(w, h); return { canvas: s, context: s.getContext("2d") }; }, reset: (t, w, h) => { t.canvas.width = w; t.canvas.height = h; }, destroy: (t) => { t.canvas.width = 0; t.canvas.height = 0; } } }).promise;
      const other = createCanvas(c.width, c.height); other.getContext("2d").drawImage(await loadImage(previews[i].bytes), 0, 0, c.width, c.height);
      const a = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, b = other.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let sum = 0; for (let j = 0; j < a.length; j += 4) sum += Math.abs(a[j] - b[j]) + Math.abs(a[j + 1] - b[j + 1]) + Math.abs(a[j + 2] - b[j + 2]);
      const diff = sum / (c.width * c.height * 3 * 255);
      assert.ok(diff < 0.1, `page ${number} raster diff ${diff}`);
      await writeFile(join(evidence, `n76-page-${number}.png`), c.toBuffer("image/png"));
      raster.push({ page: number, face: previews[i].face, pair: previews[i].expected, meanNormalizedDifference: Number(diff.toFixed(5)) });
    }
    // Page 15/16 = sheet 8 front/back: contains record 8 (tall-mark Urdu Receiver, the owner's failing class) on the left half.
    const p15 = await doc.getPage(15); const v15 = p15.getViewport({ scale: 3 });
    const c15 = createCanvas(Math.ceil(v15.width), Math.ceil(v15.height));
    await p15.render({ canvasContext: c15.getContext("2d"), viewport: v15, canvasFactory: { create: (w, h) => { const s = createCanvas(w, h); return { canvas: s, context: s.getContext("2d") }; }, reset: (t, w, h) => { t.canvas.width = w; t.canvas.height = h; }, destroy: (t) => { t.canvas.width = 0; t.canvas.height = 0; } } }).promise;
    const cw = c15.width / 297, crop = createCanvas(Math.ceil(110 * cw), Math.ceil(26 * cw));
    crop.getContext("2d").drawImage(c15, 5 * cw, 82 * cw, 110 * cw, 26 * cw, 0, 0, crop.width, crop.height);
    await writeFile(join(evidence, "n76-record8-receiver-crop.png"), crop.toBuffer("image/png"));
    const printStart = performance.now();
    const popupEvent = page.waitForEvent("popup", { timeout: 30000 });
    await page.locator("#printMoBatch").click();
    const popup = await popupEvent;
    await page.waitForFunction(() => { const s = document.querySelector("#moPdfStatus")?.textContent ?? ""; return s.startsWith("Verified MO PDF opened;") || s.startsWith("MO_PRINT_TARGET_REJECTED:"); }, null, { timeout: 300000 });
    const printMs = performance.now() - printStart;
    const printStatus = await page.locator("#moPdfStatus").innerText();
    assert.match(printStatus, /^Verified MO PDF opened;/u);
    await popup.waitForURL((u) => u.href !== "about:blank", { timeout: 30000 });
    const printTarget = { protocol: new URL(popup.url()).protocol, origin: new URL(popup.url()).origin, contentType: await popup.evaluate(() => document.contentType), stubCalled: await popup.evaluate(() => window.__moPrintRequested === true) };
    assert.deepEqual(printTarget, { protocol: "blob:", origin: baseUrl, contentType: "application/pdf", stubCalled: true });
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("epost-money-orders-layout-v1"))), layout);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ n76Mode: "fit", validation: result.status.split("\n")[0], pdf: { pages: pdf.getPageCount(), sheets: 38, bytes: bytes.length, downloadMs: Math.round(downloadMs), a4Landscape: true, raster }, print: { printMs: Math.round(printMs), ...printTarget }, layoutUnchanged: true, browserErrors: errors }, null, 1));
  }
} finally { await browser?.close(); server.kill(); }
