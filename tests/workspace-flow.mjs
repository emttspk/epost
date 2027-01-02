// EPOST-006C single upload across all four modules in a real browser (desktop + mobile) against a LOCAL Worker or private staging.
// Upload once -> automatic matching, validation and preview -> Labels -> Money Orders -> Tracking -> Complaints, returning to a batch,
// no duplicate shipments, one customer never sees another customer's batch, credentials never reach an address. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { PW, createAccount, signIn } from "./lib/account.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";

const PORT = 8799, REMOTE = process.env.TARGET_URL?.replace(/\/$/u, "");
const headers = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {}, log: () => "" } : await startWorker({ port: PORT, name: "flow", vars: { MAIL_MODE: "outbox", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
if (REMOTE) assert.equal((await new Client(w.base, headers).req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
const evidence = evidenceFor(REMOTE ? "workspace-flow-staging" : "workspace-flow"), axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const RUN = Math.random().toString(36).slice(2, 7), SAMPLE = "public/samples/epost-sample.xlsx";
const day = (o) => new Date(Date.now() + 5 * 3600000 - o * 86400000).toISOString().slice(0, 10);
const csv = (rows) => Buffer.from(rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const audit = async (page, label) => {
  await page.evaluate(axe);
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).slice(0, 3).join(" | ")}`)), [], `axe ${label}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, `overflow on ${label}`);
};
const status = (page, text) => page.locator("#importStatus", { hasText: text }).waitFor({ timeout: 30000 });
const upload = async (page, name, rows) => { await page.locator("#batchFile").setInputFiles({ name, mimeType: "text/csv", buffer: csv(rows) }); await confirmImport(page); };
const shipments = (page) => page.evaluate(async () => (await (await fetch("/api/shipments")).json()).total);
const HEAD = ["Order ID", "Name", "Cell #", "Address", "City", "Province", "Tracking Number", "COD", "Product"];

async function run(label, viewport) {
  const email = `flow-${label}-${RUN}@example.com`; await createAccount(w.base, email, { headers, name: "Flow Traders" });
  const context = () => browser.newContext({ viewport, baseURL: w.base, acceptDownloads: true, extraHTTPHeaders: headers });
  const ctx = await context(); await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed ?? 0) + 1; }; }); // counted, never sent to a printer
  const page = await ctx.newPage(), errors = [], requests = [], bodies = [];
  page.on("pageerror", (e) => errors.push(`${e} @ ${page.url()}`)); page.on("console", (m) => { if (m.type() === "error" && !/cloudflareinsights|status of 409/u.test(m.text())) errors.push(`${m.text()} @ ${page.url()}`); });
  ctx.on("request", (r) => { requests.push(r.url()); if (r.method() !== "GET") bodies.push(r.postData() ?? ""); });
  await signIn(page, email);

  // F01 one upload on the dashboard
  await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" });
  assert.deepEqual(await page.locator(".ws-services a").evaluateAll((a) => a.map((x) => x.dataset.service)), ["labels", "money-orders", "tracking", "complaints"]);
  for (const kind of ["xlsx"]) { const [d] = await Promise.all([page.waitForEvent("download"), page.locator(`a[href="/samples/epost-sample.${kind}"]`).click()]); assert.equal(d.suggestedFilename(), `epost-sample.${kind}`); }
  await page.locator("#batchFile").setInputFiles(SAMPLE); await confirmImport(page); await status(page, "6 records imported");
  assert.equal(await page.locator("#batchName").innerText(), "epost-sample.xlsx"); assert.equal(await page.locator("#batchCount").innerText(), "6 records"); assert.equal(await page.locator("#countValid").innerText(), "6 valid"); assert.equal(await page.locator("#countInvalid").isVisible(), false);
  await page.locator('#labelPreview canvas[data-verified="true"]').waitFor(); assert.match(await page.locator("#labelPreview").innerText(), /Sample Receiver One/u);
  assert.match(await page.locator("#batchRecords").innerText(), /VPL00000001[\s\S]*VPP00000002[\s\S]*RGL00000003[\s\S]*UMS00000004[\s\S]*COD00000005[\s\S]*PAR00000006/u);
  assert.equal(await page.locator("#matchPanel .ws-fields:visible").count(), 0, "columns matched without questions");
  await audit(page, `${label} dashboard`); await page.screenshot({ path: `${evidence}/${label}-1-dashboard.png`, fullPage: true });
  assert.ok(bodies.every((b) => !/Sample Receiver|Example Street|0300000000/u.test(b)), "the file and its records stay in the browser"); assert.equal(await shipments(page), 0);
  ok(`${label}-F01 one upload: columns matched, 6 records (every postal service) validated, label preview with a decoded barcode, nothing sent and no shipment created`);

  // F02 Labels uses the batch directly
  await page.locator('.ws-services a[data-service="labels"]').click(); await page.waitForURL("**/workspace/labels/"); await page.locator("#labelsWork").waitFor();
  assert.equal(await page.locator("input[type=file]").count(), 0, "Labels never asks for a file"); await page.locator("#labelsCount", { hasText: "Choose or add a sender to print 6 labels" }).waitFor();
  assert.equal(await page.locator("#sheet .label").count(), 6, "the sheet already shows the records"); assert.equal(await page.locator("#labelsPdf").isDisabled(), true);
  await page.locator("#senderEdit").click(); for (const [k, v] of Object.entries({ title: "Main", senderName: "Flow Sender", address: "5 Example Road", city: "Lahore", telephone: "0300-0000009" })) await page.locator(`#senderForm [name="${k}"]`).fill(v);
  await page.locator("#senderForm button[type=submit]").click();
  await page.locator("#labelsCount", { hasText: "6 labels · 1 sheet" }).waitFor(); await page.waitForFunction(() => document.querySelectorAll('#sheet canvas[data-verified="true"]').length === 6);
  assert.match(await page.locator("#sheet .label").first().innerText(), /Flow Sender/u);
  const pdf = async () => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator("#labelsPdf").click()]); return PDFDocument.load(readFileSync(await d.path())); };
  assert.equal((await pdf()).getPageCount(), 1);
  await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#startPosition").selectOption("17"); await page.locator("#labelsCount", { hasText: "2 sheets" }).waitFor(); assert.equal((await pdf()).getPageCount(), 2);
  await page.locator('[data-pick="0"]').uncheck(); await page.locator("#labelsCount", { hasText: "5 labels" }).waitFor(); assert.equal(await page.locator("#printScope").inputValue(), "selected");
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#printLabels").click()]); await popup.waitForSelector(".label"); assert.equal(await popup.locator(".label").count(), 5);
  await popup.waitForFunction(() => window.__printed === 1, null, { timeout: 15000 }); assert.ok(await popup.evaluate(() => [...document.querySelectorAll(".label .tracking-value")].every((e) => e.style.fontSize)), "the text is fitted before the print dialog opens"); await popup.close();
  await page.locator("#printedAsk").waitFor(); await page.locator("#printedNo").click(); await page.locator('[data-pick="0"]').check(); await page.locator("#labelsCount", { hasText: "6 labels" }).waitFor(); // the selection is shared by all modules
  for (const id of ["A4"]) { const [d] = await Promise.all([page.waitForEvent("download"), page.locator(`[data-calibration="${id}"]`).click()]); assert.equal(readFileSync(await d.path()).subarray(0, 5).toString(), "%PDF-"); }
  await audit(page, `${label} labels`); await page.screenshot({ path: `${evidence}/${label}-2-labels.png`, fullPage: true });
  assert.equal(await shipments(page), 0, "printing a label does not record a dispatch");
  ok(`${label}-F02 Labels: same batch, sender profile, live sheet, PDF, start position, print of selected records; no dispatch is implied`);

  // F03 Money Orders, straight after the sender was saved
  await page.goto("/workspace/money-orders/"); await page.locator("#moWork").waitFor(); await page.waitForFunction(() => document.querySelector("#moEligible").textContent === "3");
  assert.equal(await page.locator("#moAmount").innerText(), "Rs. 6,600"); assert.equal(await page.locator("#moCount").innerText(), "3"); assert.equal(await page.locator("#moFix").innerText(), "0"); assert.equal(await page.locator("input[type=file]").count(), 0);
  assert.match(await page.locator("#moRecords").innerText(), /VPL00000001/u); assert.doesNotMatch(await page.locator("#moRecords").innerText(), /RGL00000003|UMS00000004/u);
  // EPOST-MO-004: released. Whole form when this machine has the artwork (else values only), first-sheet warning, direct PDF, independent transfer.
  const ART = existsSync("../Money_Order_Forms_Source/pdf/vp.pdf"), sides = ART ? 2 : 1;
  assert.equal(await page.locator("#moGated").count(), 0); assert.doesNotMatch(await page.locator("body").innerText(), /MO[\s-]?51/iu);
  assert.match(await page.locator("#moCalibration").innerText(), /first sheet[\s\S]*not yet verified/u); assert.match(await page.locator("#moMode").innerText(),  ART ? /complete form/u : /official money order forms/u);
  await page.locator("#moForms tbody button", { hasText: "Preview" }).first().click(); await page.frameLocator(".ws-mo-face iframe >> nth=0").locator(".mo-line").first().waitFor({ state: "attached" });
  assert.equal(await page.frameLocator(".ws-mo-face iframe >> nth=0").locator("section.page").count(), ART ? 1 : 0, "form drawn only with the artwork");
  const moFile = async (button) => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator(button).click()]); const bytes = readFileSync(await d.path()); return { bytes, doc: await PDFDocument.load(bytes) }; };
  // The Seller CNIC is required (owner, 2027-01-02): asked for in a popup, then saved in the account.
  await page.locator("#moPdf").click(); await page.locator("#moCnicDialog").waitFor();
  await page.locator("#moCnicInput").fill("3520212345671");
  const saving = page.waitForResponse((r) => r.url().endsWith("/api/data/moCnic") && r.request().method() === "PUT");
  const [first] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator("#moCnicDialog button[type=submit]").click()]);
  assert.equal((await saving).status(), 200, "the server stores the CNIC"); await first.path();
  assert.equal(await page.locator("#moSellerCnic").inputValue(), "35202-1234567-1");
  const all = await moFile("#moPdf"); assert.equal(all.doc.getPageCount(), 2 * sides, "3 forms, 2 per A4"); assert.ok(Math.abs(all.doc.getPage(0).getWidth() - 297 * 72 / 25.4) < 0.01 && Math.abs(all.doc.getPage(0).getHeight() - 210 * 72 / 25.4) < 0.01); assert.ok(all.bytes.length < (ART ? 1_000_000 : 200_000), `${all.bytes.length} bytes`);
  await page.locator("#moLayout").selectOption("1"); assert.equal((await moFile("#moPdf")).doc.getPageCount(), 3 * sides);
  // EPOST-MO-005: whole forms ask for long-edge duplex at actual size; front-only output has one page per sheet, odd counts included.
  if (ART) {
    const prefs = all.doc.catalog.getViewerPreferences(); assert.equal(String(prefs.getDuplex()), "DuplexFlipLongEdge"); assert.equal(String(prefs.getPrintScaling()), "None");
    await page.locator("#moStock").check(); assert.equal((await moFile("#moPdf")).doc.getPageCount(), 3, "one form per page, fronts only");
    await page.locator("#moLayout").selectOption("2"); const fronts = await moFile("#moPdf"); assert.equal(fronts.doc.getPageCount(), 2, "3 forms, 2 per A4, fronts only"); assert.ok(fronts.bytes.length < 200_000);
    await page.locator("#moStock").uncheck(); await page.locator("#moLayout").selectOption("1");
  }
  assert.equal((await moFile("#moOnePdf")).doc.getPageCount(), sides);
  for (const [name, value] of [["remitter.name", "Demo Sender Person"], ["remitter.address", "Street 1, Lahore"], ["remitter.phone", "03000000001"], ["payee.name", "Demo Receiver Person"], ["payee.address", "Street 2, Multan"], ["payee.phone", "03000000002"], ["amount", "5000"]]) await page.locator(`#mobForm [name="${name}"]`).fill(value);
  assert.doesNotMatch(await page.locator("#mobForm").innerText(), /buyer|seller/iu);
  await page.locator("#mobForm button[type=submit]").click();
  await page.locator("#mobPdf").click(); await page.locator("#moCnicDialog").waitFor(); await page.locator("#moCnicInput").fill("3520212345672");
  const [asked] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator("#moCnicDialog button[type=submit]").click()]);
  assert.equal((await PDFDocument.load(readFileSync(await asked.path()))).getPageCount(), 2, "M.O.B prints after the CNIC");
  const mob = await moFile("#mobPdf"); assert.equal(mob.doc.getPageCount(), 2, "M.O.B front and back");
  await page.locator('#mobForm [name="amount"]').fill("25000"); await page.locator("#mobForm button[type=submit]").click();
  assert.match(await page.locator("#moPopup").innerText(), /20,000/u, "an error opens a popup"); await page.locator("#moPopup button").click(); await page.locator("#moPopup").waitFor({ state: "detached" });
  await audit(page, `${label} money orders`); await page.screenshot({ path: `${evidence}/${label}-3-money-orders.png`, fullPage: true });
  ok(`${label}-F03 Money Orders: same batch and sender, VPL, VPP and COD records, net remittance Rs. 6,600, 3 forms, preview, print and PDF`);

  // F04 Tracking: only a confirmed dispatch creates shipments
  await page.goto("/workspace/tracking/"); await page.locator("#dispatchCount", { hasText: "0 dispatched · 6 not dispatched yet" }).waitFor(); assert.equal(await page.locator("#dispatchGo").isDisabled(), true); assert.equal(await shipments(page), 0);
  await page.locator("#dispatchDate").fill(day(25)); await page.locator("#dispatchSure").check(); await page.locator("#dispatchGo").click();
  await page.locator("#dispatchStatus", { hasText: "6 recorded as dispatched" }).waitFor(); await page.locator("#trackRows tr").nth(5).waitFor(); assert.equal(await shipments(page), 6); assert.equal(await page.locator("#dispatchForm").isVisible(), false);
  // EPOST-006F: the shipment holds the full amount to collect; no commission is added or deducted, for COD least of all
  const kept = await page.evaluate(async () => (await (await fetch("/api/shipments")).json()).rows); assert.deepEqual(kept.map((r) => [r.article, r.service, r.amount]).sort(), [["COD00000005", "COD", 2100], ["PAR00000006", "PARCEL", null], ["RGL00000003", "RGL", null], ["UMS00000004", "UMS", null], ["VPL00000001", "VPL", 1250], ["VPP00000002", "VPP", 3400]]);
  await page.goto("/workspace/payments/"); await page.locator("#kOut strong", { hasText: "6,600" }).waitFor(); await page.goto("/workspace/"); await page.locator("#mPend", { hasText: "6,600" }).waitFor(); await page.goto("/workspace/tracking/"); await page.locator("#trackRows tr").nth(5).waitFor();
  assert.match(await page.locator("#trackRows").innerText(), /VPL00000001[\s\S]*25 days/u); assert.match(await page.locator('#trackRows a[aria-label*="VPL00000001"]').getAttribute("href"), /^https:\/\/ep\.gov\.pk\/.*VPL00000001$/u);
  await page.locator("#trackRows tr", { hasText: "RGL00000003" }).locator("select").selectOption("delivered"); await page.locator("#actionMsg", { hasText: "Delivered" }).waitFor();
  await page.locator("#trackRows tr", { hasText: "UMS00000004" }).locator("select").selectOption("cancelled"); await page.locator("#actionMsg", { hasText: "Cancelled" }).waitFor();
  await audit(page, `${label} tracking`); await page.screenshot({ path: `${evidence}/${label}-4-tracking.png`, fullPage: true });
  ok(`${label}-F04 Tracking: records become shipments only after the hand-over is confirmed; age, status and official link per article`);

  // F05 Complaints: pending only
  await page.goto("/workspace/complaints/"); await page.locator("#eligibleRows tr").nth(1).waitFor(); assert.equal(await page.locator("#eligibleRows tr").count(), 4);
  assert.doesNotMatch(await page.locator("#eligibleRows").innerText(), /RGL00000003|UMS00000004/u); assert.match(await page.locator("#eligibleLeft").innerText(), /1 .*delivered/iu);
  await page.locator('#eligibleRows [aria-label="Select VPL00000001"]').check(); await page.locator("#newComplaintGo").click(); await page.locator("#newComplaintMsg", { hasText: "Draft prepared" }).waitFor();
  await page.locator("#cmpList .card").waitFor(); await page.waitForFunction(() => document.querySelectorAll("#eligibleRows tr").length === 3); assert.match(await page.locator("#eligibleRows").innerText(), /VPP00000002/u);
  assert.equal(await page.evaluate(async () => { const all = (await (await fetch("/api/shipments?q=VPL00000001")).json()).rows; return (await fetch("/api/complaints", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "delay", shipmentIds: [all[0].id] }) })).status; }), 409);
  await audit(page, `${label} complaints`); await page.screenshot({ path: `${evidence}/${label}-5-complaints.png`, fullPage: true });
  ok(`${label}-F05 Complaints: only undelivered dispatches offered; draft prepared for review; the same dispatch cannot get a second active complaint`);

  // F06 coming back: same batch, same file, no copies
  await page.goto("/workspace/"); await status(page, "is the current batch"); assert.equal(await page.locator("#batchPick option").count(), 2);
  await page.locator("#batchFile").setInputFiles(SAMPLE); await confirmImport(page); await status(page, "imported before"); assert.equal(await page.locator("#batchPick option").count(), 2);
  await page.goto("/workspace/tracking/"); await page.locator("#dispatchCount", { hasText: "6 dispatched · 0 not dispatched yet" }).waitFor(); assert.equal(await shipments(page), 6);
  ok(`${label}-F06 the same file opens its existing batch; confirmed articles are not offered again; still 6 shipments`);

  // F07 unknown columns are matched once and remembered; F08 correction
  await page.goto("/workspace/"); await status(page, "is the current batch");
  const odd = ["Ref", "Buyer Title", "Mob", "Full Location", "Town", "Region", "Barcode Value", "To Collect", "Goods"], rows = [["01", "Receiver A", "03001234567", "1 Example Road", "Lahore", "Punjab", "RGL00012345", "", "Item"], ["02", "Receiver B", "", "2 Example Road", "Multan", "Punjab", "VPP00000777", "900", "Item"]];
  await page.locator("#batchFile").setInputFiles({ name: "odd.csv", mimeType: "text/csv", buffer: csv([odd, ...rows]) }); await status(page, "Check the columns below");
  assert.equal(await page.locator("#matchForm button[type=submit]").isDisabled(), true, "no article column, nothing to confirm"); assert.doesNotMatch(await page.locator("#matchForm").textContent(), /RGL00012345|Receiver A|0300123/u);
  const to = { orderId: "Ref", name: "Buyer Title", phone: "Mob", address: "Full Location", city: "Town", province: "Region", tracking: "Barcode Value", cod: "To Collect", product: "Goods" };
  for (const [key, header] of Object.entries(to)) await page.locator(`[data-match="${key}"]`).selectOption(header);
  await page.locator("#matchForm button[type=submit]").click(); await status(page, "2 records imported from odd.csv"); assert.match(await page.locator("#batchRecords").innerText(), /RGL00012345|VPP00000777/u);
  await page.locator("#batchFile").setInputFiles({ name: "odd-2.csv", mimeType: "text/csv", buffer: csv([odd, ["03", "Receiver C", "03001234569", "3 Example Road", "Lahore", "Punjab", "RGL00000888", "", "Item"]]) }); await status(page, "Check the columns below");
  for (const [key, header] of Object.entries(to)) assert.equal(await page.locator(`[data-match="${key}"]`).inputValue(), header, `saved ${key}`);
  await confirmImport(page); await status(page, "1 record");
  ok(`${label}-F07 unknown column names are matched once and remembered for the next file`);
  await page.locator("#batchPick").selectOption({ index: 2 }); await status(page, "odd.csv is the current batch"); await page.locator("#countInvalid", { hasText: "1 need correction" }).waitFor();
  await page.locator('[data-edit-record="1"]').click(); await page.locator('#recordForm [name="phone"]').fill("03007654321"); await page.locator("#recordForm button[type=submit]").click(); await page.locator("#countValid", { hasText: "2 valid" }).waitFor();
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "2 labels" }).waitFor(); assert.match(await page.locator("#labelRecords").innerText(), /RGL00012345/u);
  ok(`${label}-F08 a corrected record is corrected everywhere; leading zeros stay`);

  // F09 account copy with consent, second device, sign-out, other customer on the same browser
  await page.goto("/workspace/"); await status(page, "is the current batch"); await page.locator("#saveBatch").check(); await page.locator("#saveNote", { hasText: "Saved in your account" }).waitFor();
  const other = await context(), far = await other.newPage(); await signIn(far, email); await far.locator("#batchPick option").nth(1).waitFor({ state: "attached" }); assert.equal(await far.locator("#batchPick option").count(), 2, "only the saved batch follows the account");
  await far.goto("/workspace/labels/"); await far.locator("#labelsCount", { hasText: "2 labels" }).waitFor(); assert.match(await far.locator("#labelRecords").innerText(), /RGL00012345[\s\S]*VPP00000777/u); assert.match(await far.locator("#labelRecords").innerText(), /Valid/u); await other.close();
  await page.locator(".ws-account > button").click(); await page.locator("#wsSignout").click(); await page.waitForURL((u) => u.pathname === "/");
  assert.ok(!(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).includes("epost-workspace"), "sign-out deletes the batches in this browser"); assert.equal(await page.evaluate(() => localStorage.getItem("epost-current-batch")), null);
  ok(`${label}-F09 a saved batch opens on another device exactly as corrected; unsaved ones stay on their device; sign-out clears the browser`);
  const second = `flow-${label}-b-${RUN}@example.com`; await createAccount(w.base, second, { headers });
  await signIn(page, email); await page.locator("#batchFile").setInputFiles(SAMPLE); await confirmImport(page); await status(page, "6 records imported"); await ctx.clearCookies(); // session ends without sign-out
  await signIn(page, second); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); await page.waitForTimeout(600); assert.equal(await page.locator("#batchPanel").isVisible(), false); assert.equal(await page.locator("#batchPick option").count() <= 1, true);
  const stored = () => page.evaluate(() => new Promise((resolve) => { const o = indexedDB.open("epost-workspace"); o.onsuccess = () => { const r = o.result.transaction("rows").objectStore("rows").count(); r.onsuccess = () => { o.result.close(); resolve(r.result); }; }; }));
  for (let i = 0; i < 50 && (await stored()) > 0; i++) await page.waitForTimeout(200);
  assert.equal(await stored(), 0, "the previous customer's records are deleted from the browser");
  for (const m of ["labels", "money-orders", "tracking"]) { await page.goto(`/workspace/${m}/`); await page.locator("#noBatch").waitFor(); }
  ok(`${label}-F10 another customer on the same browser gets no batch of the previous one, in any module`);

  // F11 an outage never deletes a batch
  await page.goto("/workspace/"); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); await page.locator("#batchFile").setInputFiles(SAMPLE); await confirmImport(page); await status(page, "6 records imported");
  await page.route("**/api/me", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" })); await page.goto("/workspace/labels/"); await page.locator("#batchBar", { hasText: "Your batches are safe" }).waitFor(); await page.unroute("**/api/me");
  await page.reload(); await page.locator("#labelsWork").waitFor(); assert.equal(await page.locator("#sheet .label").count(), 6);
  const unexpected = errors.filter((e) => !/status of (401|503)/u.test(e)); assert.deepEqual(unexpected, [], unexpected.join(" | "));
  ok(`${label}-F11 a short service outage shows a message and keeps the batch`);

  // F12 light modules: no old application, no form file, file reader only on the dashboard
  const outside = requests.filter((u) => new URL(u).origin !== new URL(w.base).origin && !/^(blob|data|edge|chrome):/u.test(u) && !/cloudflareinsights/u.test(u)); assert.deepEqual(outside, []);
  assert.deepEqual([...new Set(requests.map((u) => new URL(u).pathname))].filter((p) => !p.startsWith("/api/") && !p.startsWith("/workspace/") && !p.startsWith("/assets/icons/") && !/\/assets\/(workspace-money-orders|mo-output)-/u.test(p) && /\/(boot|main|imposition)-|money-order|template|\/app\//iu.test(p)), [], "no legacy application or form file");
  assert.ok(!requests.some((u) => /password=|Correct-horse/u.test(u)));
  ok(`${label}-F12 no module loads the old application or a form file, no request leaves the site, no address carries a password`);
  await ctx.close();
}
/** Sign-in with JavaScript off, blocked or late: the password never reaches an address, the history, a referrer or a log line. */
async function credentials() {
  const base = w.base, secret = "Example-secret-77";
  for (const [mode, options] of [["off", { javaScriptEnabled: false }], ["blocked", {}]]) {
    const ctx = await browser.newContext({ baseURL: base, extraHTTPHeaders: headers, ...options }), seen = []; let page = await ctx.newPage();
    ctx.on("request", (r) => seen.push(r.url(), r.headers().referer ?? ""));
    if (mode === "blocked") await ctx.route("**/*.js", (r) => r.abort());
    for (const path of ["/login/", "/register/"]) {
      await page.close(); page = await ctx.newPage(); await page.goto(path); await page.locator('[name="email"]').fill("a@example.com"); await page.locator('[name="password"]').fill(secret); await page.locator('[name="password"]').press("Enter"); await page.waitForTimeout(400);
      assert.equal(await page.locator("button[type=submit]").first().isDisabled(), true, `${mode} ${path}: not usable before the script is ready`);
      if (mode === "blocked") await page.evaluate(() => document.querySelector("form[data-auth]").submit()).catch(() => {}); // the worst case: a forced native submission
      await page.waitForTimeout(400); assert.ok(!page.url().includes(secret), `${mode} ${path}`);
    }
    await page.close(); page = await ctx.newPage(); await page.goto(`/login/?email=a%40example.com&password=${secret}`); assert.equal(new URL(page.url()).search, ""); // an old leaked bookmark
    if (mode === "blocked") assert.ok(!(await page.evaluate(() => performance.getEntriesByType("navigation").map((e) => e.name).join())).includes(secret));
    const deliberate = `${base}/login/?email=a%40example.com&password=${secret}`; assert.deepEqual(seen.filter((u) => u.includes(secret) && u !== deliberate), []); await ctx.close();
  }
  if (!REMOTE) assert.ok(!w.log().includes(secret) || !/Example-secret-77(?![^\n]*GET \/login\/\?email)/u.test(w.log()));
  ok("F13 credentials: with JavaScript off or blocked nothing is submitted into an address; an old leaked address is cleaned at once; no referrer carries it");
}
try {
  const results = await Promise.allSettled([run("desktop", { width: 1280, height: 900 }), run("mobile", { width: 390, height: 844 }), credentials()]);
  for (const r of results) if (r.status === "rejected") { console.error("FAIL", r.reason); process.exitCode = 1; }
  console.log(`WORKSPACE FLOW: ${n} checks passed${REMOTE ? " (staging)" : ""}`);
} finally { await browser.close(); w.stop(); }
