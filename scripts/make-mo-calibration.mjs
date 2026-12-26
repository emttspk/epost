// Writes the Money Orders calibration sheet PDF (plain-paper alignment check; no customer data). Usage: node scripts/make-mo-calibration.mjs <output.pdf>
import { build } from "esbuild";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const outFile = resolve(process.argv[2] ?? "epost-money-orders-calibration.pdf");
const dir = mkdtempSync(join(tmpdir(), "epost-mo-cal-"));
await build({ entryPoints: [join(root, "src", "mo-calibration.ts")], bundle: true, platform: "node", format: "esm", outfile: join(dir, "cal.mjs"), logLevel: "error", absWorkingDir: root });
const { buildMoCalibrationPdf } = await import(pathToFileURL(join(dir, "cal.mjs")).href);
writeFileSync(outFile, await buildMoCalibrationPdf());
console.log(`written ${outFile}`);
