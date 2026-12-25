import { describe, expect, it } from "vitest";
import worker, { type Env } from "../worker/index";

const store = new Map<string, string>();
const kv = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v) } as unknown as KVNamespace;
const assets = { fetch: async () => new Response("asset") } as unknown as Fetcher;
const env = (withKv = true): Env => ({ ASSETS: assets, EPOST_FORMS: withKv ? kv : undefined, APEX_HOST: "epost.pk" });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://epost.pk${path}`, { method: "POST", headers: { origin: "https://epost.pk", "content-type": "application/json", "cf-connecting-ip": "203.0.113.7", ...headers }, body: JSON.stringify(body) });
const good = { email: "Test.User@example.com", consent: true, source: "home" };

describe("site worker", () => {
  it("redirects www to the apex and http to https", async () => {
    const a = await worker.fetch(new Request("https://www.epost.pk/help/?x=1"), env());
    expect(a.status).toBe(301);
    expect(a.headers.get("location")).toBe("https://epost.pk/help/?x=1");
    const c = await worker.fetch(new Request("http://www.epost.pk/"), env());
    expect(c.headers.get("location")).toBe("https://epost.pk/");
    const b = await worker.fetch(new Request("http://epost.pk/"), env());
    expect(b.status).toBe(301);
    expect(b.headers.get("location")).toBe("https://epost.pk/");
  });
  it("serves assets for normal paths and 404 JSON for unknown API paths", async () => {
    expect(await (await worker.fetch(new Request("https://epost.pk/"), env())).text()).toBe("asset");
    expect((await worker.fetch(new Request("https://epost.pk/api/other"), env())).status).toBe(404);
  });
  it("stores an early-access sign-up by hashed address with consent", async () => {
    store.clear();
    const res = await worker.fetch(post("/api/early-access", good), env());
    expect(res.status).toBe(200);
    const keys = [...store.keys()].filter((k) => k.startsWith("early:"));
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain("example");
    expect(JSON.parse(store.get(keys[0])!).email).toBe("test.user@example.com");
  });
  it("rejects bad input", async () => {
    store.clear();
    expect((await worker.fetch(post("/api/early-access", { ...good, consent: false }), env())).status).toBe(400);
    expect((await worker.fetch(post("/api/early-access", { ...good, email: "nope" }), env())).status).toBe(400);
    expect((await worker.fetch(post("/api/early-access", good, { origin: "https://evil.example" }), env())).status).toBe(403);
    expect((await worker.fetch(post("/api/early-access", good, { "content-type": "text/plain" }), env())).status).toBe(415);
    expect((await worker.fetch(post("/api/early-access", { ...good, email: "a@b.co", pad: "x".repeat(5000) }), env())).status).toBe(413);
    expect((await worker.fetch(new Request("https://epost.pk/api/early-access"), env())).status).toBe(405);
    expect(store.size).toBe(0);
  });
  it("silently drops honeypot submissions and returns 503 without storage", async () => {
    store.clear();
    expect((await worker.fetch(post("/api/early-access", { ...good, website: "http://spam" }), env())).status).toBe(200);
    expect([...store.keys()].filter((k) => k.startsWith("early:"))).toHaveLength(0);
    expect((await worker.fetch(post("/api/early-access", good), env(false))).status).toBe(503);
  });
  it("accepts a contact message and rate-limits after five submissions", async () => {
    store.clear();
    const msg = { name: "Test", email: "t@example.com", message: "Hello", consent: true };
    for (let i = 0; i < 5; i++) expect((await worker.fetch(post("/api/contact", msg), env())).status).toBe(200);
    expect((await worker.fetch(post("/api/contact", msg), env())).status).toBe(429);
    expect([...store.keys()].filter((k) => k.startsWith("contact:"))).toHaveLength(5);
  });
});
