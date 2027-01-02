/// <reference types="@cloudflare/workers-types" />
// ePost.pk Worker: staging gate, www/http redirects, customer account API, protected account pages, then static assets. No third-party calls
// except the transactional mail provider (only when an account e-mail is sent).
import { Account } from "./account";
import { handleApi, principal, type ApiEnv } from "./api";
import { Directory } from "./directory";
import { handleForm } from "./forms";
import { SECURITY_HEADERS, cookie, json, sha256, timingSafeEqual } from "./util";

export { Account, Directory, handleForm };
export interface Env extends Omit<ApiEnv, "DIRECTORY" | "ACCOUNT"> {
  ASSETS: Fetcher;
  APEX_HOST?: string;
  /** Durable Object namespaces; optional so unit tests can omit them. */
  DIRECTORY?: DurableObjectNamespace<Directory>;
  ACCOUNT?: DurableObjectNamespace<Account>;
  /** When set (staging only) every request needs this key. Worker secret, never in Git. */
  STAGING_KEY?: string;
}
const STAGE_COOKIE = "__Host-epost_stage";
/** Pages that exist only for a signed-in customer (or administrator). The HTML shell is withheld from everybody else.
 *  EPOST-006A: the whole unified workspace (/workspace and every module below it) is customer-only. */
const PRIVATE_PAGES = new Map<string, "customer" | "admin">([["/admin", "admin"]]);
export const WORKSPACE_MODULES = ["labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings", "plan"];
const privateKind = (path: string): "customer" | "admin" | undefined =>
  path === "/workspace" || path.startsWith("/workspace/") || /mo-artwork/iu.test(path) ? "customer" : PRIVATE_PAGES.get(path);
/** Old bookmarks (EPOST-006A): retired pages move into the workspace; a signed-out visitor then meets the sign-in page. */
export const LEGACY_REDIRECTS: Record<string, string> = { "/dashboard": "/workspace/", "/account": "/workspace/settings/", "/app": "/workspace/labels/" };
/** Public service pages stay for visitors; a signed-in customer is taken straight to the module in the workspace. */
const SERVICE_PAGES: Record<string, string> = { "/labels": "/workspace/labels/", "/money-orders": "/workspace/money-orders/", "/tracking": "/workspace/tracking/", "/complaints": "/workspace/complaints/" };
/** Defence in depth (EPOST-006C): no page of ours reads these from the address, so a page address that carries one is replaced by its clean form
 *  before anything is served. Verification and reset links use `token`, which stays (single use, short-lived, and never sent as a referrer). */
export const CREDENTIAL_PARAMS = ["password", "confirm", "current", "next_password", "again", "passwd", "pwd", "pass"];
function withoutCredentials(url: URL): string | undefined {
  const names = [...new Set(url.searchParams.keys())].filter((name) => CREDENTIAL_PARAMS.includes(name.toLowerCase()));
  if (!names.length) return undefined;
  // A leaked sign-in submission also carries the e-mail address (and any other field of that form): keep only the destination.
  const next = url.searchParams.get("next");
  return url.pathname + (next && /^\/(workspace|admin)(\/[a-z-]*)*$/u.test(next) ? `?next=${encodeURIComponent(next)}` : "");
}
/** Shown when the account database cannot answer (for example the daily limit): a clear page instead of an error, and nobody is signed out. */
const unavailable = () => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Temporarily unavailable | ePost.pk</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 16px;color:#0b1f3f;background:#fff}main{max-width:34rem;margin:0 auto}a{display:inline-block;margin:8px 16px 0 0;color:#0b4aa2;font-weight:600}</style></head><body><main id="main"><div class="page"><h1>Temporarily unavailable</h1><p class="lede">Your workspace cannot be opened right now. Your records and any batch in this browser are safe, and you stay signed in.</p><div class="cta-row"><a class="button btn-green" href="">Try again</a><a class="button btn-line" href="/">ePost.pk home</a></div></div></main></body></html>`,
  { status: 503, headers: { "content-type": "text/html; charset=utf-8", "retry-after": "600", "x-robots-tag": "noindex, nofollow", ...SECURITY_HEADERS } });
const redirect = (location: string) => new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });

