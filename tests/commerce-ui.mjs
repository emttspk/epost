// EPOST-MO-005 browser journeys on a LOCAL Worker, or private staging with TARGET_URL: locked modules, limit popup, duplicate file, plan page,
// business registration and identity, administrator plan dialog. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const REMOTE = process.env.TARGET_URL?.replace(/\/$/, ""), PORT = 8862, headers = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {} } : await startWorker({ port: PORT, name: "commerce-ui", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const PW = "Correct-horse-9", RUN = Math.random().toString(36).slice(2, 7), evidence = evidenceFor("commerce");
const mail = new Client(w.base, headers);
if (REMOTE) assert.equal((await mail.req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
const outbox = async (email) => (await mail.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages;
let n = 0; const ok = (id) => { n++; console.log(`PASS ${id}`); };
const HEAD = "Order ID,Name,Cell #,Address,City,Province,Tracking Number,COD,Product";
const csv = (count, note = "Item") => Buffer.from([HEAD, ...Array.from({ length: count }, (_, i) => `O-${i},Sample Receiver ${i},0300000${String(1000 + i)},Street ${i} Example,Lahore,Punjab,RGL${String(10000000 + i)},0,${note}`)].join("\r\n"));
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
async function open(email, extra = {}) {
  const ctx = await browser.newContext({ baseURL: w.base, acceptDownloads: true, extraHTTPHeaders: REMOTE ? { ...headers, "x-test-client-ip": Client.randomIp() } : headers, ...extra });
  await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed ?? 0) + 1; }; });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(`${e} @ ${page.url()}`)); page.on("console", (m) => { if (m.type() === "error" && !/cloudflareinsights|status of (401|403|409)/u.test(m.text())) errors.push(`${m.text()} @ ${page.url()}`); });
  return { ctx, page, errors };
}
async function register(page, email, business) {
  await page.goto("/register/");
  if (business) await page.locator('[name="type"]').selectOption("business");
  await page.locator('[name="name"]').fill(business ?? "Sample Person"); await page.locator('[name="email"]').fill(email);
  if (business) {
    assert.match(await page.locator("#bizFields").innerText(), /business name cannot be changed after registration[\s\S]*require administrator approval/u);
    for (const [k, v] of [["address", "Shop 1, Sample Market"], ["city", "Lahore"], ["phone", "03000000000"]]) await page.locator(`[name="${k}"]`).fill(v);
  } else assert.equal(await page.locator("#bizFields").isVisible(), false);
  await page.locator('[name="password"]').fill(PW); await page.locator('[name="confirm"]').fill(PW); await page.locator('[name="terms"]').check();
  await page.locator("button[type=submit]").click(); await page.locator("#regDone").waitFor();
  const link = /https?:\/\/\S+token=[\w-]+/u.exec((await outbox(email))[0].body)[0];
  await page.goto(new URL(link).pathname + new URL(link).search); await page.locator(".form-status.ok").waitFor();
  await page.goto("/login/"); await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW); await page.locator("button[type=submit]").click(); await page.waitForURL("**/workspace/");
}
const audit = async (page, label) => { await page.evaluate(axe); assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).slice(0, 3).join(" | ")}`)), [], `axe ${label}`); };
const upload = async (page, name, buffer) => { await page.goto("/workspace/"); await page.locator("#batchFile:not([disabled])").waitFor({ state: "attached" }); await page.locator("#batchFile").setInputFiles({ name, mimeType: "text/csv", buffer }); };

try {
  const free = await open(), page = free.page;
  await register(page, `free-ui-${RUN}@example.com`);
  await page.locator("#mShip small", { hasText: "Paid plans" }).waitFor({ state: "attached" }); assert.match(await page.locator(".ws-services").innerText(), /0 \/ 1,000 this month[\s\S]*Paid plans only/u);
  assert.deepEqual(await page.locator(".ws-status > a").evaluateAll((a) => a.map((x) => [x.id, x.classList.contains("ws-locked-link")])), [["mShip", true], ["mRecv", true], ["mPend", true], ["mFollow", true]]);
  assert.deepEqual(await page.locator(".ws-nav a").evaluateAll((a) => a.map((x) => [x.dataset.ws, x.classList.contains("ws-locked-link")])), [["dashboard", false], ["labels", false], ["money-orders", false], ["tracking", true], ["complaints", true], ["shipments", true], ["payments", true], ["settings", false]]);
  await audit(page, "free dashboard"); await page.screenshot({ path: `${evidence}/free-dashboard.png`, fullPage: true });
  for (const module of ["tracking", "complaints", "shipments", "payments"]) { await page.goto(`/workspace/${module}/`); await page.locator(".ws-lockbox").waitFor(); assert.match(await page.locator("#ws-main").innerText(), /Available on paid plans\./u); assert.equal(await page.locator("#ws-main > :not(.ws-lockbox):visible").count(), 0, module); }
  await audit(page, "locked module"); await page.screenshot({ path: `${evidence}/free-locked.png`, fullPage: true });
  await page.locator(".ws-lockbox a").click(); await page.waitForURL("**/workspace/plan/"); await page.locator("#planTable table").waitFor();
  assert.match(await page.locator("#planTable").innerText(), /PKR 1,500 per month[\s\S]*PKR 2,500 per month[\s\S]*PKR 15,000 per month/u); assert.match(await page.locator("#fairUse").innerText(), /fair-use/u);
  await page.locator("#upgradePlan").selectOption("premium"); await page.locator("#upgradeForm button").click(); await page.locator("#upgradeMsg", { hasText: "Premium" }).waitFor();
  await audit(page, "plan page"); await page.screenshot({ path: `${evidence}/free-plan.png`, fullPage: true });
  ok("U01 a free customer sees locks and the notice on paid modules, the plan comparison and Request upgrade");

  await upload(page, "orders.csv", csv(26)); await confirmImport(page); await page.locator("#importStatus", { hasText: "26 records imported" }).waitFor();
  await page.goto("/workspace/labels/"); await page.locator("#labelsWork").waitFor(); await page.locator("#senderEdit").click();
  for (const [k, v] of Object.entries({ title: "Main", senderName: "Sample Sender", address: "5 Example Road", city: "Lahore", telephone: "03000000009" })) await page.locator(`#senderForm [name="${k}"]`).fill(v);
  await page.locator("#senderForm button[type=submit]").click(); await page.locator("#labelsPdf:not([disabled])").waitFor().catch(async (e) => { console.log("DBG", await page.locator("#labelsWork").innerText(), free.errors, await page.locator("dialog").allInnerTexts()); throw e; });
  await page.locator("#labelsPdf").click(); await page.locator("#moPopup").waitFor(); assert.match(await page.locator("#moPopup").innerText(), /up to 25 labels[\s\S]*26/u);
  await page.screenshot({ path: `${evidence}/free-limit.png` }); await page.locator("#moPopup button").click();
  await page.locator("#labelRecords tbody input[type=checkbox]").first().uncheck(); await page.locator("#labelsCount", { hasText: "25 labels" }).waitFor();
  const used = async () => (await page.evaluate(async () => (await (await fetch("/api/me/plan")).json()).usage.labels));
  for (const round of [1, 2]) { await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.locator("#labelsPdf").click()]); assert.equal(await used(), 25, `round ${round}`); }
  ok("U02 a job over the plan's batch limit opens a popup and prints nothing; printing the same labels again is not counted");

  await upload(page, "orders.csv", csv(3, "Corrected")); await page.locator("#openExisting").waitFor();
  assert.match(await page.locator("#importStatus").innerText(), /This file is already in your records/u);
  await page.locator("#openExisting").click(); await page.locator("#importStatus", { hasText: "is the current batch" }).waitFor(); assert.equal(await page.locator("#batchCount").innerText(), "26 records");
  await upload(page, "renamed.csv", csv(26)); await page.locator("#importStatus", { hasText: "This file is already in your records" }).waitFor();
  await upload(page, "orders-corrected.csv", csv(3, "Corrected")); await confirmImport(page); await page.locator("#importStatus", { hasText: "3 records imported" }).waitFor();
  assert.deepEqual(free.errors, []); await free.ctx.close();
  ok("U03 the same name or content is refused with Open existing batch; a corrected file under a new name imports");

  const shop = await open(), sp = shop.page, shopMail = `shop-ui-${RUN}@example.com`;
  await register(sp, shopMail, "Sample Traders Fictional");
  await sp.goto("/workspace/settings/"); await sp.locator("#bizSummary", { hasText: "Request profile change" }).waitFor();
  assert.equal(await sp.locator('#profileForm [name="name"]').getAttribute("readonly"), "");
  await sp.locator("#senders").scrollIntoViewIfNeeded(); await sp.locator("#senderEdit").click(); await sp.waitForFunction(() => document.querySelector('#senderForm [name="senderName"]')?.readOnly);
  assert.equal(await sp.locator('#senderForm [name="senderName"]').inputValue(), "Sample Traders Fictional"); assert.equal(await sp.locator('#senderForm [name="address"]').inputValue(), "Shop 1, Sample Market");
  await sp.locator("#senderForm button", { hasText: "Cancel" }).click();
  await sp.locator("#bizSummary").click(); await sp.locator('#bizForm [name="address"]').fill("Shop 9, New Market"); await sp.locator("#bizForm button").click();
  await sp.locator("#bizForm .form-status.ok").waitFor(); await audit(sp, "business settings"); await sp.screenshot({ path: `${evidence}/business-settings.png`, fullPage: true });
  ok("U04 registration shows the notice; name and sender identity are read-only; a change is requested, not applied");

  const admin = await open(), ap = admin.page;
  await register(ap, "admin@example.com").catch(async () => { await ap.goto("/login/"); await ap.locator('[name="email"]').fill("admin@example.com"); await ap.locator('[name="password"]').fill(PW); await ap.locator("button[type=submit]").click(); await ap.waitForURL("**/workspace/"); });
  await ap.goto("/admin/"); await ap.locator("#planRows tr").nth(4).waitFor(); await ap.locator("#changeRows button", { hasText: "Approve" }).first().waitFor();
  assert.match(await ap.locator("#changeRows").innerText(), /Shop 1, Sample Market[\s\S]*Shop 9, New Market/u);
  ap.once("dialog", (d) => d.accept()); await ap.locator("#changeRows button", { hasText: "Approve" }).first().click(); await ap.locator("#changeMsg", { hasText: "notified" }).waitFor();
  await ap.locator("#userRows tr", { hasText: shopMail }).getByRole("button", { name: "Plan and usage" }).click();
  await ap.locator('#subForm [name="plan"]').selectOption("business"); await ap.locator("#subForm button[type=submit]").click(); await ap.locator("#subMsg", { hasText: "Business" }).waitFor();
  await ap.screenshot({ path: `${evidence}/admin-plan.png` }); await ap.locator("#subClose").click(); await audit(ap, "admin console");
  assert.deepEqual(admin.errors, []);
  await sp.goto("/workspace/payments/"); await sp.locator(".ws-nav a").first().waitFor(); await sp.waitForTimeout(1000); assert.equal(await sp.locator(".ws-lockbox").count(), 0);
  await sp.goto("/workspace/plan/"); await sp.locator("#planNow", { hasText: "Business" }).waitFor();
  assert.deepEqual(shop.errors, []);
  ok("U05 the administrator approves the change and activates Business; the customer's modules unlock");

  { // U6 the administrator's "Clear my records" button (customers never see it)
    const boss = await open(); await boss.page.goto("/login/"); await boss.page.locator('[name="email"]').fill("admin@example.com"); await boss.page.locator('[name="password"]').fill(PW); await boss.page.locator("button[type=submit]").click(); await boss.page.waitForURL("**/workspace/**");
    await boss.page.goto("/workspace/settings/"); await boss.page.locator("#clearBox").waitFor(); await audit(boss.page, "clear records");
    await boss.page.locator('#clearForm [name="password"]').fill(PW); await boss.page.locator("#clearForm button").click(); await boss.page.locator("#clearForm .form-status", { hasText: "tick the box" }).waitFor();
    await boss.page.locator('#clearForm [name="sure"]').check(); await boss.page.locator("#clearForm button").click(); await boss.page.locator("#clearForm .form-status.ok", { hasText: "records were cleared" }).waitFor();
    assert.deepEqual(boss.errors, []); await boss.ctx.close();
    const plain = await open(); await register(plain.page, `free-clear-${RUN}@example.com`); await plain.page.goto("/workspace/settings/"); await plain.page.waitForFunction(() => document.querySelector("#acctEmail")?.textContent); await plain.page.waitForTimeout(800); assert.equal(await plain.page.locator("#clearBox").isVisible(), false); await plain.ctx.close();
    ok("U6 the administrator clears their own records from Settings after ticking and entering the password; customers do not see the button");
  }

  console.log(`COMMERCE UI: ${n} checks passed${REMOTE ? " (remote)" : ""}`);
} finally { await browser.close(); w.stop(); }
