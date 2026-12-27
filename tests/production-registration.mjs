// EPOST-005A-CLOSE controlled PRODUCTION registration test, driven through the real website in a real browser.
// Env: TEST_EMAIL (owner-approved address; never written to Git), RESEND_READ_KEY (reads the delivery record of OUR OWN sent messages only),
//      TARGET_URL (default https://epost.pk). Passwords are generated here, kept in memory and never printed.
// Flow: register -> real email delivered -> confirm link -> welcome email -> sign in -> sign out -> forgot password -> reset email delivered
//       -> reset link -> old password refused / new password works -> delete the test account (leaves nothing behind).
import { chromeExecutable } from "./lib/chrome.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";

const base = (process.env.TARGET_URL ?? "https://epost.pk").replace(/\/$/, "");
const email = process.env.TEST_EMAIL, rk = process.env.RESEND_READ_KEY;
if (!email || !rk) throw new Error("TEST_EMAIL and RESEND_READ_KEY are required");
const pwd = () => `Aa1-${randomBytes(12).toString("base64url")}`;
const PW1 = pwd(), PW2 = pwd();
const startedAt = Date.now() - 60000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;
async function resend(path) {
  await sleep(650);
  const r = await fetch(`https://api.resend.com${path}`, { headers: { Authorization: `Bearer ${rk}` } });
  assert.equal(r.status, 200, `provider ${path.split("?")[0]} -> ${r.status}`);
  return r.json();
}
/** Waits for OUR message to the approved address with a subject, until the provider reports it delivered. */
async function delivered(subject, seconds = 150) {
  let last = "not-found";
  for (let i = 0; i < seconds / 4; i++) {
    const list = (await resend("/emails?limit=25")).data ?? [];
    const m = list.find((e) => JSON.stringify(e.to).toLowerCase().includes(email.toLowerCase()) && subject.test(e.subject) && Date.parse(e.created_at) >= startedAt && !seen.has(e.id));
    if (m) { last = m.last_event; if (last === "delivered") { seen.add(m.id); return m; } if (["bounced", "failed", "suppressed", "complained"].includes(last)) throw new Error(`message ended as ${last}`); }
    await sleep(4000);
  }
  throw new Error(`message matching ${subject} not delivered in time (last: ${last})`);
}
const seen = new Set();
const linkIn = async (id) => { const m = await resend(`/emails/${id}`); const url = /https:\/\/[^\s"'<>]+/.exec(m.text ?? ""); assert.ok(url, "link in email"); const u = new URL(url[0]); assert.equal(u.origin, base, "link points at the production site"); return u.pathname + u.search; };

const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL: base });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  const signIn = async (pw) => { await page.goto("/login/"); await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(pw); await page.locator("button[type=submit]").click(); };

  // 1 registration through the real form
  await page.goto("/register/");
  await page.waitForTimeout(1500);
  assert.equal(await page.locator("#regClosed").isHidden(), true, "registration form is available for the controlled test");
  await page.locator('[name="type"]').selectOption("individual");
  await page.locator('[name="name"]').fill("Controlled Test");
  await page.locator('[name="email"]').fill(email);
  await page.locator('[name="password"]').fill(PW1); await page.locator('[name="confirm"]').fill(PW1);
  await page.locator('[name="terms"]').check();
  await page.locator("button[type=submit]").click();
  await page.locator("#regDone").waitFor({ timeout: 30000 }); assert.equal(await page.locator("#regEmail").innerText(), email); assert.equal(await page.locator("#regMail").isHidden(), true);
  ok("P1 registration accepted on production for the approved address");
  // 2 real delivery + confirmation
  const confirm = await delivered(/Confirm your email/);
  ok("P2 confirmation email delivered to the approved address (provider status: delivered)");
  await signIn(PW1);
  await page.locator(".form-status.err").waitFor();
  assert.match(await page.locator(".form-status").innerText(), /verify/i);
  ok("P3 sign-in refused until the address is confirmed");
  await page.goto(await linkIn(confirm.id));
  await page.locator("#verifyNext").waitFor({ state: "visible", timeout: 30000 });
  ok("P4 confirmation link verifies the account");
  await delivered(/Welcome to ePost/);
  ok("P5 welcome email delivered");
  // 3 sign in, dashboard, sign out
  await signIn(PW1);
  await page.waitForURL("**/dashboard/", { timeout: 30000 });
  await page.locator("#sTotal b").waitFor();
  assert.match(await page.locator("#hello").innerText(), /Controlled Test/);
  await page.locator("#signout").click(); await page.waitForURL((u) => u.pathname === "/");
  ok("P6 sign-in opens the dashboard; sign-out returns to the homepage");
  // 4 password recovery
  await page.goto("/forgot/");
  await page.locator('[name="email"]').fill(email); await page.locator("button[type=submit]").click();
  await page.locator(".form-status.ok").waitFor({ timeout: 30000 });
  const reset = await delivered(/Reset your ePost\.pk password/);
  ok("P7 password-recovery email delivered");
  await page.goto(await linkIn(reset.id));
  await page.locator('[name="password"]').fill(PW2); await page.locator("button[type=submit]").click();
  await page.locator(".form-status.ok").waitFor({ timeout: 30000 });
  ok("P8 reset link changes the password");
  await signIn(PW1);
  await page.locator(".form-status.err").waitFor();
  await signIn(PW2); await page.waitForURL("**/dashboard/", { timeout: 30000 });
  ok("P9 old password refused, new password signs in");
  // 5 clean-up: delete the test account through the product's own deletion endpoint
  const del = await page.evaluate(async (pw) => { const r = await fetch("/api/me/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) }); return r.status; }, PW2);
  assert.equal(del, 200);
  await signIn(PW2); await page.locator(".form-status.err").waitFor();
  ok("P10 test account deleted; its address can no longer sign in");
  assert.deepEqual(errors, [], "no page errors");
  console.log(`PRODUCTION REGISTRATION: ${n} checks passed`);
} catch (error) { console.error(String(error?.message ?? error).replace(/re_[A-Za-z0-9_]+/g, "re_***")); process.exitCode = 1; }
finally { await browser.close(); }
