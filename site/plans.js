// The one authoritative plan definition (EPOST-MO-005). The account database is seeded from it and the administrator's saved plans replace it;
// nothing else in the application states a price or an allowance. `null` means no fixed limit; 0 means the feature is not part of the plan.
export const LIMIT_KEYS = ["labelsBatch", "labelsMonth", "moneyBatch", "moneyMonth", "trackedMonth", "complaintsMonth"];
export const LIMIT_LABELS = { labelsBatch: "Labels per print job", labelsMonth: "Labels per month", moneyBatch: "Money Orders per print job", moneyMonth: "Money Orders per month", trackedMonth: "Tracked articles per month", complaintsMonth: "Complaints per month" };
export const USAGE_KINDS = { labels: "labels", money: "money", tracked: "tracked", complaints: "complaints" };
const plan = (id, name, price, limits, flags = {}) => ({ id, name, price, payments: false, priority: false, fairUse: false, active: true, ...limits, ...flags });
export const DEFAULT_PLANS = [
  plan("free", "Free", 0, { labelsBatch: 25, labelsMonth: 1000, moneyBatch: 25, moneyMonth: 1000, trackedMonth: 0, complaintsMonth: 0 }),
  plan("business", "Business", 1500, { labelsBatch: 250, labelsMonth: 2500, moneyBatch: 250, moneyMonth: 2500, trackedMonth: 2500, complaintsMonth: 250 }, { payments: true }),
  plan("premium", "Premium", 2500, { labelsBatch: 500, labelsMonth: 5000, moneyBatch: 500, moneyMonth: 5000, trackedMonth: 5000, complaintsMonth: 500 }, { payments: true }),
  plan("platinum", "Platinum", 15000, { labelsBatch: null, labelsMonth: 25000, moneyBatch: null, moneyMonth: 25000, trackedMonth: 25000, complaintsMonth: 2500 }, { payments: true, priority: true, fairUse: true }),
];
export const FREE = "free";
const limit = (value) => (value === null || value === "" || value === undefined ? null : Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 10_000_000 ? Number(value) : NaN);
/** A plan as the administrator may save it, or a message saying what is wrong. */
export function cleanPlan(input) {
  const id = String(input?.id ?? "").trim().toLowerCase(), name = String(input?.name ?? "").trim().slice(0, 40), price = Number(input?.price);
  if (!/^[a-z][a-z0-9-]{1,23}$/u.test(id)) return "The plan id needs 2 to 24 small letters, digits or hyphens.";
  if (!name) return "The plan needs a name.";
  if (!Number.isInteger(price) || price < 0 || price > 10_000_000) return "The price must be a whole number of rupees.";
  const out = { id, name, price, payments: input.payments === true, priority: input.priority === true, fairUse: input.fairUse === true, active: input.active !== false };
  for (const key of LIMIT_KEYS) { out[key] = limit(input[key]); if (Number.isNaN(out[key])) return `${LIMIT_LABELS[key]}: enter a whole number, or leave it empty for no fixed limit.`; }
  return out;
}
/** Usage periods are Pakistan calendar months (UTC+5, no daylight saving): counters start again at 00:00 Pakistan time on the 1st. */
export const periodOf = (ms = Date.now()) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 7);
export const dayPK = (ms = Date.now()) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 10);
/** The plan in force for a subscription: outside its dates, or when its plan is gone, the customer is on Free. Dates are inclusive Pakistan days. */
export function effectivePlan(plans, sub, today = dayPK()) {
  const byId = (id) => plans.find((p) => p.id === id), free = byId(FREE) ?? DEFAULT_PLANS[0];
  const running = Boolean(sub) && (!sub.start || sub.start <= today) && (!sub.expires || sub.expires >= today) && Boolean(byId(sub.plan));
  const base = running ? byId(sub.plan) : free, overrides = running ? sub.overrides ?? {} : {};
  const out = { ...base };
  for (const key of LIMIT_KEYS) if (key in overrides) out[key] = overrides[key];
  return { ...out, expired: Boolean(sub?.expires && sub.expires < today), trial: running && sub.trial === true, expires: running ? sub.expires ?? "" : "" };
}
export const allows = (plan, feature) => (feature === "tracking" ? plan.trackedMonth !== 0 : feature === "complaints" ? plan.complaintsMonth !== 0 : feature === "payments" ? plan.payments === true : true);
export const allowanceText = (value) => (value === null ? "No fixed limit" : value === 0 ? "Not included" : value.toLocaleString("en-PK"));
export const priceText = (price) => (price ? `PKR ${price.toLocaleString("en-PK")} per month` : "PKR 0");
export const LOCKED_TEXT = "Available on paid plans.";
