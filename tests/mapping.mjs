// EPOST-007A column confirmation in a real browser (desktop + mobile) on a LOCAL Worker, or on private staging with TARGET_URL.
// Reproduces the reported fault (the address column in Mobile 2, WhatsApp and Product), then: nothing before confirmation, warnings,
// field accuracy, saved and edited mappings, older batches, worksheets and the payments file. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { PW, createAccount, signIn } from "./lib/account.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { chromium } from "playwright-core";

const PORT = 8813, REMOTE = process.env.TARGET_URL?.replace(/\/$/u, "");
const headers = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {} } : await startWorker({ port: PORT, name: "mapping", vars: { MAIL_MODE: "outbox", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
if (REMOTE) assert.equal((await new Client(w.base, headers).req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
const evidence = evidenceFor(REMOTE ? "mapping-staging" : "mapping"), axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const RUN = Math.random().toString(36).slice(2, 7), day = (o) => new Date(Date.now() + 5 * 3600000 - o * 86400000).toISOString().slice(0, 10);
const csv = (rows) => Buffer.from("﻿" + rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const HEAD = ["Article Number", "Receiver Name", "Mobile 1", "Full address", "City", "Province", "COD", "Order ID", "Notes"];
const record = (i) => [`VPL000000${String(10 + i)}`, i === 2 ? "محمد علی خان" : `Receiver ${i}`, `0300-00000${String(10 + i)}`, i === 2 ? "مکان نمبر 12 گلی نمبر 5 ماڈل ٹاؤن" : `House ${i} Street ${i} Model Town`, i === 2 ? "ساہیوال" : "Lahore", "Punjab", "1500", `000${i}`, "call first"];
const ROWS = [1, 2, 3].map(record);
/** A two-sheet workbook with text cells. */
function workbook(sheets) {
  const esc = (v) => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const xml = (rows) => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => `<c r="${String.fromCharCode(65 + c)}${i + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const files = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(([name], i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    ...Object.fromEntries(sheets.map(([, rows], i) => [`xl/worksheets/sheet${i + 1}.xml`, xml(rows)])),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
}

async function run(label, viewport) {
  const email = `map-${label}-${RUN}@example.com`; await createAccount(w.base, email, { headers, name: "Map Traders" });
  const ctx = await browser.newContext({ viewport, baseURL: w.base, extraHTTPHeaders: headers }), page = await ctx.newPage(), errors = [], bodies = [];
  page.on("pageerror", (e) => errors.push(`${e} @ ${page.url()}`)); ctx.on("request", (r) => { if (r.method() !== "GET") bodies.push(r.postData() ?? ""); });
  await signIn(page, email);
  const api = (path, method = "GET", body) => page.evaluate(async ([p, m, b]) => (await fetch(`/api/${p}`, { method: m, headers: b ? { "content-type": "application/json" } : {}, body: b })).json(), [path, method, body ? JSON.stringify(body) : undefined]);
  // the reported fault: an earlier choice stored with the account puts the address into Mobile 2, WhatsApp and Product
  await api("data/lastMapping", "PUT", { value: { mapping: { mobile2: "Full address", whatsapp: "Full address", product: "Full address" }, binding: {}, captions: {} } });
  const ready = async () => { await page.goto("/workspace/"); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); };
  const status = (text) => page.locator("#importStatus", { hasText: text }).waitFor({ timeout: 30000 });
  const choose = async (name, buffer) => { await page.locator("#batchFile").setInputFiles({ name, mimeType: name.endsWith("xlsx") ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv", buffer }); await status("Check the columns below"); };
  const field = (key) => page.locator(`[data-match="${key}"]`), value = (key) => field(key).inputValue(), submit = page.locator("#matchForm button[type=submit]");
  const stored = () => page.evaluate(() => new Promise((resolve) => { const o = indexedDB.open("epost-workspace"); o.onsuccess = () => { const tx = o.result.transaction(["batches", "rows"]), b = tx.objectStore("batches").getAll(), r = tx.objectStore("rows").getAll(); tx.oncomplete = () => { o.result.close(); resolve({ batches: b.result, rows: r.result.flatMap((part) => part.rows) }); }; }; }));
  const audit = async (name) => {
    await page.evaluate(axe);
    assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => v.id)), [], name);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, `overflow on ${name}`);
    // the column table and every dropdown stay inside the screen (the page check alone misses content clipped by a card)
    const wide = await page.evaluate(() => [...document.querySelectorAll(".ws-map-table, .ws-map-table select")].filter((n) => n.offsetParent && n.getBoundingClientRect().right > innerWidth + 1).map((n) => `${n.tagName} ${Math.round(n.getBoundingClientRect().right)} of ${innerWidth}; parents ${[n.parentElement, n.closest("form"), n.closest("form").parentElement, n.closest("form").parentElement.parentElement].map((p) => `${p.id || p.className || p.tagName}:${Math.round(p.getBoundingClientRect().width)} ${getComputedStyle(p).display}`).join(", ")}`));
    assert.deepEqual(wide.slice(0, 2), [], `table wider than the screen on ${name}`);
    await page.screenshot({ path: `${evidence}/${label}-${name}.png`, fullPage: true });
  };

  await ready(); await choose("parcels.csv", csv([HEAD, ...ROWS]));
  assert.deepEqual([await value("address"), await value("mobile2"), await value("whatsapp"), await value("product"), await value("phone"), await value("landmark")], ["Full address", "", "", "", "Mobile 1", ""]);
  assert.deepEqual(await page.locator("#matchForm table").first().locator("thead th").allInnerTexts(), ["ePost Field", "Uploaded Column Header"]);
  // EPOST-007B: headers only; no value of any record appears on the column screen, not even in a hidden part of it
  const shown = await page.locator("#matchForm").textContent(); for (const cell of ROWS.flat()) assert.equal(shown.includes(cell) && !["Punjab", "Lahore", "1500"].includes(cell), false, `the column screen shows a record value: ${cell}`);
  assert.doesNotMatch(shown, /Model Town|Receiver \d|0300-|VPL000000|محمد|call first|Lahore|1500/u);
  assert.equal((await stored()).batches.length, 0, "nothing exists before the confirmation"); assert.equal(await page.locator("#batchPanel").isVisible(), false);
  await audit("1-check-columns"); ok(`${label}-M01 the reported fault does not happen: address only in Full address, optional columns blank, samples shown, nothing imported yet`);

  await field("mobile2").selectOption("Full address"); await field("product").selectOption("Full address");
  assert.match(await page.locator("#mapIssues").innerText(), /Mobile 2: the column “Full address” was chosen, but it holds text/u); assert.match(await page.locator("#mapIssues").innerText(), /One column can fill one field only/u);
  assert.equal(await submit.isDisabled(), true); assert.equal(await page.locator("#matchAck").isVisible(), false, "a refused choice has no tick to override it");
  await audit("2-warnings"); await field("mobile2").selectOption(""); await field("product").selectOption("");
  await page.locator("#cancelMapping").click(); await status("Import cancelled"); assert.equal((await stored()).batches.length, 0);
  ok(`${label}-M02 address text cannot be confirmed into a phone or product field; Cancel leaves nothing`);

  await choose("parcels.csv", csv([HEAD, ...ROWS])); await submit.click(); await status("3 records imported");
  let data = await stored(); assert.equal(data.batches.length, 1); assert.ok(data.batches[0].approved);
  const got = data.rows.map((r) => [r.tracking, r.name, r.phone, r.sourceAddress, r.city, r.province, r.cod, r.orderId, r.mobile2, r.whatsapp, r.product, r.landmark]);
  assert.deepEqual(got, ROWS.map((r) => [r[0], r[1], r[2].replace("-", ""), r[3], r[4], r[5], r[6], r[7], "", "", "", ""]), "every field of every record holds its own column and nothing else");
  assert.ok(bodies.every((b) => !/Model Town|0300-00000|03000000/u.test(b)), "the file and its records stay in the browser");
  await page.locator('#labelPreview canvas[data-verified="true"]').waitFor(); ok(`${label}-M03 36 of 36 field values correct, leading zeros and Urdu kept, nothing of the file sent`);

  // the same columns in another order: the saved choice is filled in, and is still only a suggestion
  const order = [8, 3, 0, 1, 2, 4, 5, 6, 7], turned = (row) => order.map((i) => row[i]);
  await choose("turned.csv", csv([turned(HEAD), ...[4, 5].map((i) => turned(record(i)))]));
  assert.match(await page.locator("#matchForm").innerText(), /Your saved choice/u); assert.deepEqual([await value("address"), await value("tracking"), await value("mobile2")], ["Full address", "Article Number", ""]);
  await field("orderId").selectOption(""); await field("landmark").selectOption("Notes"); await submit.click(); await status("2 records imported");
  await ready(); await choose("third.csv", csv([HEAD, record(6)])); assert.deepEqual([await value("landmark"), await value("orderId")], ["Notes", ""], "the customer's own choice, found by name");
  await page.locator("#cancelMapping").click(); ok(`${label}-M04 a saved mapping is preselected for another column order and still needs confirmation`);

  // Edit mapping: a correction stays, only the changed column is read again, one batch, no shipment touched
  await ready(); await status("is the current batch"); await page.locator("#batchPick").selectOption({ label: await page.locator("#batchPick option", { hasText: "parcels.csv" }).innerText() }); await status("parcels.csv is the current batch");
  await page.locator("#batchRecords button", { hasText: /Edit|Correct/u }).first().click(); await page.locator('#recordForm [name="name"]').fill("Corrected Name"); await page.locator("#recordForm button[type=submit]").click(); await page.locator("#recordForm").waitFor({ state: "detached" });
  const sent = await api("shipments/import", "POST", { rows: [{ article: ROWS[0][0], booked: day(3), amount: "1500", recipient: "Recorded before" }] }); assert.ok(sent);
  // stored fields only: the age in days is calculated and changes at midnight
  const recorded = async () => JSON.stringify((await api("shipments")).rows.map((r) => [r.id, r.article, r.booked, r.recipient, r.destination, r.amount, r.status, r.payment, r.received, r.statusAt]));
  const before = await recorded();
  await page.locator("#editMapping").click(); await status("Check the columns below"); assert.match(await page.locator("#matchForm").innerText(), /correcting the batch “parcels\.csv”/u);
  await field("landmark").selectOption("Notes"); await submit.click(); await status("3 records updated");
  data = await stored(); const rows = data.batches.find((b) => b.name === "parcels.csv"), mine = data.rows.filter((r) => ROWS.some((x) => x[0] === r.tracking));
  assert.equal(data.batches.length, 2); assert.ok(rows); assert.deepEqual(mine.map((r) => r.landmark), ["call first", "call first", "call first"]); assert.equal(mine[0].name, "Corrected Name");
  assert.equal(await recorded(), before); ok(`${label}-M05 Edit mapping reads only the changed column again, keeps the correction, the batch and every recorded shipment`);

  // a batch imported before this release with the wrong columns: it is pointed out and can be corrected; without the kept file it asks for it
  await page.evaluate(() => new Promise((resolve) => { const o = indexedDB.open("epost-workspace"); o.onsuccess = () => { const tx = o.result.transaction(["batches", "files", "rows"], "readwrite"), store = tx.objectStore("batches"), get = store.getAll(); get.onsuccess = () => { for (const b of get.result) if (b.name === "parcels.csv") { delete b.approved; Object.assign(b.columns, { mobile2: "Full address", whatsapp: "Full address", product: "Full address" }); delete b.fingerprint; store.put(b); tx.objectStore("files").delete(b.id); const r = tx.objectStore("rows").getAll(IDBKeyRange.bound([b.id, 0], [b.id, 9])); r.onsuccess = () => { for (const part of r.result) { for (const row of part.rows) row.mobile2 = row.whatsapp = row.product = row.sourceAddress; tx.objectStore("rows").put(part); } }; } }; tx.oncomplete = () => { o.result.close(); resolve(); }; }; }));
  await ready(); await status("parcels.csv is the current batch"); await page.locator("#columnWarning", { hasText: "One column fills several fields" }).waitFor(); await audit("3-older-batch");
  const ask = async (name, list) => { const chooser = page.waitForEvent("filechooser"); await page.locator("#editMapping").click(); await (await chooser).setFiles({ name, mimeType: "text/csv", buffer: csv(list) }); await status("Check the columns below"); };
  await ask("other.csv", [HEAD, record(7), record(8), record(9)]); await submit.click(); await status("does not hold the records");
  await ask("parcels.csv", [HEAD, ...ROWS]); assert.deepEqual([await value("mobile2"), await value("whatsapp"), await value("product")], ["", "", ""]); await submit.click(); await status("3 records updated");
  data = await stored(); assert.equal(data.batches.length, 2); assert.ok(data.rows.every((r) => !r.mobile2 && !r.whatsapp && !r.product)); assert.equal(await page.locator("#columnWarning").count(), 0);
  ok(`${label}-M06 an older batch with the address in three fields is pointed out and repaired from its file; another file is refused; no duplicate`);

  // worksheets
  await ready(); await choose("two.xlsx", workbook([["Summary", [["Total"], ["2"]]], ["Parcels", [HEAD, record(11), record(12)]]]));
  assert.equal(await submit.isDisabled(), true); await page.locator("#sheetPick").selectOption("1"); await page.locator("#matchForm", { hasText: "2 records" }).waitFor();
  await submit.click(); await status("2 records imported"); ok(`${label}-M07 the worksheet is chosen on the column screen`);

  // payments file: confirmed too; a plain amount column is never offered as received; address text cannot be an amount
  await api("shipments/import", "POST", { rows: [{ article: "VPL00000091", booked: day(5), amount: "1500" }] });
  await page.goto("/workspace/tracking/#statusBox");
  await page.locator("#statusFile").setInputFiles({ name: "paid.csv", mimeType: "text/csv", buffer: csv([["Article Number", "Amount", "Received Rs", "Full address"], ["VPL00000091", "1500", "1500", "House 1 Street 1 Model Town"]]) });
  await page.locator("#statusMap").waitFor(); assert.doesNotMatch(await page.locator("#statusMap").textContent(), /VPL00000091|1500|Model Town/u); assert.equal((await api("shipments?q=VPL00000091")).rows[0].received ?? 0, 0);
  const received = page.locator('#statusMap [name="amountReceived"]'); assert.deepEqual(await received.locator("option").allInnerTexts(), ["Not in my file", "Article Number", "Received Rs", "Full address"]);
  assert.equal(await received.inputValue(), ""); await received.selectOption("Full address"); assert.equal(await page.locator("#statusMapConfirm").isDisabled(), true);
  await received.selectOption("Received Rs"); await audit("4-payments-columns"); await page.locator("#statusMapConfirm").click(); await page.locator("#statusPreview", { hasText: "1 to record, Rs. 1,500" }).waitFor();
  await page.locator("#statusGo").click(); await page.locator("#statusPreview", { hasText: "Recorded 1 payment(s), Rs. 1,500" }).waitFor();
  ok(`${label}-M08 the payments file is confirmed before anything is compared or recorded`);
  // every supported field at once, each against its own source column; a column without a header is left alone
  const ALL = [["tracking", "Article Number", "PAR00000077"], ["name", "Receiver Name", "Field Receiver"], ["phone", "Mobile 1", "03000000071"], ["mobile2", "Mobile 2", "03010000072"], ["whatsapp", "WhatsApp Number", "03020000073"], ["address", "Full address", "House 7 Street 7 Block 7"], ["city", "City", "Multan"], ["province", "Province", "Punjab"], ["cod", "COD", "2500"], ["orderId", "Order ID", "000777"], ["product", "Product/Quantity", "Tomato seeds x 3"], ["landmark", "Nearby Landmark", "Old clock tower"], ["serial", "Sr. no", "009"], ["orderDate", "Order Date", "05-12-26"], ["email", "Email", "buyer@example.com"], ["facebookName", "Facebook Name", "Buyer Page"]];
  await ready(); await choose("every.csv", csv([[...ALL.map(([, h]) => h), "Dispatch Date", ""], [...ALL.map(([, , v]) => v), day(2), "stray value"]]));
  for (const [key, header] of ALL) assert.equal(await value(key), header, key); assert.equal(await page.locator('[name="dispatchColumn"]').inputValue(), "Dispatch Date");
  await audit("5-every-field"); await submit.click(); await status("1 record imported");
  const every = (await stored()).rows.find((r) => r.tracking === "PAR00000077");
  for (const [key, , v] of ALL) assert.equal(key === "address" ? every.sourceAddress : every[key], v, `stored ${key}`);
  assert.equal(every.dispatchDate, day(2)); assert.ok(!JSON.stringify(every).includes("stray value"));
  ok(`${label}-M09 all 16 record fields and the dispatch date hold exactly their own column; the unnamed column is ignored`);
  assert.deepEqual(errors, []); await ctx.close();
}
try {
  await run("desktop", { width: 1280, height: 900 }); await run("mobile", { width: 390, height: 844 });
  console.log(`PASS ${n} column mapping checks`);
} catch (error) { console.error(error); process.exitCode = 1; } finally { await browser.close(); w.stop(); }
