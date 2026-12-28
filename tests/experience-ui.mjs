// EPOST-006D customer experience in a real browser (desktop + mobile) against a LOCAL Worker or private staging: registration, one-click
// confirmation, record selection across pages, filters and modules, exact PDF and print contents, honest counts, remembered preferences,
// custom label size only by permission. Fictional data only; nothing is sent to a printer.
import { chromeExecutable } from "./lib/chrome.mjs";
import { PW, apiCustomer, createAccount, signIn } from "./lib/account.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import { pdfPages } from "./lib/pdf-content.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const PORT = 8804, REMOTE = process.env.TARGET_URL?.replace(/\/$/u, ""), RUN = Math.random().toString(36).slice(2, 7);
const headers = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {}, log: () => "" } : await startWorker({ port: PORT, name: "experience-ui", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const evidence = evidenceFor(REMOTE ? "experience-staging" : "experience"), axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const csv = (rows) => Buffer.from(rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const HEAD = ["Order ID", "Name", "Cell #", "Address", "City", "Province", "Tracking Number", "COD", "Product"], art = (i) => `RGL${String(i).padStart(8, "0")}`;
const row = (i, over = {}) => Object.values({ o: `00${i}`, n: `Receiver ${i}`, p: `0300${String(i).padStart(7, "0")}`, a: `House ${i} Example Street`, c: i % 2 ? "Lahore" : "Multan", v: "Punjab", t: art(i), m: "", g: `Seeds ${i}`, ...over });
const admin = REMOTE ? undefined : await apiCustomer(w.base, "admin@example.com", { headers });
const audit = async (page, label) => {
  await page.evaluate(axe);
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).slice(0, 3).join(" | ")}`)), [], `axe ${label}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, `overflow on ${label}`);
};

