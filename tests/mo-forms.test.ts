/** Field-level tests for the three approved Money Order forms (EPOST-MO-002, EPOST-MO-003). All data is fictional. */
import { hasValues } from "../src/mo-forms/render";
import { EMPTY_ORDER } from "../src/types";
import { requestText } from "../src/mo-forms/request";
import { validateBlob } from "../worker/validate";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyCodWeight, karachiDate, mobForm, shipmentForm, shipmentForms, type MobInput } from "../src/mo-forms/data";
import { planForms } from "../src/mo-forms/split";
import { MO_FORM_GEOMETRY as OLD_GEOMETRY } from "../src/mo/renderer";
import { MO_FORM_FIELDS } from "../src/mo-forms/fields";
import { MO_ARTWORK, MO_FORM_GEOMETRY, MO_OFFSET_MM, MO_SCALE, artworkPages } from "../src/mo-forms/render";
import { englishWords, urduWords } from "../src/mo-forms/words";
import { calculateCommission, moneyOrderCommission } from "../src/tracking-rules";
import type { SenderProfile } from "../src/sender";
import type { Order } from "../src/types";

const now = new Date("2026-03-09T12:00:00Z");
const seller: SenderProfile = { businessName: "Sample Traders", senderName: "Sample Seller", address: "Shop 2, Example Market", city: "Lahore", district: "", province: "Punjab", postalCode: "54000", telephone: "03110000000", email: "" };
const row = (tracking: string, cod: string, extra: Partial<Order> = {}): Order => ({ orderDate: "01/03/2026", name: "Sample Buyer", phone: "03000000000", mobile2: "", whatsapp: "", address: "House 1, Sample Street", sourceAddress: "", tracking, cod, city: "Multan", province: "Punjab", weight: "", landmark: "", senderName: "", senderAddress: "", ...extra }) as Order;
const form = (tracking: string, cod: string, inputs = {}, extra: Partial<Order> = {}) => shipmentForm(row(tracking, cod, extra), seller, inputs, now);

describe("amounts in words", () => {
  it.each([[75, "Seventy-five"], [900, "Nine hundred"], [9_925, "Nine thousand nine hundred twenty-five"], [10_000, "Ten thousand"], [99_500, "Ninety-nine thousand five hundred"], [100_000, "One lakh"], [12_345_678, "One crore twenty-three lakh forty-five thousand six hundred seventy-eight"]])("English %i", (n, words) => expect(englishWords(n)).toBe(words));
  it.each([[21, "اکیس"], [99, "ننانوے"], [9_925, "نو ہزار نو سو پچیس"], [10_000, "دس ہزار"], [100_000, "ایک لاکھ"]])("Urdu %i", (n, words) => expect(urduWords(n)).toBe(words));
  it("has a distinct Urdu word for every number below 100", () => expect(new Set(Array.from({ length: 99 }, (_, i) => urduWords(i + 1))).size).toBe(99));
  it.each([0, -1, 1.5, Number.NaN])("rejects %s", (n) => { expect(() => englishWords(n)).toThrow(); expect(() => urduWords(n)).toThrow(); });
});

