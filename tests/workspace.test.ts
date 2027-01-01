// EPOST-006A unified customer workspace: permanent service order, sidebar order, shell on every module, private routes, legacy bookmarks,
// summary e-mails off. Static checks run on the generated pages (scripts/build-pages.mjs) and the Worker with stub bindings (no customer data).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HTML, LEGACY_REDIRECTS as PAGE_LEGACY, SERVICE_ORDER, WORKSPACE_NAV, WORKSPACE_PAGES } from "../scripts/build-pages.mjs";
import { NEXT_PATHS, safeNext } from "../site/api.js";
import worker, { LEGACY_REDIRECTS, WORKSPACE_MODULES, type Env } from "../worker/index";

const EXPECTED_SERVICES = ["labels", "money-orders", "tracking", "complaints"];
const EXPECTED_SIDEBAR = ["dashboard", "labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings"];
const stubNs = { idFromName: () => ({}), get: () => ({}) } as unknown as DurableObjectNamespace;
const env = (): Env => ({ ASSETS: { fetch: async () => new Response("<html>asset</html>", { headers: { "content-type": "text/html" } }) } as unknown as Fetcher, APEX_HOST: "epost.pk", DIRECTORY: stubNs as never, ACCOUNT: stubNs as never });
const get = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://epost.pk${path}`, init), env());

/** data-service values inside every [data-service-order] container, in document order. */
function serviceGroups(html: string): string[][] {
  const groups: string[][] = [];
  const re = /<(\w+)[^>]*\bdata-service-order\b[^>]*>/gu;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const end = html.indexOf(`</${m[1]}>`, m.index);
    const inner = html.slice(m.index + m[0].length, end);
    groups.push([...inner.matchAll(/data-service="([^"]+)"/gu)].map((x) => x[1]));
  }
  return groups;
}

describe("permanent service order (Labels, Money Orders, Tracking, Complaints)", () => {
  it("is the single constant used by the generator", () => {
    expect(SERVICE_ORDER).toEqual(EXPECTED_SERVICES);
    expect(WORKSPACE_NAV.map(([id]: string[]) => id)).toEqual(EXPECTED_SIDEBAR);
  });
  it("holds in every service group of every generated page (cards, footer, workspace quick links)", () => {
    let groups = 0;
    for (const [path, html] of Object.entries(HTML)) {
      for (const g of serviceGroups(html as string)) { expect(g, `${path}`).toEqual(EXPECTED_SERVICES); groups++; }
    }
    for (const [path, html] of Object.entries(HTML)) if (!WORKSPACE_PAGES.includes(path) && path !== "/app/") expect(serviceGroups(html as string).length, `${path} footer`).toBeGreaterThanOrEqual(1);
    expect(serviceGroups(HTML["/workspace/"] as string)).toHaveLength(1); // dashboard quick links (module pages carry the ordered sidebar)
    expect(groups).toBeGreaterThanOrEqual(18);
  });
  it("holds in homepage copy, hero description and interest list", () => {
    const home = HTML["/"] as string;
    const pos = (s: string) => home.indexOf(s);
    expect(pos("Labels,<br> Money Orders,<br> Tracking")).toBeGreaterThan(0);
    const d = home.slice(pos('class="hero-description"'), pos('class="hero-description"') + 300);
    expect(d.indexOf("labels")).toBeLessThan(d.indexOf("money orders")); expect(d.indexOf("money orders")).toBeLessThan(d.indexOf("track")); expect(d.indexOf("track")).toBeLessThan(d.indexOf("complaints"));
    const early = HTML["/early-access/"] as string;
    expect(early.indexOf("<option>Labels")).toBeLessThan(early.indexOf("<option>Money Orders")); expect(early.indexOf("<option>Money Orders")).toBeLessThan(early.indexOf("<option>Tracking")); expect(early.indexOf("<option>Tracking")).toBeLessThan(early.indexOf("<option>Complaints"));
  });
  it("orders the workspace sidebar Dashboard, Labels, Money Orders, Tracking, Complaints, Shipments, Payments, Settings (also the homepage illustration)", () => {
    for (const path of [...WORKSPACE_PAGES, "/"]) {
      const html = HTML[path] as string;
      const nav = html.slice(html.indexOf(path === "/" ? "data-sidebar-order" : 'class="ws-nav"'));
      const ids = [...nav.slice(0, nav.indexOf(path === "/" ? "</aside>" : "</nav>")).matchAll(/data-ws="([^"]+)"/gu)].map((x) => x[1]);
      expect(ids, path).toEqual(EXPECTED_SIDEBAR);
    }
  });
});

