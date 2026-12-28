/**
 * The shared batch (EPOST-006C): one import, one validated dataset, used by Labels, Money Orders, Tracking and Complaints.
 * Working copy: this browser's IndexedDB, tied to the signed-in customer and removed on sign-out. Account copy: only after the customer
 * agrees, only the fields in site/batch-schema.js. The original workbook is read in the browser and never stored or sent.
 */
import { BATCH_CHUNK, BATCH_FIELDS, packRecord, unpackRecord } from "../../site/batch-schema.js";
import { api } from "../../site/api.js";
import { detectMapping, normalizeRows } from "../engine";
import { classifyTrackingPrefix, labelPrefix } from "../tracking-rules";
import type { ImportMapping, Order } from "../types";
import { checkRecord } from "./rules";
import { Selection } from "./selection";

export type BatchRow = Order & { dispatchDate: string };
export type BatchInfo = { id: string; owner: string; name: string; createdAt: number; updatedAt: number; total: number; invalid: number; saved: boolean; local: boolean; /** The customer's choice for this batch: "fit" prints records without a product that does not fit, "on" also prints products that look like an address or phone number. ("off" from EPOST-006D has no effect any more.) */ product?: "fit" | "off" | "on"; fingerprint?: string; /** Where each value came from: field -> column of the file, and the columns that were not used. Kept on this device. */ columns?: Record<string, string>; unused?: string[]; /** When the customer confirmed the columns (EPOST-007A). Batches imported before have none. */ approved?: number };
export type User = { id: string; email: string; name: string };

export const CURRENT_KEY = "epost-current-batch";
export const DB_NAME = "epost-workspace";
const LOCAL_CHUNK = 1000;

// ---------- validation shared by every module (computed once at import, stored with the record) ----------
/** Notes about a record that do not stop it from being used. The sender comes from the profile chosen in each module. */
const NOTES = ["Phone cell was numeric", "Exact contact match", "Duplicate contact number", "Sender ", "Text does not fit", "Generated barcode"];
/** The first reason this record needs correcting, or undefined when its own data is complete. */
export const rowProblem = (row: Order): string | undefined => row.warnings.find((warning) => !NOTES.some((note) => warning.startsWith(note)));
/** Amount collected on delivery: value-payable and cash-on-delivery articles. */
export const collectsAmount = (row: Order) => ["VPL", "VPP", "COD"].includes(labelPrefix(row.tracking));
export const isValuePayable = (row: Order) => { const prefix = classifyTrackingPrefix(row.tracking); return prefix === "VPL" || prefix === "VPP"; };
export function buildRows(headers: string[], cells: unknown[][], mapping: ImportMapping, csv: boolean, date1904: boolean, dispatchColumn: number, parseDate: (value: unknown) => string): BatchRow[] {
  const rows = normalizeRows(headers, cells, { ...mapping, senderName: "", senderAddress: "" }, csv, date1904) as BatchRow[];
  rows.forEach((row, i) => {
    row.warnings = row.warnings.filter((warning) => !warning.startsWith("Sender ")); checkRecord(row);
    const raw = dispatchColumn < 0 ? "" : cells[i][dispatchColumn];
    row.dispatchDate = parseDate(raw instanceof Date ? raw.toISOString() : raw);
  });
  return rows;
}
/** Records that come back from the account are checked again with the same rules. */
function revive(packed: string[][]): BatchRow[] {
  const headers = [...BATCH_FIELDS], mapping = detectMapping([]);
  for (const key of Object.keys(mapping) as Array<keyof ImportMapping>) if (headers.includes(key)) mapping[key] = key;
  return buildRows(headers, packed.map((values) => { const row = unpackRecord(values, 0); return headers.map((h) => row[h]); }), mapping, true, false, headers.indexOf("dispatchDate"), (value) => String(value ?? ""));
}

