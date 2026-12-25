// LP-076 focused reproduction: Receiver name/address ink validation with synthetic data only.
import "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const baseUrl = "http://127.0.0.1:4178";
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", "4178", "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const quote = (v) => `"${String(v).replaceAll('"', '""')}"`;
const rows = [
  ["LP076-A-1", "Synthetic Receiver Alpha", "03100000001", "House 12 Street 4 Synthetic Town", "VPL000001", "20100", "Parcel", "Sahiwal", "Punjab", "Near Park", "01-01-26", "Synthetic Sender", "Sender Road 1"],
  ["LP076-A-2", "محمد آزمائشی وصول کنندہ", "03100000002", "مکان نمبر ۱۲ گلی ۴ آزمائشی ٹاؤن ساہیوال", "VPP000002", "20200", "Parcel", "گوجرانوالہ", "Punjab", "Near Park", "02-01-26", "Synthetic Sender", "Sender Road 2"],
];
const field = (id, source, xMm, yMm, widthMm, heightMm, fontSizePt, wrap = false, alignment = "left", bold = false) => ({ id, source, face: "front", xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap });
const sizes = [11, 12, 14];
let browser;
try {
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  await seedSenderProfile(context);
  await context.route("**/*", (route) => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  const csv = [headers, ...rows].map((r) => r.map(quote).join(",")).join("\r\n");
  await page.locator("#workbook").setInputFiles({ name: "lp076.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor();
  await page.locator('[data-view="mo"]').click();
  await page.locator(".mo-summary").waitFor();
  const results = [];
  for (const size of sizes) for (const alignment of ["left", "center", "right"]) {
    const layout = { version: 2, partyPositionVersion: 2, fields: [
      field("r-name", "name", 7.9, 85.3, 100.8, 4.8, size, false, alignment),
      field("r-addr", "address", 7.4, 91.3, 102.2, 13, Math.min(size, 10), true, alignment),
      field("r-name2", "name", 39.8, 177.2, 67.5, 4.8, size, false, alignment),
    ] };
    await page.evaluate((l) => localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify(l)), layout);
    await page.locator("#moLayoutReload").click();
    await page.waitForFunction(() => document.querySelector("#moLayoutFrontPreview")?.contentDocument?.querySelector(".mo-sheet") && document.querySelector("#moLayoutFrontPreview")?.contentDocument?.fonts.status === "loaded", { timeout: 30000 });
    await page.waitForFunction(() => { const t = document.querySelector("#moMappingFitError")?.textContent?.trim() ?? ""; return /^PASS|exceeds its printable field bounds/u.test(t); }, undefined, { timeout: 120000 });
    await page.waitForTimeout(500);
    const info = await page.evaluate(() => ({
      msg: document.querySelector("#moMappingFitError")?.innerText ?? "",
      dl: document.querySelector("#downloadMoLayoutPdf")?.disabled, pr: document.querySelector("#printMoBatch")?.disabled,
      detail: [...(document.querySelector("#moLayoutFrontPreview")?.contentDocument?.querySelectorAll("[data-mo-layout-text]") ?? [])].map((span) => {
        const box = span.parentElement.getBoundingClientRect();
        const r = document.createRange?.call(span.ownerDocument); r.selectNodeContents(span);
        const rects = [...r.getClientRects()];
        return { id: span.parentElement.dataset.moLayoutField, box: [box.left, box.top, box.width, box.height].map((n) => +n.toFixed(1)), text: rects.map((q) => [q.left, q.top, q.width, q.height].map((n) => +n.toFixed(1))), scale: span.ownerDocument.defaultView.getComputedStyle(span.ownerDocument.body).transform };
      }),
    }));
    results.push({ size, alignment, ...info });
  }
  for (const r of results) {
    if (r.size <= 12) { assert.equal(r.dl, false, `${r.size}pt ${r.alignment}: real ink fits, Download must be enabled: ${r.msg}`); assert.match(r.msg, /^PASS/u); }
    else { assert.equal(r.dl, true, `${r.size}pt ${r.alignment}: genuine overflow must still block`); assert.match(r.msg, /exceeds its printable field bounds/u); }
  }
  console.log(JSON.stringify({ receiverInkSmoke: "PASS", cases: results.length }));
} finally { await browser?.close(); server.kill(); }
