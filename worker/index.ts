/// <reference types="@cloudflare/workers-types" />
// ePost.pk site Worker: www -> apex redirect, two same-origin form endpoints, then static assets. No third-party calls.
export interface Env {
  ASSETS: Fetcher;
  /** KV namespace for early-access sign-ups and contact messages. Absent locally unless created. */
  EPOST_FORMS?: KVNamespace;
  APEX_HOST?: string;
}

const MAX_BODY = 4000;
const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[A-Za-z]{2,}$/u;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, max) : "");

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** At most 5 submissions per client per hour. The client address is only stored as a hash and expires. */
async function limited(env: Env, request: Request): Promise<boolean> {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  const key = `rate:${(await sha256(address)).slice(0, 24)}`;
  const count = Number((await env.EPOST_FORMS!.get(key)) ?? "0");
  if (count >= 5) return true;
  await env.EPOST_FORMS!.put(key, String(count + 1), { expirationTtl: 3600 });
  return false;
}

export async function handleForm(request: Request, env: Env, kind: "early-access" | "contact"): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== new URL(request.url).host) return json({ error: "Request not allowed." }, 403);
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return json({ error: "Unsupported request." }, 415);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "The message is too long." }, 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return json({ error: "Invalid request." }, 400); }
  if (clean(body.website, 50)) return json({ message: "Thank you." }); // honeypot: pretend success
  const email = clean(body.email, 160).toLowerCase();
  if (!EMAIL.test(email)) return json({ error: "Please enter a valid email address." }, 400);
  if (body.consent !== true) return json({ error: "Please tick the consent box." }, 400);
  if (!env.EPOST_FORMS) return json({ error: "This form is temporarily unavailable. Please try again later." }, 503);
  if (await limited(env, request)) return json({ error: "Too many submissions. Please try again later." }, 429);
  const now = new Date().toISOString();
  if (kind === "early-access") {
    const record = { email, business: clean(body.business, 100), interest: clean(body.interest, 30), source: clean(body.source, 20), consentAt: now };
    await env.EPOST_FORMS.put(`early:${await sha256(email)}`, JSON.stringify(record));
    return json({ message: "You are on the early-access list. No account has been created and nothing is charged; we will use this address to tell you when access opens." });
  }
  const name = clean(body.name, 80), message = clean(body.message, 1500);
  if (!name || !message) return json({ error: "Please fill in your name and message." }, 400);
  await env.EPOST_FORMS.put(`contact:${now}:${crypto.randomUUID()}`, JSON.stringify({ name, email, message, receivedAt: now }));
  return json({ message: "Thank you. Your message was received; we will reply to the email address you gave." });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const apex = env.APEX_HOST ?? "epost.pk";
    if (url.hostname === `www.${apex}`) { url.hostname = apex; url.protocol = "https:"; return Response.redirect(url.toString(), 301); }
    if (url.protocol === "http:" && url.hostname === apex) { url.protocol = "https:"; return Response.redirect(url.toString(), 301); }
    if (url.pathname === "/api/early-access") return handleForm(request, env, "early-access");
    if (url.pathname === "/api/contact") return handleForm(request, env, "contact");
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
