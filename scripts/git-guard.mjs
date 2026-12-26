// Fail-closed push guard for emttspk/epost. Used by .githooks/pre-push (every `git push`) and scripts/epost-push.ps1.
// evaluatePush() is pure so it can be unit-tested; the CLI part only gathers facts from git and exits 1 on ANY problem or error.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const ALLOWED_REMOTE = /^https:\/\/github\.com\/emttspk\/epost(\.git)?$/u;
const ZERO = /^0+$/u;
const PROTECTED = ["refs/heads/main", "refs/heads/master"];

/**
 * @param {{ remoteName: string, configuredUrl: string, pushUrl: string, currentBranch: string,
 *   updates: { localRef: string, localSha: string, remoteRef: string, remoteSha: string }[],
 *   isAncestor: (older: string, newer: string) => boolean }} facts
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function evaluatePush(facts) {
  const problems = [];
  if (!facts || typeof facts !== "object") return { ok: false, problems: ["no push facts available (fail closed)"] };
  if (facts.remoteName !== "origin") problems.push(`remote "${facts.remoteName}" is not origin`);
  if (!ALLOWED_REMOTE.test(String(facts.configuredUrl ?? ""))) problems.push("origin is not https://github.com/emttspk/epost");
  const push = String(facts.pushUrl ?? "");
  if (/github\.com/iu.test(push) && !ALLOWED_REMOTE.test(push)) problems.push("push URL is a different GitHub repository");
  if (PROTECTED.includes(`refs/heads/${facts.currentBranch}`)) problems.push("a protected branch (main) is checked out: push only from a feature branch and release through a pull request");
  if (!Array.isArray(facts.updates) || facts.updates.length === 0) problems.push("nothing to push or push list unreadable (fail closed)");
  for (const u of facts.updates ?? []) {
    if (PROTECTED.includes(u.remoteRef)) problems.push(`direct push to ${u.remoteRef} is blocked: open a pull request`);
    if (ZERO.test(u.localSha)) problems.push(`deleting ${u.remoteRef} is blocked`);
    else if (!ZERO.test(u.remoteSha)) {
      let ff = false;
      try { ff = facts.isAncestor(u.remoteSha, u.localSha) === true; } catch { ff = false; }
      if (!ff) problems.push(`non-fast-forward update of ${u.remoteRef} (force push or unknown remote history) is blocked`);
    }
  }
  return { ok: problems.length === 0, problems };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

function gather(remoteName, pushUrl, stdinText) {
  const updates = stdinText.split(/\r?\n/u).filter(Boolean).map((line) => { const [localRef, localSha, remoteRef, remoteSha] = line.split(" "); return { localRef, localSha, remoteRef, remoteSha }; });
  let configuredUrl = "";
  try { configuredUrl = git("config", "--get", `remote.${remoteName}.url`); } catch { /* stays empty -> problem */ }
  let currentBranch = "";
  try { currentBranch = git("symbolic-ref", "--short", "-q", "HEAD"); } catch { currentBranch = ""; }
  const isAncestor = (older, newer) => { try { execFileSync("git", ["merge-base", "--is-ancestor", older, newer], { stdio: "ignore" }); return true; } catch { return false; } };
  return { remoteName, configuredUrl, pushUrl, currentBranch, updates, isAncestor };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase()) {
  try {
    const [, , remoteName = "", pushUrl = ""] = process.argv;
    const stdin = await new Promise((resolve) => { let data = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (c) => (data += c)); process.stdin.on("end", () => resolve(data)); process.stdin.on("error", () => resolve("")); });
    const result = evaluatePush(gather(remoteName, pushUrl, stdin));
    if (!result.ok) { console.error("[git-guard] PUSH BLOCKED:\n - " + result.problems.join("\n - ")); process.exit(1); }
    console.error("[git-guard] push allowed.");
  } catch (error) { console.error("[git-guard] guard failed, push blocked (fail closed):", error?.message ?? error); process.exit(1); }
}
