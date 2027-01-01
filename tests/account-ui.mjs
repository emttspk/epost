// EPOST-004/005 customer journey in a real browser (desktop, tablet, mobile) against a LOCAL Worker. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const PORT = 8793;
const w = await startWorker({ port: PORT, name: "ui", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const evidence = evidenceFor("account-ui");
const axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
const PW = "Correct-horse-9";
let n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;
const mailClient = new Client(w.base);
const linkFor = async (email, pattern) => { const m = (await mailClient.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages.find((x) => pattern.test(x.subject)); return new URL(/https?:\/\/\S+/.exec(m.body)[0]).pathname + new URL(/https?:\/\/\S+/.exec(m.body)[0]).search; };
const audit = async (page, label) => {
  await page.evaluate(axe);
  const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).slice(0, 3).join(" | ")}`));
  if (r.length) console.log("AXE", label, JSON.stringify(r)); assert.deepEqual(r, [], `axe ${label}`);
};
const noOverflow = async (page, label) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 ? [] : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 5).map((e) => `${e.tagName}.${e.className}#${e.id} right=${Math.round(e.getBoundingClientRect().right)}`));
  assert.deepEqual(wide, [], `horizontal overflow on ${label}`);
};
async function journey(name, viewport, email) {
  const ctx = await browser.newContext({ viewport, baseURL: w.base, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on("response", (r) => { if (r.status() === 404) errors.push(`404 ${r.url()}`); }); page.on("pageerror", (e) => errors.push(`${String(e)} @ ${page.url()}`)); page.on("console", (m) => { if (m.type() === "error") errors.push(`${m.text()} @ ${page.url()}`); });
  // register
  await page.goto("/register/");
  await page.locator('[name="type"]').selectOption("individual");
  await page.locator('[name="name"]').fill(`${name} Traders`);
  await page.locator('[name="email"]').fill(email);
  await page.locator('[name="password"]').fill(PW);
  await page.locator('[name="confirm"]').fill(PW);
  await audit(page, `${name} register`); await noOverflow(page, `${name} register`);
  await page.locator('[name="terms"]').check();
  await page.locator('button[type=submit]').click();
  await page.locator("#regDone").waitFor();
  assert.match(await page.locator("#regDone").innerText(), /Application submitted successfully\. Check your email to verify your ePost account\./); await audit(page, `${name} submitted`); await noOverflow(page, `${name} submitted`);
  // sign-in refused until verified
  await page.goto("/login/");
  await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW);
  await page.locator("button[type=submit]").click();
  await page.locator(".form-status.err").waitFor();
  assert.match(await page.locator(".form-status").innerText(), /verify/i);
  assert.equal(await page.locator("#resendBox").isVisible(), true);
  ok(`${name}-U1 registration form, validation, unverified sign-in blocked with resend option`);
  // verify through the emailed link
  await page.goto(await linkFor(email, /Confirm/));
  await page.locator("#verifyNext").waitFor({ state: "visible" });
  await page.locator("#verifyNext a").click();
  await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW);
  await page.locator("button[type=submit]").click();
  await page.waitForURL("**/workspace/");
  ok(`${name}-U2 email link verifies the account and sign-in opens the workspace dashboard`);
  // dashboard: empty state, no demo numbers (EPOST-006A workspace)
  await page.locator("#mShip small", { hasText: "None recorded yet" }).waitFor({ state: "attached" }); // hidden on phones
  const first = await page.locator("main").innerText();
  assert.equal(await page.locator("#mShip small").textContent(), "None recorded yet"); assert.doesNotMatch(first, /Latest shipments|Recent activity|Shipment aging/);
  assert.doesNotMatch(first, /12,450|82,450|Demonstration data/i);
  for (const id of ["mShip", "mFollow"]) assert.equal(await page.locator(`#${id} strong`).innerText(), "0");
  for (const id of ["mRecv", "mPend"]) assert.equal(await page.locator(`#${id} strong`).innerText(), "Rs. 0");
  assert.deepEqual(await page.locator(".ws-services a").evaluateAll((a) => a.map((x) => x.dataset.service)), ["labels", "money-orders", "tracking", "complaints"]);
  assert.match(await page.locator('.ws-services a[data-service="money-orders"]').innerText(), /Prepare and print details/);
  await page.locator("#batchFile").setInputFiles("public/samples/epost-sample.csv"); await confirmImport(page); await page.locator("#importStatus", { hasText: "6 records imported" }).waitFor(); // calibration sheets live in Labels (EPOST-006C)
  await page.goto("/workspace/labels/"); await page.locator("#labelsWork summary", { hasText: "More options" }).click();
  assert.equal(await page.locator('[data-calibration="CUSTOM"]').isVisible(), false, "custom sheets need a permission (EPOST-006D)");
  for (const id of ["A4"]) {
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator(`[data-calibration="${id}"]`).click()]);
    const bytes = readFileSync(await download.path());
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-", `calibration ${id} is a PDF`);
  }
  await page.goto("/workspace/"); await page.locator("#batchPanel").waitFor(); page.once("dialog", (d) => d.accept()); await page.locator("#deleteBatch").click(); await page.locator("#importStatus", { hasText: "Batch deleted" }).waitFor();
  await audit(page, `${name} dashboard empty`); await noOverflow(page, `${name} dashboard`);
  await page.screenshot({ path: `${evidence}/${name}-dashboard-empty.png`, fullPage: true });
  ok(`${name}-U3 dashboard: four services in order, honest zero states, Money Orders available`);
  // add shipments in Tracking (synced into the account)
  await page.goto("/tracking/"); await page.waitForURL("**/workspace/tracking/"); // a signed-in customer goes straight to the module
  const old = new Date(Date.now() + 5 * 36e5 - 25 * 864e5).toISOString().slice(0, 10); // Pakistan date, as the app counts (site/ship-core.js todayPK)
  await page.locator("details:has(#trackForm) > summary").click();
  await page.locator('input[name="article"]').fill("RGL00000901"); await page.locator('input[name="booked"]').fill(old); await page.locator('input[name="amount"]').fill("3200");
  await page.locator("#trackForm button[type=submit]").click();
  await page.locator("#trackRows tr", { hasText: "RGL00000901" }).waitFor();
  await page.waitForTimeout(1500);
  await page.goto("/workspace/");
  await page.locator("#mShip strong", { hasText: "1" }).waitFor();
  assert.equal(await page.locator("#mPend strong").innerText(), "Rs. 3,200"); assert.equal(await page.locator("#mFollow strong").innerText(), "1");
  assert.equal(await page.locator("#mShip small").textContent(), "1 awaiting delivery");
  await audit(page, `${name} dashboard data`);
  await page.screenshot({ path: `${evidence}/${name}-dashboard-data.png`, fullPage: true });
  await page.goto("/workspace/shipments/"); assert.match(await page.locator("#shipRows tr", { hasText: "RGL00000901" }).innerText(), /25 d[\s\S]*Pending/u); // the list lives in its module
  ok(`${name}-U4 shipment entered in Tracking appears on the dashboard (count, aging, pending payment)`);
  // account settings
  await page.goto("/account/"); await page.waitForFunction(() => document.querySelector("#acctEmail")?.textContent);
  await page.locator('#profileForm [name="businessName"]').fill(`${name} Traders Ltd`); await page.locator('#profileForm [name="city"]').fill("Karachi");
  await page.locator("#profileForm button[type=submit]").click();
  await page.locator("#profileForm .form-status.ok").waitFor();
  await page.reload(); await page.waitForFunction(() => document.querySelector("#acctEmail")?.textContent);
  assert.equal(await page.locator('#profileForm [name="city"]').inputValue(), "Karachi");
  await audit(page, `${name} account`); await noOverflow(page, `${name} account`);
  await page.locator('#profileForm [name="businessName"]').fill("");
  ok(`${name}-U5 business profile edits persist`);
  // label workspace sync: save a sender profile locally (what the workspace does), reload from a second browser context
  await page.goto("/app/");
  await page.waitForSelector("#noBatch");
  await page.evaluate(() => localStorage.setItem("epost-sender-profiles-v1", JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", title: "Shop", businessName: "Sync Test", senderName: "S", address: "1 Road", city: "Lahore", district: "", province: "", postalCode: "", telephone: "", email: "", custom: [] }] })));
  await page.waitForTimeout(1800);
  const ctx2 = await browser.newContext({ viewport, baseURL: w.base });
  const p2 = await ctx2.newPage();
  await p2.goto("/login/"); await p2.locator('[name="email"]').fill(email); await p2.locator('[name="password"]').fill(PW); await p2.locator("button[type=submit]").click(); await p2.waitForURL("**/workspace/");
  await p2.goto("/app/"); await p2.waitForSelector("#noBatch");
  const synced = await p2.evaluate(() => JSON.parse(localStorage.getItem("epost-sender-profiles-v1") ?? "null"));
  assert.equal(synced?.profiles?.[0]?.businessName, "Sync Test");
  ok(`${name}-U6 saved sender profile follows the account to another device`);
  // sign out clears this browser's copy
  await p2.goto("/dashboard/"); await p2.locator("#mShip small", { hasText: /\S/ }).waitFor({ state: "attached" }); await p2.locator(".ws-account > button").click(); await p2.locator("#wsSignout").click(); await p2.waitForURL((u) => u.pathname === "/");
  assert.equal(await p2.evaluate(() => localStorage.getItem("epost-sender-profiles-v1")), null);
  assert.equal((await p2.context().cookies()).length, 0);
  await p2.goto("/dashboard/"); await p2.waitForURL("**/login/**");
  ok(`${name}-U7 sign-out removes the session and the local copies; private pages redirect to sign in`);
  const real = errors.filter((e) => !/Failed to load resource.*(401|403|429)/.test(e)); if (real.length) console.log("CONSOLE", JSON.stringify(real)); assert.deepEqual(real, [], `console errors ${name}`);
  await ctx2.close();
  return { ctx, page };
}
try {
  const only = process.env.ONLY;
  const a = await journey("desktop", { width: 1280, height: 900 }, "desk@example.com");
  if (!only || only === "tablet") await journey("tablet", { width: 768, height: 1024 }, "tab@example.com");
  const m = !only || only === "mobile" ? await journey("mobile", { width: 390, height: 844 }, "mob@example.com") : undefined;
  // cross-account on the SAME browser: a different customer signing in must not receive the previous customer's local copy
  const p = a.page;
  await p.goto("/login/"); await p.locator('[name="email"]').fill("desk@example.com"); await p.locator('[name="password"]').fill(PW); await p.locator("button[type=submit]").click(); await p.waitForURL("**/workspace/");
  await p.goto("/app/"); await p.waitForSelector("#noBatch");
  assert.ok(await p.evaluate(() => localStorage.getItem("epost-sender-profiles-v1")), "desk user's profile restored");
  await p.context().clearCookies(); // session expires without a sign-out; local data from desk user remains in the browser
  const other = new Client(w.base);
  await other.req("/api/auth/register", { method: "POST", body: { email: "other@example.com", password: PW, type: "individual", name: "Other", terms: true } });
  await other.req("/api/auth/verify", { method: "POST", body: { token: /token=([\w-]+)/.exec((await mailClient.req("/api/_test/outbox?to=other@example.com")).data.messages[0].body)[1] } });
  await p.goto("/login/"); await p.locator('[name="email"]').fill("other@example.com"); await p.locator('[name="password"]').fill(PW); await p.locator("button[type=submit]").click(); await p.waitForURL("**/workspace/");
  await p.goto("/app/"); await p.waitForSelector("#noBatch");
  assert.equal(await p.evaluate(() => localStorage.getItem("epost-sender-profiles-v1")), null, "previous customer's profile must not leak");
  assert.equal(await p.evaluate(() => localStorage.getItem("epost-shipment-notebook-v1")), null);
  ok("U8 another customer on the same browser never receives the previous customer's local data");
  // admin console
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL: w.base });
  const ap = await ctxA.newPage();
  await ap.goto("/register/"); await ap.locator('[name="name"]').fill("Admin"); await ap.locator('[name="email"]').fill("admin@example.com"); await ap.locator('[name="password"]').fill(PW); await ap.locator('[name="confirm"]').fill(PW); await ap.locator('[name="terms"]').check(); await ap.locator("button[type=submit]").click(); await ap.locator("#regDone").waitFor();
  await ap.goto(await linkFor("admin@example.com", /Confirm/)); await ap.locator("#verifyNext").waitFor({ state: "visible" });
  await ap.goto("/login/"); await ap.locator('[name="email"]').fill("admin@example.com"); await ap.locator('[name="password"]').fill(PW); await ap.locator("button[type=submit]").click(); await ap.waitForURL("**/workspace/");
  await ap.goto("/admin/"); await ap.locator("#userRows tr").first().waitFor();
  assert.ok((await ap.locator("#userRows tr").count()) >= 5);
  assert.doesNotMatch(await ap.locator("body").innerText(), /RGL00000901|Sync Test/);
  await audit(ap, "admin"); await ap.screenshot({ path: `${evidence}/admin.png`, fullPage: true });
  await ap.locator("#q").fill("tab@"); await ap.locator("#search button").click(); await ap.waitForTimeout(600);
  assert.equal(await ap.locator("#userRows tr").count(), 1);
  ok("U9 administrator console lists customers, searches, hides customer records");
  const regular = await browser.newContext({ baseURL: w.base }); const rp = await regular.newPage();
  const res = await rp.goto("/admin/"); assert.match(rp.url(), /\/login\//); void res;
  // forms for recovery are accessible and usable
  for (const path of ["/login/", "/forgot/", "/reset/?token=x", "/verify/?token="]) { await rp.goto(path); await audit(rp, path); await noOverflow(rp, path); }
  ok("U10 recovery and verification pages are accessible and fit on mobile");
  void m;
  console.log(`ACCOUNT UI: ${n} checks passed`);
} catch (error) { console.error(error); console.error(w.log().slice(-800)); process.exitCode = 1; }
finally { await browser.close(); w.stop(); }
