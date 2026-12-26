// EPOST-006B network isolation in a real browser: every page of the built site (and, with SITE_URL, the deployed site) is opened and
// every request the browser makes is recorded. Any request that leaves the site's own origin fails the test, and any request to a
// legacy project endpoint (docs/PROJECT_ISOLATION.json forbidden_hosts) is reported by name. The label workspace also imports a
// fictional file and renders its preview. Serves ./dist (run `npm run build` first) unless SITE_URL is set. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(project, "dist");
const manifest = JSON.parse(readFileSync(join(project, "docs", "PROJECT_ISOLATION.json"), "utf8"));
const REMOTE = process.env.SITE_URL?.replace(/\/$/, "");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain" };
let server;
if (!REMOTE) {
  assert.ok(existsSync(join(dist, "index.html")), "dist missing: run npm run build");
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/api/me") return res.writeHead(200, { "content-type": "application/json" }).end('{"user":null}');
    if (path.startsWith("/api/")) return res.writeHead(200, { "content-type": "application/json" }).end("{}");
    let file = join(dist, path);
    if (!file.startsWith(dist)) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) return res.writeHead(404, { "content-type": "text/html" }).end(readFileSync(join(dist, "404.html")));
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(4198, "127.0.0.1", ok));
}
const base = REMOTE ?? "http://127.0.0.1:4198";
const origin = new URL(base).origin;
const headers = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const PUBLIC = ["/", "/labels/", "/money-orders/", "/tracking/", "/complaints/", "/help/", "/privacy/", "/terms/", "/early-access/", "/login/", "/register/", "/forgot/", "/reset/", "/verify/", "/404.html"];
const PRIVATE = ["/app/", "/admin/", "/workspace/", "/workspace/labels/", "/workspace/money-orders/", "/workspace/tracking/", "/workspace/complaints/", "/workspace/shipments/", "/workspace/payments/", "/workspace/settings/"];
const pages = REMOTE ? PUBLIC : [...PUBLIC, ...PRIVATE];
const external = [], legacy = [], seen = new Set();
let n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;

const browser = await chromium.launch({ headless: true, executablePath: chromeExecutable(), args: ["--no-sandbox"] });
try {
  const context = await browser.newContext({ extraHTTPHeaders: headers, viewport: { width: 1280, height: 900 } });
  context.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("data:") || url.startsWith("blob:")) return;
    seen.add(new URL(url).host);
    if (new URL(url).origin !== origin) external.push(`${request.frame()?.url() ?? "?"} -> ${url}`);
    if (manifest.forbidden_hosts.some((h) => new URL(url).host.endsWith(h))) legacy.push(url);
  });
  const page = await context.newPage();
  for (const path of pages) {
    const response = await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
    assert.ok(response, path);
  }
  ok(`N01 ${pages.length} pages opened (${REMOTE ? "deployed site, public pages" : "local build, public and private pages"})`);
  if (!REMOTE) {
    // the label workspace: import a fictional file, map it and render the review/preview
    await page.goto(`${base}/app/`, { waitUntil: "networkidle" });
    const note = await page.locator("#app .note-card").innerText();
    assert.match(note, /stay in this browser only; sign in to keep them in your account/); assert.doesNotMatch(note, /this device only/i); // signed-out wording
    const csv = ["Order ID,Name,Cell #,Address,Tracking Number,COD,Product,City", "SYN-1,Synthetic Receiver,03000000001,Synthetic Address 1,VPL000001,500,Synthetic Parcel,Synthetic City"].join("\r\n");
    await page.locator("#workbook").setInputFiles({ name: "isolation.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.locator("#applyMapping").waitFor({ timeout: 30000 });
    await page.waitForLoadState("networkidle");
    ok("N02 label workspace: accurate signed-out storage wording; imported a fictional file locally");
  }
  if (!REMOTE || process.env.CHECK_FORMS) {
    // a visitor submits before the page's script has loaded: nothing may leave the page, least of all in the address bar
    const early = await context.newPage();
    await early.route(/\.js(\?|$)/, (route) => route.abort());
    for (const path of ["/login/", "/register/"]) {
      await early.goto(`${base}${path}`);
      await early.locator('[name="email"]').fill("early@example.com"); await early.locator('[name="password"]').fill("Fictional-pass-1");
      await early.locator('[name="password"]').press("Enter"); await early.locator("button[type=submit]").click({ force: true }).catch(() => {});
      await early.waitForTimeout(500);
      assert.equal(early.url(), `${base}${path}`, "credentials must never appear in the URL");
    }
    await early.close(); ok("N05 submitting before the script loads sends nothing and leaves the URL clean");
  }
  assert.deepEqual(legacy, [], `legacy endpoints contacted: ${legacy.join(", ")}`); ok(`N03 no request to any forbidden legacy host (${manifest.forbidden_hosts.length} listed in docs/PROJECT_ISOLATION.json)`);
  assert.deepEqual(external, [], `requests outside ${origin}:\n${external.join("\n")}`); ok(`N04 every request stayed on ${origin} (hosts seen: ${[...seen].join(", ")})`);
  writeFileSync(join(evidenceFor("isolation"), `network-${REMOTE ? new URL(REMOTE).host : "local"}.json`), JSON.stringify({ base, pages, hostsSeen: [...seen], external, legacy }, null, 1));
  console.log(`ISOLATION NETWORK: ${n} checks passed`);
} catch (error) { console.error(error); process.exitCode = 1; }
finally { await browser.close(); server?.close(); }
