// Fictional customer accounts for the browser and API tests (local Worker or private staging with the test outbox).
import assert from "node:assert/strict";
import { Client } from "./local-worker.mjs";
export const PW = "Correct-horse-9";
export async function createAccount(base, email, { name = "Test Person", type = "individual", headers = {} } = {}) {
  const c = new Client(base, headers);
  assert.equal((await c.req("/api/auth/register", { method: "POST", body: { email, password: PW, type, name, terms: true } })).status, 200, `register ${email}`);
  const mail = (await c.req(`/api/_test/outbox?to=${encodeURIComponent(email)}`)).data.messages.find((m) => /token=/.test(m.body));
  assert.equal((await c.req("/api/auth/verify", { method: "POST", body: { token: /token=([\w-]+)/.exec(mail.body)[1] } })).status, 200, `verify ${email}`);
  return c;
}
export async function apiCustomer(base, email, options) {
  const c = await createAccount(base, email, options);
  assert.equal((await c.req("/api/auth/login", { method: "POST", body: { email, password: PW } })).status, 200, `sign in ${email}`);
  return c;
}
export async function signIn(page, email) {
  await page.goto("/login/"); await page.locator('[name="email"]').fill(email); await page.locator('[name="password"]').fill(PW);
  await page.locator("button[type=submit]").click(); await page.waitForURL(/\/workspace\//);
}
