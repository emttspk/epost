// Loose declarations for the plain-JavaScript shared core (site/ship-core.js) so the Worker can import it under `strict`.
export type ShipRecord = { id?: string; article: string; dispatchNo?: number; booked: string; recipient: string; destination: string; service: string; amount: number | null; payment: string; notes: string; status: string; statusSource?: string; statusAt?: string | null };
export const STATUSES: string[]; export const PAYMENTS: string[]; export const SERVICES: string[]; export const DEFAULT_BANDS: number[]; export const BAND_NAMES: string[];
export const MAX_SHIPMENTS: number; export const IMPORT_BATCH: number; export const OFFICIAL_TRACK: string; export const OFFICIAL_COMPLAINTS: string;
export const COMPLAINT_KINDS: Record<string, string>; export const COMPLAINT_CHANNELS: string[]; export const SHIPMENT_HEADER: string[]; export const STATUS_LABEL: Record<string, string>;
export function todayPK(now?: number): string; export function parseDate(v: unknown): string; export function daysBetween(a: string, b: string): number;
export function articleKey(v: unknown): string; export function suggestService(v: unknown): string; export function officialTrackUrl(a: string): string;
export function validBands(b: unknown): boolean; export function isOpen(s: string): boolean; export function ageOf(r: { booked: string }, today: string): number;
export function aging(r: { booked: string; status: string }, today: string, bands?: number[]): { age: number; band: number; name: string; alert: boolean };
export function canTransition(from: string, to: string, correction?: boolean): boolean; export function statusSource(v: unknown): string;
export function normalizeInput(raw: unknown, o?: { today?: string; requireDate?: boolean }): { ok: true; record: ShipRecord } | { ok: false; errors: string[] };
export function planImport(existing: ShipRecord[], incoming: ShipRecord[], o?: { onDuplicate?: string; onReforward?: string }): { add: ShipRecord[]; update: { id: string; record: ShipRecord }[]; duplicates: { article: string; booked: string; existingId: string | null }[]; reforwards: { article: string; booked: string; previous: string[] }[]; skipped: number };
export function filterRecords(r: ShipRecord[], q?: Record<string, unknown>, today?: string, bands?: number[]): ShipRecord[];
export function sortRecords(r: ShipRecord[], sort?: string, dir?: string): ShipRecord[];
export function summarize(r: ShipRecord[], today?: string, bands?: number[]): { total: number; awaiting: number; delivered: number; returned: number; pendingVerification: number; inTransit: number; bands: number[]; alerts: number; reforwarded: number; outstanding: { count: number; amount: number }; received: { count: number; amount: number } };
export function toCsv(header: string[], rows: unknown[][]): string; export function shipmentRows(r: ShipRecord[], today?: string, bands?: number[]): unknown[][];
export function buildComplaintDraft(o: { kind?: string; shipments?: Partial<ShipRecord>[]; reason?: string; today?: string }): string;
export function complaintMove(c: Record<string, unknown>, to: string, input?: Record<string, unknown>): { ok: boolean; error?: string; reference?: string; submittedAt?: string; channel?: string };
export function complaintsDue(c: { status: string; followUp?: string }[], today?: string): unknown[];
