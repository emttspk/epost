// EPOST-007A column mapping rules, shared by the dashboard import and the tracking / payment file imports. Pure functions; nothing leaves the browser.
// A column is judged by what it holds, not only by its name. A column that does not suit a field is never suggested for it, and the customer
// must confirm every mapping before anything is processed.

const PHONE = /(?<!\d)(?:(?:\+|00)?92|0)?[\s().-]*3(?:[\s().-]*\d){9}(?!\d)/u;
const ADDRESS_WORD = /(?<![a-z])(?:house|h\.?\s?no|street|st\.|road|rd\.|block|mohalla|muhalla|colony|town|village|gali|chowk|bazar|bazaar|tehsil|teh\.|district|distt|near|post office|sector|phase|flat|plot)(?![a-z])|مکان|گلی|محلہ|تحصیل|ضلع/iu;
const AMOUNT = /^\s*(?:(?:rs|pkr)\.?\s*)?\d[\d,]*(?:\.\d+)?\s*(?:\/-|\/=)?\s*$/iu;
const ARTICLE = /^(?:RGL|UMS|VPL|VPP|PAR|COD)\d{8}$/u;

/** What a column holds: shares (0 to 1) of its non-empty values, judged on the first 200, and three different samples. */
export function profileColumn(values) {
  const seen = [], samples = [];
  for (const value of values) {
    const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").trim();
    if (!text) continue;
    seen.push(text);
    if (samples.length < 3 && !samples.includes(text.slice(0, 60))) samples.push(text.slice(0, 60));
    if (seen.length >= 200) break;
  }
  const share = (test) => (seen.length ? seen.filter(test).length / seen.length : 0);
  const letters = (text) => (text.match(/\p{L}/gu) ?? []).length;
  return {
    filled: seen.length, samples,
    phone: share((text) => PHONE.test(text) && letters(text) < 3),
    hasPhone: share((text) => PHONE.test(text)),
    words: share((text) => letters(text) >= 3 && !PHONE.test(text) && !/^(?:rs|pkr)\b/iu.test(text)),
    address: share((text) => text.length >= 12 && ADDRESS_WORD.test(text) && /[\d,،]/u.test(text)),
    amount: share((text) => AMOUNT.test(text) && !PHONE.test(text)),
    article: share((text) => ARTICLE.test(text.replace(/[\s-]/gu, "").toUpperCase())),
  };
}

export const PHONE_FIELDS = ["phone", "mobile2", "whatsapp"];
const PLACE = ["city", "province"];

/** Why a column does not suit a field: "error" cannot be confirmed, "warn" needs the customer's tick. Undefined when it suits. */
export function columnProblem(kind, profile) {
  if (!profile || !profile.filled) return undefined;
  const most = (share) => share >= 0.5;
  if (kind === "phone") {
    if (most(profile.words)) return { level: "error", why: "it holds text such as names or addresses, not mobile numbers" };
    if (profile.phone < 0.5) return { level: "warn", why: "few of its values look like mobile numbers" };
  } else if (kind === "amount") {
    if (most(profile.words) || most(profile.hasPhone)) return { level: "error", why: "it does not hold amounts" };
    if (profile.amount < 0.5) return { level: "warn", why: "few of its values look like amounts" };
  } else if (kind === "article") {
    if (most(profile.hasPhone) || most(profile.address)) return { level: "error", why: "it holds phone numbers or addresses, not article numbers" };
    if (profile.article < 0.5) return { level: "warn", why: "few of its values are article numbers (3 letters and 8 digits)" };
  } else if (kind === "product") {
    if (most(profile.address) || most(profile.hasPhone)) return { level: "warn", why: "most of its values look like addresses or phone numbers" };
  } else if (kind === "place") {
    if (most(profile.hasPhone) || most(profile.address)) return { level: "warn", why: "most of its values look like full addresses or phone numbers" };
  } else if (kind === "text") {
    if (most(profile.phone)) return { level: "warn", why: "most of its values are phone numbers" };
  } else if (kind === "address") {
    if (most(profile.phone)) return { level: "error", why: "it holds phone numbers, not addresses" };
  }
  return undefined;
}
export const kindOf = (key) => PHONE_FIELDS.includes(key) ? "phone" : key === "cod" || key === "amountReceived" ? "amount" : key === "tracking" || key === "article" ? "article" : key === "product" ? "product" : PLACE.includes(key) ? "place" : key === "address" ? "address" : "text";

