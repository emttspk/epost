// EPOST-LAUNCH-001A: exhausted Cloudflare limits, rehearsed locally. No live limit is touched.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../worker/index";

vi.mock("../src/workspace/popup", () => ({ popup: vi.fn() }));
const root = resolve(__dirname, "..");
const EXCEEDED = () => { throw new Error("Exceeded allowed rows written in Durable Objects free tier."); };
const assets = { fetch: async () => new Response("asset") } as unknown as Fetcher;
const namespace = (object: unknown) => ({ idFromName: () => "id", get: () => object }) as never;
const request = (path: string, body?: unknown) => new Request(`https://epost.pk${path}`, { method: body === undefined ? "GET" : "POST", headers: { origin: "https://epost.pk", cookie: `__Host-epost_session=${"s".repeat(43)}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const env = (directory: unknown, account: unknown = {}): Env => ({ ASSETS: assets, APEX_HOST: "epost.pk", DIRECTORY: namespace(directory), ACCOUNT: namespace(account), ADMIN_EMAILS: "admin@example.com" });

describe("the database limit is used up", () => {
  const down = { session: vi.fn(EXCEEDED), allow: vi.fn(EXCEEDED), activeAdmins: vi.fn(EXCEEDED) };
  it("answers once with a temporary message, signs nobody out and retries nothing", async () => {
    for (const [path, body] of [["/api/me", undefined], ["/api/auth/login", { email: "a@example.com", password: "x" }], ["/api/usage/claim", { kind: "labels", keys: [] }]] as const) {
      down.session.mockClear(); down.allow.mockClear();
      const res = await worker.fetch(request(path, body), env(down));
      expect(res.status, path).toBe(503);
      expect(res.headers.get("set-cookie"), path).toBeNull();
      expect(down.session.mock.calls.length + down.allow.mock.calls.length, path).toBe(1);
      expect(JSON.stringify(await res.json()), path).toContain("temporarily unavailable");
    }
  });
  it("shows a self-contained page for the workspace instead of signing out", async () => {
    const res = await worker.fetch(request("/workspace/"), env(down)), html = await res.text();
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(html).toContain("you stay signed in");
    expect(html).not.toMatch(/<link[^>]+stylesheet/u); // it must not depend on a file that may not be served
  });
  it("a used-up bulk budget refuses a large import before anything is written", async () => {
    const account = { shipImport: vi.fn() };
    const directory = { session: async () => ({ id: "u1", email: "admin@example.com", verified: true, status: "active", type: "individual", name: "A", layouts: [], created_at: 1 }), activeAdmins: async (l: string[]) => l, allow: async () => true, spend: vi.fn(async () => false) };
    const res = await worker.fetch(request("/api/shipments/import", { rows: [{ article: "RGL00000001" }], dryRun: false }), env(directory, account));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe("quota");
    expect(account.shipImport).not.toHaveBeenCalled();
  });
});

describe("printing when the allowance cannot be checked", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("does not print and asks the server once (a 503, a Cloudflare limit page, or no network)", async () => {
    const { claimUsage } = await import("../src/workspace/usage");
    for (const answer of [async () => new Response('{"error":"The service is temporarily unavailable."}', { status: 503 }), async () => new Response("<html>Error 1027</html>", { status: 429 }), async () => { throw new TypeError("offline"); }]) {
      const fetchStub = vi.fn(answer);
      vi.stubGlobal("fetch", fetchStub);
      expect(await claimUsage("labels", ["one"])).toBe(false);
      expect(fetchStub).toHaveBeenCalledTimes(1);
    }
  });
});

describe.runIf(process.platform === "win32")("quota script (rehearsed figures, no request to Cloudflare)", () => {
  const dir = join(root, "..", "epost-app-test-workspace", "tmp", "quota");
  const calm = { "Worker requests": 10, "Durable Object requests": 10, "Durable Object duration (GB-s)": 1, "SQLite rows read": 10, "SQLite rows written": 10, "SQLite stored bytes": 10, "KV reads": 1, "KV writes": 1, "KV deletes": 0, "KV lists": 0, "KV stored bytes": 10 };
  const run = (name: string, figures: object) => {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${name}.json`); writeFileSync(file, JSON.stringify(figures));
    return spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "scripts", "epost-quota.ps1"), "-Usage", file], { encoding: "utf8", timeout: 60000 });
  };
  it("passes below half, holds tests at 50 %, warns at 80 %, and treats a missing figure as used up", () => {
    expect(run("calm", calm).status).toBe(0);
    expect(run("half", { ...calm, "Worker requests": 50000 }).status).toBe(2);
    const full = run("full", { ...calm, "KV writes": 800 });
    expect(full.status).toBe(3);
    expect(full.stdout).toContain("highest: KV writes");
    const { ["KV reads"]: _gone, ...missing } = calm;
    expect(run("missing", missing).status).toBe(1);
  }, 120000);
  it("the staging test run stops unless the quota check passes", () => {
    expect(readFileSync(join(root, "scripts", "epost-staging-e2e.ps1"), "utf8")).toMatch(/epost-quota\.ps1'\)\r?\nif \(\$LASTEXITCODE -ne 0\)/u);
  });
});
