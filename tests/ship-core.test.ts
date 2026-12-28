import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM without types
import * as core from "../site/ship-core.js";

const T = "2026-12-26";
const iso = (offset: number) => new Date(Date.parse(`${T}T00:00:00Z`) - offset * 86400000).toISOString().slice(0, 10);

describe("dates and article numbers", () => {
  it("parses the supported date formats and rejects impossible dates", () => {
    expect(core.parseDate("2026-01-05")).toBe("2026-01-05");
    expect(core.parseDate("05/01/2026")).toBe("2026-01-05"); // day first
    expect(core.parseDate("5-1-2026")).toBe("2026-01-05");
    expect(core.parseDate("5 Jan 2026")).toBe("2026-01-05");
    expect(core.parseDate("46027")).toBe("2026-01-05"); // Excel serial
    for (const bad of ["2026-02-30", "31/04/2026", "yesterday", "", "13/13/2026", "1999-01-01"]) expect(core.parseDate(bad)).toBe("");
  });
  it("preserves leading zeros and the original article text, never invents numbers", () => {
    const r = core.normalizeInput({ article: "  00012345678  ", booked: iso(3) }, { today: T });
    expect(r.ok).toBe(true); expect(r.record.article).toBe("00012345678");
    expect(core.normalizeInput({ article: "", booked: iso(3) }, { today: T }).ok).toBe(false);
    expect(core.normalizeInput({ article: "AB", booked: iso(3) }, { today: T }).ok).toBe(false);
    expect(core.normalizeInput({ article: "<script>x</script>", booked: iso(3) }, { today: T }).ok).toBe(false);
    expect(core.normalizeInput({ article: "ART-1", booked: iso(-5) }, { today: T }).errors?.join()).toMatch(/future/);
    expect(core.articleKey("vpl-001 23")).toBe(core.articleKey("VPL00123"));
    expect(core.officialTrackUrl("VPL 123")).toBe("https://ep.gov.pk/emtts/EPTrack_Live.aspx?ArticleIDz=VPL%20123");
  });
  it("validates amount, service, payment and status wording", () => {
    const ok = core.normalizeInput({ article: "VPL12345", booked: iso(1), amount: "Rs. 12,500.50", status: "Delivered", payment: "paid" }, { today: T }).record;
    expect(ok).toMatchObject({ amount: 12500.5, status: "delivered", payment: "received", service: "VPL" });
    expect(core.normalizeInput({ article: "ART-1", booked: iso(1), amount: "12abc" }, { today: T }).ok).toBe(false);
    expect(core.normalizeInput({ article: "ART-1", booked: iso(1), status: "teleported" }, { today: T }).ok).toBe(false);
    expect(core.normalizeInput({ article: "ART-1", booked: iso(1), amount: "100" }, { today: T }).record.payment).toBe("pending");
    expect(core.normalizeInput({ article: "ART-1", booked: iso(1) }, { today: T }).record.payment).toBe("none");
  });
});

describe("aging bands (defaults 0-7 / 8-14 / 15-21 / 22-30 / >30)", () => {
  const cases: [number, string][] = [[0, "Normal"], [7, "Normal"], [8, "Attention"], [14, "Attention"], [15, "Delayed"], [21, "Delayed"], [22, "Urgent"], [30, "Urgent"], [31, "Critical"], [400, "Critical"]];
  it.each(cases)("%i days is %s", (age, name) => expect(core.aging({ booked: iso(age), status: "transit" }, T).name).toBe(name));
  it("never alerts once delivered or returned and ignores payment status", () => {
    for (const status of ["delivered", "returned"]) { const a = core.aging({ booked: iso(60), status, payment: "pending" }, T); expect(a.alert).toBe(false); expect(a.name).toBe("Closed"); }
    expect(core.aging({ booked: iso(60), status: "unverified", payment: "received" }, T).name).toBe("Critical");
    expect(core.aging({ booked: iso(8), status: "transit" }, T).alert).toBe(true);
    expect(core.aging({ booked: iso(7), status: "transit" }, T).alert).toBe(false);
  });
  it("supports configurable thresholds and rejects invalid ones", () => {
    expect(core.aging({ booked: iso(5), status: "transit" }, T, [2, 4, 6, 8]).name).toBe("Delayed");
    for (const bad of [[7, 7, 21, 30], [7, 14, 21], [0, 5, 6, 7], [7, 14, 21, 400], [1.5, 2, 3, 4], "x"]) expect(core.validBands(bad)).toBe(false);
    expect(core.validBands([7, 14, 21, 30])).toBe(true);
    expect(core.bandRanges()[4]).toEqual({ name: "Critical", from: 31, to: null });
  });
});

