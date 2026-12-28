/** Reads and validates the customer's file away from the page, so the screen stays responsive. The file is parsed once; changing a column match only rebuilds the records. */
import readXlsxFile from "read-excel-file/web-worker";
import { profileColumn } from "../../site/column-map.js";
import { parseDate } from "../../site/ship-core.js";
import { parseWorkbook, type ParsedSheet, type SheetReader } from "../import-file";
import type { ImportMapping } from "../types";
import { buildRows } from "./batch";

export type ImportRequest = { id: number } & ({ type: "read"; file: File; sheet: number } | { type: "build"; mapping: ImportMapping; dispatchColumn: string });
let parsed: ParsedSheet | undefined;
self.onmessage = async ({ data }: MessageEvent<ImportRequest>) => {
  const started = performance.now();
  try {
    if (data.type === "read") {
      parsed = undefined;
      parsed = await parseWorkbook(data.file, data.sheet, readXlsxFile as unknown as SheetReader);
      const { headers, duplicates, sheets, sheetIndex, rows } = parsed;
      const profiles = Object.fromEntries(headers.flatMap((header, i) => (header ? [[header, profileColumn(rows.map((row) => row[i]))]] : [])));
      self.postMessage({ id: data.id, ok: true, headers, duplicates, sheets, sheetIndex, profiles, total: rows.length, ms: performance.now() - started });
    } else {
      if (!parsed) throw new Error("NO_ROWS_FOUND");
      const rows = buildRows(parsed.headers, parsed.rows, data.mapping, parsed.csv, parsed.date1904, parsed.headers.indexOf(data.dispatchColumn), parseDate);
      self.postMessage({ id: data.id, ok: true, rows, ms: performance.now() - started });
    }
  } catch (error) { self.postMessage({ id: data.id, ok: false, error: error instanceof Error ? error.message : "IMPORT_FAILED" }); }
};
