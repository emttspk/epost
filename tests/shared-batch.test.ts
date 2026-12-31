// EPOST-006C shared batch: automatic matching, one validation for every module, exact values, packed account copy, complaint rule, credential parameters.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BATCH_CHUNK, BATCH_FIELDS, cleanChunk, packRecord, unpackRecord } from "../site/batch-schema.js";
import { activeComplaintIds, complaintBlock, parseDate } from "../site/ship-core.js";
import { parseWorkbook } from "../src/import-file";
import * as core from "../site/ship-core.js";
import { projectMoRecords } from "../src/mo/adapter";
import { buildRows, collectsAmount, isValuePayable, rowProblem } from "../src/workspace/batch";
import { matchColumns } from "../src/workspace/match";
import { checkRecord, contactOf } from "../src/workspace/rules";
import { moneyOrderCommission, trackingLabelDisplay } from "../src/tracking-rules";
import worker, { CREDENTIAL_PARAMS, type Env } from "../worker/index";

const HEAD = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Dispatch Date"];
const build = (cells: unknown[][], headers = HEAD) => { const { mapping, dispatchColumn } = matchColumns(headers); return buildRows(headers, cells, mapping, true, false, headers.indexOf(dispatchColumn), parseDate); };
const good = (over: Partial<Record<string, string>> = {}) => HEAD.map((h) => ({ "Order ID": "007", Name: "Receiver", "Cell #": "03001234567", Address: "1 Example Road", "Tracking Number": "VPL00012345", COD: "1250", Product: "Item", City: "Lahore", Province: "Punjab", "Dispatch Date": "05/01/2026", ...over })[h] ?? "");

