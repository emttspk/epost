// EPOST-007 payment reconciliation: API and screens (desktop + mobile) on a LOCAL Worker, or on private staging with TARGET_URL. Fictional data only.
import { chromeExecutable } from "./lib/chrome.mjs";
import { Client, startWorker } from "./lib/local-worker.mjs";
import { confirmImport, evidenceFor } from "./lib/workspace.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const REMOTE = process.env.TARGET_URL?.replace(/\/$/, ""), PORT = 8811, stage = process.env.STAGING_KEY ? { "x-epost-staging-key": process.env.STAGING_KEY } : {};
const w = REMOTE ? { base: REMOTE, stop() {} } : await startWorker({ port: PORT, name: "payments", vars: { MAIL_MODE: "outbox", ADMIN_EMAILS: "admin@example.com", PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}` } });
const client = () => new Client(w.base, stage), PW = "Correct-horse-9", RUN = Math.random().toString(36).slice(2, 7), evidence = evidenceFor("payments");
if (REMOTE) assert.equal((await client().req("/api/_test/reset", { method: "POST", body: {} })).status, 200);
let n = 0; const ok = (id) => console.log(`PASS ${id}`) || n++;
const day = (o) => new Date(Date.now() + 5 * 3600000 - o * 86400000).toISOString().slice(0, 10);
async function account(email) {
  const c = client(); assert.equal((await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type: "individual", name: "Test Person", terms: true } })).status, 200);
  const m = (await c.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages[0];
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token: /token=([\w-]+)/.exec(m.body)[1] } })).status, 200);
  assert.equal((await c.req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 200); return c;
}
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
try {
  const mail = `pay-${RUN}@example.com`, a = await account(mail), b = await account(`other-${RUN}@example.com`);
  const post = (c, path, body) => c.req(`/api/${path}`, { method: "POST", body });
  const add = async (article, amount, extra = {}) => { const r = await post(a, "shipments", { article, booked: day(9), amount, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.record.id; };
  const money = async (id) => (await a.req(`/api/payments/${id}`)).data.record.money, totals = async () => { const s = (await a.req("/api/shipments")).data.summary; return [s.outstanding.amount, s.received.amount, s.returnedMoney.amount, s.conflict.amount]; };

  const cod = await add("COD00000001", "100000");
  for (const over of ["100001", "150,000"]) { const r = await post(a, "shipments", { article: "COD00000002", booked: day(9), amount: over }); assert.equal(r.status, 422); assert.match(r.data.error, /at most Rs\. 100,000/u); }
  const imp = await post(a, "shipments/import", { rows: [{ article: "COD00000003", booked: day(9), amount: "100000" }, { article: "COD00000004", booked: day(9), amount: "100001" }] }); assert.deepEqual([imp.data.result.added, imp.data.result.invalid], [1, 1]);
  assert.equal((await a.req(`/api/shipments/${cod}`, { method: "PATCH", body: { amount: "100001" } })).status, 422); assert.deepEqual(await totals(), [200000, 0, 0, 0]);
  ok("P01 COD limit Rs. 100,000 for each parcel: entry, file and correction; two parcels of 100,000 are fine; the full amounts stay open");

  // EPOST-MO-003: a VPL/VPP dispatch expects the collection amount less the commission; COD is not reduced
  const net = await add("VPL00000031", "10000"); assert.deepEqual(await money(net), { state: "open", why: "", expected: 9925, received: 0, open: 9925 });
  const kept = (await a.req(`/api/payments/${net}`)).data.record; assert.deepEqual([kept.amount, kept.commission], [10000, 75]);
  assert.equal((await post(a, `payments/${net}`, { type: "net" })).status, 200); assert.equal((await a.req(`/api/payments/${net}`)).data.events.length, 0, "never deducted twice");
  assert.equal((await a.req(`/api/shipments/${net}`, { method: "DELETE" })).status, 200);
  ok("P10 net remittance: gross, commission and net are stored separately and the commission is deducted once");

  const v = await add("RGL00000001", "1000"), key = crypto.randomUUID();
  await Promise.all([1, 2, 3].map(() => post(a, `payments/${v}`, { type: "receive", amount: "400", day: day(2), ref: "R-1", key }))); assert.deepEqual(await money(v), { state: "part", why: "", expected: 1000, received: 400, open: 600 });
  assert.equal((await post(a, `payments/${v}`, { type: "receive", amount: "601" })).data.code, "over");
  for (const bad of [{ amount: "0" }, { amount: "-5" }, { amount: "x" }, { amount: "5", day: day(-3) }, { amount: "5", day: "31/02/2026" }]) assert.equal((await post(a, `payments/${v}`, { type: "receive", ...bad })).status, 422, JSON.stringify(bad));
  assert.equal((await post(a, `payments/${v}`, { type: "accept", note: "" })).status, 422); assert.equal((await post(a, `payments/${v}`, { type: "accept", note: "Agreed discount" })).status, 200); assert.equal((await money(v)).state, "received");
  assert.deepEqual(await totals(), [200000, 400, 0, 0]);
  ok("P02 three identical requests record one receipt; part payment stays open; more than open, zero, invalid and future entries are refused; a difference is accepted only with a reason");

  const ret = await add("UMS00000001", "500"), both = await add("UMS00000002", "700"); await a.req(`/api/shipments/${ret}`, { method: "PATCH", body: { status: "returned" } });
  assert.deepEqual(await totals(), [200700, 400, 500, 0]);
  await post(a, `payments/${both}`, { type: "receive", amount: "700" }); await a.req(`/api/shipments/${both}`, { method: "PATCH", body: { status: "returned" } });
  assert.equal((await money(both)).state, "conflict"); await a.req("/api/dashboard"); assert.equal((await money(both)).state, "conflict"); assert.deepEqual(await totals(), [200000, 400, 500, 700]);
  const e = (await a.req(`/api/payments/${both}`)).data.events[0].id; await post(a, `payments/${both}`, { type: "undo", event: e }); await post(a, `payments/${both}`, { type: "undo", event: e });
  assert.equal((await money(both)).state, "returned"); assert.deepEqual((await a.req(`/api/payments/${both}`)).data.events.map((x) => x.kind), ["received", "undo"]); assert.deepEqual(await totals(), [200000, 400, 1200, 0]);
  ok("P03 a return closes the open amount once; paid and returned waits for the customer; a reversal is a new entry and the history keeps both");

  const first = await add("RGL00000005", "300"); await a.req(`/api/shipments/${first}`, { method: "PATCH", body: { status: "returned" } });
  const second = await add("RGL00000005", "300", { booked: day(4), reforward: true }), c1 = await add("COD00000009", "2500");
  const rows = [{ article: "COD00000009", amount: "2500", day: day(1), ref: "X 1" }, { article: "COD 00000009", amount: "2500", day: day(1), ref: "x1" }, { article: "RGL00000005", amount: "300" }, { article: "RGL00000005", amount: "300", booked: day(4) }, { article: "RGL99999999", amount: "5" }, { article: "RGL00000001", amount: "9000" }, { article: "UMS00000001", amount: "500" }, { article: "UMS00000002", amount: "zero" }];
  const dry = (await post(a, "payments/import", { rows, dryRun: true })).data.result; assert.equal((await money(c1)).received, 0, "a preview writes nothing");
  const real = (await post(a, "payments/import", { rows })).data.result; assert.deepEqual(real, dry); assert.deepEqual([real.recorded, real.amount, real.repeated.length, real.conflicts, real.ambiguous.length, real.unmatched.length, real.over.length, real.invalid], [3, 3300, 1, 1, 1, 1, 1, 1]);
  const before = await totals(), again = (await post(a, "payments/import", { rows })).data.result; assert.equal(again.recorded, 0); assert.equal(again.repeated.length, 4); assert.deepEqual(await totals(), before);
  assert.equal((await money(second)).state, "received"); assert.equal((await money(first)).state, "returned"); assert.equal((await money(ret)).state, "conflict");
  for (const bad of [{ rows: [] }, { rows: Array.from({ length: 501 }, () => ({})) }]) assert.equal((await post(a, "payments/import", bad)).status, 422);
  ok("P04 payments file: preview equals result, the same file again records nothing, a re-forwarded dispatch is separate, unclear rows are listed and not guessed");

  assert.equal((await a.req(`/api/shipments/${v}`, { method: "DELETE" })).status, 409); assert.equal((await client().req(`/api/payments/${v}`)).status, 401); assert.equal((await client().req("/api/payments/export")).status, 401);
  assert.equal((await b.req(`/api/payments/${v}`)).status, 404); assert.equal((await post(b, `payments/${v}`, { type: "receive", amount: "1" })).status, 404); assert.equal((await post(b, "payments/import", { rows })).data.result.recorded, 0);
  const csv = await (await a.req("/api/payments/export", { raw: true })).text(); assert.match(csv, /"Payment received","2500"/u); assert.match(csv, /"Entry reversed","-700"/u); assert.ok(!(await (await b.req("/api/payments/export", { raw: true })).text()).includes("COD"));
  assert.ok((await a.req("/api/me/export")).data.data.paymentHistory.length > 5);
  assert.equal((await a.req(`/api/shipments/${c1}`, { method: "PATCH", body: { payment: "pending" } })).data.record.payment, "pending"); assert.equal((await a.req(`/api/shipments/${c1}`, { method: "PATCH", body: { payment: "received" } })).data.record.payment, "received"); assert.equal((await money(c1)).received, 2500);
  ok("P05 another customer and signed-out visitors reach nothing; history is exported and cannot be removed; the simple switch in Tracking uses the same history");

  const mine = (await post(b, "shipments", { article: "RGL00000077", booked: day(3), amount: "100" })).data.record.id; await post(b, `payments/${mine}`, { type: "receive", amount: "100" });
  assert.equal((await post(b, "me/delete", { password: PW })).status, 200); assert.equal((await b.req(`/api/payments/${mine}`)).status, 401); assert.equal((await post(client(), "auth/login", { email: `other-${RUN}@example.com`, password: PW })).status, 401); assert.equal((await a.req(`/api/payments/${v}`)).status, 200);
  ok("P09 deleting an account also deletes its protected payment history; other accounts are untouched");

  for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport, baseURL: w.base, extraHTTPHeaders: REMOTE ? stage : {}, acceptDownloads: true }), page = await ctx.newPage(), errors = []; page.on("pageerror", (x) => errors.push(String(x))); page.on("dialog", (d) => d.accept());
    const audit = async (what) => { await page.evaluate(readFileSync("node_modules/axe-core/axe.min.js", "utf8")); assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.filter((x) => x.impact !== "minor").map((x) => `${x.id}: ${x.nodes.map((y) => y.target.join(" ")).slice(0, 3).join(" | ")}`)), [], what); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, `${what} overflow`); await page.screenshot({ path: `${evidence}/${label}-${what}.png` }); };
    await ctx.addCookies([...a.cookies].map(([name, value]) => ({ name, value, url: w.base.replace(/^http:/u, "https:"), secure: true })));
    await page.goto("/workspace/payments/"); if (!page.url().includes("/workspace/payments")) { await page.locator('[name="email"]').fill(mail); await page.locator('[name="password"]').fill(PW); await page.locator("button[type=submit]").click(); await page.waitForURL("**/workspace/payments/"); }
    const art = label === "desktop" ? "RGL00000021" : "RGL00000022", id = await add(art, "1500"); await page.reload(); await page.locator("#payRows tr", { hasText: art }).locator("button").click();
    await page.locator("#paySummary", { hasText: "open Rs. 1,500" }).waitFor(); assert.equal(await page.locator('#payForm [name="amount"]').inputValue(), "1500");
    await page.locator('#payForm [name="amount"]').fill("1450"); await page.locator('#payForm [name="ref"]').fill("MO-1"); await page.locator("#payForm button").click(); await page.locator("#paySummary", { hasText: "open Rs. 50" }).waitFor(); await audit("payment-dialog");
    await page.locator('#payAccept [name="note"]').fill("Agreed discount"); await page.locator("#payAccept button").click(); await page.locator("#payHistory li", { hasText: "Accepted as settled" }).waitFor(); assert.equal((await money(id)).state, "received");
    await page.locator("#payHistory button").first().click(); await page.locator("#paySummary", { hasText: "open Rs. 1,500" }).waitFor(); assert.equal(await page.locator("#payHistory li").count(), 3); await page.locator("#payClose").click();
    await page.locator('#payFilters [name="money"]').selectOption("conflict"); await page.locator("#payRows tr", { hasText: "UMS00000001" }).waitFor(); assert.equal(await page.locator("#payRows tr").count(), 1); assert.match(await page.locator("#kDecide strong").innerText(), /500/u); await audit("payments");
    await page.goto("/workspace/"); await page.locator("#mPend small", { hasText: "1 need your decision" }).waitFor(); await page.locator("#mPend").click(); await page.locator("#payRows tr", { hasText: "UMS00000001" }).waitFor(); assert.equal(await page.locator("#payRows tr").count(), 1);
    ok(`P06 ${label}: record, accept, reverse and history in one dialog; decisions listed and linked from the dashboard; accessible, no overflow`);

    await page.goto("/workspace/tracking/#statusBox"); const upload = (text) => page.locator("#statusFile").setInputFiles({ name: "paid.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
    await upload("Article,Amount\nRGL00000021,1500\n"); await page.locator("#statusPreview", { hasText: "a column named Amount received" }).waitFor(); assert.equal(await page.locator("#statusGo").isVisible(), false);
    const file = `Article,Status,Amount received,Payment date,Reference\n${art},Delivered,1500,${day(0)},MO-2\n`; await upload(file); await page.locator("#statusMapConfirm").click(); await page.locator("#statusPreview", { hasText: "1 to record, Rs. 1,500" }).waitFor(); await page.locator("#statusGo").click();
    await page.locator("#statusPreview", { hasText: "Recorded 1 payment(s), Rs. 1,500" }).waitFor(); assert.equal((await money(id)).state, "received"); assert.equal((await a.req(`/api/shipments?q=${art}`)).data.rows[0].status, "delivered");
    await page.locator("#statusFile").setInputFiles([]); await upload(file); await page.locator("#statusMapConfirm").click(); await page.locator("#statusPreview", { hasText: `Already recorded: 1 (${art})` }).waitFor(); assert.equal(await page.locator("#statusGo").isVisible(), false);
    ok(`P07 ${label}: one file updates the status and records the payment after a preview; a plain Amount column is never used; the second time nothing is offered`);

    if (label === "desktop") {
      await page.goto("/workspace/"); await page.locator("#batchFile").setInputFiles({ name: "limit.csv", mimeType: "text/csv", buffer: Buffer.from("Tracking Number,Name,Phone,Address,City,COD Amount\nCOD00000031,Test One,03001234567,Street 1,Lahore,100000\nCOD00000032,Test Two,03001234568,Street 2,Lahore,100001\nCOD00000033,Test Three,03001234569,Street 3,Lahore,\nVPL00000034,Test Four,03001234570,Street 4,Lahore,0\n") }); await confirmImport(page);
      await page.locator("#batchCount", { hasText: "4" }).waitFor(); await page.goto("/workspace/tracking/"); await page.locator("#dispatchRecords", { hasText: "at most Rs. 100,000" }).waitFor({ state: "attached" });
      await page.locator("#dispatchRecords", { hasText: "Enter the amount to collect" }).waitFor({ state: "attached" });
      await page.locator("#dispatchDate").fill(day(1)); await page.locator("#dispatchSure").check(); await page.locator("#dispatchGo", { hasText: "of 1 article" }).click(); await page.locator("#dispatchStatus", { hasText: "1 recorded as dispatched" }).waitFor();
      assert.deepEqual([(await a.req("/api/shipments?q=COD00000031")).data.rows[0].amount, (await a.req("/api/shipments?q=COD00000032")).data.total], [100000, 0]);
      assert.equal((await a.req("/api/shipments?q=COD00000033")).data.total + (await a.req("/api/shipments?q=VPL00000034")).data.total, 0);
      ok("P08 a COD, VPL or VPP parcel above the limit, without an amount or with zero is stopped before dispatch with the reason; it is no longer recorded without its amount");
    }
    assert.deepEqual(errors, []); await ctx.close();
  }
  console.log(`PASS ${n} payment checks`);
} catch (error) { console.error(error); process.exitCode = 1; } finally { await browser.close(); w.stop(); }
