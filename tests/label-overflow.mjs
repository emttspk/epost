// EPOST-007C: long text never stops a label. 53 records with a long sender address and telephone, long receiver, address, near by and product
// text in English and Urdu, records with real data errors beside them, and a selection. Every value must be complete in the sheet, the print
// window and the PDF, and the barcode and label geometry must be those of a short label. Fictional data only; nothing is sent to a printer.
// With BEFORE=1 it only captures the screens (used to record the behaviour before the correction).
import { TEST_SENDER, seedSenderProfile } from "./lib/sender.mjs";
import { chromeExecutable } from "./lib/chrome.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url))), evidence = evidenceFor("label-overflow"), PORT = 4323, BASE = `http://127.0.0.1:${PORT}`, before = process.env.BEFORE === "1";
const { getDocument } = await import(pathToFileURL(join(project, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href);
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: project, stdio: "ignore", env: { ...process.env, VITE_MONITOR_URL: "" }, windowsHide: true });
const csv = (rows) => Buffer.from("\ufeff" + rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const LONG_SENDER = { ...TEST_SENDER, address: "Office No. 12, Second Floor, Example Commercial Plaza, Opposite General Post Office, Main Demonstration Road, Block C, Model Town Extension", telephone: "0300-0000009, 042-35000000" };
const HEAD = ["Order ID", "Name", "Mobile 1", "Address", "City", "Province", "Nearby Landmark", "Tracking Number", "COD", "Product"];
const record = (i, over = {}) => { const id = String(i + 1).padStart(2, "0"); return { order: `ORD-${id}`, name: `Receiver Name ${id}`, phone: `0300-00001${id}`, address: `House ${id} Street ${id} Block ${id}`, city: "Lahore", province: "Punjab", landmark: `Landmark ${id}`, tracking: `RGL${70000001 + i}`, cod: "", product: `Product item ${id}`, ...over }; };
const cells = (list) => [HEAD, ...list.map((r) => [r.order, r.name, r.phone, r.address, r.city, r.province, r.landmark, r.tracking, r.cod, r.product])];
const batch = Array.from({ length: 53 }, (_, i) => record(i));
const words = (word, n) => Array.from({ length: n }, (_, i) => `${word}${i + 1}`).join(" ");
const URDU = "مکان نمبر بارہ گلی نمبر پانچ محلہ اسلام پورہ نزد جامع مسجد ماڈل ٹاؤن توسیعی سکیم";
const mixed = [
  record(0, { name: "Muhammad Abdul Rehman Siddiqui and Sons General Order Suppliers Wholesale and Retail Division", cod: "", address: words("Address", 70) }),
  record(1, { product: words("Item", 45), landmark: words("Near", 30) }),
  record(2, { name: URDU, address: `${URDU} ${URDU} ${URDU}`, landmark: URDU, product: URDU }),
  record(3, { orderId: "", order: "ORDER-REFERENCE-WITH-A-VERY-LONG-CODE-2026-000000000000000004", city: "Dera Ghazi Khan Cantonment Area Extension", province: "Khyber Pakhtunkhwa Province Area" }),
  record(4, { address: "House 5 ₨ Street №5 — “Quoted” Block 😀" }),
  record(5, { tracking: "BAD1" }),
  record(6, { address: "" }),
  record(7, { tracking: "VPL70000008", cod: "" }),
  record(8),
];
const FIELDS = { order: ".printed-reference", name: ".receiver-name", address: ".address-text", city: ".city-text", province: ".province-text", landmark: ".landmark", product: ".product-value", tracking: ".tracking-value", sender: ".footer-sender", senderAddress: ".footer-address" };
const squash = (s) => String(s).normalize("NFKC").replace(/[\s\u200c-\u200f\u202a-\u202e]+/gu, "");
const want = (r) => ({ ...r, sender: LONG_SENDER.senderName, senderAddress: `${LONG_SENDER.address}, ${LONG_SENDER.city}, ${LONG_SENDER.telephone}` });
const readLabels = (page, root) => page.locator(`${root} .label`).evaluateAll((labels, selectors) => labels.map((label) => ({ index: Number(label.dataset.labelIndex), red: label.classList.contains("layout-overflow"), fields: Object.fromEntries(Object.entries(selectors).map(([field, selector]) => { const node = label.querySelector(selector); if (!node?.textContent) return [field, { text: "" }]; const range = node.ownerDocument.createRange(); range.selectNodeContents(node); const ink = range.getBoundingClientRect(), box = node.getBoundingClientRect(); return [field, { text: node.textContent, size: parseFloat(node.style.fontSize), dims: [ink.width, box.width, ink.height, box.height, parseFloat(node.style.fontSize)].map((v) => v.toFixed(1)).join(), inside: ink.width <= box.width + 1.5 && (/[\u0600-\u06ff]/u.test(node.textContent) || ink.height <= box.height + 1.5 + 0.25 * parseFloat(node.style.fontSize)), /* a line box is taller than its line height */ /* the Urdu font reports a line box far taller than its ink; checked by eye in mixed.pdf */ colour: getComputedStyle(node).color }]; })), barcode: (() => { const c = label.querySelector("canvas"), a = c.getBoundingClientRect(), l = label.getBoundingClientRect(); return [a.x - l.x, a.y - l.y, a.width, a.height, l.width, l.height].map((v) => Math.round(v * 10) / 10).join(); })() })), FIELDS);
function complete(where, labels, records) {
  for (const [k, label] of labels.entries()) {
    const expected = want(records[k]); assert.equal(label.red, false, `${where}: label ${k + 1} must not be marked as blocked`);
    for (const field of Object.keys(FIELDS)) {
      const got = label.fields[field]; assert.equal(squash(got.text), squash(expected[field]), `${where}: ${field} of ${records[k].tracking}`);
      if (expected[field]) assert.ok(got.inside, `${where}: ${field} of ${records[k].tracking} is cut (${got.text}) ${got.dims}`);
    }
  }
}
async function comparePdf(page, bytes, records) {
  const grid = await page.locator("#sheet .sheet").evaluate((node) => { const mm = (name) => parseFloat(node.style.getPropertyValue(name)); return { x: mm("--page-padding-x"), y: mm("--page-padding-y"), w: mm("--label-width") + mm("--grid-gap-x"), h: mm("--label-height") + mm("--grid-gap-y") }; }), MM = 25.4 / 72;
  const doc = await getDocument({ data: Uint8Array.from(bytes), disableWorker: true, useSystemFonts: true }).promise, items = [];
  for (let i = 1; i <= doc.numPages; i++) { const sheet = await doc.getPage(i), view = sheet.getViewport({ scale: 1 }); for (const t of (await sheet.getTextContent()).items) if (t.str?.trim()) items.push({ page: i - 1, x: t.transform[4] * MM, y: (view.height - t.transform[5]) * MM, text: t.str }); }
  records.forEach((r, k) => {
    const all = squash(items.filter((t) => t.page === Math.floor(k / 18) && Math.floor((t.x - grid.x) / grid.w) === (k % 18) % 3 && Math.floor((t.y - grid.y) / grid.h) === Math.floor((k % 18) / 3)).map((t) => t.text).join(""));
    // Urdu and other characters the PDF's built-in font cannot write are drawn as a picture by the same fitter.
    for (const [field, value] of Object.entries(want(r))) if (field !== "cod" && field !== "phone" && value && /^[\x20-\x7e]*$/u.test(value)) assert.ok(all.includes(squash(value)), `PDF: ${field} “${value}” of ${r.tracking} in ${all}`);
  });
  return doc.numPages;
}
let browser, n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
async function customer(profile = LONG_SENDER) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
  await ctx.addInitScript(() => { window.print = () => { window.__printed = true; }; const real = window.fetch; window.fetch = (url, init) => (String(url).startsWith("/api/") ? Promise.resolve(new Response(JSON.stringify(String(url) === "/api/me" ? { user: { id: "long-user", email: "long@example.com", name: "Long", layouts: ["A4", "CUSTOM"] } } : {}), { status: ["/api/me", "/api/usage/claim"].includes(String(url)) ? 200 : 404 })) : real(url, init)); });
  await seedSenderProfile(ctx, profile); const page = await ctx.newPage(); page.errors = []; page.on("pageerror", (e) => page.errors.push(e.message)); return page;
}
const importFile = async (page, name, list) => { await page.goto(`${BASE}/workspace/`); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); await page.locator("#batchFile").setInputFiles({ name, mimeType: "text/csv", buffer: csv(cells(list)) }); await confirmImport(page); await page.locator("#importStatus", { hasText: `${list.length} record` }).waitFor(); };
const tile = (page) => page.locator('.ws-services a[data-service="labels"] small');
const openLabels = async (page) => { await page.goto(`${BASE}/workspace/labels/`); await page.locator("#labelsWork").waitFor(); await page.waitForFunction(() => !document.querySelector("#checkNote").textContent && document.querySelector("#labelsCount").textContent, null, { timeout: 60000 }); };
const checked = (page) => page.waitForFunction(() => !document.querySelector("#checkNote").textContent && !document.querySelector("#labelsPdf").disabled, null, { timeout: 60000 });
const settled = (page) => page.waitForFunction(() => document.querySelectorAll('#sheet canvas[data-verified="true"]').length === document.querySelectorAll("#sheet .label").length, null, { timeout: 30000 });
const download = async (page) => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.locator("#labelsPdf").click()]); return readFileSync(await d.path()); };
const printed = async (page) => { const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#printLabels").click()]); await popup.waitForFunction(() => window.__printed === true, null, { timeout: 60000 }); const labels = await readLabels(popup, "body"); await popup.close(); return labels; };

try {
  for (let i = 0; i < 240; i++) { try { if ((await fetch(`${BASE}/workspace/`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromeExecutable() });
  { const warm = await browser.newPage(); for (const path of ["/workspace/", "/workspace/labels/"]) { await warm.goto(`${BASE}${path}`, { timeout: 90000 }); await warm.waitForTimeout(8000); } await warm.close(); } // the development server prepares its modules on the first visits
  const page = await customer(); await importFile(page, "long.csv", batch);
  await tile(page).filter({ hasText: before ? "of 53 can be printed" : "53 of 53 can be printed" }).waitFor({ timeout: 60000 });
  await page.screenshot({ path: join(evidence, `${before ? "before" : "after"}-dashboard.png`), fullPage: true });
  await openLabels(page); await page.screenshot({ path: join(evidence, `${before ? "before" : "after"}-labels.png`), fullPage: true });
  if (before) { console.log(await tile(page.context().pages()[0]).count(), await page.locator("#leftOut").innerText(), await page.locator("#printLabels").innerText()); }
  else {
    await checked(page); assert.equal(await page.locator("#labelsSummary").innerText(), "Printable: 53 · with warnings: 53 · blocked: 0");
    assert.match(await page.locator("#labelsCount").innerText(), /53 labels · 3 sheets/u); assert.equal(await page.locator("#leftOut").isHidden(), true);
    assert.match(await page.locator("#warned").innerText(), /53 labels have long text[\s\S]*sender address and telephone \(53\)\. Everything prints/u);
    assert.equal(await page.locator("#printLabels").isEnabled(), true);
    await settled(page); const sheet = await readLabels(page, "#sheet"); complete("Sheet", sheet, batch.slice(0, 18));
    await page.locator("#sheet .label").first().screenshot({ path: join(evidence, "after-one-label.png") });
    const paper = await printed(page); assert.equal(paper.length, 53); complete("Print", paper, batch);
    const bytes = await download(page); writeFileSync(join(evidence, "long-sender.pdf"), bytes); assert.equal(await comparePdf(page, bytes, batch), 3);
    for (const [k, label] of sheet.entries()) for (const field of Object.keys(FIELDS)) assert.equal(label.fields[field].text, paper[k].fields[field].text, `same line breaks on screen and paper: ${field} ${k + 1}`);
    ok("LO01 53 records with a long sender address and telephone: all 53 print, complete on sheet, print window and PDF");

    const short = await customer(TEST_SENDER); await importFile(short, "short.csv", batch.slice(0, 3)); await openLabels(short); await settled(short);
    assert.deepEqual((await readLabels(short, "#sheet")).map((l) => l.barcode), sheet.slice(0, 3).map((l) => l.barcode));
    assert.equal(await short.locator("#warned").isHidden(), true); assert.equal(await short.locator("#labelsSummary").innerText(), "Printable: 3 · with warnings: 0 · blocked: 0");
    ok("LO02 barcode and label geometry are the same as with a short sender, and every sheet barcode decodes");

    await page.locator('[data-select="clearSelection"]').click(); for (const i of [1, 4]) await page.locator(`[data-pick="${i}"]`).check();
    await page.locator("#labelsCount", { hasText: "2 labels" }).waitFor(); const two = await printed(page); complete("Selected", two, [batch[1], batch[4]]); assert.equal(await comparePdf(page, await download(page), [batch[1], batch[4]]), 1);
    ok("LO03 selected records only");

    const other = await customer(); await importFile(other, "mixed.csv", mixed);
    await tile(other).filter({ hasText: "6 of 9 can be printed · 6 with warnings · 3 blocked" }).waitFor({ timeout: 60000 });
    await openLabels(other); await checked(other); assert.equal(await other.locator("#labelsSummary").innerText(), "Printable: 6 · with warnings: 6 · blocked: 3");
    assert.match(await other.locator("#leftOut").innerText(), /3 of 9 selected records will not print/u); assert.doesNotMatch(await other.locator("#leftOut").innerText(), /long|smaller/iu);
    await other.screenshot({ path: join(evidence, "after-mixed.png"), fullPage: true });
    const good = [...mixed.slice(0, 5), mixed[8]]; await settled(other);
    complete("Sheet", await readLabels(other, "#sheet"), good); complete("Print", await printed(other), good);
    const mixedPdf = await download(other); writeFileSync(join(evidence, "mixed.pdf"), mixedPdf); await comparePdf(other, mixedPdf, good);
    await other.locator("#showWarned").click(); assert.match(await other.locator("#labelRecords").innerText(), /Prints\. Long text:/u); assert.equal(await other.locator("#labelRecords tbody tr").count(), 6);
    ok("LO04 long English and Urdu text prints beside real errors; only the 3 records with data errors are blocked");
    assert.deepEqual([...page.errors, ...short.errors, ...other.errors], []);
    console.log(`label overflow: ${n} passed`);
  }
} finally { await browser?.close(); server.kill(); }
