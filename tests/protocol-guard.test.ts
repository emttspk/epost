import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Protects the finalized access protocols against drift. Do not weaken to make a change pass: ask the owner.
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const walk = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const relative = `${dir}/${name}`;
  return statSync(join(root, relative)).isDirectory() ? walk(relative) : [relative];
});

describe("permanent identities (AGENTS.md)", () => {
  const rules = read("AGENTS.md");
  it.each(["emttspk", "https://github.com/emttspk/epost.git", "dd397cd2f671b5ece7e36218146efc98", "epost.pk", "ePost.pk"])("states %s", (value) => expect(rules).toContain(value));
  it("keeps the isolation and no-fallback rules", () => {
    for (const phrase of ["There is no fallback account", "Never read or export Chrome cookies", "gardenshop/freeseeds", "No deployment, DNS change", "Never force-push"]) expect(rules).toContain(phrase);
  });
  it("names the credentials but never holds a secret", () => {
    expect(rules).toContain("ePost/github-fine-grained-token");
    expect(rules).not.toMatch(/github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}/);
  });
});

describe("access scripts", () => {
  const common = read("scripts/lib/EPost.Common.psm1");
  it("pin the ePost identity", () => {
    expect(common).toContain("CfAccountId   = 'dd397cd2f671b5ece7e36218146efc98'");
    expect(common).toContain("GitHubRepo    = 'emttspk/epost'");
    expect(common).toContain("OriginUrl     = 'https://github.com/emttspk/epost.git'");
  });
  it("record the owner visibility decision and never allow a global configuration change", () => {
    // Owner approved a public repository on 2026-12-25; changing this value needs a new owner decision.
    expect(common).toMatch(/PublicRepositoryApproved = \$true/);
    for (const file of walk("scripts")) expect(read(file), file).not.toMatch(/config\s+--global|--system|gh auth (login|switch)\s*(?!.*not allowed)/);
  });
  it("keep the git preflight honest about token write access", () => {
    const preflight = read("scripts/epost-git-preflight.ps1");
    expect(preflight).toContain("push --dry-run");
    expect(preflight).toContain("ACCOUNT PERMISSION (not token proof)");
  });
  it("never reference another project's repository or account as a fallback", () => {
    for (const file of walk("scripts")) expect(read(file), file).not.toMatch(/gardenshop\/|freeseeds|Garden Shop/i);
  });
  it("keeps the Wrangler account explicit and production routes inside env.production only", () => {
    expect(read("scripts/epost-wrangler.ps1")).toContain("$readOnly");
    const cfg = read("wrangler.jsonc");
    expect(cfg).toContain('"account_id": "dd397cd2f671b5ece7e36218146efc98"');
    const stripped = cfg.replace(/^\s*\/\/.*$/gm, "");
    const parsed = JSON.parse(stripped);
    expect(parsed.name).toBe("epost-staging");
    expect(parsed.routes).toEqual([{ pattern: "staging.epost.pk", custom_domain: true }]);
    expect(parsed.workers_dev).toBe(false);
    expect(cfg).not.toMatch(/workers\.dev\b(?!.*switched off)/);
    expect(parsed.env.production.name).toBe("epost");
    const hosts = parsed.env.production.routes.map((r: { pattern: string }) => r.pattern).sort();
    expect(hosts).toEqual(["epost.pk", "www.epost.pk"]);
    expect(cfg).not.toMatch(/gardenshop|freeseeds|hoja/i);
    // EPOST-004/005: Durable Objects declared (with migrations) for staging and production; test switches and secrets are never configured in Git.
    for (const section of [parsed, parsed.env.production]) {
      expect(section.durable_objects.bindings.map((b: { name: string }) => b.name).sort()).toEqual(["ACCOUNT", "DIRECTORY"]);
      expect(section.migrations[0].new_sqlite_classes.sort()).toEqual(["Account", "Directory"]);
    }
    expect(stripped).not.toMatch(/MAIL_MODE|RESEND_API_KEY|ADMIN_EMAILS|STAGING_KEY|EPOST_BILLING/);
    expect(parsed.vars.PUBLIC_ORIGIN).toMatch(/^https:\/\//);
    expect(parsed.env.production.vars.PUBLIC_ORIGIN).toBe("https://epost.pk");
  });
});

describe("deployment scripts", () => {
  it("deploy uses only the deploy credential, backs up DNS first, gates production on staging and never deletes", () => {
    const deploy = read("scripts/epost-deploy.ps1");
    expect(deploy).toContain("Get-EPostSecret 'cf-deploy'");
    expect(deploy).not.toContain("'cf-read'");
    expect(deploy.indexOf("epost-dns-backup.ps1")).toBeLessThan(deploy.indexOf("wrangler deploy ("));
    expect(deploy).toContain("-StagingUrl");
    expect(deploy).toContain("-AllowDnsOverride");
    expect(deploy).not.toMatch(/delete|Remove-Item|dns_records.*-Method (Delete|Put|Patch)/i);
    expect(read("scripts/epost-dns-backup.ps1")).not.toMatch(/-Method (Post|Put|Patch|Delete)/i);
  });
});

describe("repository hygiene", () => {
  it("has CODEOWNERS for the protected paths", () => {
    const owners = read(".github/CODEOWNERS");
    for (const path of ["/AGENTS.md", "/scripts/", "/docs/", "/tests/protocol-guard.test.ts"]) expect(owners).toContain(path);
  });
  it("protects the Money Orders printing protocol and records the read-only reference rule", () => {
    const owners = read(".github/CODEOWNERS"), rules = read("AGENTS.md");
    for (const path of ["/src/mo/", "/src/mo-calibration.ts", "/docs/MONEY_ORDER_PARITY.json"]) expect(owners).toContain(path);
    expect(rules).toContain("Money Orders reference");
    expect(rules).toMatch(/read-only exception for the Money Order reference \(EPOST-005A-CLOSE\) is closed \(EPOST-006B\)/); // EPOST-006B: nothing reads the original project any more
    expect(rules).toMatch(/never state that Money Orders were physically printed/i);
    expect(rules).toMatch(/never bypass its Cloudflare Access login/);
  });
  it("ignores local credential state", () => {
    const ignore = read(".gitignore");
    for (const entry of [".env", ".dev.vars", ".auth/"]) expect(ignore).toContain(entry);
  });
});

describe("unified workspace protocols (EPOST-006A)", () => {
  it("records the permanent service order, the workspace and the summary-e-mail decision in AGENTS.md and rules.md", () => {
    const rules = read("AGENTS.md"), pointer = read("rules.md");
    for (const phrase of ["Labels, Money Orders, Tracking, Complaints", "Dashboard, Labels, Money Orders, Tracking, Complaints, Shipments, Payments, Settings", "Shipment summary e-mails OFF (permanent)", "owner-approved scope decision"]) expect(rules).toContain(phrase);
    expect(pointer).toContain("Labels, Money Orders, Tracking, Complaints");
    expect(pointer).toContain("summary e-mails are permanently off");
  });
  it("keeps the workspace guards owner-reviewed", () => {
    const owners = read(".github/CODEOWNERS");
    for (const path of ["/tests/workspace.test.ts", "/site/workspace.css", "/site/workspace.js"]) expect(owners).toContain(path);
  });
});

describe("project isolation and ownership protocols (EPOST-006B)", () => {
  it("records independence, the boundary documents and the pre-deployment ownership check in AGENTS.md and rules.md", () => {
    const rules = read("AGENTS.md"), pointer = read("rules.md");
    for (const phrase of ["ePost.pk is a completely independent project", "docs/PROJECT_ISOLATION.md", "scripts/epost-isolation-audit.ps1", "Administrators: only the owner's own addresses", "garden-shop-label-printer-staging.pages.dev", "No legacy runtime dependency"]) expect(rules).toContain(phrase);
    expect(pointer).toContain("docs/PROJECT_ISOLATION.md");
    expect(pointer).toContain("epost-isolation-audit.ps1");
    const doc = read("docs/PROJECT_ISOLATION.md");
    for (const phrase of ["dd397cd2f671b5ece7e36218146efc98", "emttspk/epost", "Administrator change procedure", "Staging and production never share a data store"]) expect(doc).toContain(phrase);
    expect(doc).not.toMatch(/@gmail\.com/i);
  });
  it("keeps the isolation guards owner-reviewed", () => {
    const owners = read(".github/CODEOWNERS");
    for (const path of ["/docs/PROJECT_ISOLATION.md", "/docs/PROJECT_ISOLATION.json", "/scripts/epost-isolation-audit.ps1", "/tests/isolation.test.ts", "/tests/isolation-network.mjs", "/tests/admin-transfer.mjs", "/tests/fixtures/mo-reference/", "/worker/api.ts"]) expect(owners).toContain(path);
  });
});

describe("single upload and shared batch protocols (EPOST-006C)", () => {
  it("records the one-upload, consent, draft and complaint rules", () => {
    const rules = read("AGENTS.md"), pointer = read("rules.md"), doc = read("docs/SHARED_BATCH_ARCHITECTURE.md");
    for (const phrase of ["customers import a file only on the dashboard", "only after the customer ticks the consent box", "importing or printing never creates a shipment", "One active complaint per dispatch", "Credentials never in an address"]) expect(rules).toContain(phrase);
    expect(pointer).toContain("docs/SHARED_BATCH_ARCHITECTURE.md");
    for (const phrase of ["consent: true", "never records a booking or dispatch", "append only, never reorder", "Administrators see counts only"]) expect(doc).toContain(phrase);
  });
  it("documents the schema exactly as it is in the code", async () => {
    const { BATCH_FIELDS } = await import("../site/batch-schema.js");
    expect(read("docs/SHARED_BATCH_ARCHITECTURE.md")).toContain(BATCH_FIELDS.join(", "));
  });
  it("keeps the new guards owner-reviewed", () => {
    const owners = read(".github/CODEOWNERS");
    for (const path of ["/docs/SHARED_BATCH_ARCHITECTURE.md", "/site/batch-schema.js", "/src/label-output.ts", "/worker/batches.ts", "/tests/shared-batch.test.ts", "/tests/workspace-parity.mjs"]) expect(owners).toContain(path);
  });
});

describe("payment reconciliation protocols (EPOST-007)", () => {
  it("records the COD limit per parcel, the append-only history and the conflict rule", () => {
    for (const file of ["AGENTS.md", "rules.md", "docs/PAYMENT_RECONCILIATION.md"]) { const text = read(file); for (const phrase of [/Rs\. 100,000/u, /each COD parcel/u, /append-only/iu, /conflicts/iu]) expect(text, file).toMatch(phrase); }
    expect(read("site/ship-core.js")).toContain("export const MAX_COD_AMOUNT = 100000;");
    for (const path of ["/tests/payments.test.ts", "/tests/payment-store.test.ts", "/tests/payments.mjs"]) expect(read(".github/CODEOWNERS")).toContain(path);
  });
});

describe("column mapping protocol (EPOST-007A)", () => {
  it("is recorded in AGENTS.md, rules.md and its protected specification", () => {
    for (const file of ["AGENTS.md", "rules.md", "docs/COLUMN_MAPPING.md"]) { const text = read(file); for (const phrase of [/confirm/iu, /phone or product/iu, /preselect|fill the screen/iu]) expect(text, file).toMatch(phrase); }
  });
  it("keeps the column screen to headers and approved names (EPOST-007B)", () => {
    for (const file of ["AGENTS.md", "rules.md", "docs/COLUMN_MAPPING.md"]) { const text = read(file); for (const phrase of [/EPOST-007B/u, /header/iu, /approved/iu]) expect(text, file).toMatch(phrase); }
  });
});
