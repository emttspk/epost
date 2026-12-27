// EPOST-006D customer experience (unit): record selection, honest label reasons, doubtful column matches, layout permission, degraded pages.
import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, doubtfulColumns, matchColumns } from "../src/workspace/match";
import { allowedLayouts, asPrinted, guardProduct, loadPrefs, paperOf, printReason, type LabelPrefs } from "../src/workspace/label-check";
import { Selection, recordId } from "../src/workspace/selection";
import { buildRows, rowProblem, type BatchInfo, type BatchRow } from "../src/workspace/batch";
import { reviseOrder } from "../src/order-edit";
import { ValidationError, validateBlob } from "../worker/validate";
import worker, { type Env } from "../worker/index";
import { HTML } from "../scripts/build-pages.mjs";

const HEAD = ["Name", "Cell #", "Address", "City", "Province", "Tracking Number", "COD", "Product"];
const cell = (i: number) => [`Receiver ${i}`, `0300${String(i).padStart(7, "0")}`, `House ${i} Example Street`, "Lahore", "Punjab", `RGL${String(i).padStart(8, "0")}`, "", `Seeds ${i}`];
const build = (cells: string[][]): BatchRow[] => buildRows(HEAD, cells, matchColumns(HEAD).mapping, true, false, -1, () => "");
const rows = build(Array.from({ length: 30 }, (_, i) => cell(i + 1)));

describe("record selection", () => {
  it("a new batch starts with every record selected; a stored selection is restored by record, unknown ids are ignored", () => {
    expect(new Selection(rows, undefined).size).toBe(30);
    const some = new Selection(rows, [recordId(rows[2]), recordId(rows[25]), 9999]);
    expect(rows.filter((r) => some.has(r)).map((r) => r.tracking)).toEqual(["RGL00000003", "RGL00000026"]);
    expect(new Selection(rows, []).size).toBe(0);
  });
  it("record ids are unique, survive a correction and are the same when the batch is read again", () => {
    expect(new Set(rows.map(recordId)).size).toBe(30);
    const copy = build(Array.from({ length: 30 }, (_, i) => cell(i + 1))), before = copy.map(recordId);
    reviseOrder(copy, 4, { name: "Changed" }, false);
    expect(copy.map(recordId)).toEqual(before); expect(before).toEqual(rows.map(recordId));
  });
  it("saves every change", () => {
    const saved: number[][] = [], s = new Selection(rows, [], (ids) => saved.push(ids));
    s.set(rows.slice(0, 10), true); s.set([rows[3]], false); s.clear();
    expect(saved.map((x) => x.length)).toEqual([10, 9, 0]);
  });
});

describe("the sender never comes from a file", () => {
  it("ignores sender columns, also when an older mapping names them", () => {
    const head = [...HEAD, "Sender", "S.Address"], found = matchColumns(head).mapping; expect([found.senderName, found.senderAddress]).toEqual(["", ""]);
    const [row] = buildRows(head, [[...cell(1), "File Sender", "File Road"]], { ...found, senderName: "Sender", senderAddress: "S.Address" }, true, false, -1, () => "");
    expect([row.senderName, row.senderAddress, row.name]).toEqual(["", "", "Receiver 1"]); expect(rowProblem(row)).toBeUndefined();
    expect(IMPORT_FIELDS.map(({ key }) => key).filter((key) => key.startsWith("sender"))).toEqual([]);
  });
});

describe("column matches are not trusted blindly", () => {
  it("reports a product column that holds the address and phone number", () => {
    const wrong = build(Array.from({ length: 20 }, (_, i) => { const c = cell(i + 1); c[7] = `${c[2]}, : ${c[1]}`; return c; }));
    expect(doubtfulColumns(wrong)).toEqual(["product"]);
    const phones = build(Array.from({ length: 10 }, (_, i) => { const c = cell(i + 1); c[7] = `+92 300-${String(i).padStart(7, "0")}`; return c; }));
    expect(doubtfulColumns(phones)).toEqual(["product"]);
  });
  it("never prints such a column in a batch imported earlier, unless the customer asked for it", () => {
    const wrong = build(Array.from({ length: 5 }, (_, i) => { const c = cell(i + 1); c[7] = `${c[2]}, : ${c[1]}`; return c; }));
    const info = (product?: BatchInfo["product"]) => ({ product }) as BatchInfo, old = info(), kept = info("on"), good = info();
    expect(guardProduct(old, wrong)).toBe(true); expect(old.product).toBe("off");
    expect(guardProduct(kept, wrong)).toBe(false); expect(kept.product).toBe("on");
    expect(guardProduct(good, rows)).toBe(false); expect(good.product).toBeUndefined();
  });
  it("leaves ordinary products alone, also in Urdu and with numbers", () => {
    expect(doubtfulColumns(rows)).toEqual([]);
    expect(doubtfulColumns(build([[...cell(1).slice(0, 7), "ٹماٹر کے بیج 500 گرام"], [...cell(2).slice(0, 7), "Item 0042 x 3"], [...cell(3).slice(0, 7), ""]]))).toEqual([]);
  });
});

