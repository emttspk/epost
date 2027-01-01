// EPOST-006E field-level comparison: every populated and approved label field of every record must appear in the dashboard preview, the
// Labels sheet, the print window and the downloaded PDF, compared value by value (not by picture). Also the cases without optional fields,
// without a sender profile, with Urdu text, several contact numbers and a selection. Fictional data only; nothing is sent to a printer.
// Writes the field-by-field matrix and screenshots to the evidence folder.
import { TEST_SENDER, seedSenderProfile } from "./lib/sender.mjs";
import { chromeExecutable } from "./lib/chrome.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url))), evidence = evidenceFor("label-fields"), PORT = 4321, BASE = `http://127.0.0.1:${PORT}`;
const { getDocument } = await import(pathToFileURL(join(project, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href);
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: project, stdio: "ignore", env: { ...process.env, VITE_MONITOR_URL: "" }, windowsHide: true });
const csv = (rows) => Buffer.from("\ufeff" + rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const HEAD = ["Order ID", "Name", "Mobile 1", "Mobile 2", "WhatsApp Number", "Address", "City", "Province", "Nearby Landmark", "Tracking Number", "COD", "Product/Quantity", "Sender", "S.Address", "Weight (g)"]; // EPOST-007B: the combined header must be recognised
const SERVICES = ["VPL", "VPP", "RGL", "UMS", "COD", "PAR"], AMOUNTS = [10000, 30000, 50000, 70000, 90000, 100000];
/** EPOST-MO-003: a label prints the collection amount alone; no commission is added to it. The weight prints after the product. */
/** 24 fictional records shaped like the owner's file: all six services, wrong and right products in one column, Urdu, missing optional fields, one to three contact numbers. */
const records = Array.from({ length: 24 }, (_, i) => {
  const n = i + 1, id = String(n).padStart(2, "0"), service = SERVICES[i % 6], urdu = n % 8 === 0, wrong = n % 5 === 0, address = urdu ? "مکان نمبر 12 گلی نمبر 5 ماڈل ٹاؤن" : `House ${id} Street ${id} Block ${id}`;
  const mobile = [`0300-00001${id}`, `0301-00001${id}`, `0302-00001${id}`], given = [[1, 1, 1], [1, 0, 0], [0, 1, 1], [0, 0, 1]][(i + Math.floor(i / 6)) % 4];
  return { order: n % 7 === 0 ? "" : `ORD-${id}`, name: urdu ? "محمد علی خان" : `Receiver Name ${id}`, phone: given[0] ? mobile[0] : "", mobile2: given[1] ? mobile[1] : "", whatsapp: given[2] ? mobile[2] : "", address, city: urdu ? "ساہیوال" : ["Lahore", "Multan", "Karachi"][i % 3], province: ["Punjab", "Punjab", "Sindh"][i % 3], landmark: n % 4 === 0 ? "" : `Landmark ${id}`, tracking: `${service}${String(70000000 + n)}`, cod: ["VPL", "VPP", "COD"].includes(service) ? String(AMOUNTS[(i + Math.floor(i / 6)) % 6]) : "", product: wrong ? `${address}, : ${mobile[0].replace("-", "")}` : n % 9 === 0 ? "" : `Product item ${id}`, wrong, weight: n % 3 === 0 ? "" : "1500" };
});
const cells = (list) => [HEAD, ...list.map((r) => [r.order, r.name, r.phone, r.mobile2, r.whatsapp, r.address, r.city, r.province, r.landmark, r.tracking, r.cod, r.product, "File Sender", "File Road, 0300-9999999", r.weight])];
/** What the approved label must show for a record: field -> text. An empty value means that the field and its caption stay away. */
// The published commission table, written out here so that the check does not reuse the code it checks (EPOST-MO-004: "net+commission" on VPL/VPP).
const fee = (amount) => { const rest = amount % 20_000; return Math.min(500, Math.floor(amount / 20_000) * 100 + (rest === 0 ? 0 : rest <= 10_000 ? 75 : 100)); };
const expected = (r) => {
  const contact = r.phone || r.mobile2 || r.whatsapp, service = r.tracking.slice(0, 3), money = r.cod, gross = Number(String(r.cod).replace(/\D/gu, "")), commission = service === "VPL" || service === "VPP" ? fee(gross) : 0;
  return { article: r.tracking, service: money ? service : "", amount: commission ? String(gross - commission) : r.cod, commission: commission ? `+${commission}` : "", weight: r.weight ? `${r.weight}g` : "", city: r.city, province: r.province, order: r.order, contact: contact.replace("-", ""), receiver: r.name, address: r.address, landmark: r.landmark, product: r.wrong ? "" : r.product, sender: TEST_SENDER.senderName, senderAddress: `${TEST_SENDER.address}, ${TEST_SENDER.city}, ${TEST_SENDER.telephone}` };
};
const unprinted = (r) => [r.phone, r.mobile2, r.whatsapp].filter(Boolean).slice(1).map((v) => v.replace("-", ""));
const SELECTOR = { article: ".tracking-value", service: ".vpl-prefix", amount: ".vpl-declared", commission: ".vpl-commission", weight: ".weight-box", city: ".city-text", province: ".province-text", order: ".printed-reference", contact: ".contact-number", receiver: ".receiver-name", address: ".address-text", landmark: ".landmark", product: ".product-value", sender: ".footer-sender", senderAddress: ".footer-address" };
const FIELDS = Object.keys(SELECTOR), squash = (s) => String(s).normalize("NFKC").replace(/[\s\u200c-\u200f\u202a-\u202e]+/gu, "");
/** Reads every label in a page: field text, and whether that text is really visible. */
const readLabels = (page, root) => page.evaluate(([at, selectors]) => [...document.querySelectorAll(`${at} .label`)].map((label) => Object.fromEntries(Object.entries(selectors).map(([field, selector]) => { const node = label.querySelector(selector), box = node?.getBoundingClientRect(), style = node && getComputedStyle(node); return [field, { text: node?.textContent.trim() ?? "", seen: Boolean(node?.textContent.trim()) && box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && parseFloat(style.fontSize) >= 1 }]; }).concat([["caption", { text: label.querySelector(".product-label")?.textContent.trim() ?? "" }], ["barcode", { text: label.querySelector("canvas, img, svg.barcode")?.dataset?.source ?? "" }]]))), [root, SELECTOR]);
const matrix = new Map(FIELDS.map((f) => [f, {}])); let compared = 0;
function compare(where, label, record) {
  const want = expected(record);
  for (const field of FIELDS) {
    const got = label[field]; assert.equal(squash(got.text), squash(want[field]), `${where}: ${field} of ${record.tracking}`);
    if (want[field]) assert.ok(got.seen, `${where}: ${field} of ${record.tracking} is not visible`);
    const cell = (matrix.get(field)[where] ??= { filled: 0, empty: 0 }); if (want[field]) cell.filled += 1; else cell.empty += 1; compared += 1;
  }
  // one contact place: the other numbers stay with the record (owner, EPOST-006F)
  const printed = squash(Object.values(label).map((v) => v.text).join(" ")).replaceAll("-", ""); for (const other of unprinted(record)) assert.ok(!printed.includes(other), `${where}: ${other} must not print on ${record.tracking}`);
  assert.equal(Boolean(label.caption.text), Boolean(!record.wrong && record.product), `${where}: product caption of ${record.tracking}`);
}
/** PDF text by label position. Urdu is drawn as a picture (the engine's approved way), so its cells are checked by ink in the parity audits and only listed here. */
async function comparePdf(page, bytes, list, start = 1) {
  // Label positions of the sheet in use (mm), as drawn on screen.
  const grid = await page.locator("#sheet .sheet").evaluate((node) => { const mm = (name) => parseFloat(node.style.getPropertyValue(name)); return { x: mm("--page-padding-x"), y: mm("--page-padding-y"), w: mm("--label-width") + mm("--grid-gap-x"), h: mm("--label-height") + mm("--grid-gap-y") }; }), MM = 25.4 / 72;
  const doc = await getDocument({ data: Uint8Array.from(bytes), disableWorker: true, useSystemFonts: true }).promise, items = [];
  for (let i = 1; i <= doc.numPages; i++) { const sheet = await doc.getPage(i), view = sheet.getViewport({ scale: 1 }); for (const t of (await sheet.getTextContent()).items) if (t.str?.trim()) items.push({ page: i - 1, x: t.transform[4] * MM, y: (view.height - t.transform[5]) * MM, text: t.str }); }
  list.forEach((record, k) => {
    const at = k + start - 1, page = Math.floor(at / 18), slot = at % 18, column = slot % 3, line = Math.floor(slot / 3);
    const all = squash(items.filter((t) => t.page === page && Math.floor((t.x - grid.x) / grid.w) === column && Math.floor((t.y - grid.y) / grid.h) === line).map((t) => t.text).join("")), want = expected(record);
    for (const field of FIELDS) {
      const cell = (matrix.get(field).PDF ??= { filled: 0, empty: 0, picture: 0 }); if (/[\u0600-\u06ff]/u.test(want[field])) { cell.picture += 1; continue; }
      assert.ok(all.includes(squash(want[field])), `PDF: ${field} “${want[field]}” of ${record.tracking} in ${all}`); if (want[field]) cell.filled += 1; else cell.empty += 1; compared += 1;
    }
    for (const other of unprinted(record)) assert.ok(!all.includes(other), `PDF: ${other} must not print on ${record.tracking}`);
    if (record.wrong) assert.ok(!all.includes("Product:"), `PDF: no product caption for ${record.tracking}`);
  });
  return doc.numPages;
}
let browser, n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
async function customer(sender = true) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.print = () => { window.__printed = true; }; const real = window.fetch; window.fetch = (url, init) => (String(url).startsWith("/api/") ? Promise.resolve(new Response(JSON.stringify(String(url) === "/api/me" ? { user: { id: "fields-user", email: "fields@example.com", name: "Fields", layouts: ["A4", "CUSTOM"] } } : {}), { status: ["/api/me", "/api/usage/claim"].includes(String(url)) ? 200 : 404 })) : real(url, init)); });
  if (sender) await seedSenderProfile(ctx); const page = await ctx.newPage(); page.errors = []; page.on("pageerror", (e) => page.errors.push(e.message)); return page;
}
const importFile = async (page, name, list) => { await page.goto(`${BASE}/workspace/`); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); await page.locator("#batchFile").setInputFiles({ name, mimeType: "text/csv", buffer: csv(cells(list)) }); await confirmImport(page); await page.locator("#importStatus", { hasText: `${list.length} record` }).waitFor(); };
const openLabels = async (page, count) => { await page.goto(`${BASE}/workspace/labels/`); await page.locator("#labelsCount", { hasText: count }).waitFor({ timeout: 30000 }); };
const download = async (page) => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator("#labelsPdf").click()]); return readFileSync(await d.path()); };
const printed = async (page) => { const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#printLabels").click()]); await popup.waitForFunction(() => window.__printed === true, null, { timeout: 30000 }); const labels = await readLabels(popup, "body"); await popup.close(); return labels; };
const settled = (page) => page.waitForFunction(() => document.querySelectorAll('#sheet canvas[data-verified="true"]').length === document.querySelectorAll("#sheet .label").length);

try {
  for (let i = 0; i < 240; i++) { try { if ((await fetch(`${BASE}/workspace/`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromeExecutable() });
  { const warm = await browser.newPage(); await warm.goto(`${BASE}/workspace/labels/`, { timeout: 90000 }); await warm.close(); } // the development server prepares its modules on the first visit
  const page = await customer(); await importFile(page, "fields.csv", records);
  await page.locator('.ws-services a[data-service="labels"] small', { hasText: "24 of 24 can be printed" }).waitFor({ timeout: 30000 });
  assert.match(await page.locator("#unusedColumns").textContent(), /Sender, S\.Address\. The sender is printed from your saved sender profile/u);
  // 1 dashboard preview, record by record through the selection
  await page.locator('[data-select="clearSelection"]').click();
  for (let i = 0; i < 10; i++) { await page.locator(`[data-pick="${i}"]`).check(); await page.locator("#labelPreview .tracking-value", { hasText: records[i].tracking }).waitFor(); await page.locator('#labelPreview canvas[data-verified="true"]').waitFor(); compare("Dashboard", (await readLabels(page, "#labelPreview"))[0], records[i]); if (i === 0) await page.locator("#labelPreview").screenshot({ path: join(evidence, "dashboard-label.png") }); await page.locator(`[data-pick="${i}"]`).uncheck(); }
  await page.locator('[data-select="selectAll"]').click(); ok("LF01 dashboard preview: every field of 10 records");
  // 2 sheet, print window and PDF for both sizes and a shifted start
  await openLabels(page, "24 labels · 2 sheets"); await page.locator("#labelsWork details").evaluate((d) => { d.open = true; });
  for (const [size, start] of [["A4", 1], ["A4", 5], ["CUSTOM", 1]]) {
    await page.locator("#paperPreset").selectOption(size); await page.locator("#startPosition").selectOption(String(start)); await page.waitForFunction(() => !document.querySelector("#checkNote").textContent && !document.querySelector("#labelsPdf").disabled);
    const where = size === "A4" ? "A4 sheet" : "Custom sheet", labels = []; await settled(page); labels.push(...await readLabels(page, "#sheet")); if (start === 1) await page.locator("#sheet").screenshot({ path: join(evidence, `sheet-${size}.png`) });
    await page.locator("#sheetNext").click(); await settled(page); labels.push(...await readLabels(page, "#sheet")); await page.locator("#sheetPrev").click();
    assert.equal(labels.length, 24); labels.forEach((label, i) => { compare(where, label, records[i]); assert.equal(label.barcode.text, records[i].tracking, "barcode source"); });
    const paper = await printed(page); assert.equal(paper.length, 24); paper.forEach((label, i) => compare("Print", label, records[i]));
    const bytes = await download(page); writeFileSync(join(evidence, `labels-${size}-${start}.pdf`), bytes); assert.equal(await comparePdf(page, bytes, records, start), 2);
    ok(`LF02 ${size} from ${start}: sheet, print window and PDF hold every field of 24 records`);
  }
  assert.match(await page.locator("#productNote").innerText(), /4 labels without the product line: the Product cell holds an address or phone number/u);
  // 3 selection
  await page.locator("#paperPreset").selectOption("A4"); await page.locator('[data-select="clearSelection"]').click(); const some = [1, 6, 7]; for (const i of some) await page.locator(`[data-pick="${i}"]`).check(); await page.locator("#labelsCount", { hasText: "3 labels" }).waitFor(); await page.waitForFunction(() => !document.querySelector("#labelsPdf").disabled);
  const chosen = some.map((i) => records[i]); (await printed(page)).forEach((label, k) => compare("Print", label, chosen[k])); await comparePdf(page, await download(page), chosen); ok("LF03 selected records: exactly these, complete");
  // 4 no sender profile: stated on the dashboard and in Labels, nothing prints, completed in place; switching the batch keeps the sender
  const fresh = await customer(false); await importFile(fresh, "no-sender.csv", records.slice(0, 6));
  await fresh.locator("#previewNote", { hasText: "Your sender details are missing" }).waitFor(); assert.equal((await readLabels(fresh, "#labelPreview"))[0].sender.text, "Sender missing"); await fresh.screenshot({ path: join(evidence, "sender-missing-dashboard.png"), fullPage: true });
  await openLabels(fresh, "Choose or add a sender to print 6 labels"); for (const label of await readLabels(fresh, "#sheet")) assert.equal(label.sender.text, "Sender missing"); assert.equal(await fresh.locator("#printLabels").isDisabled(), true); assert.equal(await fresh.locator("#labelsPdf").isDisabled(), true); await fresh.screenshot({ path: join(evidence, "sender-missing-labels.png"), fullPage: true });
  await fresh.locator("#senderEdit").click(); for (const key of ["senderName", "address", "city"]) await fresh.locator(`#senderForm [name="${key}"]`).fill(TEST_SENDER[key]); await fresh.locator("#senderForm button[type=submit]").click(); await fresh.locator("#senderForm .form-status", { hasText: "telephone number" }).waitFor();
  await fresh.locator('#senderForm [name="telephone"]').fill(TEST_SENDER.telephone); assert.match(await fresh.locator("#fromLine").innerText(), /On the label: Demo Sender \| Demo Street, Lahore, 0300-0000009$/u); await fresh.locator('#senderForm [name="address"]').fill("Shop 12, First Floor, Example Shopping Centre"); assert.match(await fresh.locator("#fromLine").innerText(), /long for the From line: it prints in full/u); await fresh.locator('#senderForm [name="address"]').fill(TEST_SENDER.address);
  await fresh.locator("#senderForm button[type=submit]").click(); await fresh.locator("#labelsCount", { hasText: "6 labels · 1 sheet" }).waitFor(); (await printed(fresh)).forEach((label, i) => compare("Print", label, records[i]));
  await importFile(fresh, "second.csv", records.slice(6, 9)); await openLabels(fresh, "3 labels"); (await readLabels(fresh, "#sheet")).forEach((label, i) => compare("A4 sheet", label, records[6 + i])); await fresh.locator("#batchPick").selectOption({ label: await fresh.locator("#batchPick option", { hasText: "no-sender.csv" }).innerText() }); await fresh.locator("#labelsCount", { hasText: "6 labels" }).waitFor(); (await readLabels(fresh, "#sheet")).forEach((label, i) => compare("A4 sheet", label, records[i]));
  ok("LF04 without a sender the page says so and nothing prints; it is added in Labels, needs a telephone, and stays after another import and a batch switch");
  assert.deepEqual([...page.errors, ...fresh.errors], []);
  const places = ["Dashboard", "A4 sheet", "Custom sheet", "Print", "PDF"];
  writeFileSync(join(evidence, "field-matrix.md"), `| Field | ${places.join(" | ")} |\n|---|${places.map(() => "---").join("|")}|\n${FIELDS.map((f) => `| ${f} | ${places.map((p) => { const c = matrix.get(f)[p]; return `${c.filled} shown, ${c.empty} absent${c.picture ? `, ${c.picture} Urdu drawn as picture` : ""}`; }).join(" | ")} |`).join("\n")}\n`);
  console.log(`label fields: ${n} passed, ${compared} field values compared`);
} finally { await browser?.close(); server.kill(); }
