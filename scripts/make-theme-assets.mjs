// EPOST-THEME-002: airmail (navy and red) copies of the logo and the green icons. Originals are kept. Run: node scripts/make-theme-assets.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { chromeExecutable } from "../tests/lib/chrome.mjs";

const NAVY = [10, 40, 78], RED = [215, 38, 61];
const browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true }), page = await browser.newPage();
/** Repaints by hue, keeping each pixel's alpha and its lightness relative to white: green becomes navy, orange becomes red. */
const repaint = (file, type) => page.evaluate(async ({ data, type, NAVY, RED }) => {
  const img = new Image(); img.src = data; await img.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }), g = canvas.getContext("2d");
  g.drawImage(img, 0, 0);
  const pixels = g.getImageData(0, 0, img.width, img.height), p = pixels.data;
  for (let i = 0; i < p.length; i += 4) {
    const [r, green, b] = [p[i], p[i + 1], p[i + 2]];
    if (Math.max(r, green, b) - Math.min(r, green, b) < 18) continue; // white, grey and black stay
    const orange = r > green && green > b, [to, full] = orange ? [RED, r] : [NAVY, green];
    const white = Math.max(0, Math.min(1, (Math.min(r, green, b) - (orange ? 20 : 30)) / 220)); // anti-aliased edge towards white
    for (let c = 0; c < 3; c++) p[i + c] = Math.round(to[c] + (255 - to[c]) * (full > 0 ? white : 0));
  }
  g.putImageData(pixels, 0, 0);
  return canvas.toDataURL(type, 0.92).split(",")[1];
}, { data: `data:image/${file.endsWith(".webp") ? "webp" : "png"};base64,${readFileSync(file).toString("base64")}`, type, NAVY, RED });
const save = async (from, to) => writeFileSync(to, Buffer.from(await repaint(from, to.endsWith(".webp") ? "image/webp" : "image/png"), "base64"));
const brand = "public/assets/brand", icons = "public/assets/icons";
for (const name of ["epost-logo.png", "epost-logo-640.webp", "epost-logo-1086.webp"]) await save(join(brand, name), join(brand, name.replace("epost-logo", "epost-logo-navy")));
for (const name of readdirSync(icons).filter((n) => n.endsWith("-green.png"))) await save(join(icons, name), join(icons, name.replace("-green.png", "-navy.png")));
await browser.close();
