// Synthetic-only browser regression for shaped-line whitespace and overflow.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const baseUrl = "http://127.0.0.1:4189";
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", "4189", "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(baseUrl)).ok) { ready = true; break; } } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  assert.ok(ready, "local test server did not start");
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", args: ["--no-sandbox"] });
  const page = await browser.newPage();
  await page.route("**/*", (route) => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto(baseUrl);
  const results = await page.evaluate(async () => {
    const { findMoLayoutDiagnostics } = await import("/src/mo/renderer.ts");
    const original = CanvasRenderingContext2D.prototype.fillText;
    const captured = [];
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      captured.push(text);
      return original.call(this, text, ...args);
    };
    try {
      const run = (text, width, height, wrap) => {
        const box = document.createElement("div");
        box.dataset.moLayoutField = "synthetic";
        box.style.cssText = `position:absolute;left:20px;top:20px;width:${width}px;height:${height}px;font:16px/20px Arial;white-space:${wrap ? "normal" : "nowrap"}`;
        const span = document.createElement("span");
        span.dataset.moLayoutText = "synthetic";
        span.style.cssText = "display:block;width:100%;min-height:100%;white-space:inherit";
        span.textContent = text;
        box.append(span);
        document.body.append(box);
        captured.length = 0;
        const diagnostics = findMoLayoutDiagnostics(document).filter((issue) => issue.code === "overflow" && issue.fieldId === "synthetic");
        const lines = [...captured];
        box.remove();
        return { lines, overflow: diagnostics.length > 0, messages: diagnostics.map((issue) => issue.message) };
      };
      return {
        arabic: run("\u0628\u0627\u0628  \u0628\u0627\u0628", 300, 50, false),
        latin: run("Alpha\t  Beta", 300, 50, false),
        wrapped: run("Alpha   Beta Gamma", 65, 100, true),
        overflow: run("Alpha Beta Gamma", 35, 50, false),
      };
    } finally {
      CanvasRenderingContext2D.prototype.fillText = original;
    }
  });
  assert.deepEqual(results.arabic.lines, ["\u0628\u0627\u0628 \u0628\u0627\u0628"]);
  assert.equal(results.arabic.overflow, false);
  assert.deepEqual(results.latin.lines, ["Alpha Beta"]);
  assert.equal(results.latin.overflow, false);
  assert.deepEqual(results.wrapped.lines, ["Alpha", "Beta", "Gamma"]);
  assert.equal(results.wrapped.overflow, false);
  assert.equal(results.overflow.overflow, true);
  assert.equal(results.overflow.messages.length, 1);
  const message = results.overflow.messages[0];
  const edges = /ink edges relative to field L\/T\/R\/B (-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)px/u.exec(message);
  assert.ok(edges, "overflow diagnostic must include four numeric relative ink edges");
  assert.ok(edges.slice(1).every((edge) => Number.isFinite(Number(edge))));
  for (const word of ["Alpha", "Beta", "Gamma"]) assert.ok(!message.includes(word), "overflow diagnostic must not contain sample text");
  console.log("MO shaped-line whitespace regression: PASS (Arabic, Latin, wrapping, true overflow, numeric edges, no sample text)");
} finally {
  await browser?.close();
  server.kill();
}