describe("VPL and VPP: net = gross less the existing commission", () => {
  it.each(["VPL26000001", "VPP26000001"])("%s maps every field", (tracking) => {
    const data = form(tracking, "10000", { buyerCnic: "1111111111111", sellerCnic: "22222-2222222-2" });
    expect(data).toMatchObject({ form: "vp", gross: 10_000, commission: 75, net: 9_925, blocked: [], strike: tracking.startsWith("VPL") ? "parcel" : "letter" });
    const v = data.values;
    for (const id of ["amountBox", "figuresRs", "intRs", "intKind"]) expect(v[id], id).toBe("9,925");
    expect(v).toMatchObject({ articleNo: tracking, intItem: tracking, wordsEn: "Nine thousand nine hundred twenty-five only", wordsUr: "نو ہزار نو سو پچیس روپے", figuresPs: "00", intPs: "00" });
    // Buyer is the remitter (upper block), seller the payee (lower block).
    expect(v.sender1).toBe("Sample Buyer");
    expect(v.sender2).toContain("House 1, Sample Street, Multan, Punjab");
    expect(v.sender2).toContain("03000000000");
    expect(v.sender3).toBe("CNIC - 11111-1111111-1"); // owner, 2027-01-02: printed with its name
    expect(v.payee1).toBe("Sample Seller");
    expect(v.payee2).toContain("Shop 2, Example Market, Lahore, Punjab");
    expect(v.payee2).toContain("03110000000");
    expect(v).toMatchObject({ payee3: "CNIC - 22222-2222222-2", payeePc: "54000", declDate: "09-03-2026" });
    expect(v).toMatchObject({ intDate: "09-03-2026" });
    expect(v.intFor).toBeUndefined(); // «برائے» is for the product, which is not mapped
    expect(v).toMatchObject({ intTo: "Sample Buyer", intToPhone: "03000000000" });
    expect(v.senderPc).toBeUndefined();
  });
  it.each(["1", "75", "900", "10000", "10001", "20000", "20001", "100000"])("gross %s agrees with the commission engine in figures and words", (gross) => {
    const result = calculateCommission(gross), data = form("VPL26000001", gross);
    if (!result.ok) throw new Error("fixture");
    expect(data.net).toBe(result.declaredAmount - result.commission);
    if (data.net <= 0) return expect(data.blocked.join()).toContain("commission");
    expect(data.values.amountBox).toBe(data.net.toLocaleString("en-US"));
    expect(data.values.wordsEn).toBe(`${englishWords(data.net)} only`);
    expect(data.values.wordsUr).toBe(`${urduWords(data.net)} روپے`);
  });
  it.each(["", "abc", "10.5", "-5", "100001"])("blocks the amount %j", (gross) => expect(form("VPL26000001", gross).blocked.length).toBeGreaterThan(0));
  it("blocks a blocked form with no values at all", () => expect(form("RGL26000001", "1000").values).toEqual({}));
  it("blocks missing details and a bad CNIC, and leaves an omitted CNIC blank", () => {
    expect(form("VPL26000001", "1000", {}, { address: "", city: "", province: "" }).blocked.join()).toContain("Buyer name");
    expect(shipmentForm(row("VPL26000001", "1000"), undefined, {}, now).blocked.join()).toContain("Seller name");
    expect(form("VPL26000001", "1000", { buyerCnic: "123" }).blocked.join()).toContain("CNIC");
    expect(form("VPL26000001", "1000").values.sender3).toBeUndefined();
  });
  it("never changes the uploaded record", () => {
    const original = Object.freeze(row("VPL26000001", "10000"));
    expect(() => shipmentForm(original, seller, {}, now)).not.toThrow();
    expect(original.cod).toBe("10000");
  });
});

describe("COD: no commission, class by weight", () => {
  it.each([[0.001, "letter"], [1.999, "letter"], [2, "parcel"], [30, "parcel"], [30.001, "review"], [0, "review"], [-1, "review"], [undefined, "review"], [Number.NaN, "review"]])("weight %s is %s", (kg, expected) => expect(classifyCodWeight(kg)).toBe(expected));
  it.each([[1, "parcel"], [3, "letter"]])("%i kg strikes out %s and pays the full gross", (weightKg, strike) => {
    const data = form("COD26000001", "10000", { weightKg });
    expect(data).toMatchObject({ form: "cod", commission: 0, net: 10_000, strike, blocked: [] });
    expect(data.values).toMatchObject({ amountBox: "10,000", figuresRs: "10,000", intRs: "10,000", intKind: "10,000", wordsEn: "Ten thousand only", wordsUr: "دس ہزار روپے", articleNo: "COD26000001" });
    expect(data.values.figuresPs).toBeUndefined();
  });
  it("makes the money order without a weight, striking out neither class", () => expect(form("COD26000001", "10000")).toMatchObject({ blocked: [], strike: "", net: 10_000, review: ["No weight: strike out Letter or Parcel by hand."] }));
  it("puts no weight on the Money Order screen: exactly 2 kg is simply a parcel", () => expect(form("COD26000001", "10000", { weightKg: 2 })).toMatchObject({ review: [], strike: "letter" }));
  it("needs no review above Rs. 20,000: one urgent money order carries up to Rs. 100,000", () => expect(form("COD26000001", "20001", { weightKg: 1 }).review).toEqual([]));
});

