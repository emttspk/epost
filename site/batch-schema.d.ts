export const BATCH_SCHEMA: number; export const BATCH_FIELDS: readonly string[]; export const BATCH_CHUNK: number; export const MAX_BATCH_ROWS: number; export const MAX_SAVED_BATCHES: number; export const MAX_SAVED_ROWS: number; export const BATCH_ID: RegExp;
export function packRecord(row: object): string[];
export function shortened(rows: readonly object[]): number;
export function unpackRecord(values: readonly string[], rowNumber: number): { rowNumber: number } & Record<string, string>;
export function cleanChunk(rows: unknown): string[][] | null;
