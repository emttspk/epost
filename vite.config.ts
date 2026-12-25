import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Multi-page build: public information pages at the site root, the label workspace at /app/.
const pages = ["index", "404", "app/index", ...["tracking", "complaints", "labels", "money-orders", "early-access", "login", "register", "forgot", "reset", "verify", "dashboard", "account", "admin", "help", "privacy", "terms"].map((name) => `${name}/index`)];

export default defineConfig({
  server: { strictPort: true },
  build: { rollupOptions: { input: Object.fromEntries(pages.map((name) => [name.replace("/index", "") || "home", resolve(__dirname, `${name}.html`)])) } },
  // vmThreads: the default process pool intermittently failed here with "Cannot read properties of undefined (reading 'config')" (no tests collected).
  test: { environment: "node", include: ["tests/**/*.test.ts"], pool: "vmThreads", alias: { "cloudflare:workers": resolve(__dirname, "tests/lib/cloudflare-workers-stub.ts") } },
});
