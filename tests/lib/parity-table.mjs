// Prints a side-by-side Preview / Print / PDF text table for chosen slots from parity.json (diagnostics only).
import { readFileSync } from "node:fs";
const [file, preset, ...slots] = process.argv.slice(2);
const o = JSON.parse(readFileSync(file, "utf8")).presets[preset];
const ASC = 0.905, f = (t) => ({ text: t.text, l: t.left, r: t.right, b: t.top + ASC * t.fontPx * 25.4 / 96, pt: t.fontPx * 0.75 });
for (const slot of (slots.length ? slots : ["0"]).map(Number)) {
  console.log(`##### ${preset} slot ${slot}   (left/right/baseline mm, pt)`);
  const pv = o.preview[slot].texts.map(f), pr = (o.print[slot]?.texts ?? []).map(f), pd = o.pdf[slot].texts.map((t) => ({ text: t.str, l: t.x, r: t.x + t.width, b: t.base, pt: t.sizePt }));
  const fm = (x) => x ? `${x.l.toFixed(1)}/${x.r.toFixed(1)}/${x.b.toFixed(1)} ${x.pt.toFixed(1)}` : "-";
  console.log("text".padEnd(24), "PREVIEW".padEnd(26), "PRINT".padEnd(26), "PDF");
  const seen = new Set();
  for (const t of [...pv, ...pr, ...pd]) { if (seen.has(t.text)) continue; seen.add(t.text);
    console.log(JSON.stringify(t.text).slice(0, 23).padEnd(24), fm(pv.find((x) => x.text === t.text)).padEnd(26), fm(pr.find((x) => x.text === t.text)).padEnd(26), fm(pd.find((x) => x.text === t.text))); }
}
// shapes
if (process.env.SHAPES) {
  const sm = JSON.parse(readFileSync(file, "utf8")).summary[preset]?.shapeSamples ?? [];
  console.log("##### shapes (DOM box minus PDF outer extent, mm)");
  for (const r of sm) console.log(String(r.slot).padEnd(3), r.sel.padEnd(22), "iou", String(r.iou).padEnd(6), "dx0", String(r.dx0).padEnd(7), "dx1", String(r.dx1).padEnd(7), "dy0", String(r.dy0).padEnd(7), "dy1", r.dy1);
}
