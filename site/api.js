// Same-origin JSON client for the ePost.pk account API. No third-party requests.
// The shell and the module of one screen both ask who is signed in and on which plan: one answer serves both (EPOST-LAUNCH-001A).
// Only a successful answer is kept, for a few seconds, and any change request drops it.
const SHARED_READS = new Set(["me", "me/plan"]), SHARED_MS = 10_000, shared = new Map();
export function api(path, method = "GET", body) {
  if (method !== "GET") { shared.clear(); return send(path, method, body).finally(() => shared.clear()); }
  if (!SHARED_READS.has(path)) return send(path, method, body);
  const kept = shared.get(path);
  if (kept && Date.now() - kept.at < SHARED_MS) return kept.answer;
  const answer = send(path, method, body).then((result) => { if (!result.ok) shared.delete(path); return result; });
  shared.set(path, { at: Date.now(), answer });
  return answer;
}
async function send(path, method, body) {
  try {
    const response = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch { return { ok: false, status: 0, data: { error: "The service could not be reached. Please try again." } }; }
}
export const $ = (selector, root = document) => root.querySelector(selector);
export const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
export const money = (n) => `Rs. ${Number(n).toLocaleString("en-PK")}`;
/** Only same-site paths from this fixed list are accepted as a post-login destination. */
// EPOST-006A: the workspace is the home of a signed-in customer; only its own fixed module paths (and /admin/) are accepted.
export const NEXT_PATHS = ["/workspace", "/workspace/labels", "/workspace/money-orders", "/workspace/tracking", "/workspace/complaints", "/workspace/shipments", "/workspace/payments", "/workspace/settings", "/workspace/plan", "/admin"];
export const safeNext = (value) => (NEXT_PATHS.includes((value ?? "").replace(/\/+$/u, "")) ? `${value.replace(/\/+$/u, "")}/` : "/workspace/");
export function setStatus(node, message, ok = false) { node.className = `form-status${ok ? " ok" : " err"}`; node.textContent = message; }
