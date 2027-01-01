// EPOST-006 tracking, import, aging, complaints, dashboard and admin screens in a real browser (desktop + mobile) against a LOCAL Worker. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { chromium } from "playwright-core";

const PORT = 8796;
const w = await startWorker({ port: PORT, name: "trackui", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const evidence = evidenceFor("tracking-ui");
const axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
const tmp = mkdtempSync(join(tmpdir(), "epost-trk-"));
const PW = "Correct-horse-9", RUN = Math.random().toString(36).slice(2, 6);
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const day = (o) => new Date(Date.now() + 5 * 3600000 - o * 86400000).toISOString().slice(0, 10);
const dmy = (o) => day(o).split("-").reverse().join("/");
const audit = async (page, label) => {
  await page.evaluate(axe);
  const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).slice(0, 3).join(" | ")}`));
  assert.deepEqual(r, [], `axe ${label}`);
};
const noOverflow = async (page, label) => { const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(o <= 1, `overflow ${o}px on ${label}`); };
const until = async (fn, what, ms = 15000) => { const end = Date.now() + ms; for (;;) { try { if (await fn()) return; } catch { /* retry */ } if (Date.now() > end) throw new Error(`timeout waiting for ${what}`); await new Promise((r) => setTimeout(r, 150)); } };
async function account(email, name) {
  const c = new Client(w.base);
  await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type: "individual", name, terms: true } });
  const m = (await c.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages[0];
  await c.req("/api/auth/verify", { method: "POST", body: { token: /token=([\w-]+)/.exec(m.body)[1] } });
}
async function signIn(page, email) {
  await page.goto("/login/"); await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW); await page.locator("button[type=submit]").click();
  await page.waitForURL(/\/workspace\//);
}
function xlsx(files) { // minimal real .xlsx container (deflate), enough for the reader
  const parts = [], central = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content), data = deflateRawSync(raw), nm = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(offset, 42);
    parts.push(lh, nm, data); central.push(ch, nm); offset += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const serial = (o) => Math.floor((Date.now() - o * 864e5) / 864e5) + 25569;
const sheet = (rows) => `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((c, j) => typeof c === "number" ? `<c r="${"ABCDE"[j]}${i + 1}"><v>${c}</v></c>` : `<c r="${"ABCDE"[j]}${i + 1}" t="inlineStr"><is><t>${c}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`;
const wb = (rows) => xlsx({ "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": sheet(rows) });
const xlsxText = join(tmp, "text.xlsx"); writeFileSync(xlsxText, wb([["Article Number", "Dispatch Date", "Consignee"], ["RGL00077001", serial(5), "XL Receiver 1"], ["RGL00077002", serial(6), "XL Receiver 2"]]));
const xlsxNum = join(tmp, "numeric.xlsx"); writeFileSync(xlsxNum, wb([["Article Number", "Dispatch Date"], [77003, serial(4)]]));
const csvLines = ["Sr,Tracking No,Dispatch Date,Receiver Name,Delivery City,Service Type,COD Amount,Remarks"];
for (let i = 0; i < 1200; i++) csvLines.push(`${i},RGL${String(1000 + i).padStart(8, "0")},${dmy(i % 45)},Receiver ${i},City ${i % 30},${i % 4 ? "RGL" : "VPL"},${i % 5 ? "" : "1,250"},fictional`);
csvLines.push(`9999,RGL00001000,${dmy(2)},Dup Row,Lahore,RGL,,dup of first`); // same article as row 1 but different date => reforward candidate
csvLines.push(`9998,,${dmy(1)},No Article,Lahore,RGL,,bad`); csvLines.push(`9997,BAD<>,${dmy(1)},Bad Chars,Lahore,RGL,,bad`);
const csvFile = join(tmp, "bulk.csv"); writeFileSync(csvFile, csvLines.join("\r\n"));
const statusFile = join(tmp, "status.csv"); writeFileSync(statusFile, `Article Number,Delivery Status,Checked\r\nRGL00001001,Delivered,${dmy(1)}\r\nRGL00001002,Returned,\r\nNOT-IN-MY-RECORDS,Delivered,\r\nRGL00001003,mystery,\r\n`);

async function publicImport(label, viewport) {
  const ctx = await browser.newContext({ viewport, baseURL: w.base }), page = await ctx.newPage(); await page.goto("/tracking/");
  await page.locator("#importBox summary").click();
  await page.locator("#importFile").setInputFiles(csvFile);
  await page.locator("#mapGrid").waitFor();
  assert.equal(await page.locator("#map_article option:checked").innerText(), "Tracking No"); assert.equal(await page.locator("#map_booked option:checked").innerText(), "Dispatch Date");
  assert.equal(await page.locator("#map_amount option:checked").innerText(), "COD Amount"); assert.equal(await page.locator("#map_destination option:checked").innerText(), "Delivery City");
  await page.locator("#importPreview", { hasText: "valid row" }).waitFor();
  assert.match(await page.locator("#importPreview").innerText(), /1200 valid row\(s\), 2 row\(s\) with problems|1201 valid/);
  await page.screenshot({ path: `${evidence}/${label}-import-preview.png`, fullPage: true });
  await audit(page, `${label} import preview`);
  await page.locator("#onReforward").selectOption("add");
  await page.locator("#importPreview", { hasText: "Would add" }).waitFor();
  await page.locator("#importGo").click();
  await page.locator("#importPreview", { hasText: "Imported" }).waitFor({ timeout: 60000 });
  assert.match(await page.locator("#importPreview").innerText(), /Imported 1201 new/);
  await page.locator("#tTotal b", { hasText: "1201" }).waitFor();
  ok(`${label}-V3a public Tracking page, file kept in the browser: bulk CSV import: column mapping suggested, preview with problems, reforwarded dispatch added separately, 1,201 imported`);
  if (label === "desktop") {
    await page.locator("#importFile").setInputFiles(xlsxText); await page.locator("#importPreview", { hasText: "2 valid row" }).waitFor();
    assert.doesNotMatch(await page.locator("#importPreview").innerText(), /leading zeros may already be lost/);
    await page.locator("#importGo").click(); await page.locator("#importPreview", { hasText: "Imported 2 new" }).waitFor();
    await page.locator("#importFile").setInputFiles(xlsxNum); await page.locator("#importPreview", { hasText: "0 valid row" }).waitFor();
    assert.match(await page.locator("#importPreview").innerText(), /1 row\(s\) with problems[\s\S]*8 digits/); assert.match(await page.locator("#importPreview").innerText(), /leading zeros may already be lost/);
    await page.locator("#importCancel").click();
    await page.locator("#filters [name=q]").fill("RGL00077001"); await page.locator("#trackRows tr", { hasText: "RGL00077001" }).waitFor(); assert.match(await page.locator("#trackRows").innerText(), /XL Receiver 1/); await page.locator("#filters [name=q]").fill("");
    ok("desktop-V3b Excel (.xlsx) import: text articles keep their leading zeros, numeric article cells are warned about");
    await page.locator("#tTotal b", { hasText: "1203" }).waitFor();
  }
  await ctx.close();
}
async function run(label, viewport) {
  const email = `${label}-${RUN}@example.com`; await account(email, `${label} Traders`);
  const ctx = await browser.newContext({ viewport, baseURL: w.base, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !/status of 409/.test(m.text())) errors.push(m.text()); }); page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  await signIn(page, email);
  await page.goto("/tracking/");
  await page.locator("#trackEmpty").waitFor(); await audit(page, `${label} tracking empty`); await noOverflow(page, `${label} tracking`);
  ok(`${label}-V1 tracking page (signed in, empty): accessible, no overflow`);

  // single entry with leading zeros + official link
  await page.locator("details:has(#trackForm) > summary").click();
  await page.locator('input[name="article"]').fill("RGL00123456"); await page.locator('input[name="booked"]').fill(day(30)); await page.locator('input[name="amount"]').fill("900");
  await page.locator('input[name="recipient"]').fill("Test Receiver");
  await page.locator("#trackForm button[type=submit]").click();
  const one = page.locator("#trackRows tr", { hasText: "RGL00123456" }); await one.waitFor();
  assert.equal(await one.locator("a", { hasText: "Official tracking" }).getAttribute("href"), "https://ep.gov.pk/emtts/EPTrack_Live.aspx?ArticleIDz=RGL00123456");
  assert.match(await one.innerText(), /30 days · Urgent|31 days · Critical|30 days/); assert.match(await one.innerText(), /Pending verification/);
  ok(`${label}-V2 single entry keeps leading zeros, shows aging level, pending verification and the official link`);
  await page.locator('input[name="article"]').fill("RGL00123456"); await page.locator('input[name="booked"]').fill(day(30)); await page.locator("#trackForm button[type=submit]").click();
  await page.locator("#trackMsg.err").waitFor(); assert.match(await page.locator("#trackMsg").innerText(), /already recorded/);

  // bulk: the file is imported once on the dashboard; Tracking confirms the dispatch with the dates of the file
  await page.goto("/workspace/"); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); await page.locator("#batchFile").setInputFiles(csvFile); await page.locator("#importStatus", { hasText: "Check the columns below" }).waitFor();
  assert.equal(await page.locator('[data-match="tracking"]').inputValue(), "Tracking No"); assert.equal(await page.locator('[name="dispatchColumn"]').inputValue(), "Dispatch Date");
  assert.equal(await page.locator('[data-match="cod"]').inputValue(), "COD Amount"); assert.equal(await page.locator('[data-match="city"]').inputValue(), "Delivery City"); assert.equal(await page.locator('[data-match="name"]').inputValue(), "Receiver Name");
  await confirmImport(page); await page.locator("#importStatus.ok", { hasText: "1,203 records imported" }).waitFor();
  await page.goto("/workspace/tracking/"); await page.locator("#dispatchGo", { hasText: "Confirm dispatch of 1,201 articles" }).waitFor(); assert.equal(await page.locator("#dispatchFromFile").isChecked(), true);
  await page.locator("#dispatchSure").check(); await page.screenshot({ path: `${evidence}/${label}-dispatch.png`, fullPage: true }); await page.locator("#dispatchGo").click();
  await page.locator("#dispatchStatus", { hasText: "1,200 recorded as dispatched" }).waitFor({ timeout: 60000 }); await page.locator("#dispatchAgainNote", { hasText: "already recorded with another dispatch date" }).waitFor();
  await page.locator("#dispatchAgainGo").click(); await page.locator("#dispatchStatus", { hasText: "1 recorded as re-forwarded" }).waitFor();
  await page.locator("#filterBatch").selectOption(""); await page.locator("#tTotal b", { hasText: "1202" }).waitFor();
  ok(`${label}-V3 one dashboard import, dispatch confirmed with the file's own dates: 1,200 shipments, the repeated article is asked for and added as its own dispatch, 2 bad rows left out`);
  await until(async () => (await page.locator("#trackRows tr").count()) === 50, "paged at 50 rows");
  await page.locator("#filters [name=q]").fill("RGL00001000"); await page.locator("#trackRows tr", { hasText: "dispatch 2" }).waitFor();
  assert.equal(await page.locator("#trackRows tr").count(), 2); assert.match(await page.locator("#trackRows").innerText(), /Re-forwarded · dispatch 2/);
  await page.locator("#filters [name=q]").fill(""); await page.locator("#filters [name=band]").selectOption("4"); await until(async () => { const c = await page.locator("#trackRows tr td:nth-child(4)").allInnerTexts(); return c.length > 0 && c.every((x) => /Critical/.test(x)); }, "Critical-only rows");
  await page.locator("#filters [name=band]").selectOption(""); await until(async () => /Normal|Attention/.test(await page.locator("#trackRows").innerText()), "all levels again");
  await page.locator("#nextPage").click(); await page.locator("#pageInfo", { hasText: "page 2" }).waitFor();
  ok(`${label}-V4 search, aging filter, re-forwarded rows and paging`);

  // status: manual + tracking file
  await page.locator("#filters [name=q]").fill("RGL00001005"); await until(async () => (await page.locator("#trackRows tr").count()) === 1 && /RGL00001005/.test(await page.locator("#trackRows").innerText()), "single search result");
  await page.locator("#trackRows tr select").first().selectOption("delivered");
  await page.locator("#actionMsg", { hasText: "Delivered" }).waitFor();
  await page.locator("#trackRows tr", { hasText: "Delivered · Recorded by you" }).waitFor();
  page.once("dialog", (d) => d.accept()); await page.locator("#trackRows tr select").first().selectOption("transit");
  await page.locator("#trackRows tr", { hasText: "In transit · Recorded by you" }).waitFor();
  await page.locator("#filters [name=q]").fill("");
  await page.locator("#statusBox summary").click(); await page.locator("#statusFile").setInputFiles(statusFile); await page.locator("#statusMapConfirm").click();
  await page.locator("#statusPreview", { hasText: "would change" }).waitFor(); assert.match(await page.locator("#statusPreview").innerText(), /2 shipment\(s\) would change; 0 already match; 1 not in your records/);
  await page.locator("#statusGo").click(); await page.locator("#statusPreview", { hasText: "Updated 2" }).waitFor();
  await page.locator("#filters [name=q]").fill("RGL00001001"); await page.locator("#trackRows tr", { hasText: "Your tracking import" }).waitFor(); await page.locator("#filters [name=q]").fill("");
  ok(`${label}-V5 manual status shows source; closed shipment needs a confirmed correction; customer tracking file updates only matching records`);

  // export
  const dl = page.waitForEvent("download"); await page.locator("#trackExport").click(); const file = await (await dl).path();
  const csv = readFileSync(file, "utf8"); assert.match(csv, /"RGL00001000"/); assert.match(csv, /EPTrack_Live\.aspx\?ArticleIDz=RGL00001000/); assert.ok(csv.split("\r\n").length >= 1203);
  ok(`${label}-V6 CSV export of all matching records`);

  // complaint from selected delayed shipments
  await page.locator("#filters [name=band]").selectOption("4"); await until(async () => { const c = await page.locator("#trackRows tr td:nth-child(4)").allInnerTexts(); return c.length > 0 && c.every((x) => /Critical/.test(x)); }, "Critical-only rows");
  await page.locator("#trackRows tr input[type=checkbox]").nth(0).check(); await page.locator("#trackRows tr input[type=checkbox]").nth(1).check();
  await page.locator("#makeComplaint", { hasText: "for 2 pending deliveries" }).click();
  await page.waitForURL(/\/complaints\/#/); await page.locator("#cmpList .card").first().waitFor();
  assert.match(await page.locator("#cmpList .card").first().innerText(), /2 article\(s\)/); assert.match(await page.locator("#cmpList textarea").first().inputValue(), /1\. Article /);
  await audit(page, `${label} complaints draft`); await noOverflow(page, `${label} complaints`);
  await page.locator("#cmpList button", { hasText: "Approve draft" }).click(); await page.locator("#cmpMsg", { hasText: "Approved" }).waitFor();
  await page.locator('#cmpList input[name="reference"]').waitFor();
  await page.locator('#cmpList button[type=submit]').click(); // reference required by the browser, no request is sent
  assert.equal(await page.locator("#cmpList .card").first().innerText().then((t) => /Submitted \(reference recorded\)/.test(t)), false);
  await page.locator('#cmpList input[name="reference"]').fill("TEST-REF-4411"); await page.locator('#cmpList button[type=submit]').click();
  await page.locator("#cmpList", { hasText: "reference TEST-REF-4411" }).waitFor(); assert.match(await page.locator("#cmpList").innerText(), /Submitted \(reference recorded\)/);
  await page.screenshot({ path: `${evidence}/${label}-complaints.png`, fullPage: true }); await audit(page, `${label} complaints submitted`);
  ok(`${label}-V7 complaint: draft from selected shipments, approval, recorded only with the postal operator's reference`);

  // dashboard + tracking after data
  await page.goto("/dashboard/"); await page.waitForFunction(() => Number(document.querySelector("#mFollow strong")?.textContent) > 0);
  assert.match(await page.locator("#mFollow strong").innerText(), /^[1-9]/u);
  await audit(page, `${label} dashboard`); await noOverflow(page, `${label} dashboard`); await page.screenshot({ path: `${evidence}/${label}-dashboard.png`, fullPage: true });
  await page.goto("/tracking/"); await page.locator("#trackRows tr").first().waitFor(); assert.match(await page.locator("#trackNotes").innerText(), /need attention[\s\S]*Critical/u); assert.match(await page.locator("#bandChips").innerText(), /Critical/u); await audit(page, `${label} tracking with data`); await noOverflow(page, `${label} tracking data`);
  await page.screenshot({ path: `${evidence}/${label}-tracking.png`, fullPage: true });
  ok(`${label}-V8 dashboard counts what needs follow-up; aging levels and alerts are on the tracking page with data is accessible with no overflow`);
  assert.deepEqual(errors, [], `console/page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
try {
  await Promise.all([run("desktop", { width: 1280, height: 900 }), publicImport("desktop", { width: 1280, height: 900 })]);
  await Promise.all([run("mobile", { width: 390, height: 844 }), publicImport("mobile", { width: 390, height: 844 })]);
  // admin console
  await account("admin@example.com", "Site Admin");
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL: w.base }); const page = await ctx.newPage();
  await signIn(page, "admin@example.com"); await page.goto("/admin/");
  await page.locator("#userRows tr").first().waitFor(); await page.locator("#auditRows tr").first().waitFor();
  const text = await page.locator("body").innerText(); assert.match(text, /Shipments recorded/); assert.match(text, /Administrator log/); assert.match(text, /view_users/); assert.doesNotMatch(text, /RGL00123456|TEST-REF-4411|Test Receiver/);
  await audit(page, "admin"); await noOverflow(page, "admin"); await page.screenshot({ path: `${evidence}/admin.png`, fullPage: true });
  ok("V9 admin console shows counts and the administrator log, never customer shipment or complaint content");
  console.log(`TRACKING UI: ${n} checks passed`);
} catch (error) { console.error("FAIL", error); process.exitCode = 1; } finally { await browser.close(); w.stop(); rmSync(tmp, { recursive: true, force: true }); }