describe("status transitions", () => {
  it("allows open to closed and reset to pending, blocks silent changes of closed shipments", () => {
    expect(core.canTransition("unverified", "transit")).toBe(true);
    expect(core.canTransition("transit", "delivered")).toBe(true);
    expect(core.canTransition("transit", "unverified")).toBe(true);
    expect(core.canTransition("delivered", "transit")).toBe(false);
    expect(core.canTransition("delivered", "transit", true)).toBe(true);
    expect(core.canTransition("returned", "delivered")).toBe(false);
    expect(core.canTransition("x", "delivered")).toBe(false);
    expect(core.statusSource("provider:acme")).toBe("provider:acme"); expect(core.statusSource("evil<script>")).toBe("manual");
  });
});

describe("duplicates and reforwarded articles", () => {
  const rec = (article: string, booked: string, extra = {}) => ({ article, booked, recipient: "", destination: "", service: "", amount: null, payment: "none", notes: "", status: "unverified", ...extra });
  const existing = [{ ...rec("VPL-100", iso(20)), id: "a", dispatchNo: 1 }];
  it("detects exact duplicates (case/space/dash insensitive) and reforwards", () => {
    const p = core.planImport(existing, [rec("vpl100", iso(20)), rec("VPL 100", iso(5)), rec("NEW-1", iso(2)), rec("NEW-1", iso(2))], { onReforward: "add" });
    expect(p.duplicates.map((d: { article: string }) => d.article)).toEqual(["vpl100", "NEW-1"]);
    expect(p.reforwards).toHaveLength(1);
    expect(p.add.map((a: { article: string; dispatchNo: number }) => [a.article, a.dispatchNo])).toEqual([["VPL 100", 2], ["NEW-1", 1]]);
    expect(p.skipped).toBe(2);
  });
  it("skips reforwards by default, can update details of exact duplicates and numbers further reforwards", () => {
    expect(core.planImport(existing, [rec("VPL-100", iso(5))]).add).toHaveLength(0);
    expect(core.planImport(existing, [rec("VPL-100", iso(20), { notes: "n" })], { onDuplicate: "update" }).update).toHaveLength(1);
    const p = core.planImport(existing, [rec("VPL-100", iso(10)), rec("VPL-100", iso(3))], { onReforward: "add" });
    expect(p.add.map((a: { dispatchNo: number }) => a.dispatchNo)).toEqual([2, 3]);
  });
});

