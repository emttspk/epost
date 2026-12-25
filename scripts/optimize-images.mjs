// Builds responsive WebP images from the approved source PNGs in design/master (sources stay untouched).
import { mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const source = "design/master/ePost_Master_Design/assets";
const out = "public/assets";
mkdirSync(`${out}/hero`, { recursive: true });
mkdirSync(`${out}/brand`, { recursive: true });
async function resize(file, width, target, quality = 80) {
  const image = await loadImage(readFileSync(file));
  const height = Math.round((image.height * width) / image.width);
  const canvas = createCanvas(width, height);
  canvas.getContext("2d").drawImage(image, 0, 0, width, height);
  writeFileSync(target, canvas.toBuffer("image/webp", quality));
  console.log(target, `${Math.round(statSync(target).size / 1024)} KB`);
}
for (const width of [640, 960, 1536]) await resize(`${source}/hero/dispatch-workspace.png`, width, `${out}/hero/dispatch-workspace-${width}.webp`, 78);
// PNG fallback for very old browsers, kept small.
{ const image = await loadImage(readFileSync(`${source}/brand/epost-logo.png`)); const canvas = createCanvas(640, Math.round((image.height * 640) / image.width)); canvas.getContext("2d").drawImage(image, 0, 0, 640, canvas.height); writeFileSync(`${out}/brand/epost-logo.png`, canvas.toBuffer("image/png")); }
await resize(`${source}/brand/epost-logo.png`, 640, `${out}/brand/epost-logo-640.webp`, 90);
await resize("design/master/ePost_Master_Design/assets/brand/epost-logo.png", 1086, `${out}/brand/epost-logo-1086.webp`, 90);