describe("automatic column matching", () => {
  it("matches the engine's names and other common names without a question", () => {
    expect(matchColumns(HEAD)).toMatchObject({ dispatchColumn: "Dispatch Date", mapping: { tracking: "Tracking Number", cod: "COD", phone: "Cell #" } });
    const { mapping, dispatchColumn } = matchColumns(["Sr", "Tracking No", "Booking Date", "Receiver Name", "Mobile No", "Full Address", "Delivery City", "COD Amount"]);
    expect(mapping).toMatchObject({ tracking: "Tracking No", name: "Receiver Name", phone: "Mobile No", address: "Full Address", city: "Delivery City", cod: "COD Amount" }); expect(dispatchColumn).toBe("Booking Date");
  });
  it("never guesses: two candidates, repeated headers and unclear names stay open", () => {
    expect(matchColumns(["Article No", "Tracking ID"]).mapping.tracking).toBe(""); expect(matchColumns(["Tracking No"], ["Tracking No"]).mapping.tracking).toBe("");
    for (const header of ["Price", "Value", "Amount", "Total"]) expect(matchColumns([header]).mapping.cod, header).toBe("");
    expect(matchColumns(["Date"]).dispatchColumn).toBe(""); expect(matchColumns(["Order Date"]).dispatchColumn).toBe("");
  });
});
describe("one validation for all modules", () => {
  it("keeps article numbers, order IDs and amounts exactly as given", () => {
    const [row] = build([good({ COD: "0950.50" })]);
    expect([row.orderId, row.tracking, row.cod, row.dispatchDate]).toEqual(["007", "VPL00012345", "0950.50", "2026-01-05"]);
  });
  it("reports missing data but leaves the sender to the module", () => {
    expect(rowProblem(build([good()])[0])).toBeUndefined();
    expect(rowProblem(build([good({ "Cell #": "" })])[0])).toMatch(/Contact number is missing/u); expect(rowProblem(build([good({ City: "" })])[0])).toMatch(/city or province/u);
    expect(rowProblem(build([good(), good()])[0])).toMatch(/Duplicate tracking number/u);
  });
  it("offers only VPL and VPP records to Money Orders", () => { expect(["VPL00012345", "VPP00012345", "RGL00012345", "UMS00012345", ""].map((t) => isValuePayable(build([good({ "Tracking Number": t })])[0]))).toEqual([true, true, false, false, false]); });
  it("checks 20,000 records in one linear pass, also when every phone number repeats", () => {
    const cells = Array.from({ length: 20_000 }, (_, i) => good({ "Tracking Number": `RGL${String(i).padStart(8, "0")}`, COD: "" })), t = performance.now();
    expect(build(cells)).toHaveLength(20_000); expect(performance.now() - t).toBeLessThan(8000);
  }, 20_000);
});
describe("owner rules for article and contact numbers", () => {
  const problem = (over: Partial<Record<string, string>>, headers = HEAD, extra: string[] = []) => rowProblem(build([[...good(over), ...extra]], headers)[0]);
  it("accepts RGL, UMS, VPL, VPP, PAR and COD with exactly 8 digits", () => {
    for (const prefix of ["RGL", "UMS", "VPL", "VPP", "PAR", "COD"]) expect(problem({ "Tracking Number": `${prefix}12345678` }), prefix).toBeUndefined();
    for (const bad of ["VPL1234567", "VPL123456789", "VPL1234567A", "ABC12345678", "12345678901", "VPL-12345678", "RR123456789PK"]) expect(problem({ "Tracking Number": bad }), bad).toMatch(/must be RGL, UMS, VPL, VPP, PAR or COD and 8 digits/u);
    expect(build([good({ "Tracking Number": " vpl 1234 5678 " })])[0].tracking).toBe("VPL12345678");
  });
  it("needs one contact number out of three and checks each one given", () => {
    const head = [...HEAD.map((h) => (h === "Cell #" ? "Mobile 1" : h)), "Mobile 2", "WhatsApp Number"], row = (one: string, two: string, wa: string) => build([[...good({ "Cell #": one }), two, wa]], head)[0];
    expect(matchColumns(head).mapping).toMatchObject({ phone: "Mobile 1", mobile2: "Mobile 2", whatsapp: "WhatsApp Number" });
    expect(rowProblem(row("0300-1234567", "", ""))).toBeUndefined(); expect(rowProblem(row("", "0300-1234567", ""))).toBeUndefined(); expect(rowProblem(row("", "", "0300-1234567"))).toBeUndefined();
    expect(rowProblem(row("", "", ""))).toMatch(/Contact number is missing/u); expect(rowProblem(row("0300-1234567", "0300-123456", ""))).toMatch(/^Mobile 2 must be 03XX-XXXXXXX \(11 digits\)/u); expect(rowProblem(row("0421234567", "", ""))).toMatch(/^Mobile 1 must be/u); expect(rowProblem(row("", "", "0300123456789"))).toMatch(/^WhatsApp number must be/u);
    const all = row("0300-1234567", "+92 301 1234567", "03021234567"); expect([all.phone, all.mobile2, all.whatsapp, contactOf(all)]).toEqual(["03001234567", "03011234567", "03021234567", "03001234567"]); expect(contactOf(row("", "", "0302-1234567"))).toBe("03021234567");
  });
  it("checks records stored before the rules, and can be repeated", () => {
    const old = { ...build([good()])[0], tracking: "RGL000012345", warnings: [] as string[] } as unknown as Parameters<typeof checkRecord>[0]; delete (old as { mobile2?: string }).mobile2; delete (old as { whatsapp?: string }).whatsapp;
    checkRecord(old); checkRecord(old); expect(old.warnings).toHaveLength(1); expect(old.mobile2).toBe(""); old.tracking = "RGL00012345"; checkRecord(old); expect(old.warnings).toEqual([]);
  });
  it("prints a COD amount without a commission and PAR without an amount", () => {
    expect(trackingLabelDisplay("COD12345678", "1,250")).toMatchObject({ prefix: "COD", showAmountBox: true, declaredAmount: 1250 }); expect(trackingLabelDisplay("COD12345678", "1250").commission).toBeUndefined(); expect(trackingLabelDisplay("COD12345678", "").error).toMatch(/COD amount/u);
    expect(trackingLabelDisplay("PAR12345678", "")).toMatchObject({ prefix: "PAR", showAmountBox: false }); expect(isValuePayable(build([good({ "Tracking Number": "COD12345678" })])[0])).toBe(false);
  });
  it("EPOST-006F: a mixed batch keeps every amount in full; commission exists for VPL and VPP only", () => {
    const cases: [string, string, number | undefined, number][] = [["COD00000001", "75", 75, 0], ["COD00000002", "9,999", 9999, 0], ["COD00000003", "20000", 20000, 0], ["COD00000004", "100000", 100000, 0], ["VPL00000005", "9999", 9999, 75], ["VPL00000006", "10000", 10000, 75], ["VPP00000007", "20000", 20000, 100], ["VPP00000008", "45500", 45500, 275], ["VPP00000009", "100000", 100000, 500], ["RGL00000010", "500", undefined, 0], ["UMS00000011", "500", undefined, 0], ["PAR00000012", "500", undefined, 0]];
    const rows = build(cases.map(([article, cod]) => good({ "Tracking Number": article, COD: cod })));
    cases.forEach(([article, cod, amount, commission], i) => {
      const display = trackingLabelDisplay(rows[i].tracking, rows[i].cod);
      expect(rowProblem(rows[i]), article).toBeUndefined(); expect(rows[i].cod, article).toBe(cod); expect(display.declaredAmount, article).toBe(amount); expect(display.commission, article).toBe(commission || undefined); expect(display.printedAmount, article).toBe(amount === undefined ? undefined : amount - commission); expect(moneyOrderCommission(article, cod), article).toBe(commission); expect(collectsAmount(rows[i]), article).toBe(amount !== undefined);
    });
    const { candidates } = projectMoRecords(rows, { selectedSourceIndexes: new Set(rows.keys()), requiredFields: [] }); expect(candidates.map((c) => c.prefix)).toEqual(["VPL", "VPL", "VPP", "VPP", "VPP"]); // no Money Order for COD
  });
  it("EPOST-006F: shipment records and payment totals hold the full COD amount", () => {
    const record = (article: string, amount: string, service = "") => { const r = core.normalizeInput({ article, booked: "2026-01-05", amount, service }, { today: "2026-02-01" }); if (!r.ok) throw new Error(r.errors.join()); return r.record; };
    const list = [record("COD00000001", "20000"), record("VPL00000002", "20000"), record("RGL00000003", "")]; expect(list.map((r) => [r.service, r.amount, r.payment])).toEqual([["COD", 20000, "pending"], ["VPL", 20000, "pending"], ["RGL", null, "none"]]);
    const total = (records: unknown) => core.summarize(records as Parameters<typeof core.summarize>[0], "2026-02-01"); expect(total(list).outstanding).toEqual({ count: 2, amount: 40000 }); expect(total([{ ...list[0], payment: "received" }]).received).toEqual({ count: 1, amount: 20000 });
    for (const word of ["COD", "Cash on Delivery", core.SERVICE_LABEL.COD]) expect(record("COD00000001", "10", word).service, word).toBe("COD"); expect(record("VPP00000001", "10", "Value Payable Parcel").service).toBe("VPP");
  });
  it("keeps the new fields in the account copy and reads copies stored without them", () => {
    const packed = packRecord({ ...build([good()])[0], mobile2: "03011234567" }); expect(unpackRecord(packed, 1).mobile2).toBe("03011234567"); expect(cleanChunk([packed.slice(0, 15)])![0]).toHaveLength(BATCH_FIELDS.length); expect(unpackRecord(packed.slice(0, 15), 1).whatsapp).toBe("");
  });
});
describe("account copy", () => {
  it("holds only the listed fields and round-trips them", () => {
    const row = build([good()])[0], packed = packRecord({ ...row, email: "private@example.com", facebookName: "Private" });
    expect(packed).toHaveLength(BATCH_FIELDS.length); expect(packed.join("|")).not.toMatch(/private/iu); expect(BATCH_FIELDS).not.toContain("email"); expect(BATCH_FIELDS).not.toContain("facebookName");
    expect(unpackRecord(packed, 3)).toMatchObject({ rowNumber: 3, orderId: "007", tracking: "VPL00012345", cod: "1250", dispatchDate: "2026-01-05" });
  });
  it("accepts only well-formed parts", () => { expect(cleanChunk([packRecord({})])).toHaveLength(1); for (const bad of [null, [], [[1]], [{}], Array(BATCH_CHUNK + 1).fill([])]) expect(cleanChunk(bad)).toBeNull(); });
});
describe("complaint eligibility", () => {
  const today = "2026-12-27", s = (over = {}) => ({ id: "a", booked: "2026-12-01", status: "unverified", ...over });
  it("allows only dispatched, unresolved shipments without an active complaint", () => {
    expect(complaintBlock(s(), new Set(), today)).toBe(""); expect(complaintBlock(s({ status: "transit" }), new Set(), today)).toBe("");
    for (const status of ["delivered", "returned", "cancelled"]) expect(complaintBlock(s({ status }), new Set(), today)).toBe(status);
    for (const booked of ["", "2026-12-28"]) expect(complaintBlock(s({ booked }), new Set(), today)).toBe("undispatched"); expect(complaintBlock(undefined, new Set(), today)).toBe("undispatched");
    expect(complaintBlock(s(), activeComplaintIds([{ id: "c", status: "submitted", articles: [{ id: "a" }] }]), today)).toBe("active"); expect(complaintBlock(s(), activeComplaintIds([{ id: "c", status: "closed", articles: [{ id: "a" }] }]), today)).toBe("");
  });
});
describe("the original file stays in the browser", () => {
  it("has no code that sends a workbook", () => { for (const f of ["importer", "batch", "import.worker"]) expect(readFileSync(`src/workspace/${f}.ts`, "utf8")).not.toMatch(/FormData\(\)|XMLHttpRequest|sendBeacon|fetch\(/u); });
  it("refuses files over the limit before reading them", async () => { await expect(parseWorkbook({ name: "a.csv", size: 26_300_000 } as File, 0, (async () => []) as never)).rejects.toThrow("FILE_SIZE_LIMIT_25MB"); });
});
describe("credentials in an address (sign-in correction)", () => {
  const ns = { idFromName: () => ({}), get: () => ({}) } as never;
  const env = { ASSETS: { fetch: async () => new Response("page") } as unknown as Fetcher, APEX_HOST: "epost.pk", DIRECTORY: ns, ACCOUNT: ns } as Env;
  it("answers with a redirect to the clean address for every credential field of the sign-in forms", async () => {
    for (const name of CREDENTIAL_PARAMS) { const r = await worker.fetch(new Request(`https://epost.pk/login/?${name}=secret-value&email=a%40example.com`), env); expect(r.status, name).toBe(302); expect(r.headers.get("location")).toBe("/login/"); expect(await r.text()).toBe(""); }
  });
  it("lists every password field of the generated pages, and every form can only POST", () => {
    for (const page of ["login", "register", "reset", "forgot", "verify", "workspace/settings"]) {
      const html = readFileSync(`${page}/index.html`, "utf8");
      for (const [tag] of html.matchAll(/<input[^>]*type="password"[^>]*>/gu)) expect(CREDENTIAL_PARAMS, tag).toContain(/name="([^"]+)"/u.exec(tag)![1]);
      for (const [tag] of html.matchAll(/<form\b[^>]*>/gu)) expect(tag, page).toContain('method="post"');
    }
  });
  it("writes nothing to the Worker log", () => { for (const f of ["index", "api", "auth", "account", "directory", "shipments", "batches", "mail"]) { let source = ""; try { source = readFileSync(`worker/${f}.ts`, "utf8"); } catch { continue; } expect(source, f).not.toMatch(/console\.(log|info|warn|error|debug)/u); } });
});
