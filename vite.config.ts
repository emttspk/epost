import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// Multi-page build: public information pages at the site root, the unified customer workspace under /workspace/ (EPOST-006A).
// app/index.html (the print-engine regression harness) is deliberately NOT an input: it exists only for `vite dev`, never in a deployed site.
const workspace = ["workspace", ...["labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings"].map((m) => `workspace/${m}`)];
const pages = ["index", "404", ...["tracking", "complaints", "labels", "money-orders", "early-access", "login", "register", "forgot", "reset", "verify", "admin", "help", "privacy", "terms", ...workspace].map((name) => `${name}/index`)];

// Official Money Order artwork is not in this public repository and its reproduction rights are unconfirmed, so no build ships it: the app prints the
// values only, onto official stock (EPOST-MO-004). The development server, or an explicit private EPOST_MO_ARTWORK=include build, reads it from outside.
function moArtwork(): Plugin {
  const id = "virtual:mo-artwork", files = { vp: "VP Money Order Form A5 Final.html", cod: "COD Money Order Form UMO-1a.html", mob: "Money Order Form M.O.B.html" };
  let on = process.env.EPOST_MO_ARTWORK === "include";
  return { name: "epost-mo-artwork", config: (_, { command }) => { on ||= command === "serve"; }, resolveId: (source) => (source === id ? `\0${id}` : undefined), load(source) {
    if (source !== `\0${id}`) return undefined;
    const dir = resolve(process.env.EPOST_MO_ARTWORK_DIR ?? resolve(__dirname, "../Money_Order_Forms_Source/html"));
    if (!on || !Object.values(files).every((name) => existsSync(resolve(dir, name)))) return "export default null;";
    return `export default ${JSON.stringify(Object.fromEntries(Object.entries(files).map(([key, name]) => [key, readFileSync(resolve(dir, name), "utf8")])))};`;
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
