import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Multi-page build: public information pages at the site root, the unified customer workspace under /workspace/ (EPOST-006A).
// app/index is the same label-engine page as workspace/labels (kept as the browser/PDF test entry; the Worker redirects /app/ in production).
const workspace = ["workspace", ...["labels", "money-orders", "tracking", "complaints", "shipments", "payments", "settings"].map((m) => `workspace/${m}`)];
const pages = ["index", "404", "app/index", ...["tracking", "complaints", "labels", "money-orders", "early-access", "login", "register", "forgot", "reset", "verify", "admin", "help", "privacy", "terms", ...workspace].map((name) => `${name}/index`)];

export default defineConfig({
  server: { strictPort: true },
  build: { rollupOptions: { input: Object.fromEntries(pages.map((name) => [name.replace(/\/index$/u, "").replaceAll("/", "-") || "home", resolve(__dirname, `${name}.html`)])) } },
  // vmThreads: the default process pool intermittently failed here with "Cannot read properties of undefined (reading 'config')" (no tests collected).
  test: { environment: "node", include: ["tests/**/*.test.ts"], pool: "vmThreads", alias: { "cloudflare:workers": resolve(__dirname, "tests/lib/cloudflare-workers-stub.ts") } },
});
