import { seedSenderProfile } from "./lib/sender.mjs";
// LP-081: the sanitized diagnostics export carries numeric geometry only (sentinel customer strings must never appear).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = "4183", baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const q = (v) => `"${String(v).replaceAll('"', '""')}"`;
const secrets = ["SentinelRecvNameQQ Overlong Overlong Overlong Overlong", "SentinelAddrQQ", "03123456789", "VPL777001", "SentinelSenderQQ Seeds Pakistan Limited"];
const rows = [0, 1].map((i) => [`LP081X-${i}`, secrets[0], secrets[2], secrets[1], `VPL77700${i + 1}`, "20100", "Parcel", "Sahiwal", "Punjab", "Near Park", "01-01-26", secrets[4], "Sender Road 1"]);
let browser;
try {
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true });
  await seedSenderProfile(context);
  await context.route("**/*", (route) => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator("#workbook").setInputFiles({ name: "x.csv", mimeType: "text/csv", buffer: Buffer.from([headers, ...rows].map((r) => r.map(q).join(",")).join("\r\n")) });
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor();
  await page.locator('[data-view="mo"]').click();
  await page.locator(".mo-summary").waitFor();
  const layout = { version: 2, partyPositionVersion: 2, fields: [
    { id: "n", source: "name", face: "front", xMm: 7.65, yMm: 85.78, widthMm: 40, heightMm: 4.8, fontSizePt: 10, bold: false, alignment: "left", wrap: false },
    { id: "s", source: "senderName", face: "front", xMm: 2.80483, yMm: 180.98287, widthMm: 33.11459, heightMm: 9.99196, fontSizePt: 17, bold: false, alignment: "center", wrap: true },
  ] };
  await page.evaluate((l) => localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify(l)), layout);
  await page.locator("#moLayoutReload").click();
  const button = page.locator("#exportMoLayoutDiagnostics");
  await button.waitFor({ timeout: 120000 });
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const text = await (await import("node:fs/promises")).readFile(await download.path(), "utf8");
  const json = JSON.parse(text);
  assert.equal(json.kind, "epost-money-orders-layout-diagnostics");
  assert.match(json.layoutRevision, /^v2-[0-9a-f]{8}$/u);
  assert.ok(json.rendererVersion);
  assert.ok(json.inkReports.length >= 2, "numeric ink reports present");
  for (const r of json.inkReports) assert.ok(r.insidePx && typeof r.insidePx.left === "number" && r.fontSizePt > 0 && Array.isArray(r.overflow));
  assert.ok(json.inkReports.some((r) => r.overflow.length), "reports overflow direction");
  for (const secret of [...secrets, "Sentinel", "03123456789", "VPL777"]) assert.ok(!text.includes(secret), `export must not contain customer value: ${secret.slice(0, 8)}`);
  console.log(JSON.stringify({ diagnosticsExportSmoke: "PASS", reports: json.inkReports.length, bytes: text.length }));
} finally { await browser?.close(); server.kill(); }
