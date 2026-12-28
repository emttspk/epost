// EPOST-007A: every column mapping rule, including the owner's regression (the address column in Mobile 2, WhatsApp and Product). Fictional data only.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { TEMPLATES_KEY, columnProblem, isUnnamed, mappingIssues, namedFirst, profileColumn, safeSuggestion, saveMapping, savedMapping, structureKey, type ColumnProfile } from "../site/column-map.js";
import { buildReceipts, suggestMapping } from "../site/ship-core.js";
import { detectMapping, normalizeRows } from "../src/engine";
import { parseWorkbook } from "../src/import-file";
import { mergeTemplate } from "../src/sender";
import { DISPATCH, IMPORT_FIELDS, MORE, matchColumns } from "../src/workspace/match";

const FIELDS = ["tracking", "name", "phone", "mobile2", "whatsapp", "address", "city", "province", "cod", "orderId", "product", "landmark"].map((key) => ({ key, label: key }));
const HEADERS = ["Article Number", "Receiver Name", "Mobile 1", "Full address", "City", "Province", "COD"];
const ROWS = [1, 2, 3, 4].map((i) => [`VPL0000000${i}`, `Receiver ${i}`, `0300-000000${i}`, `House ${i} Street ${i} Model Town`, "Lahore", "Punjab", "1500"]);
const profiles = (headers: string[], rows: string[][]): Record<string, ColumnProfile> => Object.fromEntries(headers.map((h, i) => [h, profileColumn(rows.map((r) => r[i]))]));
const POISONED = { mobile2: "Full address", whatsapp: "Full address", product: "Full address" };
const memory = new Map<string, string>();
beforeEach(() => { memory.clear(); Object.assign(globalThis, { localStorage: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) } }); });

describe("automatic suggestions (EPOST-007A)", () => {
  it("never puts the address into Mobile 2, WhatsApp or Product, even from a poisoned earlier choice", () => {
    const merged = mergeTemplate(matchColumns(HEADERS).mapping, POISONED, HEADERS);
    expect([merged.address, merged.mobile2, merged.whatsapp, merged.product]).toEqual(["Full address", "", "", ""]);
  });
  it("holds back a column whose values do not suit the field, whatever it is called", () => {
    const headers = ["Article Number", "Name", "Mobile 1", "Mobile 2", "WhatsApp", "Product", "Address"];
    const rows = [1, 2, 3].map((i) => [`RGL0000000${i}`, `Receiver ${i}`, `0300000000${i}`, `House ${i} Street ${i} Model Town`, `House ${i} Street ${i} Model Town`, `House ${i} Street ${i} Model Town, 0300000000${i}`, `House ${i} Street ${i} Model Town`]);
    const { mapping, held } = safeSuggestion(matchColumns(headers).mapping as unknown as Record<string, string>, FIELDS, profiles(headers, rows));
    expect([mapping.phone, mapping.mobile2, mapping.whatsapp, mapping.product, mapping.address]).toEqual(["Mobile 1", "", "", "", "Address"]);
    expect(held).toHaveLength(3);
  });
  it("still suggests a named number column whose numbers are wrong, so that they can be corrected", () => {
    const headers = ["Tracking Number", "Mobile 1", "COD"], rows = [["VPL000001", "12345", "abc"]];
    expect(safeSuggestion(matchColumns(headers).mapping as unknown as Record<string, string>, FIELDS, profiles(headers, [["VPL000001", "12345", "500"]])).mapping).toMatchObject({ tracking: "Tracking Number", phone: "Mobile 1", cod: "COD" });
    expect(safeSuggestion(matchColumns(headers).mapping as unknown as Record<string, string>, FIELDS, profiles(headers, rows)).mapping.cod).toBe("");
  });
  it("leaves missing optional fields blank", () => {
    const { mapping } = safeSuggestion(matchColumns(HEADERS).mapping as unknown as Record<string, string>, FIELDS, profiles(HEADERS, ROWS));
    expect([mapping.mobile2, mapping.whatsapp, mapping.product, mapping.landmark, mapping.orderId]).toEqual(["", "", "", "", ""]);
  });
  it("does not choose between columns of the same name", async () => {
    const file = new File(["Name,Cell #,Cell #,Address\nA,03000000001,03000000002,House 1\n"], "d.csv");
    const parsed = await parseWorkbook(file, 0, async () => []);
    expect(parsed.duplicates).toEqual(["Cell #", "Cell # (2)"]); expect(matchColumns(parsed.headers, parsed.duplicates).mapping.phone).toBe("");
  });
  it("does not take a name that only contains a word for the whole field", () => expect(suggestMapping(["Customer Address Line"]).recipient).toBe(-1));
});

describe("warnings before confirmation", () => {
  const p = profiles(HEADERS, ROWS);
  it("refuses address text in a phone field and one column in two fields", () => {
    const issues = mappingIssues({ address: "Full address", mobile2: "Full address", whatsapp: "Full address", product: "Full address" }, FIELDS, p);
    expect(issues.filter((i) => i.level === "error").map((i) => i.key)).toEqual(expect.arrayContaining(["mobile2", "whatsapp"]));
    expect(issues.some((i) => i.level === "error" && /used for .*address.*product/u.test(i.text))).toBe(true);
  });
  it("lets the same mobile number column serve two contact fields only with a tick", () => expect(mappingIssues({ phone: "Mobile 1", whatsapp: "Mobile 1" }, FIELDS, p).map((i) => i.level)).toEqual(["warn"]));
  it("judges amounts, article numbers and products", () => {
    expect(columnProblem("amount", p["Full address"])?.level).toBe("error"); expect(columnProblem("amount", p["Mobile 1"])?.level).toBe("error"); expect(columnProblem("amount", p.COD)).toBeUndefined();
    expect(columnProblem("article", p["Mobile 1"])?.level).toBe("error"); expect(columnProblem("product", p["Full address"])?.level).toBe("warn");
    expect(columnProblem("product", profileColumn(["Tomato seeds 500 g", "ٹماٹر کے بیج", "Item 0042 x 3"]))).toBeUndefined();
    expect(columnProblem("phone", profileColumn(["0300-0000001 / 0301-0000002", "3000000003"]))).toBeUndefined();
  });
});

