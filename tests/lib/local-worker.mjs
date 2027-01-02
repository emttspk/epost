// Starts the ePost Worker locally (wrangler dev --local, real Durable Objects/KV via workerd) for integration tests. Binds to 127.0.0.1 only.
import "./workspace.mjs";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TMP_DIR } from "./workspace.mjs";

const project = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export async function startWorker({ port, vars: given = {}, name = "w", keep = false, config }) {
  const vars = { DAILY_BULK_ROWS: 100000000, ...given }; // volume tests run on this PC, where the shared daily limit does not apply
  const persist = join(TMP_DIR, `local-worker-${name}-${port}`);
  if (!keep) rmSync(persist, { recursive: true, force: true }); // keep: restart on the same Durable Object/KV state (configuration changes)
  mkdirSync(persist, { recursive: true });
  const args = [join(project, "node_modules/wrangler/bin/wrangler.js"), "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", persist];
  if (config) args.push("--config", config); // tests of a derived configuration (routing.mjs)
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
  const env = { ...process.env, XDG_CONFIG_HOME: join(TMP_DIR, `wrangler-config-${name}`), WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false", CI: "1" };
  const child = spawn(process.execPath, args, { cwd: project, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 240; i++) {
    try { const r = await fetch(`${base}/api/config`); if (r.status === 200 || r.status === 401) return { base, stop: () => { child.kill(); }, log: () => log }; } catch { /* not yet */ }
    if (child.exitCode !== null) throw new Error(`wrangler exited: ${log.slice(-800)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`worker did not start: ${log.slice(-800)}`);
}
/** Minimal cookie-keeping client. */
export class Client {
  constructor(base, headers = {}, { rotateIp = false } = {}) { this.base = base; this.cookies = new Map(); this.headers = headers; this.rotateIp = rotateIp; this.ip = Client.randomIp(); }
  static randomIp() { return `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`; }
  async req(path, { method = "GET", body, origin = this.base, headers = {}, raw = false } = {}) {
    const ip = this.rotateIp ? Client.randomIp() : this.ip;
    const h = { ...(process.env.TARGET_URL ? {} : { "cf-connecting-ip": ip }), "x-test-client-ip": ip, ...this.headers, ...headers };
    if (origin) h.origin = origin;
    if (body !== undefined) h["content-type"] = "application/json";
    if (this.cookies.size) h.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(this.base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [pair] = c.split(";"); const [k, ...v] = pair.split("="); if (/Max-Age=0/i.test(c) || !v.join("=")) this.cookies.delete(k); else this.cookies.set(k, v.join("=")); }
    if (raw) return res;
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers, setCookie: res.headers.getSetCookie?.() ?? [] };
  }
}
