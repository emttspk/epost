// EPOST-MO-003: the weight field, kept in grams. Fictional data only.
import { describe, expect, it } from "vitest";
import { normalizeRows } from "../src/engine";
import { matchColumns } from "../src/workspace/match";
import { headerUnit, normalizeWeight, weightText } from "../src/weight";
import { cleanChunk, packRecord, unpackRecord } from "../site/batch-schema.js";

describe("weight: unit from the value or the column name, never guessed", () => {
  it.each([["1.5", "Weight (kg)", "1500"], ["500", "Weight (grams)", "500"], ["500", "Weight_g", "500"], ["2", "Weight in kg", "2000"], ["500 g", "Weight", "500"], ["2KG", "", "2000"], ["200g", "Weight", "200"], ["1999 gm", "Weight (kg)", "1999"], ["2,500", "Weight (g)", "2500"],
    ["2", "Weight", ""], ["2", "", ""], ["0", "Weight (kg)", ""], ["-1", "Weight (kg)", ""], ["about 2", "Weight (kg)", ""], ["2 lb", "Weight (kg)", ""], ["", "Weight (kg)", ""]])("%j under %j is %j grams", (value, header, grams) => expect(normalizeWeight(value, header)).toBe(grams));
  it("reads the unit of a header only when it names exactly one", () => expect(["Weight (kg)", "Weight (g)", "Weight kg/g", "Weight", "Length (kg)"].map(headerUnit)).toEqual(["kg", "g", "", "", "kg"]));
});
describe("weight from uploaded headers", () => {
  const read = (header: string, value: string) => { const headers = ["Name", "Tracking Number", header]; return normalizeRows(headers, [["A", "COD00000001", value]], matchColumns(headers).mapping)[0]; };
  it.each([["Weight (kg)", "2", "2000"], ["weight_kg", "0.75", "750"], ["Weight (grams)", "2000", "2000"], ["WEIGHT IN GRAMS", "1999", "1999"]])("matches %s", (header, value, grams) => expect(read(header, value).weight).toBe(grams));
  it("leaves a plain Weight column for the customer to choose, and does not invent a missing weight", () => {
    expect(matchColumns(["Weight"]).mapping.weight).toBe(""); expect(read("Weight (g)", "").weight).toBe("");
    const mapping = { ...matchColumns(["Weight"]).mapping, weight: "Weight" }, bare = normalizeRows(["Weight"], [["2"]], mapping)[0];
    expect(bare.weight).toBe(""); expect(bare.warnings.join(" ")).toMatch(/Weight was not used/u);
  });
  it("is kept in the shared batch, also for batches saved before the field existed", () => {
    const row = read("Weight (g)", "2000"); expect(unpackRecord(packRecord(row), 2).weight).toBe("2000");
    expect(cleanChunk([packRecord(row).slice(0, 17)])![0][17]).toBe("");
  });
  it("prints in its own block, never invented", () => {
    expect([weightText({ weight: "200" }), weightText({ weight: "1500" }), weightText({ weight: "" }), weightText({})]).toEqual(["200g", "1500g", "", ""]);
  });
});
