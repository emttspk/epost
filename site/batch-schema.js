// Shared batch schema (EPOST-006C): ONE definition of what an imported batch is, used by the browser, the Worker and the tests.
// The original workbook never leaves the browser. A batch is stored in the customer's account only after they ask for it, and then only the
// fields below: what the four services need. E-mail addresses, social names and any other column of the file are never sent.
// A record in a batch is a DRAFT: importing it or printing its label is not evidence that the article was booked or dispatched.
export const BATCH_SCHEMA = 1;
/** Order of the values inside one stored record (records travel as arrays, which keeps the transfer small). Append only; never reorder. */
export const BATCH_FIELDS = ["orderId", "orderDate", "serial", "name", "phone", "address", "tracking", "cod", "product", "city", "province", "landmark", "senderName", "senderAddress", "dispatchDate", "mobile2", "whatsapp", "weight", "reforward"];
const MAX = { orderId: 80, orderDate: 40, serial: 20, name: 160, phone: 40, address: 500, tracking: 60, cod: 40, product: 300, city: 80, province: 80, landmark: 200, senderName: 160, senderAddress: 400, dispatchDate: 10, mobile2: 40, whatsapp: 40, weight: 20, reforward: 10 };
export const BATCH_CHUNK = 250;
export const MAX_BATCH_ROWS = 20000;
export const MAX_SAVED_BATCHES = 20;
export const MAX_SAVED_ROWS = 60000;
export const BATCH_ID = /^[A-Za-z0-9-]{8,64}$/u;

/** Keeps text exactly as given (leading zeros included); only control characters, surrounding space and over-long tails are removed. */
const text = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, max);
/** Records holding a value longer than the account copy keeps, so the customer is told instead of losing text without notice. */
export const shortened = (rows) => rows.filter((row) => BATCH_FIELDS.some((field) => String(row[field] ?? "").trim().length > MAX[field])).length;
export const packRecord = (row) => BATCH_FIELDS.map((field) => text(row[field], MAX[field]));
export function unpackRecord(values, rowNumber) {
  const row = { rowNumber };
  BATCH_FIELDS.forEach((field, i) => { row[field] = String(values?.[i] ?? ""); });
  return row;
}
/** Validates one stored chunk coming from a client: arrays of strings in the fixed order, nothing else. Returns null when it is not a chunk. */
export function cleanChunk(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > BATCH_CHUNK) return null;
  const out = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length > BATCH_FIELDS.length || row.some((v) => typeof v !== "string")) return null;
    out.push(BATCH_FIELDS.map((field, i) => text(row[i], MAX[field])));
  }
  return out;
}
