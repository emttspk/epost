// EPOST-006C shared batch: automatic matching, one validation for every module, exact values, packed account copy, complaint rule, credential parameters.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BATCH_CHUNK, BATCH_FIELDS, cleanChunk, packRecord, unpackRecord } from "../site/batch-schema.js";
import { activeComplaintIds, complaintBlock, parseDate } from "../site/ship-core.js";
import { parseWorkbook } from "../src/import-file";
import { buildRows, isValuePayable, rowProblem } from "../src/workspace/batch";
import { matchColumns } from "../src/workspace/match";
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
