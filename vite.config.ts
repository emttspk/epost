import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// Multi-page build: public information pages at the site root, the unified customer workspace under /workspace/ (EPOST-006A).
// app/index.html (the print-engine regression harness) is deliberately NOT an input: it exists only for `vite dev`, never in a deployed site.
const workspace = ["workspace", ...["labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings", "plan"].map((m) => `workspace/${m}`)];
const pages = ["index", "404", ...["tracking", "complaints", "labels", "money-orders", "early-access", "login", "register", "forgot", "reset", "verify", "admin", "help", "privacy", "terms", "plans", ...workspace].map((name) => `${name}/index`)];

// Official Money Order artwork is never committed to this public repository. Owner decision 2027-01-01: builds on the owner's machine include it, read
// from outside the repository; a machine without it builds the values-only app, and EPOST_MO_ARTWORK=exclude does so on purpose.
// The PDF pages come from scripts/render-mo-artwork.mjs.
function moArtwork(): Plugin {
  // A build never puts the artwork into a script: it is one file under /workspace/, which the Worker gives to signed-in customers only
  // (EPOST-MO-005). The development server keeps it inline.
  let build = false;
  const id = "virtual:mo-artwork", files = { vp: "VP Money Order Form A5 Final.html", cod: "COD Money Order Form UMO-1a.html", mob: "Money Order Form M.O.B.html" };
  return { name: "epost-mo-artwork", configResolved(config) { build = config.command === "build"; }, resolveId: (source) => (source === id ? `\0${id}` : undefined), load(source) {
    if (source !== `\0${id}`) return undefined;
    const dir = resolve(process.env.EPOST_MO_ARTWORK_DIR ?? resolve(__dirname, "../Money_Order_Forms_Source/html"));
    if (process.env.EPOST_MO_ARTWORK === "exclude" || !Object.values(files).every((name) => existsSync(resolve(dir, name)))) return "export default null;";
    const entries = Object.entries(files), pdfFile = (key: string) => resolve(dir, "../pdf", `${key}.pdf`);
    if (!entries.every(([key]) => existsSync(pdfFile(key)))) throw new Error("MO form PDFs are missing: run node scripts/render-mo-artwork.mjs");
    const forms = JSON.stringify({ ...Object.fromEntries(entries.map(([key, name]) => [key, readFileSync(resolve(dir, name), "utf8")])), pdf: Object.fromEntries(entries.map(([key]) => [key, readFileSync(pdfFile(key), "base64")])) });
    if (!build) return `export default ${forms};`;
    this.emitFile({ type: "asset", fileName: "workspace/mo-artwork.json", source: forms });
    return 'export default { url: "/workspace/mo-artwork.json" };';
  } };
}

export default defineConfig({
  plugins: [moArtwork()],
  server: { strictPort: true },
  // Libraries first used inside a worker or a lazy import: without this the development server finds them mid-import and reloads the page
  // (EPOST-MO-003: the cause of the intermittent label-fields import timeout). The built site is not affected.
  optimizeDeps: { include: ["read-excel-file/web-worker", "jsbarcode", "pdf-lib", "@zxing/library"] },
  worker: { format: "es" },
  build: { rollupOptions: { input: Object.fromEntries(pages.map((name) => [name.replace(/\/index$/u, "").replaceAll("/", "-") || "home", resolve(__dirname, `${name}.html`)])) } },
  // vmThreads: the default process pool intermittently failed here with "Cannot read properties of undefined (reading 'config')" (no tests collected).
  test: { environment: "node", include: ["tests/**/*.test.ts"], pool: "vmThreads", alias: { "cloudflare:workers": resolve(__dirname, "tests/lib/cloudflare-workers-stub.ts") } },
});
