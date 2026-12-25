import { seedSenderProfile } from "./lib/sender.mjs";
// LP-081 synthetic sweep: exact saved Receiver geometry, numeric ink edges only (values are synthetic).
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = process.env.SWEEP_PORT ?? "4181";
const baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const quote = (v) => `"${String(v).replaceAll('"', '""')}"`;
const names = [
  "Muhammad Ali", "Syed Muhammad Abdul Rehman", "gypqjy Jjpq", "Ångström Éclair", "A B",
  "محمد علی", "سید محمد عبدالرحمٰن", "ٹھاکر پرساد ڈاکٹر", "فاطمہ بی بی", "گلزار احمد چوہدری",
  "Ali علی", "علی Ali Khan", "محمد  علی   خان", "ڈاکٹر گُل", "ٰٖٗ کھوکھر",
  "Muhammad Ali Khan Of Synthetic Town Near Park", "محمد علی خان آف آزمائشی ٹاؤن ساہیوال پنجاب پاکستان",
  "مُحَمَّدٌ عَلِيٌّ", "ﷲ بخش", "مُحَمَّد اَحْمَد ٓ", "فِرْدَوْس بِیبِی", "ڈاکٹر ٹھاکر ؤئ", "جناب کھوکھر ٹ",
];
const addrs = [
  "House 12 Street 4 Synthetic Town Sahiwal",
  "مکان نمبر ۱۲ گلی ۴ آزمائشی ٹاؤن ساہیوال",
  "House 12 Street 4 Synthetic Town Sahiwal Punjab Near Big Park Opposite Masjid Block C Phase 2 Sector 7",
  "مکان نمبر ۱۲ گلی ۴ آزمائشی ٹاؤن ساہیوال پنجاب پارک کے سامنے مسجد کے ساتھ بلاک سی فیز ۲ سیکٹر ۷ لاہور",
  "H# 12, St 4 گلی ۴, Synthetic ٹاؤن Sahiwal Punjab",
  "ڈاکخانہ گوجرانوالہ ٹھٹھہ کھوکھر کوٹ گُلزار", "Gypsy Quay jqy pgy", "A", "مُحَمَّدٌ عَلِيٌّ ڈاکٹر ٹھاکر پتہ", "ﷲ بخش کالونی ٹھٹھہ مُحَمَّد",
];
const rows = [];
const n = Math.max(names.length, addrs.length);
const total = n % 2 ? n + 1 : n;
for (let i = 0; i < total; i += 1) rows.push([`LP081-${i}`, names[i % names.length], `0310000${String(i).padStart(4, "0")}`, addrs[i % addrs.length], `VPL${String(i + 1).padStart(6, "0")}`, "20100", "Parcel", "Sahiwal", "Punjab", "Near Park", "01-01-26", "Synthetic Sender", "Sender Road 1"]);
const field = (id, source, xMm, yMm, widthMm, heightMm, fontSizePt, wrap, alignment = "left", bold = false) => ({ id, source, face: "front", xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap });
const layout = { version: 2, partyPositionVersion: 2, fields: [
  field("r-name", "name", 7.65, 85.78, 100.72, 4.8, 10, true),
  field("r-addr", "address", 7.65, 91.82665, 102.14836, 12.90402, 7.5, true),
  field("r-name2", "name", 39.65998, 178.27735, 67.5, 4.8, 10, false),
] };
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
  await page.locator("#workbook").setInputFiles({ name: "lp081.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor();
  await page.locator('[data-view="mo"]').click();
  await page.locator(".mo-summary").waitFor();
  await page.evaluate((l) => localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify(l)), layout);
  await page.locator("#moLayoutReload").click();
  const out = [];
  const sheets = total / 2;
  for (let sheet = 0; sheet < sheets; sheet += 1) {
    if (sheet) { await page.locator("#moNextSheet").click(); }
    await page.waitForTimeout(400);
    const res = await page.evaluate(async () => {
      const mod = await import("/src/mo/renderer.ts");
      const frames = [...document.querySelectorAll("iframe")];
      const reports = [];
      for (const f of frames) {
        const d = f.contentDocument;
        if (!d) continue;
        await d.fonts.ready;
        const diag = mod.findMoLayoutDiagnostics(d).filter((x) => x.fieldId?.startsWith("r-")).map((x) => `${x.code}:${x.fieldId}`);
        for (const r of mod.collectMoInkEdgeReports(d, "saved")) reports.push({ frame: f.id || f.className, diag, ...r });
      }
      return reports;
    });
    out.push({ sheet, res });
  }
  const flat = out.flatMap((o) => o.res.map((r) => ({ sheet: o.sheet, ...r })));
  const assert = (await import("node:assert/strict")).default;
  const frameRows = flat.filter((r) => r.frame === "moLayoutFrontPreview");
  let topOnly = 0; let genuine = 0;
  for (const r of frameRows) {
    const flagged = r.diag.some((d) => d === `overflow:${r.fieldId}`);
    const sibling = frameRows.some((o) => o !== r && o.sheet === r.sheet && o.fieldId === r.fieldId && o.overflow.some((e) => e !== "top"));
    if (r.overflow.length === 1 && r.overflow[0] === "top" && !sibling) { topOnly += 1; assert.equal(flagged, false, `top-only excursion within ink-height budget must pass: ${r.fieldId} ${JSON.stringify(r.insidePx)}`); }
    if (r.overflow.some((e) => e !== "top")) { genuine += 1; assert.equal(flagged, true, `genuine left/right/bottom overflow must still fail: ${r.fieldId}`); }
    if (r.inkPx.height > r.fieldPx.height + 0.5) assert.equal(flagged, true, "ink taller than its field must fail");
  }
  assert.ok(topOnly >= 2, "sweep must include top-edge excursions");
  assert.ok(genuine >= 2, "sweep must include genuine overflows");
  console.log(JSON.stringify({ inkEdgeSweep: "PASS", fieldReports: frameRows.length, topOnlyPassed: topOnly, genuineStillFail: genuine }));
} finally { await browser?.close(); server.kill(); }
