// Same-origin JSON client for the ePost.pk account API. No third-party requests.
export async function api(path, method = "GET", body) {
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
