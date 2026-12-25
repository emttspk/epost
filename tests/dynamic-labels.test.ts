import { describe, expect, it } from "vitest";
import { dedupeHeaders, detectMapping, normalizeRows, parseCsv } from "../src/engine";
import {
  PROFILE_STORAGE_KEY, defaultBinding, emptyProfile, loadTemplates, localProfileStore, mergeTemplate, profileContainsCnic,
  resolveSender, saveTemplate, type SenderProfile, type StorageLike,
} from "../src/sender";
import { DEFAULT_CAPTIONS } from "../src/sender";
import { EMPTY_ORDER } from "../src/types";

// All records are fictional.
const memory = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const profile = (id: string, name: string): SenderProfile => ({ ...emptyProfile(id), businessName: `${name} Traders`, senderName: name, address: `${name} Street`, city: "Sample City", postalCode: "00100", telephone: "0421234567" });
const load = (headers: string[], cells: string[], p: SenderProfile | undefined = undefined, patch: Partial<ReturnType<typeof defaultBinding>> = {}) => {
  const mapping = detectMapping(headers);
  const binding = { ...defaultBinding(mapping), ...patch };
  return normalizeRows(headers, [cells], mapping, true, false, { binding, profile: p })[0];
};
const BASE = ["Name", "Cell #", "Address", "Tracking Number", "City", "Province"];
const ROW = ["Test Receiver", "03001234567", "1 Test Road", "RGL000001", "Sample City", "Punjab"];