describe("M.O.B: customer-entered transfer", () => {
  const input: MobInput = { remitter: { name: "Sample Remitter", address: "House 3, Sample Road, Quetta", phone: "03220000000" }, payee: { name: "نمونہ وصول کنندہ", address: "مکان ۴، مثالی گلی، پشاور", phone: "03330000000", postcode: "25000" }, amount: "5,000", message: "Sample message" };
  it("applies no commission and repeats one amount", () => {
    const data = mobForm(input, now);
    expect(data).toMatchObject({ form: "mob", gross: 5_000, commission: 0, net: 5_000, blocked: [], review: [] });
    for (const id of ["amountRs", "couponAmt", "backRs"]) expect(data.values[id]).toBe("5,000");
    expect(data.values.amountWords).toBe("پانچ ہزار روپے صرف");
    expect(data.values.backWords).toBe(data.values.amountWords);
    expect(data.values).toMatchObject({ remitter1: "Sample Remitter", rcptName: "Sample Remitter", payee1: "نمونہ وصول کنندہ", backPayee: "نمونہ وصول کنندہ", payeePc: "25000", declDate: "09-03-2026", couponMsg: "Sample message" });
  });
  it("sends more than Rs. 20,000 to manual review and never splits it (EPOST-MO-003)", () => {
    const data = mobForm({ ...input, amount: "50000" }, now);
    expect(data.blocked.join()).toContain("20,000");
    expect(data.values).toEqual({});
    expect(Object.keys(mobForm(input, now).values).filter((id) => id.startsWith("band") || id === "service")).toEqual([]);
  });
  it("blocks missing details and amounts", () => {
    expect(mobForm({ ...input, amount: "" }, now).blocked.length).toBeGreaterThan(0);
    expect(mobForm({ ...input, payee: { ...input.payee, name: "" } }, now).blocked.join()).toContain("Payee");
  });
});

describe("date, fields and isolation", () => {
  it("uses the Asia/Karachi calendar day", () => {
    expect(karachiDate(new Date("2026-03-09T18:59:59Z"))).toBe("09-03-2026");
    expect(karachiDate(new Date("2026-03-09T19:00:00Z"))).toBe("10-03-2026");
  });
  it("keeps every field on its 148 x 210 page, with unique ids and no staff fields", () => {
    for (const fields of Object.values(MO_FORM_FIELDS)) {
      expect(new Set(fields.map((f) => f.id)).size).toBe(fields.length);
      for (const field of fields) for (const [x, y, w, h] of field.slots) {
        expect(x >= 0 && y >= 0 && x + w <= MO_ARTWORK.widthMm && y + h <= MO_ARTWORK.heightMm, field.id).toBe(true);
      }
      expect(fields.map((f) => f.id).join()).not.toMatch(/office|clerk|stamp|oblong|band/iu);
    }
  });
  it("prints amounts, article numbers, the intimation and the seller/receiver block bold, not the sender's", () => {
    for (const fields of Object.values(MO_FORM_FIELDS)) {
      for (const field of fields) expect(Boolean(field.bold), field.id).toBe((field.side === "front" && /^payee[123]$/u.test(field.id)) || /^(?:amount|figures|words|couponAmt|backRs|backWords|articleNo|int(?:Rs|Ps|Kind|Item|To(?:Phone)?$))/u.test(field.id));
    }
  });
  it("keeps the established fit: same scale and offset as the current engine, on a 148.5 x 210 half", () => {
    expect(MO_SCALE).toBeCloseTo(210 / 220, 10);
    expect(MO_OFFSET_MM * 2 + MO_ARTWORK.widthMm * MO_SCALE).toBeCloseTo(148.5, 10);
    expect(MO_ARTWORK.heightMm * MO_SCALE).toBeLessThanOrEqual(210);
  });
  it("accepts only two plain sections as artwork", () => {
    expect(artworkPages("<section class=a>1</section><section class=b>2</section>")).toHaveLength(2);
    expect(() => artworkPages("<section>1</section>")).toThrow();
    expect(() => artworkPages('<section><img src=x></section><section>2</section>')).toThrow();
  });
  it("is used only by the gated Money Order screen", () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const users = [...walk("src"), ...walk("site")].filter((file) => /\.(ts|js|html)$/u.test(file) && !file.includes("mo-forms") && readFileSync(file, "utf8").includes("mo-forms"));
    expect(users.map((file) => file.replaceAll("\\", "/")).sort()).toEqual(["src/workspace/mo-cnic.ts", "src/workspace/mo-output.ts", "src/workspace/money-orders.ts"]);
    // The CNIC popup is part of that screen: nothing else loads it.
    const askers = [...walk("src"), ...walk("site")].filter((file) => readFileSync(file, "utf8").includes('from "./mo-cnic"'));
    expect(askers.map((file) => file.replaceAll("\\", "/"))).toEqual(["src/workspace/mo-output.ts"]);
  });
});

