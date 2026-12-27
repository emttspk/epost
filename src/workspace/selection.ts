/**
 * Which records of a batch the customer selected (EPOST-006D). One selection per batch, shared by the dashboard and every module, kept with the
 * batch in this browser. A record is identified by its row number in the imported file, which never changes when records are corrected, filtered
 * or paged. The selection is the customer's own choice: a record that cannot be printed stays selected and is reported, never silently dropped.
 */
import type { BatchRow } from "./batch";

export const recordId = (row: BatchRow): number => row.rowNumber;
export class Selection {
  private ids: Set<number>;
  /** `stored` undefined = a new batch: every record is selected. */
  constructor(rows: readonly BatchRow[], stored: readonly number[] | undefined, private save: (ids: number[]) => void = () => {}) {
    const known = new Set(rows.map(recordId)); this.ids = stored ? new Set(stored.filter((id) => known.has(id))) : known;
  }
  get size(): number { return this.ids.size; }
  has(row: BatchRow): boolean { return this.ids.has(recordId(row)); }
  set(rows: readonly BatchRow[], on: boolean): void { for (const row of rows) if (on) this.ids.add(recordId(row)); else this.ids.delete(recordId(row)); this.save([...this.ids]); }
  clear(): void { this.ids.clear(); this.save([]); }
}