describe("unified workspace shell", () => {
  it("has one page per sidebar item, each with the shared shell, the right active item and noindex", () => {
    // Plan and usage (EPOST-MO-005) is opened from the account menu and is the only page outside the sidebar.
    expect(WORKSPACE_PAGES.filter((path: string) => path !== "/workspace/plan/")).toEqual(WORKSPACE_NAV.map(([, href]: string[]) => href));
    for (const [id, href] of WORKSPACE_NAV as string[][]) {
      const html = HTML[href] as string;
      for (const part of ['class="ws-side"', 'class="ws-top"', 'class="ws-account"', 'id="wsSignout"', "/site/workspace.css", "/site/workspace.js", 'name="robots" content="noindex, nofollow"', `data-workspace="${id}"`]) expect(html, `${href} ${part}`).toContain(part);
      expect(html.match(/aria-current="page"/gu), href).toHaveLength(1);
      expect(html).toMatch(new RegExp(`data-ws="${id}" title="[^"]+" aria-current="page"`, "u"));
    }
  });
  it("serves Labels as a native workspace module; the earlier label application is a development harness only (EPOST-006C)", () => {
    const labels = HTML["/workspace/labels/"] as string;
    expect(labels).toContain('src="/src/workspace/labels.ts"'); expect(labels).toContain("/site/workspace.css");
    for (const part of ['<div id="app">', "boot.ts", "src/main.ts", 'type="file"']) expect(labels, part).not.toContain(part);
    for (const id of ["batchBar", "senderBox", "paperPreset", "startPosition", "printScope", "printLabels", "labelsPdf", "sheet", "labelRecords"]) expect(labels, id).toContain(`id="${id}"`);
    expect(HTML["/app/"]).toContain('src="/src/boot.ts"'); expect(HTML["/app/"]).toContain("noindex");
    expect(readFileSync("vite.config.ts", "utf8")).toMatch(/app\/index\.html[^\n]*NOT an input/u); // never part of a build (tests/workspace-ui.mjs W10 checks dist)
    const module = readFileSync("src/workspace/labels.ts", "utf8"), harness = readFileSync("src/main.ts", "utf8");
    for (const source of [module, harness]) expect(source).toMatch(/import \{[^}]*createLabelOutput[^}]*\} from "\.\.?\/label-output"/u); // one printing engine
    expect(harness).not.toContain("← ePost.pk home"); expect(harness).not.toContain("INDEPENDENT TOOL / NO ORDER SYSTEM CONNECTION"); expect(harness).not.toContain("Local-only mode");
    for (const html of Object.values(HTML)) expect(html as string).not.toMatch(/garden\s*shop|free\s*seeds|MO-51/iu);
  });
  it("has exactly one place to upload a file: the dashboard; every module starts from the shared batch", () => {
    const dashboard = HTML["/workspace/"] as string;
    expect(dashboard.match(/type="file"/gu)).toHaveLength(1); expect(dashboard).toContain('id="batchFile"');
    for (const part of ["/samples/epost-sample.xlsx", "Download sample file", 'id="batchPick"', 'id="batchCount"', 'id="countInvalid"', 'id="batchRecords"', 'id="labelPreview"', 'id="saveBatch"']) expect(dashboard, part).toContain(part);
    expect(dashboard).not.toMatch(/id="saveBatch"[^>]*checked/u); // storing in the account is the customer's choice
    for (const path of ["labels", "money-orders", "tracking"]) expect(HTML[`/workspace/${path}/`], path).toContain('id="batchBar"');
    for (const path of ["labels", "money-orders", "complaints", "shipments", "payments"]) expect(HTML[`/workspace/${path}/`], path).not.toContain('type="file"');
    expect((HTML["/workspace/tracking/"] as string).match(/type="file"/gu)).toHaveLength(1); // only the optional status file; no second shipment import
    expect(HTML["/workspace/tracking/"]).toContain('id="statusFile"'); expect(HTML["/workspace/tracking/"]).not.toContain('id="importFile"');
  });
  it("offers Money Orders in the registered workspace and keeps the official artwork out of the repository (EPOST-MO-004)", () => {
    const mo = HTML["/workspace/money-orders/"] as string, source = readFileSync("src/workspace/money-orders.ts", "utf8");
    if (process.env.VITE_ENABLE_MONEY_ORDERS !== "false") expect(mo).not.toContain('id="moGated"');
    expect(source).toContain('import.meta.env.VITE_ENABLE_MONEY_ORDERS !== "false"'); expect(source).toMatch(/if \(GATE_OPEN && !show\)/u);
    expect(source).not.toMatch(/^import [^;]*mo-output/mu); // the form and its print code load only when the module opens
    expect(readFileSync("vite.config.ts", "utf8")).toContain('"../Money_Order_Forms_Source/html"'); // artwork is read from outside the repository, never committed
    expect(readFileSync("src/workspace/mo-output.ts", "utf8")).toContain("Physical printing is not yet verified.");
  });
  it("routes registration and sign-in into the workspace (no detour through the label page)", () => {
    expect(HTML["/"]).toMatch(/hero-actions hero-account">\s*<a class="button hero-primary" href="\/register\/"/u);
    expect(HTML["/labels/"]).not.toContain('href="/app/"');
    expect(HTML["/verify/"]).toContain("/login/?next=/workspace/");
    expect(safeNext(null)).toBe("/workspace/");
    expect(safeNext("/workspace/labels")).toBe("/workspace/labels/");
    for (const evil of ["//evil.example", "https://evil.example/workspace/", "/workspace/../admin", "/dashboard/"]) expect(safeNext(evil)).toBe("/workspace/");
    expect(NEXT_PATHS).toContain("/admin");
  });
});

