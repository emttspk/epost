// EPOST-006B permanent project isolation. ePost.pk shares no infrastructure, credentials, data stores or runtime dependency with any
// other project. These checks fail if a resource identifier drifts, a deployment path loses its guard, a legacy endpoint or name
// reaches runtime code, or a real administrator address is committed. Do not weaken them to make a change pass: ask the owner.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HTML } from "../scripts/build-pages.mjs";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const walk = (dir: string): string[] => !existsSync(join(root, dir)) ? [] : readdirSync(join(root, dir)).flatMap((name) => {
  const relative = `${dir}/${name}`;
  return statSync(join(root, relative)).isDirectory() ? walk(relative) : [relative];
});
const manifest = JSON.parse(read("docs/PROJECT_ISOLATION.json"));
const wrangler = JSON.parse(read("wrangler.jsonc").replace(/^\s*\/\/.*$/gm, ""));
const sections = { "epost-staging": wrangler, epost: wrangler.env.production } as Record<string, any>;
const TEXT = /\.(ts|js|mjs|cjs|json|jsonc|html|css|md|ps1|psm1|txt|svg|toml|yml|yaml)$|(^|\/)(_headers|CODEOWNERS|pre-push)$/;
const tracked = (): string[] => {
  const r = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : [];
};

describe("dedicated resource identifiers", () => {
  it("the manifest, the access module and wrangler.jsonc name the same ePost account and repository", () => {
    const common = read("scripts/lib/EPost.Common.psm1");
    expect(manifest.cloudflare_account_id).toBe("dd397cd2f671b5ece7e36218146efc98");
    expect(common).toContain(`CfAccountId   = '${manifest.cloudflare_account_id}'`);
    expect(common).toContain(`GitHubRepo    = '${manifest.github_repository}'`);
    expect(common).toContain(`CfZone        = '${manifest.zone}'`);
    const ids = [...read("wrangler.jsonc").matchAll(/"account_id"\s*:\s*"([^"]*)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(2);
    expect(new Set(ids)).toEqual(new Set([manifest.cloudflare_account_id]));
  });
  it("Worker names, KV namespaces, Durable Objects and custom domains match the manifest", () => {
    expect(Object.keys(sections).sort()).toEqual([...manifest.workers].sort());
    for (const [worker, cfg] of Object.entries(sections)) {
      expect(cfg.name).toBe(worker);
      expect(cfg.account_id).toBe(manifest.cloudflare_account_id);
      expect(cfg.kv_namespaces).toEqual([{ binding: "EPOST_FORMS", id: manifest.kv[worker] }]);
      expect(cfg.durable_objects.bindings.map((b: { class_name: string }) => b.class_name).sort()).toEqual(manifest.durable_object_classes);
      for (const route of cfg.routes) expect(manifest.custom_domains[route.pattern], route.pattern).toBe(worker);
      expect(cfg.workers_dev).toBe(false);
    }
    expect(Object.keys(manifest.custom_domains).length).toBe(wrangler.routes.length + wrangler.env.production.routes.length);
  });
  it("declares no unapproved bindings or scheduled triggers (no D1, R2, queues, service bindings, cron)", () => {
    for (const cfg of Object.values(sections)) for (const key of ["d1_databases", "r2_buckets", "queues", "services", "triggers", "hyperdrive", "analytics_engine_datasets", "dispatch_namespaces", "mtls_certificates", "vectorize", "ai"]) expect(cfg[key], key).toBeUndefined();
  });
  it("the read-only isolation audit checks every resource class against this manifest", () => {
    const audit = read("scripts/epost-isolation-audit.ps1");
    expect(audit).toContain("docs\\PROJECT_ISOLATION.json");
    for (const path of ["/workers/scripts", "/storage/kv/namespaces", "/durable_objects/namespaces", "/d1/database", "/r2/buckets", "/queues", "/pages/projects", "/workers/domains", "/dns_records", "/secrets", "/schedules", "/accounts"]) expect(audit, path).toContain(path);
    expect(audit).not.toMatch(/Invoke-RestMethod[^\n]*-Method\s+(Post|Put|Patch|Delete)/i); // read-only
    expect(audit).not.toMatch(/Write-Host[^\n]*\$token/);
  });
});

