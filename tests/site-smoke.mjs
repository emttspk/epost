import { chromeExecutable } from "./lib/chrome.mjs";
// EPOST-003 website acceptance: responsive layout, navigation, forms, availability indicators, accessibility, privacy, legacy-text audit,
// and (with SITE_URL) staging/production consistency. Serves ./dist (run `npm run build` first). Fictional data only.
import { evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(project, "dist");
const evidence = evidenceFor("site");
const { DEFAULT_PLANS } = await import("../site/plans.js");
const PAGES = (await import("../scripts/build-pages.mjs")).PAGES.map((p) => (p === "/404" ? "/404.html" : p));
assert.ok(existsSync(join(dist, "index.html")), "dist missing: run npm run build");
const axeSource = readFileSync(join(project, "node_modules/axe-core/axe.min.js"), "utf8");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".txt": "text/plain" };
const serve = (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  // Stand-ins for the Worker API when serving the static build locally: a signed-out visitor and closed registration.
  if (path === "/api/me") { res.writeHead(200, { "content-type": "application/json" }).end('{"user":null}'); return; }
  if (path === "/api/plans") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ plans: DEFAULT_PLANS, billing: false })); return; } // real figures, so the table is audited as it is shown
  if (path === "/api/config") { res.writeHead(200, { "content-type": "application/json" }).end('{"registration":false}'); return; }
  let file = join(dist, path);
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) { res.writeHead(404, { "content-type": "text/html" }).end(readFileSync(join(dist, "404.html"))); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
};
const server = createServer(serve);
await new Promise((ok) => server.listen(4192, "127.0.0.1", ok));
const base = process.env.SITE_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:4192";
const origin = new URL(base).origin;
const passed = [];
const pass = (id) => { passed.push(id); console.log(`PASS ${id}`); };
const FORBIDDEN = /MO[- ]?51|Garden|Free ?Seeds|SeedExpress|Hoja|WhatsApp|FS-\d|Sahiwal|official(ly)? (partner|integration)|authori[sz]ed by Pakistan Post|integrated with Pakistan Post|connected to the Pakistan Post (system|network)/i;
const OFFICIAL = new Set(["https://ep.gov.pk/track.asp", "https://ep.gov.pk/complaints.asp", "https://www.pakpost.gov.pk/"]);