describe("Worker: private workspace and legacy bookmarks", () => {
  it("withholds every workspace page from a signed-out visitor and returns them to the page they asked for after sign-in", async () => {
    for (const path of ["/workspace/", "/workspace", "/workspace/index.html", ...WORKSPACE_MODULES.map((m) => `/workspace/${m}/`), "/workspace/labels"]) {
      const r = await get(path);
      expect(r.status, path).toBe(302);
      expect(r.headers.get("location"), path).toMatch(/^\/login\/\?next=%2Fworkspace%2F/u);
    }
    const forged = await get("/workspace/payments/", { headers: { cookie: "__Host-epost_session=forged" } });
    expect(forged.status).toBe(302);
  });
  it("redirects old bookmarks into the workspace (query kept)", async () => {
    expect(LEGACY_REDIRECTS).toEqual(PAGE_LEGACY);
    for (const [from, to] of Object.entries(LEGACY_REDIRECTS)) {
      for (const variant of [from, `${from}/`, `${from}/index.html`]) {
        const r = await get(`${variant}?x=1`);
        expect(r.status, variant).toBe(302); expect(r.headers.get("location"), variant).toBe(`${to}?x=1`);
      }
    }
  });
  it("keeps public information pages public for visitors", async () => {
    for (const path of ["/", "/labels/", "/money-orders/", "/tracking/", "/complaints/", "/help/"]) expect((await get(path)).status, path).toBe(200);
  });
});

describe("shipment summary e-mails are off (owner decision EPOST-006A)", () => {
  it("answers every summary endpoint with 410 Gone, signed in or not, and sends nothing", async () => {
    for (const [path, method] of [["/api/summary/email", "POST"], ["/api/summary", "GET"], ["/api/summary/schedule", "PUT"]]) {
      const r = await get(path, { method, headers: { origin: "https://epost.pk", "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
      expect(r.status, path).toBe(410);
      expect((await r.json()).error).toMatch(/switched off/u);
    }
  });
  it("has no scheduled job, no summary template and no summary button", () => {
    expect((worker as Record<string, unknown>).scheduled).toBeUndefined();
    expect(readFileSync("wrangler.jsonc", "utf8")).not.toMatch(/"triggers"|"crons"/u);
    expect(() => readFileSync("worker/summary.ts")).toThrow();
    expect(readFileSync("worker/api.ts", "utf8")).not.toMatch(/summaryMail|summary_emailed/u);
    for (const html of Object.values(HTML)) expect(html as string).not.toMatch(/mailSummary|Email me this summary/u);
    expect(readFileSync("site/tracker.js", "utf8")).not.toContain("summary/email");
  });
  it("stores emailSummary as off even when an old client asks for it", async () => {
    const { validateBlob } = await import("../worker/validate");
    const r = validateBlob("settings", { bands: [7, 14, 21, 30], emailSummary: true }) as { emailSummary: boolean };
    expect(r.emailSummary).toBe(false);
  });
  it("keeps verification, welcome and password-recovery mail", async () => {
    const mail = await import("../worker/mail");
    expect(typeof mail.verifyMail).toBe("function"); expect(typeof mail.welcomeMail).toBe("function"); expect(typeof mail.resetMail).toBe("function");
    expect(mail.welcomeMail("https://epost.pk", "A").text).toContain("https://epost.pk/workspace/");
  });
});
