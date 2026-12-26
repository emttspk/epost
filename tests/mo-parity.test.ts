import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildMoCalibrationPdf, MO_CALIBRATION_GEOMETRY } from "../src/mo-calibration";
import { MO_FORM_GEOMETRY } from "../src/mo/renderer";
import { PDFDocument } from "pdf-lib";

const sha = (path: string) => createHash("sha256").update(readFileSync(path, "utf8").replace(/\r\n/g, "\n")).digest("hex");
const manifest = JSON.parse(readFileSync("docs/MONEY_ORDER_PARITY.json", "utf8")) as { approvedReferenceCommit: string; files: Record<string, { epost: string; reference: string | null; status: string }> };

describe("Money Orders parity with the owner-approved reference (EPOST-005A-CLOSE)", () => {
  it("every Money Orders module and the form artwork is exactly what was compared with the approved reference", () => {
    const current: Record<string, string> = { "MO 51/VP_Money_Order_Form_A5.html": sha("MO 51/VP_Money_Order_Form_A5.html") };
    for (const name of readdirSync("src/mo")) current[`src/mo/${name}`] = sha(`src/mo/${name}`);
    for (const [file, hash] of Object.entries(current)) expect(manifest.files[file]?.epost, `${file} changed since the parity comparison: re-run tests/mo-reference-parity.mjs and re-baseline docs/MONEY_ORDER_PARITY.json`).toBe(hash);
    expect(Object.keys(manifest.files).sort()).toEqual(Object.keys(current).sort());
  });
  it("the artwork and the layout engine files are byte-identical to the reference; only wording/customer-data files differ", () => {
    const identical = Object.entries(manifest.files).filter(([, v]) => v.status === "identical").map(([k]) => k);
    for (const must of ["MO 51/VP_Money_Order_Form_A5.html", "src/mo/imposition.ts", "src/mo/cnic.ts", "src/mo/adapter.ts", "src/mo/print-target.ts", "src/mo/layout-repair.ts"]) expect(identical).toContain(must);
    for (const v of Object.values(manifest.files)) if (v.status === "identical") expect(v.epost).toBe(v.reference);
  });
  it("the internal form code never appears in customer-visible text, PDF metadata or layout names", () => {
    for (const name of readdirSync("src/mo")) {
      const visible = readFileSync(`src/mo/${name}`, "utf8").split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line));
      expect(visible.filter((line) => /MO-51|M\.O\.-51/u.test(line)), `${name} shows the internal form code`).toEqual([]);
    }
  });
});

describe("Money Orders calibration sheet", () => {
  it("uses exactly the renderer geometry", () => { expect(MO_CALIBRATION_GEOMETRY).toEqual(MO_FORM_GEOMETRY); });
  it("is an A4-landscape, three-page PDF with no customer data", async () => {
    const bytes = await buildMoCalibrationPdf();
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(3);
    for (const page of pdf.getPages()) { const { width, height } = page.getSize(); expect(width).toBeCloseTo(841.89, 0); expect(height).toBeCloseTo(595.28, 0); }
    expect(Buffer.from(bytes).toString("latin1")).not.toMatch(/Garden|Seeds|Sahiwal|MO-51/u);
  });
});
