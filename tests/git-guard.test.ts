import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { evaluatePush } from "../scripts/git-guard.mjs";

const ROOT = resolve(__dirname, "..");
const URL_OK = "https://github.com/emttspk/epost.git";
const sha = (c: string) => c.repeat(40);
const base = (over: Record<string, unknown> = {}) => ({
  remoteName: "origin", configuredUrl: URL_OK, pushUrl: URL_OK, currentBranch: "codex/epost-006",
  updates: [{ localRef: "refs/heads/codex/epost-006", localSha: sha("a"), remoteRef: "refs/heads/codex/epost-006", remoteSha: sha("0") }],
  isAncestor: () => true, ...over,
});

describe("push guard evaluator (pure)", () => {
  it("allows a new or fast-forward feature-branch push to emttspk/epost", () => {
    expect(evaluatePush(base()).ok).toBe(true);
    expect(evaluatePush(base({ updates: [{ localRef: "x", localSha: sha("b"), remoteRef: "refs/heads/codex/epost-006", remoteSha: sha("a") }] })).ok).toBe(true);
  });
  it("blocks the other remote, other repositories and wrong remote names", () => {
    expect(evaluatePush(base({ remoteName: "backup" })).ok).toBe(false);
    expect(evaluatePush(base({ configuredUrl: "https://github.com/someone/else.git" })).ok).toBe(false);
    expect(evaluatePush(base({ pushUrl: "https://github.com/someone/else.git" })).ok).toBe(false);
    expect(evaluatePush(base({ configuredUrl: "" })).ok).toBe(false);
  });
  it("blocks pushing to main, pushing while main is checked out, deletion and force pushes", () => {
    expect(evaluatePush(base({ updates: [{ localRef: "x", localSha: sha("a"), remoteRef: "refs/heads/main", remoteSha: sha("b") }] })).ok).toBe(false);
    expect(evaluatePush(base({ currentBranch: "main" })).ok).toBe(false);
    expect(evaluatePush(base({ updates: [{ localRef: "(delete)", localSha: sha("0"), remoteRef: "refs/heads/codex/x", remoteSha: sha("a") }] })).ok).toBe(false);
    expect(evaluatePush(base({ updates: [{ localRef: "x", localSha: sha("a"), remoteRef: "refs/heads/codex/x", remoteSha: sha("b") }], isAncestor: () => false })).ok).toBe(false);
  });
  it("fails closed when facts are missing or the ancestry check throws", () => {
    expect(evaluatePush(undefined).ok).toBe(false);
    expect(evaluatePush(base({ updates: [] })).ok).toBe(false);
    expect(evaluatePush(base({ updates: [{ localRef: "x", localSha: sha("a"), remoteRef: "refs/heads/codex/x", remoteSha: sha("b") }], isAncestor: () => { throw new Error("boom"); } })).ok).toBe(false);
  });
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "epost-guard-"));
  const bare = join(dir, "remote.git"), work = join(dir, "work");
  mkdirSync(bare); mkdirSync(work);
  git(bare, "init", "--bare", "-q");
  git(work, "init", "-q", "-b", "main");
  git(work, "config", "user.email", "t@example.invalid"); git(work, "config", "user.name", "t"); git(work, "config", "commit.gpgsign", "false");
  git(work, "remote", "add", "origin", URL_OK);
  git(work, "config", `url.${bare.replace(/\\/gu, "/")}.insteadOf`, URL_OK); // real push goes to the local bare repo, configured URL stays emttspk/epost
  git(work, "config", "core.hooksPath", join(ROOT, ".githooks").replace(/\\/gu, "/"));
  writeFileSync(join(work, "a.txt"), "1"); git(work, "add", "."); git(work, "commit", "-qm", "one");
  return { dir, bare, work };
}
const run = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" });

