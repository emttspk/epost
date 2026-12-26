import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "../worker/password";
import { cookie, EMAIL, randomToken, sameOrigin, sha256, timingSafeEqual } from "../worker/util";
import { ValidationError, validateBlob } from "../worker/validate";

describe("passwords", () => {
  it("accepts a long passphrase and rejects short, common, repeated and email-derived passwords", () => {
    expect(passwordProblem("Correct-horse-9", "a@example.com")).toBe("");
    expect(passwordProblem("short")).toMatch(/10/);
    expect(passwordProblem("password123")).toMatch(/common/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/common/);
    expect(passwordProblem("x".repeat(129))).toMatch(/at most/);
    expect(passwordProblem("alexander-1234", "alexander@example.com")).toMatch(/email/);
  });
  it("stores a salted scrypt hash that verifies only the right password", async () => {
    const a = await hashPassword("Correct-horse-9"), b = await hashPassword("Correct-horse-9");
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain("Correct");
    expect(await verifyPassword("Correct-horse-9", a)).toBe(true);
    expect(await verifyPassword("correct-horse-9", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("helpers", () => {
  it("creates unpredictable tokens and hashes", async () => {
    const tokens = new Set(Array.from({ length: 200 }, () => randomToken()));
    expect(tokens.size).toBe(200);
    expect([...tokens][0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sha256("a")).toBe("ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
  it("checks the origin and parses cookies", () => {
    const req = (origin: string | null, c = "") => new Request("https://epost.pk/api/x", { method: "POST", headers: { ...(origin ? { origin } : {}), ...(c ? { cookie: c } : {}) } });
    expect(sameOrigin(req("https://epost.pk"))).toBe(true);
    expect(sameOrigin(req("https://epost.pk.evil.example"))).toBe(false);
    expect(sameOrigin(req(null))).toBe(false);
    expect(sameOrigin(req("not a url"))).toBe(false);
    expect(cookie(req(null, "a=1; __Host-epost_session=tok=en; b=2"), "__Host-epost_session")).toBe("tok=en");
    expect(EMAIL.test("a@b.co")).toBe(true); expect(EMAIL.test("a b@c.com")).toBe(false);
  });
});

const fails = (name: Parameters<typeof validateBlob>[0], value: unknown) => expect(() => validateBlob(name, value)).toThrow(ValidationError);
describe("customer data validation", () => {
  const profile = { id: "p1", title: "T", businessName: "B", senderName: "S", address: "1 Road", city: "Lahore", district: "", province: "", postalCode: "", telephone: "0300 0000000", email: "", custom: [] };
  it("keeps valid sender profiles and removes unknown fields", () => {
    const out = validateBlob("profiles", { activeId: "zzz", profiles: [{ ...profile, secret: "x" }] }) as { activeId: string; profiles: Record<string, unknown>[] };
    expect(out.activeId).toBe("p1"); expect(out.profiles[0].secret).toBeUndefined(); expect(out.profiles[0].city).toBe("Lahore");
  });
  it("refuses a CNIC in any profile field, label or value", () => {
    for (const patch of [{ address: "ID 35202-1234567-1" }, { telephone: "3520212345671" }, { custom: [{ label: "CNIC", value: "x" }] }, { custom: [{ label: "ID", value: "35202 1234567 1" }] }]) fails("profiles", { activeId: "p1", profiles: [{ ...profile, ...patch }] });
    fails("business", { businessName: "35202-1234567-1" });
  });
  it("enforces limits and shapes", () => {
    fails("profiles", { activeId: "", profiles: Array.from({ length: 21 }, (_, i) => ({ ...profile, id: `p${i}` })) });
    fails("profiles", { activeId: "", profiles: [{ ...profile, id: "bad id!" }] });
    fails("templates", Array.from({ length: 51 }, (_, i) => ({ name: `n${i}`, mapping: {}, binding: {}, captions: {} })));
    fails("templates", [{ mapping: {} }]);
    fails("shipments", Array.from({ length: 2001 }, () => ({})));
    fails("shipments", [{ id: "a", article: "x", booked: "yesterday", amount: "", status: "transit", payment: "none" }]);
    fails("shipments", [{ id: "a", article: "x", booked: "2026-01-01", amount: "12abc", status: "transit", payment: "none" }]);
    fails("shipments", [{ id: "a b", article: "x", booked: "2026-01-01", amount: "", status: "transit", payment: "none" }]);
    fails("lastMapping", [1]);
  });
  it("normalises shipments and drops dangerous keys", () => {
    const [row] = validateBlob("shipments", [{ id: "a", article: "AB\n12", booked: "2026-01-01", amount: "10.5", status: "weird", payment: "weird", extra: 1 }]) as Record<string, unknown>[];
    expect(row).toEqual({ id: "a", article: "AB 12", booked: "2026-01-01", amount: "10.5", status: "unverified", payment: "none" });
    const mapping = validateBlob("lastMapping", JSON.parse('{"mapping":{"__proto__":{"x":1},"name":"A"},"binding":{},"captions":{}}')) as { mapping: Record<string, unknown> };
    expect(Object.keys(mapping.mapping)).toEqual(["name"]);
  });
});

describe("account architecture invariants", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const files = readdirSync("worker").map((f) => `worker/${f}`);
  it("derives the account object only from the verified session", () => {
    const api = read("worker/api.ts");
    expect(api).toContain("idFromName(user.id)");
    expect(api.match(/ACCOUNT\.idFromName\(/g)).toHaveLength(1);
    // The only other cross-account access is the administrator aggregate, which can call usage() (counts only) and nothing else.
    const adminUsage = read("worker/admin-usage.ts");
    expect(adminUsage.match(/idFromName\(/g)).toHaveLength(1); expect(adminUsage).toMatch(/\.usage\(\)/); expect(adminUsage).not.toMatch(/getBlob|exportAll|wipe|shipList|complaintList/);
    expect(api).not.toMatch(/searchParams\.get\("(user|account|id)/);
  });
  it("hard-codes no personal address, secret or mail switch in the Worker source", () => {
    for (const file of files) { const text = read(file); expect(text, file).not.toMatch(/@gmail\.com|@hotmail|re_[A-Za-z0-9]{16,}|nazim/i); }
    expect(read("worker/index.ts")).not.toMatch(/MAIL_MODE:\s*"outbox"/);
  });
  it("the test mail outbox is reachable only in MAIL_MODE=outbox", () => {
    expect(read("worker/api.ts")).toMatch(/const testMode = env\.MAIL_MODE === "outbox" \|\| env\.MAIL_MODE === "outbox\+send";\n  if \(testMode && path === "_test\/outbox"/);
  });
  it("account and billing code paths stay free: no payment provider or billing flag is active", () => {
    for (const file of [...files, ...readdirSync("site").map((f) => `site/${f}`)]) expect(read(file), file).not.toMatch(/stripe|paypal|jazzcash|easypaisa|checkout/i);
  });
});

import { PDFDocument } from "pdf-lib";
import { buildCalibrationPdf } from "../src/calibration";
import { PAPER_PRESETS } from "../src/engine";
describe("calibration sheets", () => {
  it.each(["A4", "CUSTOM"] as const)("builds a two-page %s sheet whose page size and grid come from the engine presets", async (id) => {
    const doc = await PDFDocument.load(await buildCalibrationPdf(id));
    expect(doc.getPageCount()).toBe(2);
    const preset = PAPER_PRESETS[id];
    for (const page of doc.getPages()) { expect(page.getWidth()).toBeCloseTo((preset.widthMm * 72) / 25.4, 1); expect(page.getHeight()).toBeCloseTo((preset.heightMm * 72) / 25.4, 1); }
    expect(preset.columns * preset.rows).toBe(18);
  });
});

import { mayRegister, registrationMode, verifyMail, welcomeMail, resetMail, existsMail } from "../worker/mail";
describe("mail templates and registration gate", () => {
  const env = (extra: Record<string, string> = {}) => ({ DIRECTORY: undefined as never, ...extra });
  it("an API key alone never opens registration", () => {
    expect(registrationMode(env({ RESEND_API_KEY: "re_x", MAIL_FROM: "a <a@b.co>" }))).toBe("closed");
    expect(mayRegister(env({ RESEND_API_KEY: "re_x", MAIL_FROM: "a <a@b.co>" }), "a@example.com")).toBe(false);
    expect(mayRegister(env({ RESEND_API_KEY: "re_x", MAIL_FROM: "a <a@b.co>", REGISTRATION_MODE: "open" }), "a@example.com")).toBe(true);
    expect(mayRegister(env({ REGISTRATION_MODE: "open" }), "a@example.com")).toBe(false); // no mail provider: still closed
    expect(registrationMode(env({ REGISTRATION_MODE: "garbage" }))).toBe("closed");
  });
  it("the allow-list admits only listed addresses (case-insensitive)", () => {
    const e = env({ RESEND_API_KEY: "re_x", MAIL_FROM: "a <a@b.co>", REGISTRATION_MODE: "allowlist", REGISTRATION_ALLOWLIST: "Tester@Example.com, other@example.com" });
    expect(mayRegister(e, "tester@example.com")).toBe(true);
    expect(mayRegister(e, "stranger@example.com")).toBe(false);
  });
  it("renders branded HTML with a plain-text twin and escapes names", () => {
    const w = welcomeMail("https://epost.pk", "<img src=x onerror=alert(1)>");
    expect(w.html).toContain("&lt;img src=x onerror=alert(1)&gt;"); expect(w.html).not.toContain("<img src=x");
    for (const m of [verifyMail("https://epost.pk", "tok"), resetMail("https://epost.pk", "tok"), existsMail("https://epost.pk"), w]) {
      expect(m.html).toContain("ePost.pk"); expect(m.html).toContain("not affiliated with Pakistan Post"); expect(m.text).toContain("Not affiliated with Pakistan Post");
      expect(m.html).not.toMatch(/<script|<link|@import|http:\/\//i); expect(m.html).not.toMatch(/pixel|track\.gif/i);
    }
    expect(verifyMail("https://epost.pk", "tok").text).toContain("https://epost.pk/verify/?token=tok");
    expect(resetMail("https://epost.pk", "tok").html).toContain("https://epost.pk/reset/?token=tok");
  });
});
