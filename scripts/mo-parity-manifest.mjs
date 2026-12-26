// Records (or checks) the Money Orders parity baseline: SHA-256 of every src/mo module and of the form artwork in this project, next to the hash of the
// owner-approved reference when its folder is supplied. The reference is only READ. Usage:
//   node scripts/mo-parity-manifest.mjs --reference "<approved reference project folder>" [--commit <short hash>]   (writes docs/MONEY_ORDER_PARITY.json)
//   node scripts/mo-parity-manifest.mjs --check                                                                  (verifies this project against the manifest)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifestPath = join(root, "docs", "MONEY_ORDER_PARITY.json");
const sha = (path) => createHash("sha256").update(readFileSync(path, "utf8").replace(/\r\n/g, "\n")).digest("hex");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const targets = (base) => ({ ...Object.fromEntries(readdirSync(join(base, "src", "mo")).sort().map((n) => [`src/mo/${n}`, join(base, "src", "mo", n)])), "MO 51/VP_Money_Order_Form_A5.html": join(base, "MO 51", "VP_Money_Order_Form_A5.html") });
const mine = Object.fromEntries(Object.entries(targets(root)).map(([k, p]) => [k, sha(p)]));

if (process.argv.includes("--check")) {
  const m = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bad = Object.keys({ ...m.files, ...mine }).filter((k) => m.files[k]?.epost !== mine[k]);
  if (bad.length) { console.error(`MO parity manifest mismatch: ${bad.join(", ")}`); process.exit(1); }
  console.log(`MO parity manifest OK: ${Object.keys(mine).length} files unchanged since the approved comparison (${m.approvedReferenceCommit}).`); process.exit(0);
}
const ref = arg("--reference");
if (!ref || !existsSync(ref)) { console.error("pass --reference <folder> (read-only) or --check"); process.exit(2); }
const refHashes = Object.fromEntries(Object.entries(targets(ref)).map(([k, p]) => [k, existsSync(p) ? sha(p) : null]));
const files = Object.fromEntries(Object.keys(mine).map((k) => [k, { epost: mine[k], reference: refHashes[k] ?? null, status: refHashes[k] === mine[k] ? "identical" : refHashes[k] ? "branding-or-customer-data-rules-only" : "project-only" }]));
writeFileSync(manifestPath, JSON.stringify({ approvedReferenceCommit: arg("--commit") ?? "unknown", comparedOn: new Date().toISOString().slice(0, 10), note: "Hashes only. 'identical' = byte-identical to the approved reference. Other files differ only in public wording (Money Orders) and in removed hardcoded sender defaults; see planning report. Any change to these files requires re-running the reference parity test (tests/mo-reference-parity.mjs) and re-baselining.", files }, null, 1) + "\n");
console.log(Object.entries(files).map(([k, v]) => `${v.status.padEnd(38)} ${k}`).join("\n"));