const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
try {
  // 1. every page loads, has one h1, a title, a description, a lang, no console errors, no third-party requests, no cookies
  // A private staging environment needs its key (STAGING_KEY) on every request.
  const stage = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: stage });
  const external = [];
  ctx.on("request", (r) => { const u = new URL(r.url()); if (!["http:", "https:"].includes(u.protocol)) return; if (u.origin !== origin) external.push(r.url()); });
  // The auto-injected Cloudflare beacon is attempted but blocked by our CSP: a blocked (failed) request does not count as a third-party request.
  ctx.on("requestfailed", (r) => { if (/static\.cloudflareinsights\.com\/beacon\.min\.js/.test(r.url())) { const i = external.indexOf(r.url()); if (i >= 0) external.splice(i, 1); } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // Cloudflare may auto-inject its Web Analytics beacon on the proxied zone; our CSP blocks it (no data leaves the page). Only that known message is tolerated.
  const KNOWN_BLOCKED_BEACON = /static\.cloudflareinsights\.com\/beacon\.min\.js.*Content Security Policy/s;
  page.on("console", (m) => { if (m.type() === "error" && !KNOWN_BLOCKED_BEACON.test(m.text())) errors.push(m.text()); });
  const links = new Map();
  for (const path of PAGES) {
    const res = await page.goto(base + path, { waitUntil: "networkidle" });
    assert.equal(res.status(), 200, `${path} status`);
    assert.equal(await page.locator("h1").count(), 1, `${path} must have exactly one h1`);
    assert.ok((await page.title()).includes("ePost.pk"), `${path} title`);
    assert.ok(await page.locator('meta[name="description"]').getAttribute("content"), `${path} description`);
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    const text = await page.locator("body").innerText();
    assert.doesNotMatch(text + (await page.content()), FORBIDDEN, `${path} contains forbidden/legacy wording`);
    assert.match(text, /not affiliated/i, `${path} independence disclaimer`);
    for (const a of await page.locator("a[href]").all()) { const href = await a.getAttribute("href"); links.set(href, path); }
    assert.equal((await ctx.cookies()).length, 0, `${path} must not set cookies`);
  }
  assert.deepEqual(errors, [], "console/page errors");
  pass("S01 all pages load with one h1, title, description, disclaimer");
  assert.deepEqual(external, [], "no third-party requests");
  pass("S02 no third-party requests, no cookies");
  pass("S03 no legacy / MO-51 / affiliation-claim wording on any page");

  // 2. link destinations
  for (const [href, from] of links) {
    if (href.startsWith("#") || href.startsWith("mailto:")) continue;
    if (/^https?:/.test(href)) { assert.ok(OFFICIAL.has(href), `unexpected external link ${href} on ${from}`); continue; }
    const res = await page.request.get(new URL(href, base + from).toString());
    assert.equal(res.status(), 200, `${href} (from ${from}) should resolve`);
  }
  const rels = await page.evaluate(() => [...document.querySelectorAll('a[target="_blank"]')].every((a) => /noopener/.test(a.rel)));
  assert.ok(rels, "target=_blank links need noopener");
  pass("S04 every internal link resolves; external links limited to the 3 official pages");

  // 3. homepage: headline, four service options, availability indicators, demo labelling
  await page.goto(base + "/");
  assert.equal((await page.locator("h1").innerText()).replace(/\s+/g, " "), "Labels, Money Orders, Tracking & Complaints");
  const home = await page.locator("body").innerText();
  for (const phrase of ["Track shipments", "Lodge complaints", "Print shipping labels", "Prepare Money Orders", "PKR", "Demonstration data", "Early access", "Start free", "Sign in", "How it works", "Privacy policy", "Terms of use"]) assert.ok(home.includes(phrase) || home.toLowerCase().includes(phrase.toLowerCase()), `home missing "${phrase}"`);
  const status = async (name) => (await page.locator(".service", { hasText: name }).first().innerText()).toLowerCase();
  assert.match(await status("Tracking"), /early access/); assert.match(await status("Complaints"), /early access/);
  assert.match(await status("Labels"), /early access/); assert.match(await status("Money Orders"), /early access/);
  assert.equal(await page.locator("a.service#money-orders").getAttribute("href"), "/money-orders/");
  assert.ok(await page.locator('a[href="/tracking/"]').first().isVisible());
  // EPOST-006A permanent order: Labels, Money Orders, Tracking, Complaints (cards and footer)
  assert.deepEqual(await page.locator("#services a.service").evaluateAll((a) => a.map((x) => x.dataset.service)), ["labels", "money-orders", "tracking", "complaints"]);
  assert.deepEqual(await page.locator("footer [data-service-order] a").evaluateAll((a) => a.map((x) => x.dataset.service)), ["labels", "money-orders", "tracking", "complaints"]);
  assert.equal(new URL(await page.locator(".hero-actions a.hero-primary").getAttribute("href"), base).pathname, "/register/");
  pass("S05 homepage headline, four services in the approved order, availability badges, demonstration labelling");

  // 4. header/CTA destinations
  const dest = { "Start free": "/register/", "Sign in": "/login/" };
  for (const [label, want] of Object.entries(dest)) assert.equal(new URL(await page.locator(".site-header a", { hasText: label }).first().getAttribute("href"), base).pathname, want);
  await page.goto(base + "/labels/");
  assert.equal(new URL(await page.locator("a", { hasText: "Create free account" }).first().getAttribute("href"), base).pathname, "/register/");
  assert.equal(await page.locator('a[href="/app/"]').count(), 0, "no detour through the legacy label application");
  pass("S06 navigation and CTA destinations");

  // 5. registration (early access) flow with mocked endpoint
  await page.goto(base + "/early-access/");
  let posted = null;
  await page.route("**/api/early-access", async (route) => { posted = JSON.parse(route.request().postData()); await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "You are on the early-access list. No account has been created." }) }); });
  { const box = await page.locator(".hp").boundingBox(); assert.ok(!box || box.x + box.width <= 0 || box.width <= 1, "honeypot hidden from view"); }
  await page.locator('input[name="email"]').fill("fictional.user@example.com");
  await page.getByRole("button", { name: "Join the list" }).click();
  assert.equal(posted, null, "consent is required before any request is made");
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Join the list" }).click();
  await page.locator(".form-status", { hasText: "early-access list" }).waitFor();
  assert.equal(posted.email, "fictional.user@example.com"); assert.equal(posted.consent, true); assert.equal(posted.website ?? "", "");
  assert.match(await page.locator("body").innerText(), /No account has been created|not open yet|no (payment|subscription)/i);
  pass("S07 early-access registration: consent gate, honeypot hidden, success message");
  await page.unroute("**/api/early-access");
  await page.route("**/api/early-access", (route) => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "Too many submissions. Please try again later." }) }));
  await page.locator('input[name="email"]').fill("a.b@example.com");
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Join the list" }).click();
  await page.locator(".form-status", { hasText: "Too many" }).waitFor();
  pass("S08 form shows server errors");

  // 6. tracking notebook and complaints draft
  await page.goto(base + "/tracking/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const old = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
  await page.locator('input[name="article"]').fill("VPL00000077");
  await page.locator('input[name="booked"]').fill(old);
  await page.locator('input[name="amount"]').fill("1500");
  await page.locator("#trackForm button[type=submit]").click();
  const row = page.locator("#trackRows tr", { hasText: "VPL00000077" });
  await row.waitFor();
  assert.match(await row.innerText(), /20 days|aging|Review/i);
  await page.reload();
  assert.equal(await page.locator("#trackRows tr", { hasText: "VPL00000077" }).count(), 1, "notebook persists locally");
  assert.ok((await page.locator("a[href='https://ep.gov.pk/track.asp']").count()) >= 1);
  pass("S09 tracking notebook: add, aging flag, persists locally, official link");
  await page.goto(base + "/complaints/");
  await page.locator('input[name="article"]').fill("VPL00000077");
  await page.locator('textarea[name="details"]').fill("Parcel not delivered after 20 days.");
  await page.locator("#complaintForm button[type=submit]").click();
  assert.match(await page.locator("#draftText").inputValue().catch(async () => await page.locator("#draftText").innerText()), /VPL00000077/);
  assert.ok((await page.locator("a[href='https://ep.gov.pk/complaints.asp']").count()) >= 1);
  assert.match(await page.locator("body").innerText(), /does not submit/i);
  pass("S10 complaint draft and official-channel handoff");

  // 7. mobile menu
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: stage });
  const mp = await m.newPage();
  await mp.goto(base + "/");
  const toggle = mp.locator(".menu-toggle");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.ok(await mp.locator("#site-nav a", { hasText: "Help" }).isVisible());
  await mp.keyboard.press("Escape");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  pass("S11 mobile menu opens and closes with keyboard");
  await m.close();

  // 8. responsive: no horizontal overflow at 7 widths on every page; screenshots for the key pages
  for (const width of [320, 360, 390, 768, 1024, 1280, 1440]) {
    const c = await browser.newContext({ viewport: { width, height: 900 }, extraHTTPHeaders: stage });
    const p = await c.newPage();
    for (const path of PAGES) {
      await p.goto(base + path, { waitUntil: "networkidle" });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(over <= 0, `${path} overflows by ${over}px at ${width}px`);
      const bad = await p.evaluate(() => [...document.querySelectorAll("button, input:not([type=hidden]):not(.hp input), select, textarea, .button")].filter((e) => e.offsetParent && !e.closest(".hp")).filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.height < 24; }).map((e) => e.outerHTML.slice(0, 120)));
      assert.deepEqual(bad, [], `${path} controls under 24px high at ${width}px`);
      if (path === "/") await p.screenshot({ path: join(evidence, `home-${width}.png`), fullPage: true });
    }
    await c.close();
  }
  pass("S12 no horizontal overflow and no undersized controls at 320/360/390/768/1024/1280/1440");

  // 9. accessibility (axe-core, WCAG 2.x A/AA) on every page, desktop and mobile
  for (const [name, size] of [["desktop", { width: 1280, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const c = await browser.newContext({ viewport: size, extraHTTPHeaders: stage });
    const p = await c.newPage();
    for (const path of PAGES) {
      await p.goto(base + path, { waitUntil: "networkidle" });
      await p.evaluate(axeSource);
      const result = await p.evaluate(() => axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
      const serious = result.violations.filter((v) => ["serious", "critical", "moderate"].includes(v.impact));
      assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`), [], `${path} (${name}) accessibility`);
    }
    await c.close();
  }
  pass("S13 axe-core WCAG 2.1 A/AA: zero serious/critical/moderate violations on every page");
  const kb = await (await browser.newContext({ extraHTTPHeaders: stage })).newPage();
  await kb.goto(base + "/");
  await kb.keyboard.press("Tab");
  assert.match(await kb.evaluate(() => document.activeElement.textContent), /skip/i);
  pass("S14 skip link is the first focusable element");

  // EPOST-THEME-002: the airmail home page on phones: the animation runs, can be paused, stops for reduced motion, and nothing is clipped
  for (const width of [320, 390]) {
    const c = await browser.newContext({ viewport: { width, height: 700 }, extraHTTPHeaders: stage }), p = await c.newPage();
    await p.goto(base + "/", { waitUntil: "networkidle" });
    const running = () => p.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
    assert.ok((await running()) >= 5, "the hero animation runs");
    const edges = await p.evaluate(() => Object.fromEntries([".scene", ".parcel", ".van", ".dashboard-main", ".metrics"].map((s) => [s, Math.round(document.querySelector(s).getBoundingClientRect()[s === ".parcel" ? "width" : "right"])])));
    for (const part of [".scene", ".van", ".dashboard-main", ".metrics"]) assert.ok(edges[part] <= width, `${part} is clipped at ${width}px (${edges[part]})`);
    assert.ok((await p.locator(".hero a.hero-primary").boundingBox()).y < 700, "the main action is on the first screen");
    await p.locator(".scene-pause input").check(); await p.waitForTimeout(300); assert.equal(await running(), 0, "pause stops the animation");
    await p.emulateMedia({ reducedMotion: "reduce" }); await p.reload({ waitUntil: "networkidle" });
    assert.equal(await running(), 0, "reduced motion"); assert.ok(await p.locator(".parcel").isVisible() && await p.locator(".van").isVisible() && await p.locator(".printer").isVisible(), "still picture");
    await c.close();
  }
  pass("S17 airmail hero on phones: animation, pause, reduced motion, nothing clipped");

  // 10. headers file, robots, security configuration
  const headers = readFileSync(join(project, "public/_headers"), "utf8");
  for (const needle of ["Content-Security-Policy", "default-src 'self'", "X-Content-Type-Options: nosniff", "Strict-Transport-Security", "frame-ancestors"]) assert.ok(headers.includes(needle) || headers.includes(needle.replace("frame-ancestors", "X-Frame-Options")), `_headers missing ${needle}`);
  pass("S15 security headers file present (CSP, nosniff, HSTS, framing)");

  // 11. live/staging checks (only when SITE_URL is set)
  if (process.env.SITE_URL) {
    const home = await fetch(base + "/", { headers: stage });
    assert.equal(home.status, 200);
    for (const h of ["content-security-policy", "strict-transport-security", "x-content-type-options"]) assert.ok(home.headers.get(h), `live header ${h}`);
    assert.equal((await fetch(base + "/api/early-access", { headers: stage })).status, 405);
    assert.equal((await fetch(base + "/nope-xyz", { headers: stage })).status, 404);
    if (/^https:\/\/epost\.pk/.test(base)) {
      const www = await fetch("https://www.epost.pk/help/", { redirect: "manual" });
      assert.equal(www.status, 301); assert.equal(www.headers.get("location"), "https://epost.pk/help/");
      const http = await fetch("http://epost.pk/", { redirect: "manual" });
      assert.ok([301, 308].includes(http.status)); assert.match(http.headers.get("location"), /^https:\/\/epost\.pk\//);
    }
    pass("S16 live site headers, 404, API method guard, www/http redirects");
  } else console.log("SKIP S16 live checks (set SITE_URL to run against staging/production)");
} finally {
  await browser.close();
  server.close();
}
console.log(`SITE SMOKE OK: ${passed.length} checks`);
