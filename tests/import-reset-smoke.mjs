// LP-076: transactional import. Synthetic records only. Workbook A -> B -> A (same filename), invalid file, MO state.
import "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { zipSync } from "fflate";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const baseUrl = "http://127.0.0.1:4180";
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", "4180", "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const enc = (v) => new TextEncoder().encode(v);
const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;");
function xlsx(rows) {
  const col = (i) => String.fromCharCode(65 + i);
  const sheet = [headers, ...rows].map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join("")}</row>`).join("");
  return Buffer.from(zipSync({
    "[Content_Types].xml": enc('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    "_rels/.rels": enc('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    "xl/workbook.xml": enc('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": enc('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": enc(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>`),
  }));
}
const batch = (tag, n) => Array.from({ length: n }, (_, i) => [`${tag}-ORD-${i + 1}`, `${tag} Receiver ${i + 1}`, `0300000${String(1000 + i)}`, `${tag} Street ${i + 1}`, `${i % 2 ? "VPP" : "VPL"}${tag === "ALPHA" ? "1" : "2"}0000${i + 1}`, String(1000 + i), "Parcel", "Sahiwal", "Punjab", "Near", "01-01-26", `${tag} Sender`, `${tag} Sender Road`]);
const A = xlsx(batch("ALPHA", 3));
const B = xlsx(batch("BRAVO", 4));
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
let browser;
try {
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  await seedSenderProfile(context);
  await context.route("**/*", (route) => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  const importFile = async (buffer, name = "orders.xlsx") => {
    await page.locator("#workbook").setInputFiles({ name, mimeType: mime, buffer });
    await page.locator("#applyMapping").waitFor();
  };
  const review = async () => { await page.locator("#applyMapping").click(); await page.getByText("Review every parcel.").waitFor(); return page.locator("tbody").innerText(); };
  const moSummary = async () => { await page.locator('[data-view="mo"]').click(); await page.locator(".mo-summary").waitFor(); return page.locator(".mo-summary").innerText(); };

  await importFile(A);
  await page.locator("#savePreset").check();
  let text = await review();
  assert.match(text, /ALPHA Receiver 1/u); assert.doesNotMatch(text, /BRAVO/u);
  assert.match(await moSummary(), /3\s+eligible/u);
  const saved = await page.evaluate(() => {
    localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify({ version: 2, partyPositionVersion: 2, fields: [] }));
    return [localStorage.getItem("epost-label-mapping-v2"), localStorage.getItem("epost-money-orders-layout-v1")];
  });

  // Import B (same filename, different content) from the live Review/MO view.
  await page.locator('[data-view="upload"]').first().click();
  await importFile(B);
  assert.equal(await page.locator('[data-view="review"]').first().isDisabled(), true, "old batch must not remain reachable while mapping a new file");
  text = await review();
  assert.match(text, /BRAVO Receiver 4/u); assert.doesNotMatch(text, /ALPHA/u);
  await page.locator('[data-view="preview"]').last().click();
  text = await page.locator(".sheet").first().innerText();
  assert.match(text, /BRAVO Receiver/u); assert.doesNotMatch(text, /ALPHA/u);
  assert.match(await moSummary(), /4\s+eligible/u);
  assert.doesNotMatch(await page.locator("body").innerText(), /ALPHA/u);
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem("epost-label-mapping-v2"), localStorage.getItem("epost-money-orders-layout-v1")]), saved);

  // Invalid replacement must not destroy the valid batch.
  await page.locator('[data-view="upload"]').first().click();
  await page.locator("#workbook").setInputFiles([]);
  assert.equal(await page.locator('[data-view="review"]').first().isDisabled(), false, "cancelled import must keep the previous valid batch");
  await page.locator("#workbook").setInputFiles({ name: "orders.xlsx", mimeType: mime, buffer: Buffer.from("not a workbook") });
  await page.waitForTimeout(800);
  assert.equal(await page.locator('[data-view="review"]').first().isDisabled(), false, "invalid import must keep the previous valid batch");
  await page.locator('[data-view="review"]').first().click();
  assert.match(await page.locator("tbody").innerText(), /BRAVO Receiver 1/u);

  // A again, identical filename as B.
  await page.locator('[data-view="upload"]').first().click();
  await importFile(A);
  text = await review();
  assert.match(text, /ALPHA Receiver 3/u); assert.doesNotMatch(text, /BRAVO/u);
  assert.match(await moSummary(), /3\s+eligible/u);
  await page.locator('[data-view="upload"]').first().click();
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      if (this.name === "slow.csv") return new Promise((resolve) => { window.releaseSlowImport = () => resolve(original.call(this)); });
      return original.call(this);
    };
  });
  const csv = (tag) => [headers, ...batch(tag, 2)].map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  await page.locator("#workbook").setInputFiles({ name: "slow.csv", mimeType: "text/csv", buffer: Buffer.from(csv("BRAVO")) });
  await page.waitForFunction(() => typeof window.releaseSlowImport === "function");
  await page.locator("#workbook").setInputFiles({ name: "oversized.csv", mimeType: "text/csv", buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 65) });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.releaseSlowImport());
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-view="review"]').first().isDisabled(), false, "rejected newer import must not let older pending data replace the valid batch");
  await page.locator('[data-view="review"]').first().click();
  assert.match(await page.locator("tbody").innerText(), /ALPHA Receiver/u);
  await page.locator('[data-view="upload"]').first().click();
  await page.evaluate(() => { window.releaseSlowImport = undefined; });
  await page.locator("#workbook").setInputFiles({ name: "slow.csv", mimeType: "text/csv", buffer: Buffer.from(csv("ALPHA")) });
  await page.waitForFunction(() => typeof window.releaseSlowImport === "function");
  await page.locator("#workbook").setInputFiles({ name: "fast.csv", mimeType: "text/csv", buffer: Buffer.from(csv("BRAVO")) });
  await page.locator("#applyMapping").waitFor();
  await page.evaluate(() => window.releaseSlowImport());
  text = await review();
  assert.match(text, /BRAVO Receiver/u); assert.doesNotMatch(text, /ALPHA/u);
  console.log(JSON.stringify({ importResetSmoke: "PASS", sequence: "A,B,invalid,A,race", counts: [3, 4, 4, 3, 2], previewAndPresets: true }));
} finally { await browser?.close(); server.kill(); }