describe("production and staging data isolation", () => {
  it("staging and production use different KV namespaces and their own Durable Object namespaces", () => {
    expect(manifest.kv.epost).not.toBe(manifest.kv["epost-staging"]);
    expect(wrangler.kv_namespaces[0].id).not.toBe(wrangler.env.production.kv_namespaces[0].id);
    // Durable Object namespaces are created per Worker script (epost_Account vs epost-staging_Account): distinct names guarantee distinct stores.
    expect(wrangler.name).not.toBe(wrangler.env.production.name);
    expect(wrangler.vars.PUBLIC_ORIGIN).toBe("https://staging.epost.pk");
    expect(wrangler.env.production.vars.PUBLIC_ORIGIN).toBe("https://epost.pk");
  });
  it("staging stays private behind its own key", () => {
    expect(read("worker/index.ts")).toMatch(/env\.STAGING_KEY/);
    expect(manifest.secret_names).toContain("STAGING_KEY");
  });
});

describe("fail-closed deployment guards", () => {
  const deployers = walk("scripts").filter((f) => f.endsWith(".ps1") && /wrangler(\.js)?'?\)?\s+@?arguments|\bdeploy\b --env|secret', \$\(|\bwrangler\.js'\) @arguments/.test(read(f)));
  it("finds every script that can change Cloudflare", () => {
    expect(deployers.sort()).toEqual(expect.arrayContaining(["scripts/epost-deploy.ps1", "scripts/epost-staging-e2e.ps1", "scripts/epost-email-e2e.ps1", "scripts/epost-worker-secret.ps1"]));
  });
  it.each(["scripts/epost-deploy.ps1", "scripts/epost-staging-e2e.ps1", "scripts/epost-email-e2e.ps1", "scripts/epost-worker-secret.ps1", "scripts/epost-resend-setup.ps1"])("%s runs the preflight and stops on failure before any change", (file) => {
    const s = read(file);
    const pre = s.indexOf("epost-cloudflare-preflight.ps1");
    expect(pre, "preflight call").toBeGreaterThan(-1);
    expect(s.slice(pre, pre + 400)).toMatch(/if \(\$LASTEXITCODE -ne 0\) \{[^}]*(exit 1|Fail )/);
    for (const change of [/node \$wrangler deploy/, /wrangler\.js'\) @arguments/, /Invoke-RestMethod[^\n]*-Method (Post|Put|Patch|Delete)/i]) {
      const at = s.search(change);
      if (at > -1) expect(at, `${change} after the preflight`).toBeGreaterThan(pre);
    }
  });
  it("answers an unexpected failure with a clear message and shows the technical reason on private staging only", () => {
    const s = read("worker/index.ts");
    expect(s).toMatch(/try \{ return await handleApi\(/);
    expect(s).toMatch(/\(env\.STAGING_KEY \? \{ detail: String\(error\)/);
    expect(s).not.toMatch(/console\./);
  });
  it("never lets a staging run use up the daily row-write limit that production needs", () => {
    const s = read("scripts/epost-staging-e2e.ps1"), check = s.indexOf("$written = Get-EPostRowsWrittenToday");
    expect(check).toBeGreaterThan(-1);
    expect(s.slice(check, check + 400)).toMatch(/if \(\$written -lt 0 -or \$written -gt 50000\) \{[^}]*exit 1/);
    expect(s.search(/node \$wrangler deploy/)).toBeGreaterThan(check);
    expect(read("tests/tracking-api.mjs")).toContain("const VOLUME = REMOTE ? 500 : 4000;");
  });
  it.each(["scripts/epost-deploy.ps1", "scripts/epost-staging-e2e.ps1", "scripts/epost-email-e2e.ps1"])("%s runs the live isolation audit with both credentials before deploying", (file) => {
    const s = read(file);
    const audit = s.indexOf("epost-isolation-audit.ps1");
    expect(audit).toBeGreaterThan(-1);
    expect(s).toMatch(/foreach \(\$purpose in 'read', 'deploy'\)/);
    expect(s.slice(audit, audit + 300)).toMatch(/if \(\$LASTEXITCODE -ne 0\)[^\n]*(exit 1|Fail )/);
    expect(s.search(/node \$wrangler deploy/)).toBeGreaterThan(audit);
  });
  it("the preflight checks every account_id, the manifest IDs and stops before reading a credential when a local check fails", () => {
    const s = read("scripts/epost-cloudflare-preflight.ps1");
    expect(s).toContain("$accountIds.Count -ge 2");
    expect(s).toContain("PROJECT_ISOLATION.json");
    expect(s).toContain("KV namespaces match the manifest; staging and production data stores differ");
    expect(s.indexOf("Fail fast")).toBeLessThan(s.indexOf("Get-EPostSecret $name"));
  });
  it("the Wrangler wrapper stays read-only", () => {
    const s = read("scripts/epost-wrangler.ps1");
    expect(s).toContain("$readOnly");
    expect(s).not.toMatch(/'deploy'|'secret put'|'delete'/);
  });
});

// Runs the real preflight on a copy whose wrangler.jsonc points production at a DIFFERENT account. It must fail on the local check,
// before any credential is read or any network request is made. Windows only (the access scripts are Windows PowerShell).
describe.runIf(process.platform === "win32")("wrong-account deployment rejection (real preflight, offline)", () => {
  const work = join(root, "..", "epost-app-test-workspace", "tmp", "isolation-preflight");
  const stage = (mutate: (cfg: string) => string, name: string) => {
    const dir = join(work, name);
    rmSync(dir, { recursive: true, force: true }); mkdirSync(join(dir, "docs"), { recursive: true }); mkdirSync(join(dir, "node_modules", "wrangler"), { recursive: true });
    cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
    cpSync(join(root, "docs", "PROJECT_ISOLATION.json"), join(dir, "docs", "PROJECT_ISOLATION.json"));
    cpSync(join(root, "package.json"), join(dir, "package.json"));
    cpSync(join(root, "node_modules", "wrangler", "package.json"), join(dir, "node_modules", "wrangler", "package.json"));
    writeFileSync(join(dir, "wrangler.jsonc"), mutate(read("wrangler.jsonc")));
    return dir;
  };
  const run = (dir: string) => {
    const env = { ...process.env };
    for (const k of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_KEY", "CF_API_TOKEN"]) delete env[k];
    const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "scripts", "epost-cloudflare-preflight.ps1"), "-Environment", "production", "-Purpose", "deploy"], { encoding: "utf8", env, timeout: 60000 });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const OTHER = "0123456789abcdef0123456789abcdef";
  it("rejects a production section that targets another Cloudflare account", () => {
    const dir = stage((c) => { const i = c.indexOf('"production"'); return c.slice(0, i) + c.slice(i).replace(manifest.cloudflare_account_id, OTHER); }, "wrong-account");
    const { code, out } = run(dir);
    expect(code).toBe(1);
    expect(out).toContain("[FAIL] wrangler.jsonc account ID");
    expect(out).toContain("CLOUDFLARE PREFLIGHT: FAIL");
    expect(out).not.toContain("credential available"); // stopped before reading any credential or calling the API
  }, 90000);
  it("rejects production pointed at the staging data store", () => {
    const dir = stage((c) => c.replace(manifest.kv.epost, manifest.kv["epost-staging"]), "shared-kv");
    const { code, out } = run(dir);
    expect(code).toBe(1);
    expect(out).toContain("[FAIL] KV namespaces match the manifest");
  }, 90000);
  it("rejects an unapproved binding added to the configuration", () => {
    const dir = stage((c) => c.replace('"durable_objects": {', '"d1_databases": [{ "binding": "DB", "database_id": "x" }], "durable_objects": {'), "extra-binding");
    const { code, out } = run(dir);
    expect(code).toBe(1);
    expect(out).toContain("[FAIL] no unapproved bindings or triggers in wrangler.jsonc");
  }, 90000);
  it("control: the unmodified configuration passes every local configuration check (only the copy's location differs)", () => {
    const dir = stage((c) => c, "control");
    const { code, out } = run(dir);
    expect(code).toBe(1); // the copy is outside D:\ePost\epost-app, so the workspace check fails closed
    expect(out).toContain("[FAIL] workspace");
    for (const check of ["wrangler.jsonc account ID", "isolation manifest present", "Worker names match the manifest", "KV namespaces match the manifest", "no unapproved bindings"]) expect(out, check).toContain(`[PASS] ${check}`);
  }, 90000);
});

describe("removed administrator access", () => {
  // SHA-256 of administrator addresses that must never be committed: the previous administrator (removed in EPOST-006B) and the owner's
  // personal address (kept only in the ADMIN_EMAILS Worker secret and D:\ePost\PRIVATE_IDENTITY.md). Hashes, so this file names neither.
  const FORBIDDEN = new Set(["2eea6de5728ccc4d78857068d1b014a0025f48bf9296a41834688606d7e82305", "3046213078ebc67115e8dca1ba00105cf977381248ed848eb678378db6cd26ce"]);
  // Looks only around each "@" (large embedded images make a whole-file address regex very slow).
  const addresses = (text: string) => {
    const found: string[] = [];
    for (let at = text.indexOf("@"); at > -1; at = text.indexOf("@", at + 1)) {
      const user = /[A-Za-z0-9._%+-]+$/.exec(text.slice(Math.max(0, at - 64), at))?.[0], host = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/.exec(text.slice(at + 1, at + 129))?.[0];
      if (user && host) found.push(`${user}@${host}`.toLowerCase());
    }
    return found;
  };
  it("the address scan finds an address inside surrounding text", () => {
    expect(addresses("x,<Some.One@Example.com>; y a@b.example.org.")).toEqual(["some.one@example.com", "a@b.example.org"]);
  });
  it("no real administrator address appears in any tracked file", () => {
    expect(tracked().length).toBeGreaterThan(100); // the scan really has files to look at
    const hits: string[] = [];
    for (const file of tracked().filter((f) => TEXT.test(f) && !f.startsWith("licenses/"))) {
      for (const address of addresses(read(file))) if (FORBIDDEN.has(createHash("sha256").update(address).digest("hex"))) hits.push(file);
    }
    expect(hits).toEqual([]);
  });
  it("administrator rights come only from the ADMIN_EMAILS secret plus a confirmed account", () => {
    const api = read("worker/api.ts");
    // EPOST-006D: listed in the secret AND confirmed AND, once the owner (first address) has proven access, only the owner.
    expect(api).toMatch(/const listedAdmins = \(env: ApiEnv\) => \(env\.ADMIN_EMAILS \?\? ""\)/);
    expect(api).toMatch(/return user\.verified && listed\.includes\(email\) && \(await directory\(env\)\.activeAdmins\(listed\)\)\.includes\(email\) \? "admin" : "customer";/);
    expect(api.match(/"admin" : "customer"/gu)).toHaveLength(1);
    for (const file of walk("worker")) expect(read(file), file).not.toMatch(/@(gmail|yahoo|hotmail|outlook)\.com/i);
    expect(read("wrangler.jsonc")).not.toMatch(/ADMIN_EMAILS/);
  });
  it("the transfer procedure is covered by a stateful test (old -> both -> new owner only)", () => {
    const t = read("tests/admin-transfer.mjs");
    for (const id of ["T03", "T05", "T06", "T08", "T09"]) expect(t).toContain(id);
    expect(t).toContain("keep");
  });
});

describe("credentials never reach the address bar", () => {
  const forms = Object.entries(HTML as Record<string, string>).flatMap(([path, html]) => [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/gu)].map((m) => ({ path, form: m[0] })));
  it("every form is method=post, so a submit before the script loads cannot put its fields into the URL", () => {
    expect(forms.length).toBeGreaterThan(12);
    for (const { path, form } of forms) expect(form.slice(0, form.indexOf(">")), path).toMatch(/method="post"/);
  });
  it("forms holding a password or token are served with a disabled button that only their script enables", () => {
    const secret = forms.filter(({ form }) => /type="password"|name="token"/.test(form));
    expect(new Set(secret.map(({ path }) => path))).toEqual(new Set(["/login/", "/register/", "/reset/", "/workspace/settings/"]));
    // The confirmation page holds no token in any form: its script sends the token once. Its resend form is also served disabled.
    const verify = forms.filter(({ path }) => path === "/verify/"); expect(verify).toHaveLength(1); expect(verify[0].form).toMatch(/type="submit" disabled/); expect(verify[0].form).not.toMatch(/token/i);
    for (const { path, form } of secret) expect(form, path).toMatch(/type="submit" disabled/);
  });
});

describe("cross-project dependency detection", () => {
  const runtime = [...walk("src"), ...walk("worker"), ...walk("site"), ...walk("public"), "scripts/build-pages.mjs", "index.html", "vite.config.ts", "package.json"].filter((f) => TEXT.test(f));
  const names = new RegExp(manifest.forbidden_project_names.map((n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s-]?")).join("|"), "i");
  it("runtime code names no other project", () => {
    for (const file of runtime) expect(read(file), file).not.toMatch(names);
  });
  it("runtime code contacts only approved hosts (no legacy endpoint, no pages.dev / workers.dev)", () => {
    const allowed = new Set([...manifest.allowed_runtime_hosts, "www.w3.org"]);
    for (const file of runtime) {
      const text = read(file);
      for (const host of manifest.forbidden_hosts) expect(text, `${file} → ${host}`).not.toContain(host);
      for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) expect(allowed.has(m[1].toLowerCase()), `${file} → ${m[1]}`).toBe(true);
    }
  });
  it("the Money Orders form template's font link is inert: the renderer parses it without loading it and its pages forbid remote requests", () => {
    const template = read("MO 51/VP_Money_Order_Form_A5.html");
    const hosts = new Set([...template.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]));
    expect([...hosts].sort()).toEqual(["fonts.googleapis.com", "fonts.gstatic.com"]);
    const renderer = read("src/mo/renderer.ts");
    expect(renderer).toContain('new DOMParser().parseFromString(sourceHtml, "text/html")');
    expect(renderer).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; font-src 'self' data:"`);
    expect(read("public/_headers")).toMatch(/connect-src 'self'/);
    expect(read("public/_headers")).toMatch(/font-src 'self'(;|\s)/);
  });
  it("the built site (if present) contains no legacy endpoint or project name", () => {
    for (const file of walk("dist").filter((f) => /\.(html|js|css)$/.test(f))) {
      const text = read(file);
      for (const host of manifest.forbidden_hosts.filter((h: string) => h !== "workers.dev")) expect(text, file).not.toContain(host);
      expect(text, file).not.toMatch(/Garden ?Shop|Free ?Seeds|SeedExpress|gisupp/i);
    }
  });
  it("every npm package resolves from the public registry (no git, file or legacy-project sources)", () => {
    const lock = JSON.parse(read("package-lock.json"));
    for (const [path, pkg] of Object.entries<any>(lock.packages)) if (path && pkg.resolved) expect(pkg.resolved, path).toMatch(/^https:\/\/registry\.npmjs\.org\//);
    const pj = JSON.parse(read("package.json"));
    for (const v of Object.values<string>({ ...pj.dependencies, ...pj.devDependencies })) expect(v).toMatch(/^[\^~]?\d/);
  });
  it("tests and tools never read the original project: Money Order parity uses fixtures stored in this repository", () => {
    const parity = read("tests/mo-reference-parity.mjs");
    expect(parity).not.toMatch(/MO_REFERENCE_DIST|createServer/);
    expect(parity).toContain('join(project, "tests", "fixtures", "mo-reference")');
    for (const f of ["full-layout", "with-cnic"]) expect(existsSync(join(root, "tests", "fixtures", "mo-reference", `${f}.pdf`)), f).toBe(true);
    expect(read(".gitignore")).toContain("!tests/fixtures/mo-reference/*.pdf"); // the fixtures must be committed, not just present locally
    for (const file of [...walk("tests"), ...walk("scripts")].filter((f) => /\.(ts|mjs|js|ps1)$/.test(f) && !/(isolation|protocol-guard)\.test\.ts$/.test(f))) {
      expect(read(file), file).not.toMatch(/D:\\\\free seeds|D:\/free seeds|Garden-Shop-Label-Printer-Workspace|garden-shop-label-printer-staging/i);
    }
  });
  it("no CI pipeline or workflow holds deployment credentials", () => {
    expect(walk(".github").filter((f) => /workflows\//.test(f))).toEqual([]);
  });
});
