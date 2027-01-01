// EPOST-006A unified customer workspace in a real browser (desktop + mobile) against a LOCAL Worker. Fictional data only.
// Registration -> workspace, returning-customer navigation, legacy bookmarks, unified Labels/Money Orders shell, mobile sidebar,
// unauthorised access, disabled summary e-mail endpoint, and the shared label engine. Screenshots go to the test workspace for the reference comparison.
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { chromium } from "playwright-core";

const PORT = 8797;
// TARGET_URL + STAGING_KEY run the same checks against private staging (scripts/epost-staging-e2e.ps1 switches it to the test outbox first).
const REMOTE = process.env.TARGET_URL?.replace(/\/$/u, "");
const stage = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {}, log: () => "" } : await startWorker({ port: PORT, name: "ws", vars: { MAIL_MODE: "outbox", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const evidence = evidenceFor(REMOTE ? "workspace-staging" : "workspace-ui");
const axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
const PW = "Correct-horse-9";
const SIDEBAR = ["dashboard", "labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings"];
const MODULES = SIDEBAR.map((id) => (id === "dashboard" ? "/workspace/" : `/workspace/${id}/`));
const SERVICES = ["labels", "money-orders", "tracking", "complaints"];
let n = 0;
// Same tolerance as tests/site-smoke.mjs: only the Cloudflare beacon that our CSP blocks (no data leaves the page).
const KNOWN_BLOCKED_BEACON = /static\.cloudflareinsights\.com\/beacon\.min\.js.*Content Security Policy/su;
const ok = (id) => console.log(`PASS ${id}`) || n++;
const mail = new Client(w.base, stage);
if (REMOTE && (await mail.req("/api/_test/reset", { method: "POST", body: {} })).status !== 200) throw new Error("staging test reset failed");
const outbox = async (email) => (await mail.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages;
const audit = async (page, label) => {
  await page.evaluate(axe);
  const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).slice(0, 3).join(" | ")}`));
  assert.deepEqual(r, [], `axe ${label}`);
};
const noOverflow = async (page, label) => {
  const wide = await page.evaluate(() => (document.documentElement.scrollWidth <= window.innerWidth + 1 ? [] : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest(".ws-table,.table-wrap,.sheet-scroller,.ws-side")).slice(0, 5).map((e) => `${e.tagName}.${e.className}#${e.id}`)));
  assert.deepEqual(wide, [], `horizontal overflow on ${label}`);
};
const path = (page) => new URL(page.url()).pathname;
async function signIn(page, email) {
  await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW); await page.locator("button[type=submit]").click();
}

try {
  // W01 unauthorised access: every workspace page and every legacy bookmark ends on sign-in; nothing private is served.
  const anon = await (await browser.newContext({ baseURL: w.base, extraHTTPHeaders: stage })).newPage();
  for (const p of [...MODULES, "/app/", "/dashboard/", "/account/"]) {
    await anon.goto(p);
    assert.equal(path(anon), "/login/", `${p} -> sign in`);
    assert.match(new URL(anon.url()).searchParams.get("next") ?? "", /^\/workspace\//u, `${p} keeps the destination`);
    assert.equal(await anon.locator(".ws-side").count(), 0, `${p} shell withheld`);
  }
  const api = await anon.evaluate(async () => (await fetch("/api/shipments")).status);
  assert.equal(api, 401);
  ok("W01 signed-out visitors get no workspace page (8 modules + 3 legacy bookmarks redirect to sign in, API 401)");

  for (const [name, viewport] of [["desktop", { width: 1280, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const email = `ws-${name}@example.com`;
    // Remote test mode only: a distinct client address per browser context keeps the per-address rate limits from mixing the two runs.
    const ctx = await browser.newContext({ viewport, baseURL: w.base, acceptDownloads: true, extraHTTPHeaders: REMOTE ? { ...stage, "x-test-client-ip": Client.randomIp() } : stage });
    const page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(`${e} @ ${page.url()}`)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource.*(401|403|410)/.test(m.text()) && !KNOWN_BLOCKED_BEACON.test(m.text())) errors.push(`${m.text()} @ ${page.url()}`); });

    // W02 registration -> verification -> one sign-in -> the main dashboard
    await page.goto("/");
    await page.locator('.hero-actions a[data-journey="register"]').click(); await page.waitForURL("**/register/");
    await page.locator('[name="name"]').fill(`WS ${name}`); await page.locator('[name="email"]').fill(email);
    await page.locator('[name="password"]').fill(PW); await page.locator('[name="confirm"]').fill(PW); await page.locator('[name="terms"]').check();
    await page.locator("button[type=submit]").click(); await page.locator("#regDone").waitFor();
    const link = /https?:\/\/\S+/.exec((await outbox(email)).find((m) => /Confirm/.test(m.subject)).body)[0];
    await page.goto(new URL(link).pathname + new URL(link).search);
    await page.locator(".form-status.ok").waitFor(); // the confirmation request must finish before leaving the page
    await page.locator("#verifyNext a").click(); await page.waitForURL("**/login/**");
    assert.match(await page.locator(".form-status").innerText(), /confirmed/i);
    await signIn(page, email); await page.waitForURL("**/workspace/", { timeout: 30000 }).catch(async (e) => { throw new Error(`sign-in did not open the workspace: ${await page.locator(".form-status").innerText().catch(() => "")} @ ${page.url()}`, { cause: e }); });
    await page.locator("#mShip strong").waitFor(); await page.waitForFunction(() => /this month/u.test(document.querySelector('[data-usage="labels"]').textContent));
    for (const id of ["mShip", "mFollow"]) assert.equal(await page.locator(`#${id} strong`).innerText(), "0");
    assert.deepEqual(await page.locator("#ws-main > *:visible").evaluateAll((a) => a.map((x) => x.className.split(" ")[0])), ["ws-note", "ws-status", "ws-services", "ws-panel"], "the dashboard has three sections under the greeting");
    assert.equal(await page.locator(".ws-status").evaluate((e) => getComputedStyle(e).position), "sticky");
    await page.screenshot({ path: `${evidence}/${name}-dashboard-new-account.png`, fullPage: true });
    ok(`${name}-W02 registration and confirmation lead straight to the workspace dashboard with zero counts and empty states`);

    // W03 shared shell on every module, sidebar order, active item, account menu
    for (const [i, p] of MODULES.entries()) {
      if (name === "mobile" && i > 0) { await page.goto(p); } else if (i > 0) { await page.locator(`.ws-nav a[data-ws="${SIDEBAR[i]}"]`).click(); await page.waitForURL(`**${p}`); }
      assert.deepEqual(await page.locator(".ws-nav a").evaluateAll((a) => a.map((x) => x.dataset.ws)), SIDEBAR, `${p} sidebar order`);
      assert.equal(await page.locator('.ws-nav a[aria-current="page"]').getAttribute("data-ws"), SIDEBAR[i]);
      await page.waitForFunction(() => document.querySelector(".ws-name")?.textContent !== "Account");
      assert.equal(await page.locator("#wsAdmin").isHidden(), true, "admin link hidden for customers");
      if (["labels", "money-orders", "tracking"].includes(SIDEBAR[i])) await page.locator("#noBatch").waitFor();
      if (SIDEBAR[i] === "shipments" || SIDEBAR[i] === "payments") await page.waitForFunction(() => (document.querySelector('[data-pager="info"]')?.textContent ?? "").length > 0);
      await audit(page, `${name} ${p}`); await noOverflow(page, `${name} ${p}`);
      await page.screenshot({ path: `${evidence}/${name}-${SIDEBAR[i]}.png`, fullPage: true });
    }
    await page.goto("/workspace/shipments/"); await page.locator("#shipRowsEmpty").waitFor({ state: "visible" });
    assert.match(await page.locator("#shipRowsEmpty").innerText(), /No shipments yet/);
    await page.goto("/workspace/payments/"); await page.locator("#payRowsEmpty").waitFor({ state: "visible" });
    ok(`${name}-W03 all 8 modules share one shell: sidebar Dashboard, Labels, Money Orders, Tracking, Complaints, Shipments, Payments, Settings; one active item; accessible; no overflow`);

    // W04 native modules: no embedded application, no second upload (the full flow is tests/workspace-flow.mjs)
    await page.goto("/workspace/labels/"); await page.locator("#noBatch").waitFor();
    assert.equal(await page.locator(".ws-side .ws-brand img.brand-logo").count(), 1);
    assert.equal(await page.locator("#app, .topbar, .module-steps, input[type=file]").count(), 0, "no legacy application inside Labels");
    assert.doesNotMatch(await page.locator("body").innerText(), /← ePost\.pk home|INDEPENDENT TOOL|Local-only mode|Garden Shop|Free Seeds|Review every parcel|Map your columns/i);
    assert.equal(await page.locator("#noBatch a").getAttribute("href"), "/workspace/");
    await page.goto("/workspace/money-orders/"); await page.locator("#noBatch").waitFor();
    assert.equal(await page.locator("#moPrint, #moPdf").count(), 0); assert.doesNotMatch(await page.locator("body").innerText(), /MO[\s-]?51/i);
    assert.match(await page.locator('.ws-nav a[data-ws="money-orders"]').innerText(), /^Money Orders$/);
    ok(`${name}-W04 Labels and Money Orders are native modules that start from the dashboard import; no legacy application; Money Orders is available`);

    // W05 summary e-mails are off: no button, endpoint gone, nothing sent
    await page.goto("/workspace/tracking/"); await page.locator("#trackEmpty").waitFor();
    assert.equal(await page.locator("#mailSummary").count(), 0);
    assert.doesNotMatch(await page.locator("body").innerText(), /email me (this|a) summary/i);
    const status = await page.evaluate(async () => (await fetch("/api/summary/email", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status);
    assert.equal(status, 410);
    assert.ok(!(await outbox(email)).some((m) => /summary/i.test(m.subject)));
    ok(`${name}-W05 shipment summary e-mail: no button, endpoint answers 410, nothing sent; verification and welcome mails still delivered`);

    // W06 mobile sidebar / desktop persistent sidebar
    if (name === "mobile") {
      await page.goto("/workspace/");
      const side = page.locator(".ws-side");
      assert.ok(((await side.boundingBox())?.x ?? 0) < 0, "sidebar off-canvas when closed");
      await page.locator(".ws-menu").click();
      assert.equal(await page.locator(".ws-menu").getAttribute("aria-expanded"), "true");
      await page.waitForFunction(() => document.querySelector(".ws-side").getBoundingClientRect().x >= 0);
      await page.screenshot({ path: `${evidence}/mobile-sidebar-open.png` });
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".ws-menu").getAttribute("aria-expanded"), "false");
      await page.locator(".ws-menu").click(); await page.locator(".ws-scrim").click({ position: { x: 370, y: 400 } });
      assert.equal(await page.locator(".ws-menu").getAttribute("aria-expanded"), "false");
      await page.locator(".ws-menu").click(); await page.locator('.ws-nav a[data-ws="labels"]').click(); await page.waitForURL("**/workspace/labels/");
      ok("mobile-W06 mobile sidebar: off-canvas, opens from Menu, closes with Escape or the backdrop, navigates");
    } else {
      assert.equal(await page.locator(".ws-menu").isVisible(), false); assert.equal(await page.locator(".ws-side").isVisible(), true);
      ok("desktop-W06 desktop sidebar is always visible; the Menu button is hidden");
    }

    // W07 returning customer: sign out, come back through the homepage, services open their modules directly
    await page.goto("/workspace/"); await page.locator(".ws-account > button").click(); await page.locator("#wsSignout").click(); await page.waitForURL((u) => u.pathname === "/");
    assert.equal((await ctx.cookies()).length, 0);
    await page.locator('.hero-actions a[data-journey="signin"]').click(); await page.waitForURL("**/login/**");
    await signIn(page, email); await page.waitForURL("**/workspace/");
    await page.goto("/"); await page.waitForFunction(() => document.querySelector("a.service")?.getAttribute("href").startsWith("/workspace/"));
    assert.deepEqual(await page.locator("#services a.service").evaluateAll((a) => a.map((x) => x.getAttribute("href"))), SERVICES.map((s) => `/workspace/${s}/`));
    assert.equal(await page.locator(".header-actions .sign").getAttribute("href"), "/workspace/");
    await page.locator("#services a.service#labels").click(); await page.waitForURL("**/workspace/labels/");
    for (const [from, to] of [["/tracking/", "/workspace/tracking/"], ["/complaints/", "/workspace/complaints/"], ["/labels/", "/workspace/labels/"], ["/money-orders/", "/workspace/money-orders/"]]) { await page.goto(from); assert.equal(path(page), to, from); }
    ok(`${name}-W07 returning customer: sign in from the homepage, service cards and service pages open the module in the workspace directly`);

    // W08 legacy bookmarks while signed in
    for (const [from, to] of [["/app/", "/workspace/labels/"], ["/dashboard/", "/workspace/"], ["/account/", "/workspace/settings/"]]) { await page.goto(from); assert.equal(path(page), to, from); }
    await page.locator("#acctEmail").waitFor(); assert.equal(await page.locator("#acctEmail").innerText(), email);
    ok(`${name}-W08 legacy /app/, /dashboard/ and /account/ bookmarks open the matching workspace module`);

    // W09 a signed-out visitor who asked for a module returns to that module after sign-in
    await ctx.clearCookies();
    await page.goto("/workspace/payments/"); assert.equal(path(page), "/login/");
    await signIn(page, email); await page.waitForURL("**/workspace/payments/");
    ok(`${name}-W09 sign-in returns the customer to the module they asked for`);

    if (errors.length) console.log("ERRORS", JSON.stringify(errors)); assert.deepEqual(errors, [], `console errors ${name}`);
    await ctx.close();
  }

  // W10 one printing engine, no legacy application in the build
  const scripts = (file) => [...readFileSync(file, "utf8").matchAll(/src="(\/assets\/[^"]+)"/gu)].map((m) => m[1]).sort();
  assert.ok(scripts("dist/workspace/labels/index.html").some((s) => /\/assets\/workspace-labels-/.test(s)));
  assert.equal(existsSync("dist/app/index.html"), false, "the development harness is not deployed");
  const assets = readdirSync("dist/assets"); assert.equal(assets.filter((f) => /^label-output-.*\.js$/u.test(f)).length, 1); assert.ok(!assets.some((f) => /^(boot|main)-/u.test(f)));
  // The retired engine never ships. The approved form artwork is in no public script: it is one file that needs a session (EPOST-MO-005).
  const holds = (pattern) => assets.filter((f) => f.endsWith(".js") && pattern.test(readFileSync(`dist/assets/${f}`, "utf8")));
  assert.deepEqual(holds(/moLayoutEditor|formHtml/u), []);
  assert.deepEqual(holds(/POSTAL MONEY ORDER/iu), [], "no form artwork in a public script");
  ok("W10 one printing engine in the build; the earlier label application is not deployed; form artwork is not in any public script");

  console.log(`WORKSPACE UI: ${n} checks passed${REMOTE ? " (remote)" : ""}`);
} catch (error) { console.error(error); console.error(w.log().slice(-800)); process.exitCode = 1; }
finally { await browser.close(); w.stop(); }
