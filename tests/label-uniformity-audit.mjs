// LP-088 permanent gate: every label of a sheet must be internally identical (same block positions, sizes, fonts and padding relative to its OWN
// origin) in Preview, Image Print and PDF, for A4 and CUSTOM, on RGL / VPL / long-address synthetic batches. Fails closed on any deviation.
// Usage: node tests/label-uniformity-audit.mjs   (LP_UNIFORMITY_DATASETS=uniform-rgl,uniform-vpl,uniform-long to narrow)
import "./lib/workspace.mjs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const datasets = (process.env.LP_UNIFORMITY_DATASETS ?? "uniform-rgl,uniform-vpl,uniform-long").split(",");
let failed = 0;
for (const dataset of datasets) {
  const run = spawnSync(process.execPath, [join(here, "label-parity-audit.mjs")], { stdio: "inherit", env: { ...process.env, LP_PARITY_DATASET: dataset } });
  console.log(JSON.stringify({ labelUniformity: dataset, exitCode: run.status }));
  if (run.status !== 0) failed += 1;
}
if (failed) { console.error(`LABEL_UNIFORMITY_FAILED ${failed}/${datasets.length}`); process.exit(1); }
console.log(JSON.stringify({ labelUniformity: "PASS", datasets }));
