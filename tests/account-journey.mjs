// EPOST-005A full customer acquisition journey in a real browser against a LOCAL Worker (registration open in test mode).
// Homepage -> Create free account -> verify (emailed link) -> sign in -> sender profile in the label workspace -> import fictional CSV -> preview -> PDF -> dashboard.
// Fictional data only. Nothing here touches production or any other project.
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const PORT = 8795;
const w = await startWorker({ port: PORT, name: "journey", vars: { MAIL_MODE: "outbox", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const evidence = evidenceFor("account-journey");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
const PW = "Correct-horse-9";
const EMAIL = "journey@example.com";
const csv = (rows) => Buffer.from(rows.map((row) => row.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
const HEAD = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Near by"];
const rec = (i) => [`00${i}`, `Receiver ${i}`, `0300000000${i}`, `${i} Example Road`, `RGL00000${i}`, "", `Item ${i}`, "Multan", "Punjab", "Park"];
let n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;
try {
  for (const [name, viewport] of [["desktop", { width: 1280, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const email = name === "desktop" ? EMAIL : "journey-mobile@example.com";
    const ctx = await browser.newContext({ viewport, baseURL: w.base, acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(`${String(e)} @ ${page.url()}`)); page.on("console", (m) => { if (m.type() === "error") errors.push(`${m.text()} @ ${page.url()}`); });
    // J1 homepage offers registration and sign-in prominently
    await page.goto("/");
    const cta = page.locator(".hero-account a", { hasText: "Create free account" });
    assert.equal(await cta.isVisible(), true, "hero registration button visible");
    assert.equal(await page.locator(".hero-account a", { hasText: "Sign in" }).isVisible(), true);
    const homeText = await page.locator("body").innerText();
    assert.equal(/per month|\/month|billing|subscribe now|upgrade|credit card/i.test(homeText), false, "no prices or paid-plan wording on the homepage");
    assert.match(homeText, /free/i);
    await page.screenshot({ path: `${evidence}/${name}-home.png` });
    await cta.click(); await page.waitForURL("**/register/");
    ok(`${name}-J1 homepage -> Create free account opens registration`);
    // J2 register + verify + sign in
    await page.locator('[name="type"]').selectOption("business");
    await page.locator('[name="name"]').fill("Journey Traders");
    await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW); await page.locator('[name="confirm"]').fill(PW);
    await page.locator('[name="terms"]').check(); await page.locator("button[type=submit]").click();
    await page.locator(".form-status.ok").waitFor();
    const mails = (await new Client(w.base).req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages;
    const link = /https?:\/\/\S+/.exec(mails.find((m) => /Confirm/.test(m.subject)).body)[0];
    await page.goto(new URL(link).pathname + new URL(link).search);
    await page.locator("#verifyNext a").click();
    await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW); await page.locator("button[type=submit]").click();
    await page.waitForURL("**/dashboard/");
    ok(`${name}-J2 register, confirm by emailed link, sign in`);
    // J3 sender profile created in the real label workspace form
    await page.goto("/app/"); await page.waitForSelector(".topbar");
    await page.locator('[data-view="upload"]').first().click();
    await page.locator("#workbook").setInputFiles({ name: "fictional.csv", mimeType: "text/csv", buffer: csv([HEAD, rec(1), rec(2), rec(3)]) });
    await page.locator("#applyMapping").waitFor();
    await page.locator('[data-view="profiles"]').first().click();
    for (const [field, value] of Object.entries({ title: "Main shop", senderName: "Journey Sender", address: "5 Sample Road", city: "Lahore" })) await page.locator(`#profileForm [name="${field}"]`).fill(value);
    await page.locator("#profileForm button.primary").click();
    await page.locator("#profileBack").click();
    ok(`${name}-J3 sender profile saved in the label workspace`);
    // J4 import fictional CSV, preview, PDF
    await page.locator("#applyMapping").click();
    await page.locator('[data-view="preview"]').first().click();
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet canvas[data-barcode]")].every((c) => !c.dataset.source || c.dataset.verified === "true"));
    assert.equal((await page.locator('.sheet .label[data-label-index="0"] .footer-sender').innerText()).trim(), "Journey Sender");
    await page.locator('[data-view="print"]').first().click();
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.locator("#savePdf").click()]);
    assert.match(download.suggestedFilename(), /^epost-labels-/);
    ok(`${name}-J4 CSV imported, labels previewed with the saved sender, PDF produced`);
    // J5 dashboard reflects profile + label activity (counts only)
    await page.waitForTimeout(1500);
    await page.goto("/dashboard/");
    await page.locator("#sProfiles b", { hasText: "1" }).waitFor();
    await page.locator("#sLabels b", { hasText: "3" }).waitFor();
    assert.match(await page.locator("#recent").innerText(), /label/i);
    await page.screenshot({ path: `${evidence}/${name}-dashboard.png`, fullPage: true });
    ok(`${name}-J5 dashboard shows the sender profile and the 3 prepared labels`);
    const real = errors.filter((e) => !/Failed to load resource.*(401|403|429)/.test(e)); assert.deepEqual(real, [], `console errors ${name}`);
    await ctx.close();
  }
  console.log(`ACCOUNT JOURNEY: ${n} checks passed`);
} catch (error) { console.error(error); console.error(w.log().slice(-800)); process.exitCode = 1; }
finally { await browser.close(); w.stop(); }