describe("pre-push hook (real git, local bare remote)", () => {
  it("blocks pushes from main and pushes to main, allows a feature branch, blocks force", () => {
    const f = fixture();
    try {
      expect(run(f.work, "push", "origin", "main").status).not.toBe(0); // main checked out + target main
      expect(git(f.bare, "branch", "--list").trim()).toBe("");
      git(f.work, "checkout", "-q", "-b", "codex/test");
      expect(run(f.work, "push", "origin", "HEAD:refs/heads/main").status).not.toBe(0);
      expect(run(f.work, "push", "origin", "codex/test").status).toBe(0);
      expect(git(f.bare, "branch", "--list")).toContain("codex/test");
      writeFileSync(join(f.work, "a.txt"), "2"); git(f.work, "commit", "-qam", "two"); expect(run(f.work, "push", "origin", "codex/test").status).toBe(0);
      git(f.work, "reset", "-q", "--hard", "HEAD~1"); writeFileSync(join(f.work, "b.txt"), "x"); git(f.work, "add", "."); git(f.work, "commit", "-qm", "diverge");
      expect(run(f.work, "push", "--force", "origin", "codex/test").status).not.toBe(0);
      expect(run(f.work, "push", "origin", ":codex/test").status).not.toBe(0);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  }, 60_000);
  it("blocks the push when the guard script is missing or node is unavailable (fail closed)", () => {
    const f = fixture();
    try {
      const hooks = join(f.dir, "hooks"); mkdirSync(hooks);
      writeFileSync(join(hooks, "pre-push"), readFileSync(join(ROOT, ".githooks", "pre-push"), "utf8"));
      git(f.work, "config", "core.hooksPath", hooks.replace(/\\/gu, "/"));
      git(f.work, "checkout", "-q", "-b", "codex/test");
      const r = run(f.work, "push", "origin", "codex/test");
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/guard script missing|blocked/u);
      expect(git(f.bare, "branch", "--list").trim()).toBe("");
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  }, 60_000);
});

describe("guarded scripts cannot continue after a failure", () => {
  const ps = process.platform === "win32";
  it.skipIf(!ps)("epost-push.ps1 pushes nothing when preflight fails, and pushes when it passes", () => {
    const f = fixture();
    try {
      git(f.work, "checkout", "-q", "-b", "codex/test");
      const fail = join(f.dir, "fail.ps1"), pass = join(f.dir, "pass.ps1");
      writeFileSync(fail, "param([switch]$ForPush)\nWrite-Host 'EPOST PREFLIGHT: FAIL'\nexit 1\n");
      writeFileSync(pass, "param([switch]$ForPush)\nWrite-Host 'EPOST PREFLIGHT: PASS'\nexit 0\n");
      const script = join(ROOT, "scripts", "epost-push.ps1");
      const bad = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-PreflightScript", fail], { cwd: f.work, encoding: "utf8" });
      expect(bad.status).not.toBe(0);
      expect(git(f.bare, "branch", "--list").trim()).toBe("");
      const good = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-PreflightScript", pass], { cwd: f.work, encoding: "utf8" });
      expect(good.status).toBe(0);
      expect(git(f.bare, "branch", "--list")).toContain("codex/test");
      git(f.work, "checkout", "-q", "main");
      const onMain = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-PreflightScript", pass], { cwd: f.work, encoding: "utf8" });
      expect(onMain.status).not.toBe(0);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  }, 120_000);
  it("the combined preflight exits 1 on FAIL and the setup script enables the tracked hook", () => {
    const pre = readFileSync(join(ROOT, "scripts", "epost-preflight.ps1"), "utf8");
    expect(pre).toMatch(/Write-Host 'EPOST PREFLIGHT: FAIL'\s*\r?\nexit 1/u);
    expect(readFileSync(join(ROOT, "scripts", "epost-git-setup.ps1"), "utf8")).toContain("core.hooksPath .githooks");
    expect(existsSync(join(ROOT, ".githooks", "pre-push"))).toBe(true);
    const push = readFileSync(join(ROOT, "scripts", "epost-push.ps1"), "utf8");
    expect(push.indexOf("$LASTEXITCODE -ne 0")).toBeLessThan(push.indexOf("git push"));
  });
});
