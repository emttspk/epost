/** Reads a customer's workbook into headers and rows. Used by the workspace import (in a Web Worker) and by the regression harness. Nothing is uploaded. */
import { dedupeHeaders, parseCsv } from "./engine";
import { restoreZeroFormattedCells } from "./xlsx";

export type SheetData = { sheet: string; data: unknown[][] };
export type SheetReader = (file: File) => Promise<SheetData[]>;
export type ParsedSheet = { headers: string[]; duplicates: string[]; rows: unknown[][]; date1904: boolean; sheets: string[]; sheetIndex: number; csv: boolean };

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;

export async function parseWorkbook(file: File, sheetIndex: number, readSheets: SheetReader): Promise<ParsedSheet> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error("FILE_SIZE_LIMIT_25MB");
  const csv = file.name.toLowerCase().endsWith(".csv");
  let headers: string[], rows: unknown[][], date1904 = false, sheets: string[] = [];
  if (csv) {
    const parsed = parseCsv(await file.text());
    headers = (parsed.shift() ?? []).map((value) => value.replace(/^\ufeff/, "").trim());
    rows = parsed;
  } else {
    const fileBytes = await file.arrayBuffer();
    const data = await readSheets(file);
    sheets = data.map(({ sheet }) => sheet);
    const matrix = (data[sheetIndex]?.data ?? []).map((row) => [...row]);
    date1904 = restoreZeroFormattedCells(new Uint8Array(fileBytes), matrix, sheetIndex);
    headers = (matrix.shift() ?? []).map((value) => String(value ?? "").trim());
    rows = matrix;
  }
  if (rows.length > MAX_IMPORT_ROWS) throw new Error("ROW_LIMIT_20000");
  // An empty worksheet is still switchable when the workbook has others.
  if ((!headers.length || !rows.length) && sheets.length < 2) throw new Error("NO_ROWS_FOUND");
  // A column with data but no name gets one, so the customer can see it and choose it.
  const width = rows.reduce((n, row) => Math.max(n, row.length), headers.length);
  headers = Array.from({ length: width }, (_, i) => headers[i] || (rows.some((row) => String(row[i] ?? "").trim()) ? `Column ${i + 1} (no name)` : ""));
  const unique = dedupeHeaders(headers);
  return { headers: unique.headers, duplicates: unique.duplicates, rows, date1904, sheets, sheetIndex, csv };
}
