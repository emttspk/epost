// Account sync for browser-local data. Signed-in customers get their sender profiles, saved column mappings and shipment notebook stored in
// their own account; signed-out visitors keep using local storage only (nothing leaves the device). Shared by the label workspace and Tracking.
const OWNER = "epost-sync-owner";
export const KEYS = {
  profiles: "epost-sender-profiles-v1", templates: "epost-label-templates-v1", lastMapping: "epost-label-mapping-v2", shipments: "epost-shipment-notebook-v1",
};
const EMPTY_ON_REMOVE = new Set(["shipments"]);
let signedIn = false;

async function call(path, method = "GET", body) {
  const response = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
const hasContent = (value) => Array.isArray(value) ? value.length > 0 : value && typeof value === "object" ? ("profiles" in value ? value.profiles.length > 0 : Object.keys(value).length > 0) : false;

export function clearLocalAccountData() { for (const key of Object.values(KEYS)) localStorage.removeItem(key); localStorage.removeItem(OWNER); }

/** Signs the browser copy to the account: hydrate from the account, adopt guest data into an empty account, then mirror later changes. */
export async function startSync(names) {
  let user;
  try { user = (await call("me")).user; } catch { return null; } // no API (local development) or offline: guest mode
  if (!user) { signedIn = false; return null; }
  signedIn = true;
  // Data left in this browser by a DIFFERENT customer must never reach this account.
  const owner = localStorage.getItem(OWNER);
  if (owner && owner !== user.id) for (const key of Object.values(KEYS)) localStorage.removeItem(key);
  for (const name of names) {
    try {
      const remote = (await call(`data/${name}`)).value;
      if (hasContent(remote)) localStorage.setItem(KEYS[name], JSON.stringify(remote));
      else {
        const local = localStorage.getItem(KEYS[name]);
        if (local) { const parsed = JSON.parse(local); if (hasContent(parsed)) await call(`data/${name}`, "PUT", { value: parsed }); }
      }
    } catch { /* keep the local copy; the next change retries */ }
  }
  localStorage.setItem(OWNER, user.id);
  const timers = new Map();
  const push = (name, value) => { clearTimeout(timers.get(name)); timers.set(name, setTimeout(() => call(`data/${name}`, "PUT", { value }).catch(() => {}), 700)); };
  const byKey = new Map(names.map((name) => [KEYS[name], name]));
  const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
  Storage.prototype.setItem = function (key, value) { set.call(this, key, value); if (this === localStorage && byKey.has(key)) { try { push(byKey.get(key), JSON.parse(value)); } catch { /* ignore malformed */ } } };
  Storage.prototype.removeItem = function (key) { remove.call(this, key); if (this === localStorage && byKey.has(key) && EMPTY_ON_REMOVE.has(byKey.get(key))) push(byKey.get(key), []); };
  return user;
}
/** True once startSync has linked this browser to a signed-in account (profiles and mappings are then stored in the account too). */
export function isAccountSynced() { return signedIn; }
/** Records a customer action (label batch, PDF, ...) for the dashboard. Signed-out visitors are not tracked. */
export async function logActivity(type, count = 0) { if (signedIn) try { await call("activity", "POST", { type, count }); } catch { /* optional */ } }
