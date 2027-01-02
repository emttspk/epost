// Account sync for browser-local data. Signed-in customers get their sender profiles, saved column mappings and shipment notebook stored in
// their own account; signed-out visitors keep using local storage only (nothing leaves the device). Shared by the label workspace and Tracking.
import { api } from "./api.js";

const OWNER = "epost-sync-owner";
export const KEYS = {
  profiles: "epost-sender-profiles-v1", templates: "epost-label-templates-v1", lastMapping: "epost-label-mapping-v2", shipments: "epost-shipment-notebook-v1", labelPrefs: "epost-label-prefs-v1",
};
/** Names changed in this browser whose account copy is not confirmed yet. Survives a page change, so a quick switch between modules never loses the change. */
const PENDING = "epost-sync-pending";
const pending = () => { try { return new Set(JSON.parse(localStorage.getItem(PENDING) ?? "[]")); } catch { return new Set(); } };
const EMPTY_ON_REMOVE = new Set(["shipments"]);
let signedIn = false;

async function call(path, method = "GET", body) {
  const response = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
const hasContent = (value) => Array.isArray(value) ? value.length > 0 : value && typeof value === "object" ? ("profiles" in value ? value.profiles.length > 0 : Object.keys(value).length > 0) : false;

export function clearLocalAccountData() { for (const key of Object.values(KEYS)) localStorage.removeItem(key); localStorage.removeItem(OWNER); localStorage.removeItem(PENDING); }

/** Signs the browser copy to the account: hydrate from the account, adopt guest data into an empty account, then mirror later changes. */
export async function startSync(names) {
  let user;
  const answer = await api("me"); // shared with the shell of the same screen
  if (!answer.ok) return null; // no API (local development) or offline: guest mode
  user = answer.data.user;
  if (!user) { signedIn = false; return null; }
  signedIn = true;
  // Data left in this browser by a DIFFERENT customer must never reach this account.
  const owner = localStorage.getItem(OWNER);
  if (owner && owner !== user.id) { for (const key of Object.values(KEYS)) localStorage.removeItem(key); localStorage.removeItem(PENDING); }
  const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
  const mark = (name, waiting) => { const list = pending(); if (waiting) list.add(name); else list.delete(name); set.call(localStorage, PENDING, JSON.stringify([...list])); };
  const unsent = owner === user.id ? pending() : new Set();
  for (const name of names) {
    try {
      if (unsent.has(name) && localStorage.getItem(KEYS[name])) { await call(`data/${name}`, "PUT", { value: JSON.parse(localStorage.getItem(KEYS[name])) }); mark(name, false); continue; }
      const remote = (await call(`data/${name}`)).value;
      if (hasContent(remote)) localStorage.setItem(KEYS[name], JSON.stringify(remote));
      else {
        const local = localStorage.getItem(KEYS[name]);
        if (local) { const parsed = JSON.parse(local); if (hasContent(parsed)) await call(`data/${name}`, "PUT", { value: parsed }); }
      }
    } catch { /* keep the local copy; the next change retries */ }
  }
  localStorage.setItem(OWNER, user.id);
  const timers = new Map(), latest = new Map();
  const push = (name, value) => { clearTimeout(timers.get(name)); mark(name, true); const turn = {}; latest.set(name, turn); timers.set(name, setTimeout(() => call(`data/${name}`, "PUT", { value }).then(() => { if (latest.get(name) === turn) mark(name, false); }).catch(() => {}), 700)); };
  const byKey = new Map(names.map((name) => [KEYS[name], name]));
  Storage.prototype.setItem = function (key, value) { set.call(this, key, value); if (this === localStorage && byKey.has(key)) { try { push(byKey.get(key), JSON.parse(value)); } catch { /* ignore malformed */ } } };
  Storage.prototype.removeItem = function (key) { remove.call(this, key); if (this === localStorage && byKey.has(key) && EMPTY_ON_REMOVE.has(byKey.get(key))) push(byKey.get(key), []); };
  return user;
}
/** True once startSync has linked this browser to a signed-in account (profiles and mappings are then stored in the account too). */
export function isAccountSynced() { return signedIn; }
/** Records a customer action (label batch, PDF, ...) for the dashboard. Signed-out visitors are not tracked. */
export async function logActivity(type, count = 0) { if (signedIn) try { await call("activity", "POST", { type, count }); } catch { /* optional */ } }
