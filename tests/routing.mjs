// EPOST-LAUNCH-001A: the production asset rule on a LOCAL Worker. With a staging key set, the Worker refuses (401) every request it sees,
// so a 200 without the key proves a file was served directly: free, and not counted against the daily request limit.
import "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { chromium } from "playwright-core";
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";

const PORT = 8871, KEY = "local-routing-probe-key", CONFIG = ".routing-test.wrangler.json";
const source = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gmu, ""));
const { env, routes, ...top } = source;
writeFileSync(CONFIG, JSON.stringify({ ...top, assets: env.production.assets }));
let n = 0; const ok = (text) => { n++; console.log(`PASS ${text}`); };
const raw = (path) => new Promise((done, fail) => request({ host: "127.0.0.1", port: PORT, path }, (r) => { let body = ""; r.on("data", (d) => (body += d)); r.on("end", () => done({ status: r.statusCode, headers: r.headers, body })); }).on("error", fail).end());
let w, browser;
try {
  assert.deepEqual(env.production.assets.run_worker_first, ["/*", "!/assets/*", "!/samples/*"]);
  w = await startWorker({ port: PORT, name: "routing", config: CONFIG, vars: { STAGING_KEY: KEY, MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
  const script = readdirSync("dist/assets").find((f) => f.endsWith(".js"));
  for (const path of [`/assets/${script}`, "/assets/brand/epost-logo-navy.png", "/samples/epost-sample.csv"]) {
    const r = await raw(path); assert.equal(r.status, 200, path);
    assert.ok(r.headers["content-security-policy"] && r.headers["x-content-type-options"] === "nosniff" && r.headers["strict-transport-security"], `${path} keeps the security headers`);
  }
  assert.match((await raw(`/assets/${script}`)).headers["cache-control"], /immutable/u);
  ok("R01 public build files are served without the Worker, with security headers and long caching");
  for (const path of ["/", "/login/", "/help/", "/api/me", "/api/config", "/workspace/", "/workspace/labels/", "/workspace/mo-artwork.json", "/admin/", "/site/x.css"]) assert.equal((await raw(path)).status, 401, path);
  ok("R02 every page, every API route and the workspace files still pass through the Worker");
  if (existsSync("dist/workspace/mo-artwork.json")) {
    const artwork = readFileSync("dist/workspace/mo-artwork.json", "utf8").slice(0, 200);
    for (const path of ["/assets/../workspace/mo-artwork.json", "/assets/%2e%2e/workspace/mo-artwork.json", "/assets/..%2fworkspace%2fmo-artwork.json", "/samples/..%2f..%2fworkspace/mo-artwork.json", "/assets//../workspace/mo-artwork.json", "/assets/%2E%2E%2Fworkspace/mo-artwork.json", "/assets/..%5cworkspace%5cmo-artwork.json"]) {
      const r = await raw(path); assert.ok(!r.body.startsWith(artwork), `${path} must not give the artwork (status ${r.status})`);
    }
    ok("R03 no path through the public folders reaches the customer-only artwork");
  }
  // Requests of one first visit that run the Worker, with the rule and without it.
  browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
  const context = await browser.newContext({ extraHTTPHeaders: { "x-epost-staging-key": KEY }, viewport: { width: 390, height: 844 } });
  const counts = {};
  for (const path of ["/", "/login/", "/register/", "/plans/", "/help/"]) {
    const page = await context.newPage(), seen = [];
    page.on("request", (r) => { if (r.url().startsWith(w.base)) seen.push(new URL(r.url()).pathname); });
    await page.goto(w.base + path, { waitUntil: "networkidle" });
    counts[path] = { requests: seen.length, worker: seen.filter((p) => !/^\/(assets|samples)\//u.test(p)).length };
    await page.close();
  }
  console.log("COUNTS " + JSON.stringify(counts));
  assert.ok(Object.values(counts).every((c) => c.worker < c.requests));
  ok("R04 a first visit runs the Worker for the page and API only");
  // API requests of each signed-in screen; the same read is not asked twice on one screen.
  const client = new Client(w.base, { "x-epost-staging-key": KEY }, { rotateIp: true }), PW = "Correct-horse-9", email = "admin@example.com";
  const post = (p, b) => client.req(`/api/${p}`, { method: "POST", body: b });
  assert.equal((await post("auth/register", { email, password: PW, terms: true, type: "individual", name: "Test Person" })).status, 200);
  assert.equal((await post("auth/verify", { token: /token=([\w-]+)/u.exec((await client.req(`/api/_test/outbox?to=${email}`)).data.messages[0].body)[1] })).status, 200);
  const signed = await browser.newContext({ extraHTTPHeaders: { "x-epost-staging-key": KEY }, viewport: { width: 1280, height: 900 } });
  const login = await signed.newPage(); await login.goto(w.base + "/login/", { waitUntil: "networkidle" });
  await login.locator('[name="email"]').fill(email); await login.locator('[name="password"]').fill(PW); await login.locator('[type="submit"]').first().click(); await login.waitForURL(/workspace/u); await login.close();
  const api = {}, repeated = [];
  for (const path of ["/workspace/", "/workspace/labels/", "/workspace/money-orders/", "/workspace/tracking/", "/workspace/complaints/", "/workspace/shipments/", "/workspace/payments/", "/workspace/settings/", "/workspace/plan/"]) {
    const page = await signed.newPage(), seen = [];
    page.on("request", (r) => { const u = new URL(r.url()); if (u.origin === w.base && u.pathname.startsWith("/api/")) seen.push(`${r.method()} ${u.pathname.slice(5)}${u.search}`); });


    await page.goto(w.base + path, { waitUntil: "networkidle" }); await page.waitForTimeout(700);
    api[path] = seen.length; for (const call of new Set(seen.filter((c, i) => c.startsWith("GET") && seen.indexOf(c) !== i))) repeated.push(`${path}: ${call}`);
    await page.close();
  }
  console.log("API " + JSON.stringify(api)); console.log("REPEATED " + JSON.stringify(repeated));
  if (process.env.REPORT_ONLY !== "1") { assert.deepEqual(repeated, []); ok("R05 no screen asks for the same data twice"); }
  console.log(`routing: ${n} checks`);
} catch (error) { console.error("FAIL", error); process.exitCode = 1; }
finally { await browser?.close(); w?.stop(); try { unlinkSync(CONFIG); } catch { /* not written */ } }
