/// <reference types="@cloudflare/workers-types" />
// Early-access and contact forms (same-origin JSON, honeypot, consent, hashed rate limit). Stored in KV only.
import { EMAIL, clean, json, sha256 } from "./util";

export interface FormEnv { EPOST_FORMS?: KVNamespace }
const MAX_BODY = 4000;

async function limited(env: FormEnv, request: Request): Promise<boolean> {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  const key = `rate:${(await sha256(address)).slice(0, 24)}`;
  const count = Number((await env.EPOST_FORMS!.get(key)) ?? "0");
  if (count >= 5) return true;
  await env.EPOST_FORMS!.put(key, String(count + 1), { expirationTtl: 3600 });
  return false;
}
export const earlyKey = async (email: string) => `early:${await sha256(email)}`;

export async function handleForm(request: Request, env: FormEnv, kind: "early-access" | "contact"): Promise<Response> {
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
    const key = await earlyKey(email);
    const previous = await env.EPOST_FORMS.get(key);
    const keep = previous ? (JSON.parse(previous) as Record<string, unknown>) : {};
    // One record per address: a repeat sign-up updates it instead of creating a duplicate, and keeps the account link.
    const record = { ...keep, email, business: clean(body.business, 100), interest: clean(body.interest, 30), source: clean(body.source, 20), consentAt: keep.consentAt ?? now };
    await env.EPOST_FORMS.put(key, JSON.stringify(record));
    return json({ message: "You are on the early-access list. This only registers your interest: nothing is charged. To use the free tools with saved profiles, create a free account on the Register page." });
  }
  const name = clean(body.name, 80), message = clean(body.message, 1500);
  if (!name || !message) return json({ error: "Please fill in your name and message." }, 400);
  await env.EPOST_FORMS.put(`contact:${now}:${crypto.randomUUID()}`, JSON.stringify({ name, email, message, receivedAt: now }));
  return json({ message: "Thank you. Your message was received; we will reply to the email address you gave." });
}