describe("label checks and preferences", () => {
  const A4: LabelPrefs = { layout: "A4", safe: true, accent: false, product: true };
  it("explains the engine's reason in plain words", () => {
    expect(printReason(rows[0], undefined)).toBeUndefined();
    expect(printReason(rows[0], "Text does not fit: product, landmark. Correct or exclude this label.")).toBe("Product and near by too long for this label");
    expect(printReason({ ...rows[0], senderName: "" }, "Sender name is required: map a sender column or complete your sender profile.")).toBe("Choose a sender");
    expect(printReason(rows[0], "Delivery address is required.")).toBe("Delivery address is required.");
  });
  it("leaving the product line off never changes the batch", () => {
    const printed = asPrinted(rows, { ...A4, product: false });
    expect(printed.every((r) => r.product === "")).toBe(true); expect(rows[0].product).toBe("Seeds 1"); expect(asPrinted(rows, A4)).toBe(rows);
  });
  it("the custom sheet opens only with a permission, and its geometry is untouched", () => {
    const store = new Map([["epost-label-prefs-v1", JSON.stringify({ layout: "CUSTOM", accent: true, product: false })]]);
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null };
    expect(loadPrefs(allowedLayouts(null))).toMatchObject({ layout: "A4", accent: true, product: false, safe: true });
    const custom = loadPrefs(allowedLayouts({ layouts: ["A4", "CUSTOM"] }));
    expect(custom.layout).toBe("CUSTOM"); expect(paperOf(custom)).toMatchObject({ widthMm: 190.5, heightMm: 254, labelWidthMm: 63, labelHeightMm: 42, safeFrame: true });
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  it("the server accepts only known preference values", () => {
    expect(validateBlob("labelPrefs", { layout: "A4", accent: true, evil: "<b>" })).toEqual({ layout: "A4", safe: true, accent: true, product: true, sender: "" });
    expect(() => validateBlob("labelPrefs", { layout: "A5" })).toThrow(ValidationError);
  });
});

describe("pages", () => {
  it("ordinary customers are offered A4 only in the served pages", () => {
    expect(HTML["/workspace/labels/"]).not.toMatch(/<option value="CUSTOM"/); expect(HTML["/workspace/labels/"]).toMatch(/data-calibration="CUSTOM" hidden/);
    expect(HTML["/labels/"]).not.toMatch(/190\.5|CUSTOM|custom stock/);
  });
  it("the public Labels page stays short; the printer check is in Help (owner, 2026-12-27)", () => {
    const main = HTML["/labels/"].slice(HTML["/labels/"].indexOf('<div class="page">'), HTML["/labels/"].indexOf("</main>")).replace(/<[^>]+>/gu, " ").trim();
    expect(main.split(/\s+/u).length).toBeLessThan(90); expect(HTML["/labels/"]).not.toMatch(/data-calibration|class="notice/); expect(HTML["/help/"]).toMatch(/id="printer-check"[\s\S]*data-calibration="A4"[\s\S]*Actual size \/ 100%/);
  });
  it("registration has a submitted screen and confirmation has no second confirm button", () => {
    expect(HTML["/register/"]).toContain("Application submitted successfully. Check your email to verify your ePost account."); expect(HTML["/register/"]).toMatch(/id="regResend"[\s\S]*id="regChange"/);
    expect(HTML["/verify/"]).not.toMatch(/Confirm my email address<\/button>/); expect(HTML["/verify/"]).toMatch(/id="verifyAgain"[^>]* hidden/);
  });
  it("when the account database cannot answer, the workspace says so and keeps the session", async () => {
    const broken = { idFromName: () => "x", get: () => ({ session: async () => { throw new Error("Exceeded allowed rows written in Durable Objects free tier."); } }) };
    const env = { ASSETS: { fetch: async () => new Response("<html>", { headers: { "content-type": "text/html" } }) }, DIRECTORY: broken, ACCOUNT: broken } as unknown as Env;
    const get = (path: string) => worker.fetch(new Request(`https://epost.pk${path}`, { headers: { cookie: `__Host-epost_session=${"s".repeat(43)}` } }), env);
    for (const path of ["/workspace/", "/workspace/labels/", "/admin/"]) {
      const r = await get(path); expect(r.status, path).toBe(503); expect(r.headers.get("retry-after")).toBe("600"); expect(r.headers.get("set-cookie")).toBeNull();
      const text = await r.text(); expect(text).toMatch(/Temporarily unavailable/); expect(text).not.toMatch(/Exceeded|Durable/);
    }
    expect((await get("/labels/")).status).toBe(200); // public pages do not depend on the database
    const api = await get("/api/me"); expect(api.status).toBe(503); expect(await api.text()).not.toMatch(/Durable/);
  });
});