/** Every problem of a mapping {field: column}. `fields` = [{key, label}]; `profiles` = {column: profile}. Only the three contact fields may share a column, and that needs a tick. */
export function mappingIssues(mapping, fields, profiles) {
  const issues = [], used = new Map();
  for (const { key, label } of fields) {
    const column = mapping[key];
    if (!column) continue;
    const problem = columnProblem(kindOf(key), profiles[column]);
    if (problem) issues.push({ key, level: problem.level, text: `${label}: the column “${column}” was chosen, but ${problem.why}.` });
    used.set(column, [...(used.get(column) ?? []), { key, label }]);
  }
  for (const [column, list] of used) {
    if (list.length < 2) continue;
    const contacts = list.every(({ key }) => PHONE_FIELDS.includes(key));
    issues.push({ key: list[1].key, level: contacts ? "warn" : "error", text: `The column “${column}” is used for ${list.map(({ label }) => label).join(" and ")}.${contacts ? " Keep this only if the number really is the same." : " One column can fill one field only."}` });
  }
  return issues;
}

// Invalid numbers in a clearly named column are still that column (suggested, with a warning); address or phone data elsewhere is not.
const NUMBERS = new Set(["phone", "article", "amount"]);
/** Keeps a suggested mapping only where the column suits the field and is not taken. What was held back is returned with its reason. */
export function safeSuggestion(mapping, fields, profiles) {
  const safe = {}, held = [], taken = new Set();
  for (const { key, label } of fields) {
    const column = mapping[key] ?? "";
    const problem = column ? columnProblem(kindOf(key), profiles[column]) : undefined;
    const refused = problem && (problem.level === "error" || !NUMBERS.has(kindOf(key)));
    safe[key] = column && !refused && !taken.has(column) ? column : "";
    if (safe[key]) taken.add(column);
    else if (column) held.push(`“${column}” was not suggested for ${label}: ${problem ? problem.why : "it is already used"}.`);
  }
  return { mapping: safe, held };
}

/** A column the file gave no header (named by the reader so that it can still be chosen by hand). Never suggested, listed last, not part of a file's structure. */
export const isUnnamed = (header) => /^Column \d+ \(no name\)$/u.test(header);
export const namedFirst = (headers) => [...headers.filter((h) => h && !isUnnamed(h)), ...headers.filter(isUnnamed)];
/** The mapping as the customer reads it: two columns, the ePost field and the header of the uploaded file. No values from the file. */
export function mappingTable(rows) {
  const make = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
  return make("table", { className: "ws-map-table" }, make("thead", {}, make("tr", {}, make("th", { scope: "col", textContent: "ePost Field" }), make("th", { scope: "col", textContent: "Uploaded Column Header" }))),
    make("tbody", {}, ...rows.map(({ label, required, select }) => { select.id ||= `map-${select.name}`; return make("tr", {}, make("th", { scope: "row" }, make("label", { htmlFor: select.id, textContent: required ? `${label} *` : label })), make("td", {}, select)); })));
}
const normal = (header) => String(header ?? "").trim().toLowerCase().replace(/[\s._-]+/gu, " ");
/** Identifies files with the same columns, in any order. */
export function structureKey(kind, headers) {
  const named = headers.filter((h) => h && !isUnnamed(h));
  const text = named.map(normal).filter(Boolean).sort().join("\n");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `columns:${kind}:${named.length}:${(hash >>> 0).toString(16)}`;
}

export const TEMPLATES_KEY = "epost-label-templates-v1";
const saved = () => { try { const list = JSON.parse(localStorage.getItem(TEMPLATES_KEY) ?? "[]"); return Array.isArray(list) ? list : []; } catch { return []; } };
/** The customer's own earlier choice for this column structure, as {field: header of this file}. Columns are found by name, so their order may differ; a repeated name is never preselected. */
export function savedMapping(kind, headers, duplicates = []) {
  const found = saved().find((entry) => entry && entry.name === structureKey(kind, headers));
  if (!found || !found.mapping) return undefined;
  const byName = new Map(headers.filter((h) => h && !duplicates.includes(h)).map((h) => [normal(h), h]));
  return Object.fromEntries(Object.entries(found.mapping).map(([key, column]) => [key, byName.get(normal(column)) ?? ""]));
}
/** Saves a confirmed mapping in the customer's own account (and this browser). At most 50 column structures; the oldest goes first. */
export function saveMapping(kind, headers, mapping) {
  const name = structureKey(kind, headers);
  const entry = { name, mapping: Object.fromEntries(Object.entries(mapping).filter(([, column]) => column)), binding: {}, captions: {} };
  try { localStorage.setItem(TEMPLATES_KEY, JSON.stringify([entry, ...saved().filter((other) => other?.name !== name)].slice(0, 50))); } catch { /* storage full: the import still works */ }
}
