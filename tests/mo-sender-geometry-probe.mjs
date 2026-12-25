import { seedSenderProfile } from "./lib/sender.mjs";
// LP-081 probe: Intimation SenderName at approved 17pt; synthetic values only; prints numeric edges + artwork collision coordinates.
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = "4182", baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const q = (v) => `"${String(v).replaceAll('"', '""')}"`;
const senders = ["Seeds", "Garden Shop", "Garden Shop Seeds", "Get Free Seeds Pakistan"];
const rows = senders.map((s, i) => [`LP081S-${i}`, "Synthetic Receiver", `031000000${i}`, "House 1 Synthetic Town", `VPL00000${i + 1}`, "20100", "Parcel", "Sahiwal", "Punjab", "Near Park", "01-01-26", s, "Sender Road 1"]);
const variants = {
  saved: { x: 2.80483, y: 180.98287, w: 33.11459, h: 9.99196 },
  taller: { x: 2.80483, y: 180.98287, w: 33.11459, h: 14.6 },
  upTaller: { x: 2.80483, y: 176.4, w: 33.11459, h: 14.6 },
  wider: { x: 2.80483, y: 180.98287, w: 60, h: 9.99196 },
};
let browser;
try {
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  await seedSenderProfile(context);
  await context.route("**/*", (route) => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator("#workbook").setInputFiles({ name: "p.csv", mimeType: "text/csv", buffer: Buffer.from([headers, ...rows].map((r) => r.map(q).join(",")).join("\r\n")) });
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor();
  await page.locator('[data-view="mo"]').click();
  await page.locator(".mo-summary").waitFor();
  for (const [name, v] of Object.entries(variants)) {
    const layout = { version: 2, partyPositionVersion: 2, fields: [{ id: "s", source: "senderName", face: "front", xMm: v.x, yMm: v.y, widthMm: v.w, heightMm: v.h, fontSizePt: 17, bold: false, alignment: "center", wrap: true }] };
    await page.evaluate((l) => localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify(l)), layout);
    await page.locator("#moLayoutReload").click();
    await page.waitForTimeout(600);
    for (let sheet = 0; sheet < 2; sheet += 1) {
      await page.locator("#moSheetSelect").selectOption(String(sheet));
      await page.waitForTimeout(400);
      const res = await page.evaluate(async () => {
        const mod = await import("/src/mo/renderer.ts");
        const d = document.querySelector("#moLayoutFrontPreview")?.contentDocument;
        await d.fonts.ready;
        return { edges: mod.collectMoInkEdgeReports(d, "probe").map((r) => ({ in: r.insidePx, ink: r.inkPx, field: r.fieldPx, ov: r.overflow })), diag: mod.findMoLayoutDiagnostics(d).map((x) => `${x.code}: ${x.message.replace(/^Source row \d+, /, "")}`) };
      });
      console.log(name, `sheet${sheet}`, JSON.stringify(res));
    }
  }
} finally { await browser?.close(); server.kill(); }