async function stagingGate(request: Request, env: Env, url: URL): Promise<Response | undefined> {
  const key = env.STAGING_KEY;
  if (!key) return undefined;
  const expected = await sha256(`stage:${key}`);
  const presented = request.headers.get("x-epost-staging-key");
  if (presented && timingSafeEqual(presented, key)) return undefined;
  if (timingSafeEqual(cookie(request, STAGE_COOKIE) ?? "", expected)) return undefined;
  const offered = url.searchParams.get("stagekey");
  if (offered && timingSafeEqual(offered, key)) {
    url.searchParams.delete("stagekey");
    return new Response(null, { status: 302, headers: { location: url.pathname + url.search, "set-cookie": `${STAGE_COOKIE}=${expected}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`, "cache-control": "no-store" } });
  }
  return new Response("Private ePost.pk staging environment. Access requires the staging key.", { status: 401, headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow", ...SECURITY_HEADERS } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const apex = env.APEX_HOST ?? "epost.pk";
    if (url.hostname === `www.${apex}`) { url.hostname = apex; url.protocol = "https:"; return Response.redirect(url.toString(), 301); }
    if (url.protocol === "http:" && url.hostname === apex) { url.protocol = "https:"; return Response.redirect(url.toString(), 301); }
    const gate = await stagingGate(request, env, url);
    if (gate) return gate;
    if (!url.pathname.startsWith("/api/")) { const cleanUrl = withoutCredentials(url); if (cleanUrl) return redirect(cleanUrl); }
    if (url.pathname === "/api/early-access") return handleForm(request, env, "early-access");
    if (url.pathname === "/api/contact") return handleForm(request, env, "contact");
    if (url.pathname.startsWith("/api/")) {
      if (!env.DIRECTORY || !env.ACCOUNT) return json({ error: "Not found." }, 404);
      // A failure outside our rules (for example the daily database limit of the account) becomes a clear message instead of an empty error.
      // The technical reason is shown on private staging only; it is never logged.
      try { return await handleApi(request, env as ApiEnv, url); }
      catch (error) { return json({ error: "The service is temporarily unavailable. Please try again later.", ...(env.STAGING_KEY ? { detail: String(error).slice(0, 300) } : {}) }, 503); }
    }
    const bare = url.pathname.replace(/\/+$/u, "").replace(/\/index\.html$/u, "") || "/";
    const legacy = LEGACY_REDIRECTS[bare];
    if (legacy) return redirect(legacy + url.search);
    const hasSession = /(?:^|;\s*)__Host-epost_session=/u.test(request.headers.get("cookie") ?? "");
    if (SERVICE_PAGES[bare] && hasSession && env.DIRECTORY && env.ACCOUNT && (await principal(request, env as ApiEnv).catch(() => null))) return redirect(SERVICE_PAGES[bare]);
    const privatePage = privateKind(bare);
    if (privatePage) {
      let who: Awaited<ReturnType<typeof principal>> = null;
      try { if (env.DIRECTORY && env.ACCOUNT) who = await principal(request, env as ApiEnv); } catch { return unavailable(); }
      if (!who) return redirect(`/login/?next=${encodeURIComponent(bare === "/workspace" || bare.startsWith("/workspace/") ? `${bare}/` : url.pathname)}`);
      if (privatePage === "admin" && who.user.role !== "admin") return env.ASSETS.fetch(new Request(new URL("/404.html", url), request)).then((r) => new Response(r.body, { status: 404, headers: r.headers }));
    }
    const response = await env.ASSETS.fetch(request);
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("text/html")) {
      if (!privatePage) return response;
      // A file only signed-in customers may have (the form artwork): kept by their own browser at most, and revalidated.
      const guarded = new Headers(response.headers); guarded.set("cache-control", "private, no-cache");
      return new Response(response.body, { status: response.status, headers: guarded });
    }
    // HTML: never transformed at the edge (keeps Cloudflare from injecting analytics) and account pages are neither cached nor indexed.
    const headers = new Headers(response.headers);
    const existing = headers.get("cache-control");
    // Private pages are never cached and, like every HTML page, never transformed at the edge (no injected analytics beacon in the workspace).
    headers.set("cache-control", privatePage ? "no-store, no-transform" : `${existing ?? "public, max-age=0, must-revalidate"}, no-transform`);
    if (privatePage || ["/login", "/register", "/verify", "/forgot", "/reset"].includes(url.pathname.replace(/\/+$/u, ""))) headers.set("x-robots-tag", "noindex, nofollow");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
} satisfies ExportedHandler<Env>;