describe("dynamic label data (L01-L17, L24)", () => {
  it("L01 maps standard headers", () => {
    expect(load(BASE, ROW)).toMatchObject({ name: "Test Receiver", phone: "03001234567", tracking: "RGL000001", city: "Sample City" });
  });
  it("L02 accepts completely different headers through an explicit mapping", () => {
    const headers = ["Kis ko", "Rabta", "Pata", "Article", "Shehar", "Sooba"];
    const detected = detectMapping(headers);
    expect(Object.values(detected).every((value) => value === "")).toBe(true);
    const mapping = { ...detected, name: "Kis ko", phone: "Rabta", address: "Pata", tracking: "Article", city: "Shehar", province: "Sooba" };
    expect(normalizeRows(headers, [ROW], mapping, true)[0]).toMatchObject({ name: "Test Receiver", tracking: "RGL000001", province: "Punjab" });
  });
  it("L03 is independent of column order", () => {
    expect(load([...BASE].reverse(), [...ROW].reverse())).toMatchObject({ name: "Test Receiver", tracking: "RGL000001" });
  });
  it("L04 takes the sender from the profile with an explicit address rule", () => {
    const order = load(BASE, ROW, profile("a", "Alpha"), { addressParts: ["address", "city", "postalCode"] });
    expect(order).toMatchObject({ senderName: "Alpha", senderAddress: "Alpha Street, Sample City, 00100" });
  });
  it("L05 takes the sender from the upload and does not merge the profile", () => {
    const order = load([...BASE, "Sender Name", "Sender Address"], [...ROW, "Upload Sender", "Upload Road"], profile("a", "Alpha"));
    expect(order).toMatchObject({ senderName: "Upload Sender", senderAddress: "Upload Road" });
  });
  it("L06 leaves a missing sender empty unless fallback is explicitly enabled", () => {
    const headers = [...BASE, "Sender Name", "Sender Address"], cells = [...ROW, "", ""];
    const order = load(headers, cells, profile("a", "Alpha"));
    expect([order.senderName, order.senderAddress]).toEqual(["", ""]);
    expect(order.warnings).toEqual(expect.arrayContaining(["Sender name is missing.", "Sender address is missing."]));
    expect(load(headers, cells, profile("a", "Alpha"), { profileFallback: true }).senderName).toBe("Alpha");
    const mapping = detectMapping(headers);
    expect(resolveSender({ senderName: "", senderAddress: "" }, mapping, { ...defaultBinding(mapping), profileFallback: true }, profile("a", "Alpha")).nameSource).toContain("fallback");
  });
  it("L07/L08 warns for a missing recipient and accepts blank optional values", () => {
    expect(load(BASE, ["", ...ROW.slice(1)]).warnings).toContain("Receiver name is required.");
    const order = load([...BASE, "Product", "Near by", "Order ID"], [...ROW, "", "", ""]);
    expect(order).toMatchObject({ product: "", landmark: "", orderId: "" });
    expect(order.warnings.join(" ")).not.toMatch(/Product|Order ID/);
  });
  it("L09 preserves leading zeros from CSV text", () => {
    const rows = parseCsv("Order ID,Cell #\n000123,03001234567");
    const headers = rows.shift()!;
    expect(normalizeRows(headers, rows, detectMapping(headers), true)[0]).toMatchObject({ orderId: "000123", phone: "03001234567" });
  });
  it("L11 never creates an article number or internal reference", () => {
    const order = load(BASE, ["Test Receiver", "03001234567", "1 Test Road", "", "Sample City", "Punjab"]);
    expect(order.tracking).toBe("");
    expect(order.orderId).toBe("");
    expect(order).not.toHaveProperty("printedReference");
  });
  it("L12-L14 has no legacy business identity, prefix or address defaults", () => {
    const everything = JSON.stringify([EMPTY_ORDER(), load(BASE, ROW), emptyProfile("x"), DEFAULT_CAPTIONS]);
    expect(everything).not.toMatch(/Garden|Seeds|Hoja|SeedExpress|Sahiwal|FS-/i);
  });
  it("L15 keeps several saved mappings and applies only columns that exist", () => {
    const storage = memory();
    const mapping = { ...detectMapping(BASE), name: "Name" };
    saveTemplate(storage, { name: "Customer one", mapping, binding: defaultBinding(mapping), captions: { ...DEFAULT_CAPTIONS } });
    saveTemplate(storage, { name: "Customer two", mapping: { ...mapping, product: "Item description" }, binding: defaultBinding(mapping), captions: { ...DEFAULT_CAPTIONS, product: "Contents:" } });
    const templates = loadTemplates(storage);
    expect(templates.map(({ name }) => name)).toEqual(["Customer one", "Customer two"]);
    expect(mergeTemplate(detectMapping(BASE), templates[1].mapping, BASE).product).toBe("");
    expect(mergeTemplate(detectMapping(BASE), templates[1].mapping, [...BASE, "Item description"]).product).toBe("Item description");
  });
  it("L16 keeps Urdu values unchanged", () => {
    const order = load([...BASE, "Sender Name"], ["محمد علی", "03001234567", "گلی نمبر ۱", "RGL000002", "لاہور", "پنجاب", "نمونہ تاجر"]);
    expect(order).toMatchObject({ name: "محمد علی", city: "لاہور", senderName: "نمونہ تاجر" });
  });
  it("L17 numbers duplicate headers and never maps them automatically", () => {
    const unique = dedupeHeaders(["Name", "Cell #", "Name"]);
    expect(unique.headers).toEqual(["Name", "Cell #", "Name (2)"]);
    expect(unique.duplicates).toEqual(["Name", "Name (2)"]);
    expect(detectMapping(unique.headers, unique.duplicates)).toMatchObject({ name: "", phone: "Cell #" });
  });
  it("L24 keeps profiles separate and refuses CNIC", () => {
    const storage = memory();
    const store = localProfileStore(storage);
    store.save({ activeId: "b", profiles: [profile("a", "Alpha"), profile("b", "Bravo")] });
    const state = store.load();
    const active = state.profiles.find(({ id }) => id === state.activeId);
    const order = load(BASE, ROW, active);
    expect(order.senderName).toBe("Bravo");
    expect(JSON.stringify(order)).not.toContain("Alpha");
    const withCnic = { ...profile("c", "Charlie"), custom: [{ label: "CNIC", value: "00000-1234567-8" }] };
    expect(profileContainsCnic(withCnic)).toBe(true);
    expect(profileContainsCnic(profile("a", "Alpha"))).toBe(false);
    expect(() => store.save({ activeId: "c", profiles: [withCnic] })).toThrow("SENDER_PROFILE_MUST_NOT_CONTAIN_CNIC");
    expect(storage.data.get(PROFILE_STORAGE_KEY)).not.toContain("1234567-8");
  });
});