describe("saved mappings", () => {
  it("recognises the same columns in another order and finds them by name", () => {
    saveMapping("batch", HEADERS, { name: "Receiver Name", address: "Full address", dispatchDate: "" });
    const turned = [...HEADERS].reverse();
    expect(structureKey("batch", turned)).toBe(structureKey("batch", HEADERS));
    expect(savedMapping("batch", turned)).toEqual({ name: "Receiver Name", address: "Full address" });
    expect(savedMapping("batch", [...HEADERS, "Extra"])).toBeUndefined(); expect(savedMapping("status", HEADERS)).toBeUndefined();
  });
  it("keeps one entry per column structure, at most 50, with column names only", () => {
    for (let i = 0; i < 60; i += 1) saveMapping("batch", [`Column ${i}`], { name: `Column ${i}` });
    saveMapping("batch", ["Column 59"], { name: "Column 59" });
    const list = JSON.parse(memory.get(TEMPLATES_KEY)!) as { name: string; mapping: object }[];
    expect(list).toHaveLength(50); expect(new Set(list.map((e) => e.name)).size).toBe(50); expect(list[0].mapping).toEqual({ name: "Column 59" });
  });
});

describe("source values", () => {
  it("never reads a column without a name into an unmapped field", async () => {
    const headers = ["Name", "Mobile 1", "Address", "", "Tracking Number"];
    const [row] = normalizeRows(headers, [["A", "03000000001", "House 1", "STRAY", "RGL00000001"]], matchColumns(headers).mapping);
    expect(Object.values(row)).not.toContain("STRAY");
    const parsed = await parseWorkbook(new File(["Name,,Address\nA,STRAY,House 1\n"], "b.csv"), 0, async () => []);
    expect(parsed.headers).toEqual(["Name", "Column 2 (no name)", "Address"]);
  });
  it("keeps leading zeros and Urdu text", () => {
    const headers = ["Order ID", "Name", "Mobile 1", "Address", "Tracking Number", "City", "Province"], mapping = matchColumns(headers).mapping;
    const [row] = normalizeRows(headers, [["000042", "محمد علی خان", "0300-0000001", "مکان نمبر 12 گلی نمبر 5", "RGL00000001", "ساہیوال", "پنجاب"]], mapping, true);
    expect([row.orderId, row.name, row.sourceAddress, row.city, row.phone]).toEqual(["000042", "محمد علی خان", "مکان نمبر 12 گلی نمبر 5", "ساہیوال", "03000000001"]);
    expect(detectMapping(headers).mobile2).toBe("");
  });
  it("takes no payment from a column the customer did not map as received", () => {
    expect(buildReceipts([["article number", "status"], ["VPL00000001", "delivered"]]).found).toBe(false);
  });
});

describe("header-only suggestions (EPOST-007B)", () => {
  it("recognises Product/Quantity headers, and not a bare quantity", () => {
    for (const header of ["Product/Quantity", "Product / Quantity", "PRODUCT & QTY", "Product and Quantity", "Product Qty", "Item/Qty"]) expect(matchColumns(["Name", header]).mapping.product, header).toBe(header);
    for (const header of ["Quantity", "Qty", "Weight"]) expect(matchColumns(["Name", header]).mapping.product, header).toBe("");
  });
  it("gives the same suggestion for any order of the columns", () => {
    const headers = ["Article Number", "Receiver Name", "Mobile 1", "Mobile 2", "Full address", "City", "Province", "COD", "Product/Quantity"];
    expect(matchColumns([...headers].reverse())).toEqual(matchColumns(headers));
  });
  it("never picks a column for what it holds", () => {
    const { mapping } = matchColumns(["Column A", "Notes", "Remarks 2"]);
    expect(Object.values(mapping).filter(Boolean)).toEqual([]);
  });
  it("ignores columns without a header: never suggested, listed last, not part of the file's structure", async () => {
    const parsed = await parseWorkbook(new File(["Name,,Address\nA,0300-0000001,House 1\n"], "u.csv"), 0, async () => []);
    expect(parsed.headers.filter(isUnnamed)).toHaveLength(1); expect(namedFirst(parsed.headers)).toEqual(["Name", "Address", "Column 2 (no name)"]);
    expect(Object.values(matchColumns(parsed.headers).mapping)).not.toContain("Column 2 (no name)");
    expect(structureKey("batch", parsed.headers)).toBe(structureKey("batch", ["Name", "Address"]));
  });
  it("suggests only the approved names written in the specification", () => {
    const spec = readFileSync("docs/COLUMN_MAPPING.md", "utf8"), table = spec.slice(spec.indexOf("## Approved header names"));
    const listed = [...table.matchAll(/`([^`|]+)`/gu)].map((m) => m[1]).filter((name) => !IMPORT_FIELDS.some(({ key }) => key === name) && !name.startsWith("tests/"));
    const code = [...IMPORT_FIELDS.flatMap(({ key, aliases }) => [...aliases, ...(MORE[key] ?? [])]), ...DISPATCH];
    expect([...listed].sort()).toEqual([...code].sort());
  });
});