async function run(label, viewport) {
  const email = `exp-${label}-${RUN}@example.com`, context = () => browser.newContext({ viewport, baseURL: w.base, acceptDownloads: true, extraHTTPHeaders: headers });
  const ctx = await context(); await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed ?? 0) + 1; }; });
  const page = await ctx.newPage(), errors = [], calls = [];
  page.on("pageerror", (e) => errors.push(`${e} @ ${page.url()}`)); ctx.on("request", (r) => { if (r.method() === "POST") calls.push(new URL(r.url()).pathname); });
  const shot = (name) => page.screenshot({ path: `${evidence}/${label}-${name}.png`, fullPage: true }), visible = (sel) => page.locator(sel).isVisible(), text = (sel) => page.locator(sel).innerText();
  const outbox = async (to) => (await new Client(w.base, headers).req(`/api/_test/outbox?to=${encodeURIComponent(to)}`)).data.messages;
  const link = async (to) => /verify\/\?token=[\w-]+/.exec((await outbox(to)).find((m) => /token=/.test(m.body)).body)[0];

  // E01 registration
  await page.goto("/register/"); const f = (name) => page.locator(`#regForm [name="${name}"]`);
  await page.locator('#regForm button[type=submit]:not([disabled])').waitFor();
  assert.match(await text("#nameLabel"), /Full name/u); await f("type").selectOption("business"); assert.match(await text("#nameLabel"), /Business name/u);
  await f("password").fill("short"); assert.match(await text("#pwHint"), /5 more characters needed/u); await f("password").fill(PW); assert.match(await text("#pwHint"), /accepted/u); await f("password").fill(""); assert.equal(await page.locator("#pwHint").textContent(), "");
  await f("email").fill(email); await f("name").fill("Example Traders"); await f("password").fill(PW); await page.locator('#regForm input[type="password"]').nth(1).fill(PW); await page.locator('#regForm input[name="terms"]').check();
  await audit(page, `${label} register`);
  await page.locator("#regForm form").evaluate((form) => { form.requestSubmit(); form.requestSubmit(); form.requestSubmit(); });
  await page.locator("#regDone").waitFor(); assert.equal(calls.filter((p) => p === "/api/auth/register").length, 1);
  assert.equal(await visible("#regForm"), false); assert.match(await text("#regDone"), /Application submitted successfully\. Check your email to verify your ePost account\./u); assert.ok((await text("#regEmail")).includes(email));
  assert.deepEqual(await page.locator('#regForm input[type="password"]').evaluateAll((a) => a.map((x) => x.value)), ["", ""]); assert.equal(await page.locator("#pwHint").textContent(), ""); assert.match(await text("#regDone"), /Business name\s+Example Traders/u);
  await audit(page, `${label} submitted`); await shot("1-application-submitted"); ok(`${label}-E01 registration: name field follows the account type, three submits send one application, the form gives way to the submitted screen, passwords are cleared`);

  // E02 change e-mail and resend
  await page.locator("#regChange").click(); assert.equal(await visible("#regForm"), true); assert.equal(await visible("#regDone"), false); assert.equal(await f("password").inputValue(), "");
  await f("password").fill(PW); await page.locator('#regForm input[type="password"]').nth(1).fill(PW); if (!(await page.locator('#regForm input[name="terms"]').isChecked())) await page.locator('#regForm input[name="terms"]').check();
  await page.locator("#regForm button[type=submit]").click(); await page.locator("#regDone").waitFor();
  const before = (await outbox(email)).length; await page.locator("#regResend:not([disabled])").waitFor({ timeout: 90000 }); await page.locator("#regResend").click(); await page.locator("#regStatus.ok").waitFor(); assert.equal((await outbox(email)).length, before + 1);
  ok(`${label}-E02 change email returns to the form without the password; resend sends one new link`);

  // E03 one click from the e-mail to Sign in
  calls.length = 0; const target = await link(email); await page.goto(`/${target}`); await page.locator("#verifyTitle", { hasText: "Email confirmed" }).waitFor();
  assert.equal(calls.filter((p) => p === "/api/auth/verify").length, 1); assert.equal(new URL(page.url()).search, ""); assert.deepEqual(await page.locator("main button:visible, .page button:visible").allInnerTexts(), []); assert.equal(await page.locator(".page a:visible", { hasText: "Sign in" }).count(), 1);
  await audit(page, `${label} confirmed`); await shot("2-email-confirmed");
  await page.reload(); await page.locator("#verifyTitle", { hasText: "Email confirmed" }).waitFor(); await page.goto(`/${target}`); await page.locator("#verifyTitle", { hasText: "Email confirmed" }).waitFor(); assert.doesNotMatch(await text(".page"), /invalid|expired/iu);
  ok(`${label}-E03 one click confirms the address and offers only Sign in; reloading or opening the link again never shows a failure`);
  await page.goto("/verify/?token=notarealtokennotarealtokennotarealtoken123"); await page.locator("#verifyAgain").waitFor(); assert.match(await text("#verifyTitle"), /not confirmed/u); await page.locator('#verifyAgain [name="email"]').fill(email); await page.locator("#verifyAgain button").click(); await page.locator("#verifyAgain .form-status.ok").waitFor();
  ok(`${label}-E04 an unknown link explains itself and offers a new one on the same page`);

  // E05 selection on the dashboard
  await signIn(page, email); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" });
  const upload = async (name, rows, head = HEAD) => { await page.locator("#batchFile").setInputFiles({ name, mimeType: "text/csv", buffer: csv([head, ...rows]) }); await confirmImport(page); }, status = (t) => page.locator("#importStatus", { hasText: t }).waitFor({ timeout: 30000 });
  const table = page.locator("#batchRecords"), picked = (t) => table.locator(".ws-picked", { hasText: t }).waitFor(), btn = (id) => table.locator(`[data-select="${id}"]`), pageNo = (k) => table.locator(`[aria-label="Page ${k}"]`);
  const LONG = "Assorted vegetable seeds with a very long description that cannot be printed on one small label line at all, really";
  await upload("batch.csv", Array.from({ length: 34 }, (_, i) => row(i + 1, i === 6 ? { p: "" } : i === 11 ? { g: LONG } : {}))); await status("34 records"); await picked("34 of 34 selected");
  assert.equal(await table.locator("tbody tr").count(), 10); assert.deepEqual(await table.locator(".ws-size option").allInnerTexts(), ["10", "25", "50"]);
  await btn("clearSelection").click(); await picked("0 of 34 selected"); await btn("selectPage").click(); await picked("10 of 34 selected");
  await table.locator("button", { hasText: "Next" }).click(); assert.equal(await table.locator("tbody tr td:nth-child(2)").first().innerText(), "11"); await table.locator('[data-pick="12"]').check(); await picked("11 of 34 selected");
  await pageNo(4).click(); assert.equal(await table.locator("tbody tr").count(), 4); await table.locator('[data-pick="33"]').check(); await pageNo(1).click(); await table.locator('[data-pick="0"]').uncheck(); await picked("11 of 34 selected");
  await table.locator("input[type=search]").fill("Receiver 2"); await btn("selectFiltered").waitFor(); assert.match(await btn("selectFiltered").innerText(), /11 filtered/u); await table.locator("input[type=search]").fill("Receiver 20"); await page.waitForFunction(() => /1 filtered/u.test(document.querySelector('#batchRecords [data-select="selectFiltered"]').textContent) && !/11 filtered/u.test(document.querySelector('#batchRecords [data-select="selectFiltered"]').textContent));
  await btn("selectFiltered").click(); await picked("12 of 34 selected"); await table.locator("input[type=search]").fill(""); await page.waitForFunction(() => document.querySelectorAll("#batchRecords tbody tr").length === 10);
  await table.locator(".ws-size").selectOption("25"); assert.equal(await table.locator("tbody tr").count(), 25); await picked("12 of 34 selected"); await audit(page, `${label} dashboard`); await shot("3-dashboard-selection");
  ok(`${label}-E05 single, page and filtered selection across pages, filters and page sizes`);

  // E07 the same selection in Labels, exact PDF and print
  const chosen = [2, 3, 4, 5, 6, 8, 9, 10, 13, 20, 34].map(art); // record 7 (no phone) stays selected but cannot print
  await page.goto("/workspace/labels/"); await page.locator("#labelsWork").waitFor(); await page.locator("#senderEdit").click(); for (const [k, v] of Object.entries({ title: "Main", senderName: "Example Sender", address: "5 Example Road", city: "Lahore", telephone: "0300-0000009" })) await page.locator(`#senderForm [name="${k}"]`).fill(v); await page.locator("#senderForm button[type=submit]").click();
  await page.locator("#labelsCount", { hasText: "11 labels · 1 sheet" }).waitFor({ timeout: 30000 }); assert.equal(await page.locator("#printScope").inputValue(), "selected"); assert.equal(await page.locator("#startPosition").inputValue(), "1");
  assert.match(await text("#leftOut"), /1 of 12 selected records will not print/u);
  const pdf = async () => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator("#labelsPdf").click()]); await page.locator("#labelsStatus", { hasText: "PDF created" }).waitFor(); return (await pdfPages(readFileSync(await d.path()))).flatMap((p) => p.texts.map((t) => t.str)).join("\n"); };
  const articles = (s) => [...new Set(s.match(/RGL\d{8}/gu))].sort();
  assert.deepEqual(articles(await pdf()), chosen); const [popup] = await Promise.all([page.waitForEvent("popup"), page.locator("#printLabels").click()]); await popup.waitForSelector(".label"); assert.equal(await popup.locator(".label").count(), 11); assert.deepEqual(articles((await popup.locator(".label").allInnerTexts()).join("\n")), chosen); await popup.waitForFunction(() => window.__printed === 1, null, { timeout: 15000 }); await popup.close(); await page.locator("#printedAsk").waitFor(); await page.locator("#printedNo").click();
  await audit(page, `${label} labels`); await shot("4-labels-selected"); ok(`${label}-E07 PDF and print hold exactly the 11 selected printable records; the unprintable one is named, not silently dropped`);
  await page.locator('#labelRecords [data-pick="1"]').uncheck(); await page.locator("#labelsCount", { hasText: "10 labels" }).waitFor(); assert.deepEqual(articles(await pdf()), chosen.slice(1));
  await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#printScope").selectOption("all"); await page.locator("#labelsCount", { hasText: "32 labels · 2 sheets" }).waitFor(); assert.match(await text("#leftOut"), /2 of 34 records will not print[\s\S]*Product too long/u); assert.equal(articles(await pdf()).length, 32);
  // E06 honest counts
  await page.goto("/workspace/"); await page.locator("#labelIssues:visible").waitFor({ timeout: 30000 });
  const issues = await text("#labelIssues"); assert.match(issues, /1 complete record cannot be printed yet/u); assert.match(issues, /Product too long/u); assert.match(await text("#countInvalid"), /1 need/u); assert.match(await text("#countValid"), /33 valid/u);
  assert.match(await text('.ws-services a[data-service="labels"] small'), /32 of 34 can be printed/u); await page.locator("#countInvalid").click(); assert.equal(await table.locator("tbody tr").count(), 2); await shot("5-counts-and-reasons"); await page.goto("/workspace/labels/"); await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#printScope").selectOption("all"); await page.locator("#labelsCount", { hasText: "32 labels" }).waitFor({ timeout: 30000 });
  ok(`${label}-E06 the dashboard states separately what is valid data and what does not fit a label, with the reason`);

  // leaving the product line off makes the long one printable, without changing the record
  await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#showProduct").uncheck(); await page.locator("#labelsCount", { hasText: "33 labels" }).waitFor(); await page.locator("#showProduct").check(); await page.locator("#labelsCount", { hasText: "32 labels" }).waitFor();
  // one click prints a record whose product is too long, without its product; it is stated, kept for this batch and can be undone
  assert.match(await text("#noProduct"), /Print it without the product line/u); await page.locator("#noProduct").click(); await page.locator("#labelsCount", { hasText: "33 labels" }).waitFor(); assert.match(await text("#productNote"), /1 label without the product line/u);
  const bare = await pdf(); assert.equal(articles(bare).length, 33); assert.match(bare, /Seeds 1\b/u); assert.doesNotMatch(bare, /Assorted/u);
  await page.reload(); await page.locator("#labelsCount", { hasText: "labels" }).waitFor(); await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#printScope").selectOption("all"); await page.locator("#productNote", { hasText: "1 label without" }).waitFor({ timeout: 30000 }); await page.goto("/workspace/"); await page.locator('.ws-services a[data-service="labels"] small', { hasText: "33 of 34" }).waitFor({ timeout: 30000 }); await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "labels" }).waitFor(); await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#printScope").selectOption("all"); await page.locator("#withProduct").click(); await page.locator("#leftOut", { hasText: "Product too long" }).waitFor({ timeout: 30000 });
  // a part-used sheet: the skipped positions are marked, on screen only
  await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#startPosition").selectOption("17"); await page.locator("#labelsCount", { hasText: "first sheet starts at label 17" }).waitFor(); assert.equal(await page.locator("#sheet .empty-label", { hasText: "Used" }).count(), 16); await page.locator("#startPosition").selectOption("1"); assert.equal(await page.locator("#sheet .empty-label", { hasText: "Used" }).count(), 0);
  await page.locator("#printScope").selectOption("selected"); await page.locator("#labelsCount", { hasText: "10 labels · 1 sheet" }).waitFor(); await page.locator("#sheetNext").waitFor({ state: "hidden" }); assert.equal(await page.locator("#paperPreset").isVisible(), false); ok(`${label}-E13 blocked products: one click prints them without the product line, stated and reversible; used positions are marked; no controls without a choice`);
  await page.goto("/workspace/"); await picked("11 of 34 selected"); await page.reload(); await picked("11 of 34 selected"); await btn("selectAll").click(); await picked("34 of 34 selected"); ok(`${label}-E08 one selection for every module and after a reload; all printable records print when asked for`);

  // E09 remembered preferences, safe defaults for a new batch
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "32 labels" }).waitFor(); await page.locator("#labelsWork details").evaluate((d) => { d.open = true; }); await page.locator("#colorAccent").evaluate((e) => { if (!e.checked) e.click(); }); await page.locator("#startPosition").selectOption("5");
  await page.waitForFunction(async () => (await (await fetch("/api/data/labelPrefs")).json()).value?.accent === true, null, { timeout: 15000, polling: 500 });
  const far = await context(), fp = await far.newPage(); await signIn(fp, email); await fp.locator("#batchFile:not([disabled])").waitFor({ state: "attached" });
  await fp.locator("#batchFile").setInputFiles({ name: "new.csv", mimeType: "text/csv", buffer: csv([HEAD, row(50), row(51)]) }); await confirmImport(fp); await fp.locator("#importStatus", { hasText: "2 records" }).waitFor();
  await fp.goto("/workspace/labels/"); await fp.locator("#labelsCount", { hasText: "2 labels" }).waitFor({ timeout: 30000 }); assert.equal(await fp.locator("#colorAccent").isChecked(), true); assert.equal(await fp.locator("#startPosition").inputValue(), "1"); assert.deepEqual(await fp.locator("#paperPreset option").evaluateAll((o) => o.map((x) => x.value)), ["A4"]);
  ok(`${label}-E09 colour, size and sender return in a new session; a new batch starts at label 1 with every record selected; only A4 is offered`);

  // EPOST-007A: the column screen, stopping before the confirmation so that the choice can be checked
  const pick = async (name, rows, head = HEAD) => { await page.locator("#batchFile").setInputFiles({ name, mimeType: "text/csv", buffer: csv([head, ...rows]) }); await status("Check the columns below"); };
  const choose = async (header) => { await page.locator('[data-match="product"]').selectOption(header); if (await page.locator("#matchAck").isVisible()) await page.locator("#matchAck").check(); await page.locator("#matchForm button[type=submit]").click(); };
  // E10 a Product column that is partly wrong: valid products print, addresses and phone numbers do not, and the customer is told how many
  await page.goto("/workspace/"); await status("is the current batch"); await pick("wrong-product.csv", Array.from({ length: 12 }, (_, i) => row(100 + i, i % 3 ? { g: `House ${100 + i} Example Street, : 0300${String(100 + i).padStart(7, "0")}` } : {}))); assert.equal(await page.locator('[data-match="product"]').inputValue(), "", "a column of addresses is not suggested as Product"); assert.match(await text("#matchForm"), /“Product” was not (suggested|chosen) for Product/u); await choose("Product"); await status("12 records"); await page.locator("#wrongProducts", { hasText: "8 labels print without a product" }).waitFor({ timeout: 30000 });
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "12 labels" }).waitFor({ timeout: 30000 }); assert.match(await text("#productNote"), /8 labels without the product line/u); const mixed = await pdf(); assert.doesNotMatch(mixed, /, : 0300/u); for (const i of [100, 103, 106, 109]) assert.ok(mixed.includes(`Seeds ${i}`), `product ${i}`); await shot("6-mixed-products"); ok(`${label}-E10 valid products of a partly wrong column all print; 8 addresses and phone numbers do not, with a notice; all 12 labels print`);

  // E14 the customer may still print such values; when they do not fit, one click prints the records without them
  await page.goto("/workspace/"); await pick("kept-product.csv", Array.from({ length: 9 }, (_, i) => row(130 + i, { g: `House ${130 + i} Example Street near the old market road and the second school gate, : 0300${String(130 + i).padStart(7, "0")}` }))); await choose("Product"); await status("9 records");
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "9 labels" }).waitFor({ timeout: 30000 }); await page.locator("#withProduct").click(); await page.locator("#leftOut", { hasText: "Product too long" }).waitFor({ timeout: 30000 }); await page.locator("#noProduct").click(); await page.locator("#labelsCount", { hasText: "9 labels" }).waitFor(); assert.match(await text("#productNote"), /9 labels without the product line/u); assert.equal(articles(await pdf()).length, 9); ok(`${label}-E14 a completely wrong Product column never stops the labels; printing it anyway is the customer's choice and can be undone`);

  // E15 choosing the right column, the columns of an opened batch, and products that an earlier version left out
  const old = Array.from({ length: 9 }, (_, i) => [...row(160 + i, { g: `House ${160 + i} Example Street, : 0300${String(160 + i).padStart(7, "0")}` }), `Tomato seeds ${i}`]), OLD_HEAD = [...HEAD, "Order Details"];
  await page.goto("/workspace/"); await status("is the current batch"); await pick("older.csv", old, OLD_HEAD); await choose("Order Details"); await status("9 records imported"); await page.locator("#labelPreview", { hasText: "Tomato seeds 0" }).waitFor(); assert.equal(await page.locator("#batchPick option", { hasText: "older.csv" }).count(), 1);
  await page.reload(); await status("older.csv is the current batch"); assert.match(await text("#matchPanel"), /Columns: 9 used, 1 not used/u); await page.locator("#matchPanel summary").click(); assert.match(await text("#columnList"), /Product: Order Details/u); assert.equal(await text("#unusedColumns"), "Not used from your file: Product.");
  await page.evaluate(() => new Promise((resolve, reject) => { const open = indexedDB.open("epost-workspace"); open.onerror = reject; open.onsuccess = () => { const tx = open.result.transaction(["batches", "rows"], "readwrite"), all = tx.objectStore("batches"), get = all.getAll(); get.onsuccess = () => { for (const b of get.result) if (b.name === "older.csv") { delete b.approved; delete b.columns.product; b.product = "off"; all.put(b); const rows = tx.objectStore("rows"), read = rows.getAll(IDBKeyRange.bound([b.id, 0], [b.id, 9])); read.onsuccess = () => { for (const part of read.result) { for (const r of part.rows) { r.product = ""; if (r.tracking.endsWith("161")) r.name = "Corrected Name"; } rows.put(part); } }; } }; tx.oncomplete = () => { open.result.close(); resolve(); }; }; }));
  await page.reload(); await status("older.csv is the current batch"); await pick("older.csv", old, OLD_HEAD); assert.match(await text("#matchForm"), /correcting the batch “older\.csv”/u); await choose("Order Details"); await status("9 records updated"); await page.locator("#labelPreview", { hasText: "Tomato seeds 0" }).waitFor();
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "9 labels" }).waitFor({ timeout: 30000 }); const fixed = await pdf(); assert.match(fixed, /Tomato seeds 8/u); assert.match(fixed, /Corrected Name/u); assert.doesNotMatch(fixed, /, : 0300/u); ok(`${label}-E15 every value's column is shown and can be changed; the same file brings back products an earlier version left out and keeps corrections and one batch`);

  // E16 the sender is always the saved profile: a file cannot replace it; it is completed directly in Labels or in Settings
  await page.goto("/workspace/"); await status("is the current batch"); await upload("with-sender.csv", [1, 2].map((i) => [...row(180 + i), "File Sender", "9 File Road"]), [...HEAD, "Sender Name", "Sender Address"]); await status("2 records"); assert.equal(await page.locator('[data-match="senderName"], [data-match="senderAddress"]').count(), 0); await page.locator("#labelPreview", { hasText: "Example Sender" }).waitFor(); assert.match(await page.locator("#unusedColumns").textContent(), /Sender Name, Sender Address\. The sender is printed from your saved sender profile/u);
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "2 labels" }).waitFor({ timeout: 30000 }); const sent = await pdf(); assert.match(sent, /Example Sender/u); assert.match(sent, /5 Example Road, Lahore, 0300-0000009/u); assert.doesNotMatch(sent, /File (Sender|Road)/u); await shot("8-labels-sender");
  await page.locator("#senderEdit").click(); await page.locator('#senderForm [name="telephone"]').fill(""); await page.locator("#senderForm button[type=submit]").click(); await page.locator("#senderForm .form-status", { hasText: "telephone number" }).waitFor(); await audit(page, `${label} sender form`); await page.locator('#senderForm [name="telephone"]').fill("0300-0000008"); await page.locator("#senderForm button[type=submit]").click(); await page.locator("#sheet .label", { hasText: "0300-0000008" }).first().waitFor();
  await page.goto("/workspace/settings/"); await page.locator("#senderEdit").click(); await page.locator('#senderForm [name="senderName"]').fill("Changed Sender"); await page.locator("#senderForm button[type=submit]").click(); await page.locator("#senderStatus", { hasText: "Saved" }).waitFor(); await audit(page, `${label} settings`); await shot("9-settings-senders");
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "2 labels" }).waitFor({ timeout: 30000 }); const changed = await pdf(); assert.match(changed, /Changed Sender/u); assert.match(changed, /0300-0000008/u);
  // a profile saved before the telephone was required: nothing prints until it is completed
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("epost-sender-profiles-v1")); s.profiles[0].telephone = ""; localStorage.setItem("epost-sender-profiles-v1", JSON.stringify(s)); }); await page.waitForTimeout(1500); await page.reload(); await page.locator("#labelsCount", { hasText: "Add the sender's telephone to print 2 labels" }).waitFor({ timeout: 30000 }); assert.equal(await page.locator("#labelsPdf").isDisabled(), true); await page.goto("/workspace/"); await page.locator("#previewNote", { hasText: "Sender telephone is missing" }).waitFor({ timeout: 30000 }); await page.locator("#addSender").click(); await page.locator('#senderForm [name="telephone"]').fill("0300-0000009"); await page.locator("#senderForm button[type=submit]").click(); await page.locator("#previewNote", { hasText: "as it prints" }).waitFor(); await page.waitForTimeout(1200);
  ok(`${label}-E16 sender columns in a file are ignored and named; the profile is completed in Labels, on the dashboard or in Settings; without a telephone nothing prints`);

  // E17 article and contact numbers follow the owner's rules; the first contact number given is printed; a correction clears the problem
  const HEAD3 = ["Order ID", "Name", "Mobile 1", "Mobile 2", "WhatsApp Number", ...HEAD.slice(3)], three = (i, one, two, wa, t, amount = "") => [`00${i}`, `Receiver ${i}`, one, two, wa, `House ${i} Example Street`, "Lahore", "Punjab", t, amount, "Seeds"];
  await page.goto("/workspace/"); await status("is the current batch"); await upload("rules.csv", [three(1, "0300-0000201", "", "", "PAR00000201"), three(2, "", "", "0300-0000202", "COD00000202", "1500"), three(3, "", "", "", "RGL00000203"), three(4, "0300-0000204", "", "", "RGL000000204")], HEAD3); await status("4 records"); await page.locator("#countInvalid", { hasText: "2 need" }).waitFor();
  assert.match(await text("#batchRecords"), /Contact number is missing: enter Mobile 1, Mobile 2 or a WhatsApp number/u); assert.match(await text("#batchRecords"), /8 digits/u);
  await page.locator('[data-edit-record="3"]').click(); await page.locator('#recordForm [name="tracking"]').fill("rgl 0000 0204"); await page.locator("#recordForm button[type=submit]").click(); await page.locator("#recordForm").waitFor({ state: "detached" });
  await page.locator('[data-edit-record="2"]').click(); await page.locator('#recordForm [name="mobile2"]').fill("0300-12"); await page.locator("#recordForm button[type=submit]").click(); await page.locator("#recordForm .form-status", { hasText: "Mobile 2 must be 03XX-XXXXXXX" }).waitFor(); await audit(page, `${label} edit`); await shot("10-edit-record"); await page.locator('#recordForm [name="mobile2"]').fill("0300-0000203"); await page.locator("#recordForm button[type=submit]").click(); await page.locator("#recordForm").waitFor({ state: "detached" });
  await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "4 labels" }).waitFor({ timeout: 30000 }); const ruled = await pdf(); for (const value of ["PAR00000201", "COD00000202", "RGL00000204", "03000000202", "03000000203"]) assert.ok(ruled.includes(value), value); assert.match(ruled, /1500/u); assert.doesNotMatch(ruled, /\+(75|100)/u); await shot("11-par-cod-labels"); ok(`${label}-E17 PAR and COD print, wrong article and contact numbers are named and can be corrected, any one of three contact numbers is enough`);

  // E12 a second file while the first one is still being previewed and checked
  await page.goto("/workspace/"); await status("is the current batch");
  for (let i = 0; i < 3; i++) { await upload(`quick-${i}-a.csv`, Array.from({ length: 30 }, (_, k) => row(200 + i * 40 + k, k < 29 ? {} : { p: "" }))); await status("30 records imported"); if (i) await page.locator('.ws-services a[data-service="labels"] small', { hasText: "29 of 30" }).waitFor(); await upload(`quick-${i}-b.csv`, [row(500 + i)]); await status(`1 record imported from quick-${i}-b.csv`); }
  await picked("1 of 1 selected"); await page.waitForTimeout(500); assert.match(await text("#importStatus"), /1 record imported/u); ok(`${label}-E12 importing another file during the preview of the first one works`);
  await page.goto("/workspace/"); await status("is the current batch"); await page.locator("#batchPick option", { hasText: "wrong-product.csv" }).evaluate((o) => { o.selected = true; o.parentElement.dispatchEvent(new Event("change", { bubbles: true })); }); await status("wrong-product.csv"); await page.goto("/workspace/labels/"); await page.locator("#labelsCount", { hasText: "12 labels" }).waitFor({ timeout: 30000 });

  // E11 custom size only by permission (local: needs an administrator)
  if (admin) {
    const id = (await admin.req("/api/admin/users?limit=100")).data.users.find((u) => u.email === email).id; assert.equal((await admin.req(`/api/admin/users/${id}/layouts`, { method: "POST", body: { layouts: ["CUSTOM"] } })).status, 200);
    await page.reload(); await page.locator("#labelsCount", { hasText: "12 labels" }).waitFor({ timeout: 30000 }); assert.deepEqual(await page.locator("#paperPreset option").evaluateAll((o) => o.map((x) => x.value)), ["A4", "CUSTOM"]);
    await page.locator("#paperPreset").selectOption("CUSTOM"); await page.waitForFunction(() => document.querySelector("#checkNote").textContent === "" && !/12 labels/u.test(document.querySelector("#labelsCount").textContent) || /12 labels/u.test(document.querySelector("#labelsCount").textContent), null, { timeout: 30000 }); await page.waitForTimeout(500);
    await page.locator("#paperPreset").selectOption("A4"); await page.locator("#labelsCount", { hasText: "12 labels" }).waitFor({ timeout: 30000 }); ok(`${label}-E11 after the administrator allows it the custom size appears; switching to it and back keeps the selection`);
  }
  await far.close(); assert.deepEqual(errors, []); await ctx.close();
}
try {
  const results = await Promise.allSettled([run("desktop", { width: 1280, height: 900 }), run("mobile", { width: 390, height: 844 })]);
  for (const r of results) if (r.status === "rejected") { console.error("FAIL", r.reason); process.exitCode = 1; }
  console.log(`EXPERIENCE UI: ${n}/${admin ? 34 : 32} passed${REMOTE ? " (staging)" : ""}`);
} finally { await browser.close(); w.stop(); }