describe("CSV, XLSX and column mapping", () => {
  it("parses quoted CSV with BOM, CRLF, semicolons and embedded newlines", () => {
    expect(core.parseCsv('\ufeffA,B\r\n"x, y","he said ""hi"""\r\n\r\n3,"l1\nl2"')).toEqual([["A", "B"], ["x, y", 'he said "hi"'], ["3", "l1\nl2"]]);
    expect(core.parseCsv("Article;Date\n001;05/01/2026")).toEqual([["Article", "Date"], ["001", "05/01/2026"]]);
  });
  it("suggests a mapping from common header names", () => {
    expect(core.suggestMapping(["Sr", "Barcode No", "Booking Date", "Receiver Name", "Delivery City", "Service Type", "COD Amount (PKR)", "Remarks"])).toMatchObject({ article: 1, booked: 2, recipient: 3, destination: 4, service: 5, amount: 6, notes: 7, status: -1 });
    expect(core.suggestMapping(["foo", "bar"]).article).toBe(-1);
  });
  it("builds records, keeping leading zeros and reporting bad rows with their row numbers", () => {
    const rows = [["Article", "Date", "Amount"], ["RGL00123456", "05/12/2026", "1,500"], ["", "05/12/2026", ""], ["RGL00000123", "31/02/2026", ""], ["VPL00000999", "2026-12-20", "x"]];
    const out = core.buildRecords(rows, core.suggestMapping(rows[0]), { today: T });
    expect(out.valid).toHaveLength(1); expect(out.valid[0].record).toMatchObject({ article: "RGL00123456", booked: "2026-12-05", amount: 1500 });
    expect(out.errors.map((e: { row: number }) => e.row)).toEqual([3, 4, 5]);
  });
  const zip = (files: Record<string, string>) => {
    const parts: Buffer[] = [], central: Buffer[] = []; let offset = 0;
    for (const [name, content] of Object.entries(files)) {
      const raw = Buffer.from(content), data = deflateRawSync(raw), nm = Buffer.from(name);
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(offset, 42);
      parts.push(lh, nm, data); central.push(ch, nm); offset += 30 + nm.length + data.length;
    }
    const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    const out = Buffer.concat([...parts, cd, end]); return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
  };
  it("reads the first sheet of an .xlsx workbook (shared strings, numbers, empty cells) and flags numeric columns", async () => {
    const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="C2"><v>1500</v></c></row><row r="3"><c r="A3"><v>123456</v></c><c r="B3" t="s"><v>4</v></c></row></sheetData></worksheet>';
    const ss = "<sst><si><t>Article</t></si><si><t>Date</t></si><si><t>Amount</t></si><si><t>00123456</t></si><si><t>R&amp;D</t></si></sst>";
    const out = await core.readXlsx(zip({ "xl/workbook.xml": "<workbook/>", "xl/sharedStrings.xml": ss, "xl/worksheets/sheet1.xml": sheet }));
    expect(out.rows).toEqual([["Article", "Date", "Amount"], ["00123456", "", "1500"], ["123456", "R&D"]]);
    expect(out.numericColumns.sort()).toEqual([0, 2]);
    await expect(core.readXlsx(new ArrayBuffer(10))).rejects.toThrow(/valid .xlsx/);
  });
  it("reads customer-supplied tracking status files and never guesses statuses", () => {
    const out = core.buildStatusUpdates([["Tracking No", "Status", "Date"], ["VPL1", "Delivered", "20/12/2026"], ["VPL2", "lost in space", ""], ["", "delivered", ""]]);
    expect(out.updates).toEqual([{ article: "VPL1", status: "delivered", asOf: "2026-12-20", booked: "" }]);
    expect(out.errors).toHaveLength(2);
    expect(core.buildStatusUpdates([["a", "b"]]).errors[0].message).toMatch(/article-number column/);
  });
});

describe("query, summary, export", () => {
  const recs = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, article: `ART-${String(i).padStart(5, "0")}`, dispatchNo: i === 5 ? 2 : 1, booked: iso(i), recipient: i % 2 ? "Ali" : "Sara", destination: "Lahore", service: "RGL", amount: i % 3 === 0 ? 1000 : null, payment: i % 3 === 0 ? (i % 6 === 0 ? "pending" : "received") : "none", notes: "", status: i % 5 === 0 ? "delivered" : i % 7 === 0 ? "returned" : i % 2 ? "transit" : "unverified", statusSource: "manual", statusAt: null }));
  it("filters, sorts and summarises", () => {
    expect(core.filterRecords(recs, { q: "art-00007" })).toHaveLength(1);
    expect(core.filterRecords(recs, { q: "ali" }).length).toBe(20);
    expect(core.filterRecords(recs, { status: "delivered" }).length).toBe(8);
    expect(core.filterRecords(recs, { band: "4" }, T).every((r: { booked: string }) => core.daysBetween(r.booked, T) > 30)).toBe(true);
    expect(core.filterRecords(recs, { reforwarded: true })).toHaveLength(1);
    expect(core.sortRecords(recs, "booked", "asc")[0].booked).toBe(iso(39));
    const s = core.summarize(recs, T);
    expect(s.total).toBe(40); expect(s.awaiting + s.delivered + s.returned).toBe(40); expect(s.bands.reduce((a: number, b: number) => a + b, 0)).toBe(40 - s.delivered - s.returned);
    expect(s.outstanding.amount).toBe(s.outstanding.count * 1000); expect(s.reforwarded).toBe(1);
  });
  it("exports CSV that neutralises spreadsheet formulas and keeps leading zeros as text", () => {
    const csv = core.toCsv(core.SHIPMENT_HEADER, core.shipmentRows([{ ...recs[0], article: "00099", recipient: "=HYPERLINK(\"x\")" }], T));
    expect(csv).toContain('"00099"'); expect(csv).toContain("\"'=HYPERLINK"); expect(csv).toContain("EPTrack_Live.aspx?ArticleIDz=00099");
  });
  it("large-file performance: parse, map, validate, plan and summarise 20,000 rows quickly", () => {
    const lines = ["Tracking No,Dispatch Date,Receiver,City,COD Amount"];
    for (let i = 0; i < 20000; i++) lines.push(`RGL${String(i).padStart(8, "0")},${iso(i % 60)},Name ${i},City ${i % 50},${i % 4 ? "" : 1500}`);
    const t0 = performance.now();
    const rows = core.parseCsv(lines.join("\n"));
    const built = core.buildRecords(rows, core.suggestMapping(rows[0]), { today: T });
    const plan = core.planImport([], built.valid.map((v: { record: object }) => v.record), { onReforward: "add" });
    const all = plan.add; const sum = core.summarize(all, T); const page = core.sortRecords(core.filterRecords(all, { q: "name 19999" }, T), "booked").slice(0, 50);
    const ms = performance.now() - t0;
    expect(rows).toHaveLength(20001); expect(built.errors).toHaveLength(0); expect(plan.add).toHaveLength(20000); expect(sum.total).toBe(20000); expect(page.length).toBe(1);
    expect(plan.add[0].article).toBe("RGL00000000");
    expect(ms).toBeLessThan(3000);
  });
});

