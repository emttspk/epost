// Usage: node tests/lib/uniformity-table.mjs <parity.json> <A4|CUSTOM> [preview|print|pdf]
import { readFileSync } from "node:fs";
const [file, id, kind = "pdf"] = process.argv.slice(2);
const d = JSON.parse(readFileSync(file, "utf8")).uniformity[id];
console.log(`${id} ${kind}: per-slot content margins in mm relative to each label's own origin (L / R / T / B), content W x H`);
for (const m of d.margins[kind]) if (m) console.log(String(m.slot + 1).padStart(2), [m.left, m.right, m.top, m.bottom].map((v) => v.toFixed(2).padStart(6)).join(" "), "  ", m.contentW.toFixed(2), "x", m.contentH.toFixed(2));
console.log("worst deviation vs slot 1:", JSON.stringify(d.worst));