// ---------- IndexedDB ----------
const wait = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error ?? new Error("STORAGE_FULL")); });
let database: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  return (database ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 3);
    open.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) { open.result.createObjectStore("batches", { keyPath: "id" }); open.result.createObjectStore("rows", { keyPath: ["batch", "seq"] }); }
      if (oldVersion < 2) open.result.createObjectStore("selection", { keyPath: "batch" }); // EPOST-006D
      open.result.createObjectStore("files", { keyPath: "batch" }); // EPOST-007A: the customer's file, kept on this device to correct the columns
    };
    open.onsuccess = () => { open.result.onversionchange = () => open.result.close(); resolve(open.result); };
    open.onerror = () => reject(open.error);
  }));
}
const rowRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export class Batches {
  private constructor(readonly user: User | null, readonly owner: string) {}
  /** Opens the store for the signed-in customer. Anything another customer left in this browser is deleted first. */
  static async open(): Promise<Batches> {
    let me = await api("me");
    const unreachable = () => !me.ok && (me.status === 0 || me.status === 429 || me.status >= 500);
    if (unreachable()) { await new Promise((resolve) => setTimeout(resolve, 1000)); me = await api("me"); }
    if (unreachable()) throw new Error("The service could not be reached. Your batches are safe; reload the page to try again."); // never treat an outage as another customer
    const user = ((me.ok ? me.data.user : null) ?? null) as User | null, store = new Batches(user, user?.id ?? "local");
    if (user) for (const other of (await store.local(true)).filter((b) => b.owner !== store.owner)) await store.forget(other.id);
    return store;
  }
  private async local(everyone = false): Promise<BatchInfo[]> {
    const list = await wait((await db()).transaction("batches").objectStore("batches").getAll()) as BatchInfo[];
    return list.filter((b) => everyone || b.owner === this.owner);
  }
  /** Batches on this device plus those saved in the account, newest first. */
  async list(): Promise<BatchInfo[]> {
    const [local, remote] = await Promise.all([this.local(), this.user ? api("batches") : null]);
    const byId = new Map(local.map((b) => [b.id, b]));
    for (const b of (remote?.ok ? remote.data.batches : []) as { id: string; name: string; total: number; invalid: number; complete: boolean; createdAt: number; updatedAt: number }[]) {
      if (byId.has(b.id) || !b.complete) continue;
      byId.set(b.id, { id: b.id, owner: this.owner, name: b.name, total: b.total, invalid: b.invalid, createdAt: b.createdAt * 1000, updatedAt: b.updatedAt * 1000, saved: true, local: false });
    }
    return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
  get currentId(): string { return localStorage.getItem(CURRENT_KEY) ?? ""; }
  set currentId(id: string) { if (id) localStorage.setItem(CURRENT_KEY, id); else localStorage.removeItem(CURRENT_KEY); }
  async info(id: string): Promise<BatchInfo | undefined> {
    const info = await wait((await db()).transaction("batches").objectStore("batches").get(id)) as BatchInfo | undefined;
    if (info) return info.owner === this.owner ? info : undefined;
    return (await this.list()).find((b) => b.id === id);
  }
  async rows(info: BatchInfo, onProgress?: (loaded: number) => void): Promise<BatchRow[]> {
    if (info.local) {
      const chunks = await wait((await db()).transaction("rows").objectStore("rows").getAll(rowRange(info.id))) as { rows: BatchRow[] }[];
      const rows = chunks.flatMap((chunk) => chunk.rows);
      if (rows.length === info.total) { rows.forEach(checkRecord); info.invalid = rows.filter(rowProblem).length; return rows; } // also batches stored before a rule existed
    }
    const packed: string[][] = [];
    for (let from: number | null = 0; from !== null;) {
      const part = await api(`batches/${info.id}/chunks?from=${from}`);
      if (!part.ok) throw new Error("This batch could not be opened. Please try again.");
      for (const chunk of part.data.chunks as string[][][]) packed.push(...chunk);
      from = part.data.next as number | null; onProgress?.(packed.length);
    }
    const rows = revive(packed);
    await this.store(info, rows); // later module switches read it from this device
    return rows;
  }
  /** The customer's selection in this batch; every record of a new batch is selected. */
  async selection(info: BatchInfo, rows: readonly BatchRow[]): Promise<Selection> {
    const saved = await wait((await db()).transaction("selection").objectStore("selection").get(info.id)) as { ids: number[] } | undefined;
    const save = async (ids: number[]) => { (await db()).transaction("selection", "readwrite").objectStore("selection").put({ batch: info.id, ids }); };
    return new Selection(rows, saved?.ids, (ids) => void save(ids).catch(() => {}));
  }
  /** Keeps a choice about the batch itself (not its records) on this device. */
  async keep(info: BatchInfo): Promise<void> { const tx = (await db()).transaction("batches", "readwrite"); tx.objectStore("batches").put({ ...info }); await done(tx); }
  /** The file a batch came from, kept on this device only so that its columns can be corrected without choosing it again. */
  async keepFile(id: string, file: File, sheet: number): Promise<void> { const tx = (await db()).transaction("files", "readwrite"); tx.objectStore("files").put({ batch: id, file, sheet }); await done(tx); }
  async file(id: string): Promise<{ file: File; sheet: number } | undefined> { return await wait((await db()).transaction("files").objectStore("files").get(id)) as { file: File; sheet: number } | undefined; }
  /** Writes the working copy on this device. */
  async store(info: BatchInfo, rows: BatchRow[]): Promise<BatchInfo> {
    Object.assign(info, { local: true, total: rows.length, invalid: rows.reduce((n, row) => n + (rowProblem(row) ? 1 : 0), 0), updatedAt: Date.now() });
    const tx = (await db()).transaction(["batches", "rows"], "readwrite"), store = tx.objectStore("rows");
    tx.objectStore("batches").put({ ...info });
    for (let i = 0, seq = 0; i < rows.length; i += LOCAL_CHUNK, seq += 1) store.put({ batch: info.id, seq, rows: rows.slice(i, i + LOCAL_CHUNK) });
    await done(tx);
    return info;
  }
  /** Stores the batch in the account. Call only after the customer ticked the consent box. Safe to repeat. */
  async saveToAccount(info: BatchInfo, rows: BatchRow[], onProgress?: (sent: number) => void): Promise<void> {
    const created = await api(`batches/${info.id}`, "PUT", { name: info.name, total: rows.length, invalid: info.invalid, consent: true });
    if (!created.ok) throw new Error(created.data.error ?? "The batch could not be saved.");
    const chunks = Math.ceil(rows.length / BATCH_CHUNK); let next = 0, sent = 0;
    const send = async () => {
      while (next < chunks) {
        const seq = next++, part = rows.slice(seq * BATCH_CHUNK, (seq + 1) * BATCH_CHUNK);
        const r = await api(`batches/${info.id}/chunks/${seq}`, "PUT", { rows: part.map(packRecord) });
        if (!r.ok) throw new Error(r.data.error ?? "The batch could not be saved.");
        sent += part.length; onProgress?.(sent);
      }
    };
    await Promise.all([send(), send(), send(), send()]);
    info.saved = true;
    const tx = (await db()).transaction("batches", "readwrite"); tx.objectStore("batches").put({ ...info }); await done(tx);
  }
  /** After a correction: keeps the device copy and, when the batch is saved, the matching part of the account copy up to date. */
  async update(info: BatchInfo, rows: BatchRow[], index: number): Promise<void> {
    await this.store(info, rows);
    if (!info.saved) return;
    const seq = Math.floor(index / BATCH_CHUNK);
    const part = await api(`batches/${info.id}/chunks/${seq}`, "PUT", { rows: rows.slice(seq * BATCH_CHUNK, (seq + 1) * BATCH_CHUNK).map(packRecord) });
    const meta = await api(`batches/${info.id}`, "PUT", { name: info.name, total: rows.length, invalid: info.invalid });
    if (!part.ok || !meta.ok) throw new Error("Corrected on this device. The copy in your account could not be updated; correct the record again to retry.");
  }
  async forget(id: string): Promise<void> {
    const tx = (await db()).transaction(["batches", "rows", "selection", "files"], "readwrite");
    tx.objectStore("files").delete(id); tx.objectStore("batches").delete(id); tx.objectStore("selection").delete(id); tx.objectStore("rows").delete(rowRange(id));
    await done(tx);
  }
  /** Deletes a batch from this device and from the account. Confirmed dispatches stay in Tracking. */
  async remove(info: BatchInfo): Promise<void> {
    if (info.saved) { const r = await api(`batches/${info.id}`, "DELETE"); if (!r.ok && r.status !== 404) throw new Error("The batch could not be deleted. Please try again."); }
    await this.forget(info.id);
    if (this.currentId === info.id) this.currentId = "";
  }
}