describe("complaints (preparation only)", () => {
  const ships = [{ article: "VPL-1", booked: iso(20), dispatchNo: 1, destination: "Lahore", service: "VPL" }, { article: "RGL-2", booked: iso(40), dispatchNo: 2, destination: "", service: "" }];
  it("builds a draft listing every article, date and the reforward marker", () => {
    const d = core.buildComplaintDraft({ kind: "delay", shipments: ships, reason: "Not delivered.", today: T });
    expect(d).toContain("1. Article VPL-1"); expect(d).toContain("2. Article RGL-2"); expect(d).toContain("re-forwarded, dispatch 2"); expect(d).toContain("Not delivered.");
  });
  it("never lets a complaint become 'submitted' without an approved draft, a real reference and a date", () => {
    const base = { status: "draft", articles: ["a"], draft: "x".repeat(40) };
    expect(core.complaintMove({ ...base, status: "draft" }, "submitted", { reference: "ABC123", submittedAt: iso(1) }).ok).toBe(false);
    expect(core.complaintMove({ ...base, articles: [] }, "approved").ok).toBe(false);
    expect(core.complaintMove({ ...base, draft: "short" }, "approved").ok).toBe(false);
    expect(core.complaintMove(base, "approved").ok).toBe(true);
    const ap = { ...base, status: "approved" };
    expect(core.complaintMove(ap, "submitted", {}).ok).toBe(false);
    expect(core.complaintMove(ap, "submitted", { reference: "A", submittedAt: iso(1) }).ok).toBe(false);
    expect(core.complaintMove(ap, "submitted", { reference: "CMP-778", submittedAt: "" }).ok).toBe(false);
    expect(core.complaintMove(ap, "submitted", { reference: "CMP-778", submittedAt: new Date(Date.parse(`${core.todayPK()}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) }).ok).toBe(false); // tomorrow, on any day the test runs
    expect(core.complaintMove(ap, "submitted", { reference: "CMP-778", submittedAt: iso(1) })).toMatchObject({ ok: true, reference: "CMP-778" });
    expect(core.complaintsDue([{ status: "submitted", followUp: iso(1) }, { status: "submitted", followUp: iso(-5) }, { status: "closed", followUp: iso(3) }], T)).toHaveLength(1);
  });
  it("only authorised providers can register; none exist today", () => {
    expect(core.providers).toHaveLength(0);
    expect(() => core.registerProvider({ id: "x", lookup: async () => [] })).toThrow();
    expect(() => core.registerProvider({ id: "Bad ID", authorised: true, lookup: async () => [] })).toThrow();
  });
});