describe("several money orders for one shipment (EPOST-MO-003)", () => {
  const sum = (list: readonly { gross: number; commission: number; net: number }[], key: "gross" | "commission" | "net") => list.reduce((n, p) => n + p[key], 0);
  it.each([["vp", 10_000, 1, 75], ["vp", 20_000, 1, 100], ["vp", 20_001, 2, 175], ["vp", 30_000, 2, 175], ["vp", 30_001, 2, 200], ["vp", 45_500, 3, 275], ["vp", 100_000, 5, 500], ["cod", 100_000, 1, 0], ["cod", 45_500, 1, 0], ["mob", 20_000, 1, 0]] as const)("%s of %s: %s form(s), commission %s", (form, gross, forms, commission) => {
    const plan = planForms(form, gross);
    expect(plan.portions).toHaveLength(forms);
    expect([sum(plan.portions, "gross"), sum(plan.portions, "commission"), sum(plan.portions, "net")]).toEqual([gross, commission, gross - commission]);
    expect(plan).toMatchObject({ gross, commission, net: gross - commission });
    if (form === "vp") { expect(commission).toBe(moneyOrderCommission("VPL00000001", gross)); for (const p of plan.portions) expect(p.commission).toBe(moneyOrderCommission("VPL00000001", p.gross)); }
  });
  it("is ready only when one form suffices: splitting permission is not verified", () => {
    expect(planForms("vp", 20_000).status).toBe("ready");
    expect(planForms("vp", 20_001)).toMatchObject({ status: "manual-review" });
    expect(planForms("vp", 20_050)).toMatchObject({ status: "manual-review" }); // the last portion is smaller than its own commission
  });
  it.each([["mob", 20_001], ["cod", 100_001], ["vp", 100_001], ["vp", 0]] as const)("blocks %s of %s and splits nothing", (form, gross) => expect(planForms(form, gross)).toMatchObject({ status: "blocked", portions: [] }));
  it("makes one record into several forms that add up, and takes the weight from the record", () => {
    const { plan, forms } = shipmentForms(row("VPL26000001", "45500"), seller, {}, now);
    expect(forms.map((f) => [f.gross, f.commission, f.net])).toEqual([[20000, 100, 19900], [20000, 100, 19900], [5500, 75, 5425]]);
    expect(forms.map((f) => f.values.figuresRs)).toEqual(["19,900", "19,900", "5,425"]);
    expect(plan.net).toBe(45225);
    expect(shipmentForms(row("COD26000001", "45500", { weight: "3" }), seller, {}, now).forms).toHaveLength(1);
    expect(shipmentForms(row("COD26000001", "45500"), seller, {}, now).forms[0]).toMatchObject({ blocked: [], strike: "" });
  });
  it("keeps the physical output equal to the established engine", () => {
    for (const key of ["halfWidthMm", "sheetHeightMm", "uniformScale"] as const) expect(MO_FORM_GEOMETRY[key]).toBe(OLD_GEOMETRY[key]);
  });
});

describe("the saved Seller/Sender CNIC (owner, 2027-01-02)", () => {
  it("stores a formatted number per sender and nothing else", () => {
    expect(validateBlob("moCnic", { byProfile: { "test-profile": "35202-1234567-1" }, note: "x" })).toEqual({ byProfile: { "test-profile": "35202-1234567-1" } });
    for (const bad of [null, {}, { byProfile: { a: "123" } }, { byProfile: { "a b": "35202-1234567-1" } }, { byProfile: { a: 3520212345671 } }]) expect(() => validateBlob("moCnic", bad)).toThrow();
  });
});

describe("the sender's re-delivery request (owner, 2027-01-02)", () => {
  const seller = { id: "s", title: "S", custom: [], businessName: "", senderName: "Sample Seller", address: "Shop 1", city: "Lahore", district: "", province: "", postalCode: "", telephone: "03110000000", email: "" };
  const make = (tracking: string, reforward: string) => shipmentForm({ ...EMPTY_ORDER(), name: "Sample Buyer", phone: "03000000000", address: "House 1", tracking, cod: "1000", reforward }, seller, {}, new Date("2026-03-09T06:00:00Z"));
  it("is added only when the record says yes, on VPL, VPP and COD", () => {
    for (const tracking of ["VPL26000001", "VPP26000001", "COD26000001"]) {
      expect(make(tracking, " Yes ").request).toMatchObject({ article: tracking, date: "09-03-2026", seller: "Sample Seller" });
      for (const no of ["", "no", "yes please"]) expect(make(tracking, no).request).toBeUndefined();
      expect(hasValues(make(tracking, "yes"), "back")).toBe(true);
      expect(hasValues(make(tracking, ""), "back")).toBe(false);
    }
  });
  it("is the sender's: signed with the seller's name, never as a post office", () => {
    const text = requestText(make("COD26000001", "yes").request!).lines.map((l) => l.text).join("\n");
    expect(text).toContain("Sample Seller");
    expect(text).toContain("سی او ڈی");
    expect(text).not.toMatch(/OFFICE OF|GPO|سینئر پوسٹ ماسٹر|اسسٹنٹ/u);
  });
});
