// EPOST-005A real email delivery test on PRIVATE staging (Worker in MAIL_MODE=outbox+send for the run only; see scripts/epost-email-e2e.ps1).
// Uses the provider's own test recipients (delivered@resend.dev, bounced@resend.dev) so no real person is mailed. Fictional data only.
// Env: TARGET_URL, STAGING_KEY (staging gate), RESEND_READ_KEY (setup key; only used to read delivery status, never printed).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Client } from "./lib/local-worker.mjs";

const base = process.env.TARGET_URL?.replace(/\/$/, "");
if (!base || !process.env.STAGING_KEY || !process.env.RESEND_READ_KEY) throw new Error("TARGET_URL, STAGING_KEY and RESEND_READ_KEY are required");
const FROM_DOMAIN = process.env.MAIL_DOMAIN ?? "mail.epost.pk";
const PW = "Correct-horse-9";
const tag = randomBytes(4).toString("hex");
const client = () => new Client(base, { "x-epost-staging-key": process.env.STAGING_KEY });
let n = 0;
const ok = (id) => console.log(`PASS ${id}`) || n++;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outbox = async (c, to) => (await c.req(`/api/_test/outbox?to=${encodeURIComponent(to)}`)).data.messages;
const tokenFrom = (m) => /token=([\w-]+)/.exec(m.body)?.[1];
async function provider(id) {
  await sleep(600);
  const r = await fetch(`https://api.resend.com/emails/${id}`, { headers: { Authorization: `Bearer ${process.env.RESEND_READ_KEY}` } });
  assert.equal(r.status, 200, `provider lookup ${r.status}`);
  return r.json();
}
async function waitFor(id, want, seconds = 90) {
  let last = "";
  for (let i = 0; i < seconds / 3; i++) { const e = await provider(id); last = e.last_event; if (want.includes(last)) return e; await sleep(3000); }
  throw new Error(`message ${id.slice(0, 8)}… ended as '${last}', wanted ${want.join("/")}`);
}

try {
  const email = `delivered+${tag}@resend.dev`;
  const c = client();
  // 1. registration: confirmation mail accepted by the provider and delivered
  let r = await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type: "business", name: "Delivery Test Traders", terms: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const confirm = (await outbox(c, email)).find((m) => /Confirm/.test(m.subject));
  assert.ok(confirm?.providerId, "confirmation mail has a provider id (it was sent)");
  const e1 = await waitFor(confirm.providerId, ["delivered"]);
  assert.match(e1.from, new RegExp(`@${FROM_DOMAIN.replaceAll(".", "\\.")}>?$`), "sent from the dedicated sending domain");
  assert.match(e1.html ?? "", /ePost\.pk/); assert.match(e1.html ?? "", /Pakistan Post/);
  assert.doesNotMatch(e1.html ?? "", /<img[^>]+(track|pixel)|googleapis|fonts\./i, "no tracking or remote fonts");
  ok("E1 confirmation email is sent from mail.epost.pk and delivered");
  // 2. verification link works; sign-in refused before, allowed after; welcome mail delivered once
  assert.equal((await client().req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 403);
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token: tokenFrom(confirm) } })).status, 200);
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token: tokenFrom(confirm) } })).status, 400, "link is single-use");
  const welcomes = (await outbox(c, email)).filter((m) => /Welcome/.test(m.subject));
  assert.equal(welcomes.length, 1);
  await waitFor(welcomes[0].providerId, ["delivered"]);
  assert.equal((await c.req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 200);
  ok("E2 verification link works once; welcome email delivered exactly once; sign-in opens");
  // 3. password recovery over real email
  const rc = client();
  assert.equal((await rc.req("/api/auth/forgot", { method: "POST", body: { email } })).status, 200);
  const reset = (await outbox(rc, email)).find((m) => /Reset/.test(m.subject));
  assert.ok(reset?.providerId);
  await waitFor(reset.providerId, ["delivered"]);
  assert.equal((await rc.req("/api/auth/reset", { method: "POST", body: { token: tokenFrom(reset), password: "Brand-new-pass-5" } })).status, 200);
  assert.equal((await client().req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 401, "old password refused");
  assert.equal((await client().req("/api/auth/login", { method: "POST", body: { email, password: "Brand-new-pass-5" } })).status, 200);
  ok("E3 password-recovery email delivered; link resets the password once");
  // 4. duplicate registration sends the existing-account notice, reveals nothing in the response
  const dup = client();
  const rd = await dup.req("/api/auth/register", { method: "POST", body: { email, password: PW, type: "business", name: "Delivery Test Traders", terms: true } });
  assert.equal(rd.status, 200);
  const notice = (await outbox(dup, email)).find((m) => /already|account/i.test(m.subject) && !/Confirm|Welcome|Reset/.test(m.subject));
  assert.ok(notice?.providerId, "existing-account notice sent");
  await waitFor(notice.providerId, ["delivered"]);
  ok("E4 duplicate registration: neutral response, existing-account notice delivered");
  // 5. a bounce is recorded by the provider and does not break the site
  const bounceAddr = `bounced+${tag}@resend.dev`;
  const bc = client();
  assert.equal((await bc.req("/api/auth/register", { method: "POST", body: { email: bounceAddr, password: PW, type: "individual", name: "Bounce Test", terms: true } })).status, 200);
  const bm = (await outbox(bc, bounceAddr)).find((m) => /Confirm/.test(m.subject));
  assert.ok(bm?.providerId);
  const eb = await waitFor(bm.providerId, ["bounced", "suppressed", "delivery_delayed"]);
  assert.equal((await bc.req("/api/auth/login", { method: "POST", body: { email: bounceAddr, password: PW } })).status, 403, "unverified address cannot sign in");
  ok(`E5 bounced address stays unverified (provider status: ${eb.last_event})`);
  console.log(`EMAIL DELIVERY: ${n} checks passed`);
} catch (error) { console.error(String(error?.message ?? error).replace(/re_[A-Za-z0-9_]+/g, "re_***")); process.exitCode = 1; }
