import { chromeExecutable } from "./lib/chrome.mjs";
// L04-L25 in the real browser: inspects rendered labels and the text of the generated PDFs. Fictional records only.
import { PDF_DIR, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const evidence = evidenceFor("dynamic-labels");
const url = "http://127.0.0.1:4191";
const server = spawn(process.execPath, [join(project, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "4191", "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
const passed = [];
const pass = (id) => passed.push(id);
const csv = (rows) => Buffer.from(rows.map((row) => row.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const LEGACY = /Garden|Free Seeds|SeedExpress|Hoja|Sahiwal|FS-\d/i;
const profile = (id, name) => ({ id, title: name, custom: [], businessName: `${name} Traders`, senderName: `${name} Sender`, address: `${name} Road`, city: "Lahore", district: "", province: "", postalCode: "", telephone: "", email: "" });
const HEAD = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Near by"];
const rec = (i, over = {}) => Object.values({ order: `00${i}`, name: `Receiver ${i}`, phone: `0300000000${i}`, address: `${i} Example Road`, tracking: `RGL00000${i}`, cod: "", product: `Item ${i}`, city: "Multan", province: "Punjab", near: "Park", ...over });

let browser;
try {
  for (let i = 0; i < 80; i += 1) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ headless: true, executablePath: chromeExecutable() });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${url}/app/`, { waitUntil: "networkidle" });

  const upload = async (rows, name = "fictional.csv") => {
    await page.locator('[data-view="upload"]').first().click();
    await page.locator("#workbook").setInputFiles({ name, mimeType: "text/csv", buffer: csv(rows) });
    await page.locator("#applyMapping").waitFor();
  };
  const preview = async () => {
    await page.locator("#applyMapping").click();
    await page.locator('[data-view="preview"]').first().click();
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet canvas[data-barcode]")].every((c) => !c.dataset.source || c.dataset.verified === "true"));
  };
  const labelText = async (index, selector) => (await page.locator(`.sheet .label[data-label-index="${index}"] ${selector}`).innerText()).replace(/\s+/g, " ").trim();
  const pdfText = async (file) => {
    await page.locator('[data-view="print"]').first().click();
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.locator("#savePdf").click()]);
    const path = join(PDF_DIR, file);
    await download.saveAs(path);
    assert.match(download.suggestedFilename(), /^epost-labels-/);
    const pdf = await getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true }).promise;
    const text = [];
    for (let n = 1; n <= pdf.numPages; n += 1) text.push((await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(" "));
    return { text: text.join(" "), pages: pdf.numPages };
  };
  const saveProfiles = (profiles, activeId) => page.evaluate((state) => localStorage.setItem("epost-sender-profiles-v1", JSON.stringify(state)), { activeId, profiles });

  // L25 branding; L06 no sender anywhere blocks output.
  assert.doesNotMatch(await page.locator("body").innerText(), LEGACY);
  assert.equal(await page.title(), "Labels | ePost.pk workspace"); // EPOST-006A: the engine page is the workspace Labels module
  assert.equal(await page.locator('img.brand-logo[alt="ePost.pk"]').evaluate((img) => img.complete && img.naturalWidth > 0), true);
  await upload([HEAD, rec(1)]);
  await preview();
  assert.equal(await labelText(0, ".footer-sender"), "");
  await page.locator('[data-view="print"]').first().click();
  assert.equal(await page.locator("#savePdf").isDisabled(), true);
  assert.match(await page.locator("body").innerText(), /Sender name is required/);
  pass("L06"); pass("L12"); pass("L13"); pass("L14"); pass("L25");

  // L04 profile sender, entered through the real form.
  await page.locator('[data-view="profiles"]').first().click();
  for (const [field, value] of Object.entries({ title: "Alpha", senderName: "Alpha Sender", address: "Alpha Road", city: "Lahore" })) await page.locator(`#profileForm [name="${field}"]`).fill(value);
  await page.locator("#profileForm button.primary").click();
  await page.locator("#profileBack").click();
  await preview();
  assert.equal(await labelText(0, ".footer-sender"), "Alpha Sender");
  assert.equal(await labelText(0, ".footer-address"), "Alpha Road, Lahore");
  let pdf = await pdfText("l04.pdf");
  assert.match(pdf.text, /Alpha Sender/);
  assert.doesNotMatch(pdf.text, LEGACY);
  pass("L04");

  // L05, L18, L19, L21, L23: uploaded senders, mixed records, A4 18-up across two pages.
  const many = Array.from({ length: 19 }, (_, i) => [...rec(1, { order: `A-${String(i + 1).padStart(3, "0")}`, name: `Receiver ${i + 1}`, phone: `0300100${String(i).padStart(4, "0")}`, tracking: `${i % 2 ? "VPL" : "RGL"}${String(i + 1).padStart(6, "0")}`, cod: i % 2 ? "500" : "" }), `Upload Sender ${i % 3}`, `Depot ${i % 3}, Quetta`]);
  await upload([[...HEAD, "Sender Name", "Sender Address"], ...many]);
  await preview();
  assert.equal(await labelText(0, ".footer-sender"), "Upload Sender 0");
  assert.equal(await labelText(1, ".footer-sender"), "Upload Sender 1");
  assert.equal(await labelText(1, ".printed-reference"), "A-002");
  assert.equal(await page.locator(".sheet > *").count(), 18);
  assert.equal(await page.locator('.sheet .label[data-label-index="0"] canvas').getAttribute("data-source"), "RGL000001");
  assert.equal(await page.locator('.sheet .label[data-label-index="1"] canvas').getAttribute("data-source"), "VPL000002");
  const sizeMm = () => page.locator(".sheet .label").first().evaluate((el) => [el.offsetWidth, el.offsetHeight].map((px) => Math.round(px * 25.4 / 96)));
  assert.deepEqual(await sizeMm(), [65, 44]);
  await page.locator(".sheet").screenshot({ path: join(evidence, "a4-18up.png") });
  pdf = await pdfText("l05-a4.pdf");
  assert.equal(pdf.pages, 2);
  for (const expected of ["Upload Sender 0", "Upload Sender 2", "Receiver 19", "Depot 1, Quetta", "A-019"]) assert.ok(pdf.text.includes(expected), expected);
  assert.doesNotMatch(pdf.text, /Alpha|Demo/, "the saved profile must not leak into uploaded-sender labels");
  assert.doesNotMatch(pdf.text, LEGACY);
  pass("L05"); pass("L10"); pass("L18"); pass("L19"); pass("L21"); pass("L23");

  // L20 custom sheet.
  await page.locator('[data-view="print"]').first().click();
  await page.locator("#paperPreset").selectOption("CUSTOM");
  await page.locator('[data-view="preview"]').first().click();
  assert.deepEqual(await sizeMm(), [63, 42]);
  assert.equal(await page.locator(".sheet > *").count(), 18);
  assert.equal((await pdfText("l20-custom.pdf")).pages, 2);
  await page.locator("#paperPreset").selectOption("A4");
  pass("L20");

  // L02/L03/L16: unfamiliar, reordered headers mapped by hand, Urdu values.
  await upload([["Sooba", "Pata", "Kis ko", "Rabta", "Article", "Shehar"], ["پنجاب", "گلی نمبر ۱", "محمد علی", "03009999999", "RGL777777", "لاہور"]]);
  for (const [key, column] of Object.entries({ name: "Kis ko", phone: "Rabta", address: "Pata", tracking: "Article", city: "Shehar", province: "Sooba" })) await page.locator(`[data-map="${key}"]`).selectOption(column);
  assert.match(await page.locator(".provenance").innerText(), /Upload column “Kis ko”/);
  assert.match(await page.locator(".provenance").innerText(), /Sender profile: Sender name/);
  await preview();
  assert.equal(await labelText(0, ".receiver-name"), "محمد علی");
  assert.equal(await labelText(0, ".footer-sender"), "Alpha Sender");
  // L08: unmapped optional fields print neither value nor caption.
  for (const selector of [".printed-reference", ".order-id .field-heading", ".product-value", ".product-label", ".landmark", ".nearby-label"]) assert.equal(await labelText(0, selector), "", selector);
  await page.locator(".sheet .label").first().screenshot({ path: join(evidence, "urdu-label.png") });
  pass("L02"); pass("L03"); pass("L08"); pass("L16");

  // L07 missing recipient and L11 missing article number.
  await upload([HEAD, rec(1, { name: "" }), rec(2, { tracking: "" }), rec(3)]);
  await preview();
  assert.equal(await page.locator('.sheet .label[data-label-index="1"] canvas').getAttribute("data-source"), "");
  assert.equal(await labelText(1, ".tracking-value"), "");
  pdf = await pdfText("l07.pdf");
  assert.ok(pdf.text.includes("Receiver 3"));
  assert.doesNotMatch(pdf.text, /Receiver 2|RGL000001|RGL000002/, "blocked records are excluded");
  pass("L07"); pass("L11");

  // L09 leading zeros in the rendered label.
  await upload([HEAD, rec(1, { order: "000042" })]);
  await preview();
  assert.equal(await labelText(0, ".printed-reference"), "000042");
  assert.equal(await labelText(0, ".contact-number"), "03000000001");
  pass("L09");

  // L15 two saved mappings with their own captions.
  await upload([HEAD, rec(1)]);
  await page.locator('[data-caption="product"]').fill("Contents:");
  await page.locator('[data-caption="product"]').press("Tab");
  await page.locator("#templateName").fill("Customer two");
  await preview();
  assert.equal(await labelText(0, ".product-label"), "Contents:");
  await upload([HEAD, rec(1)]);
  await page.locator("#templateSelect").selectOption("Customer two");
  assert.equal(await page.locator('[data-caption="product"]').inputValue(), "Contents:");
  pass("L15");

  // L17 duplicate headers.
  await upload([["Name", "Name", "Cell #"], ["First", "Second", "03000000001"]]);
  assert.equal(await page.locator('[data-map="name"]').inputValue(), "");
  assert.match(await page.locator(".mapping-warning").innerText(), /Repeated column names/);
  pass("L17");

  // L24 switching profiles discards built labels; nothing from the other profile remains.
  await saveProfiles([profile("a", "Alpha"), profile("b", "Bravo")], "a");
  await page.reload({ waitUntil: "networkidle" });
  await upload([HEAD, rec(1)]);
  await preview();
  assert.equal(await labelText(0, ".footer-sender"), "Alpha Sender");
  await page.locator('[data-view="profiles"]').first().click();
  await page.locator("#profilePick").selectOption("b");
  assert.equal(await page.locator('[data-view="preview"]').first().isDisabled(), true);
  await page.locator("#profileBack").click();
  await preview();
  assert.equal(await labelText(0, ".footer-sender"), "Bravo Sender");
  pdf = await pdfText("l24.pdf");
  assert.doesNotMatch(pdf.text, /Alpha/);
  pass("L24");

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ dynamicLabelsSmoke: "PASS", passed: passed.sort() }));
} finally {
  await browser?.close();
  server.kill();
}
