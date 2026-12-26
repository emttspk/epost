import { chromeExecutable } from "./lib/chrome.mjs";
import { EVIDENCE_DIR } from "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const baseUrl = "http://127.0.0.1:4176";
const evidence = resolve(process.env.LP_TEST_EVIDENCE_DIR ?? EVIDENCE_DIR);
const chromePath = chromeExecutable();
const auditEvents = [];
const monitoring = createServer((request, response) => {
  response.setHeader("access-control-allow-origin", baseUrl);
  response.setHeader("access-control-allow-credentials", "true");
  response.setHeader("access-control-allow-methods", "POST, OPTIONS");
  response.setHeader("access-control-allow-headers", "content-type");
  if (request.method === "OPTIONS") { response.writeHead(204).end(); return; }
  if (request.method !== "POST" || request.url !== "/api/events") { response.writeHead(404).end(); return; }
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (chunk) => { body += chunk; });
  request.on("end", () => {
    let event;
    try { event = JSON.parse(body); } catch { response.writeHead(400).end(); return; }
    auditEvents.push({ eventType: event.eventType, rows: event.counts?.rows, pages: event.counts?.pages });
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
  });
});
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", "4176", "--strictPort"], {
  cwd: project,
  stdio: "ignore",
  windowsHide: true,
  env: { ...process.env, VITE_MONITOR_URL: "http://127.0.0.1:4177" },
});

const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const quote = (value) => `"${String(value).replaceAll('"', '""')}"`;
const batchSize = Number(process.env.LP_TEST_MO_REPAIR_ROWS ?? "100");
assert.ok(batchSize === 96 || batchSize === 100, "focused repair smoke supports N96/N100 only");
const partnerRow = Math.floor(batchSize / 2) + 1;
const sheetCount = Math.ceil(batchSize / 2);
const faceDocumentCount = sheetCount * 2;
const dateFor = (index) => {
  const date = new Date(Date.UTC(2026, 0, index + 1));
  return `${String(date.getUTCDate()).padStart(2, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCFullYear()).slice(-2)}`;
};
const syntheticRows = Array.from({ length: batchSize }, (_, index) => {
  const row = index + 1;
  const long = row === 1 || row === partnerRow;
  const suffix = row === 1 ? "پتہ آزمائشی Urdu" : row === partnerRow ? "طویل وصول کنندہ پتہ Urdu" : "";
  return [
    `LP065-SYN-${String(row).padStart(3, "0")}`,
    `Synthetic Receiver ${row}${long ? ` Extended ${row === 1 ? "دوست" : "وصول"}` : ""}`,
    `03${String(100000000 + row).padStart(9, "0")}`,
    `Synthetic Street ${row}${long ? ` Block ${row} ${"Address Segment ".repeat(5)}${suffix}` : ""}`,
    `${row % 2 ? "VPL" : "VPP"}${String(row).padStart(6, "0")}`,
    String(20000 + row * 100),
    `Synthetic Parcel ${row}`,
    row === partnerRow ? "Gujranwala" : row === 1 ? "گوجرانوالہ" : "Sahiwal",
    row === partnerRow ? "Khyber Pakhtunkhwa (KPK)" : "Punjab",
    `Synthetic Landmark ${row}`,
    dateFor(index),
    `Synthetic Sender ${row}`,
    `Synthetic Sender Return ${row}`,
  ];
});

function badExistingLayout() {
  const field = (id, source, xMm, yMm, widthMm, heightMm, fontSizePt, wrap = false, alignment = "left", bold = false) => ({ id, source, face: "front", xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap });
  return {
    version: 2,
    partyPositionVersion: 2,
    fields: [
      field("saved-tracking-top", "tracking", 85.5561, 42.4496, 49.2662, 4.5869, 10, false, "left", true),
      field("saved-order-date-intimation", "orderDate", 39, 168.8, 38.6602, 4.5, 8, false, "center", true),
      field("saved-principal-top", "declaredPrincipal", 13.5, 43.5, 43.4, 12.6, 27, false, "center", true),
      field("saved-sender-name-top", "senderName", 7.4077, 117.0735, 100.7, 4.8, 13, false, "left", true),
      field("saved-sender-address-top", "senderAddress", 7.7, 123.4186, 100.7, 4.8, 10, false, "left", true),
      field("saved-receiver-name-top", "name", 7.9645, 85.271, 101.1176, 5.2176, 12),
      field("saved-receiver-address-top", "address", 7.4216, 91.296, 100.9784, 9.0432, 7.5, true),
      field("saved-receiver-phone-top", "phone", 82.7355, 104.9131, 25.4, 4.8, 8, false, "left", true),
      field("saved-city-top", "city", 7.9784, 100.1304, 50, 4.8, 10),
      field("saved-province-top", "province", 59.5824, 100.6176, 48.4, 4.8, 10),
      field("saved-principal-intimation", "declaredPrincipal", 87.9363, 150.6234, 42, 5.6196, 9, false, "center"),
      field("saved-tracking-intimation", "tracking", 81.0601, 172.8401, 42.2645, 4.2972, 9, false, "left", true),
      field("saved-phone-intimation", "phone", 39.5383, 183.1322, 41.7355, 5.0907, 9, false, "left", true),
      field("saved-original-amount-intimation", "sourceAmount", 92.0933, 166.1246, 42, 4.8262, 10, false, "left", true),
      field("saved-receiver-name-intimation", "name", 39.8028, 177.233, 94.1006, 5.0907, 10),
      field("saved-sender-name-intimation", "senderName", 3.6151, 181.7309, 32.5259, 7.5013, 15, false, "center", true),
      field("saved-sender-cnic", "senderCnic", 8.1825, 122.6734, 42, 5, 10),
    ],
  };
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try { if ((await fetch(baseUrl)).ok) return; } catch {}
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error("LP061_REPAIR_SMOKE_VITE_TIMEOUT");
}

async function rasterPdfPage(pdf, pageNumber, path) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1.35 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext("2d");
  globalThis.DOMMatrix ??= DOMMatrix;
  globalThis.ImageData ??= ImageData;
  globalThis.Path2D ??= Path2D;
  const renderTask = page.render({
    canvasContext: context,
    viewport,
    canvasFactory: {
      create: (width, height) => { const value = createCanvas(width, height); return { canvas: value, context: value.getContext("2d") }; },
      reset: (target, width, height) => { target.canvas.width = width; target.canvas.height = height; },
      destroy: (target) => { target.canvas.width = 0; target.canvas.height = 0; },
    },
  });
  await renderTask.promise;
  await writeFile(path, canvas.toBuffer("image/png"));
  const operators = await page.getOperatorList();
  return { width: viewport.width, height: viewport.height, containsRaster: operators.fnArray.some((operator) => operator === OPS.paintImageXObject || operator === OPS.paintInlineImageXObject) };
}

let browser;
try {
  await mkdir(evidence, { recursive: true });
  await new Promise((resolveListen, reject) => {
    monitoring.once("error", reject);
    monitoring.listen(4177, "127.0.0.1", resolveListen);
  });
  await waitForServer();
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true });
  await seedSenderProfile(context);
  await context.addInitScript(() => Object.defineProperty(window, "print", { configurable: true, value: () => { window.__moPrintRequested = true; } }));
  await context.route("**/*", (route) => {
    const hostname = new URL(route.request().url()).hostname;
    return ["127.0.0.1", "localhost"].includes(hostname) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${baseUrl}/app/`, { waitUntil: "networkidle" });
  await page.locator("#sample").click();
  await page.locator("#applyMapping").click();
  await page.locator("button[data-edit]").first().waitFor({ timeout: 30000 });
  await page.locator("#newBatch").click();
  const csv = [headers, ...syntheticRows].map((row) => row.map(quote).join(",")).join("\r\n");
  await page.locator("#workbook").setInputFiles({ name: `lp065-synthetic-n${batchSize}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor({ timeout: 30000 });
  await page.locator('[data-view="mo"]').click();
  await page.locator(".mo-summary").waitFor({ timeout: 30000 });
  assert.match(await page.locator(".mo-summary").innerText(), new RegExp(`${batchSize}\\s+eligible VPL/VPP rows`, "u"));
  await page.evaluate((layout) => localStorage.setItem("epost-money-orders-layout-v1", JSON.stringify(layout)), badExistingLayout());
  await page.locator("#moLayoutReload").click();
  await page.waitForFunction(() => document.querySelector("#moLayoutFrontPreview")?.contentDocument?.querySelector(".mo-sheet") && document.querySelector("#moLayoutFrontPreview")?.contentDocument?.fonts.status === "loaded", { timeout: 30000 });
  await page.waitForFunction(() => {
    const text = document.querySelector("#moMappingFitError")?.textContent?.trim() ?? "";
    return text.length > 0 && !text.startsWith("Checking ");
  }, undefined, { timeout: 180000 });
  const beforeRepair = await page.evaluate(() => ({
    rows: document.querySelector(".mo-summary")?.textContent,
    diagnostics: document.querySelector("#moMappingFitError")?.innerText,
    downloadDisabled: document.querySelector("#downloadMoLayoutPdf")?.disabled ?? null,
    printDisabled: document.querySelector("#printMoBatch")?.disabled ?? null,
    visiblePair: [...(document.querySelector("#moLayoutFrontPreview")?.contentDocument?.querySelectorAll(".mo-half[data-mo-source-index]") ?? [])].map((half) => Number(half.getAttribute("data-mo-source-index")) + 1),
    principalTextMeasurements: (() => {
      const doc = document.querySelector("#moLayoutFrontPreview")?.contentDocument;
      const half = doc?.querySelector('.mo-half[data-mo-slot="left"]');
      return [...(half?.querySelectorAll('.mo-layout-field[data-mo-layout-source="declaredPrincipal"] [data-mo-layout-text]') ?? [])].map((span) => {
        const box = span.parentElement;
        const range = span.ownerDocument.createRange();
        range.selectNodeContents(span);
        const rects = [...range.getClientRects()];
        const style = span.ownerDocument.defaultView.getComputedStyle(span);
        const canvas = span.ownerDocument.createElement("canvas");
        const context = canvas.getContext("2d");
        context.font = `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        context.direction = style.direction;
        const textMetrics = context.measureText(span.textContent ?? "");
        return {
          fieldId: box?.dataset.moLayoutField,
          field: box && { width: Number(box.clientWidth.toFixed(1)), height: Number(box.clientHeight.toFixed(1)) },
          span: { width: Number(span.getBoundingClientRect().width.toFixed(1)), height: Number(span.getBoundingClientRect().height.toFixed(1)), scrollWidth: span.scrollWidth, scrollHeight: span.scrollHeight },
          glyphRects: rects.map((rect) => ({ x: Number(rect.x.toFixed(1)), y: Number(rect.y.toFixed(1)), width: Number(rect.width.toFixed(1)), height: Number(rect.height.toFixed(1)) })),
          canvasMetrics: { width: Number(textMetrics.width.toFixed(1)), actualAscent: Number(textMetrics.actualBoundingBoxAscent.toFixed(1)), actualDescent: Number(textMetrics.actualBoundingBoxDescent.toFixed(1)), fontAscent: Number(textMetrics.fontBoundingBoxAscent.toFixed(1)), fontDescent: Number(textMetrics.fontBoundingBoxDescent.toFixed(1)) },
        };
      });
    })(),
  }));
  const artworkAnchors = await page.frameLocator("#moLayoutFrontPreview").locator('.mo-half[data-mo-slot="left"]').evaluate((half) => {
    const halfRect = half.getBoundingClientRect();
    const mmRect = (element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: Number(((rect.left - halfRect.left) * 148.5 / halfRect.width).toFixed(2)),
        y: Number(((rect.top - halfRect.top) * 210 / halfRect.height).toFixed(2)),
        width: Number((rect.width * 148.5 / halfRect.width).toFixed(2)),
        height: Number((rect.height * 210 / halfRect.height).toFixed(2)),
        text: element.textContent?.trim().replace(/\s+/gu, " ").slice(0, 60),
      };
    };
    const labels = [...half.querySelectorAll("span")];
    const trackingLabel = labels.find((element) => element.textContent?.trim() === "No. of V. P. Article");
    const dateLabel = labels.find((element) => element.textContent?.trim().toLowerCase() === "date");
    const partyLines = ["receiver", "sender"].map((party) => {
      const block = half.querySelector(`[data-mo-party-block="${party}"]`);
      const rows = [...(block?.children[2]?.children ?? [])].map(mmRect);
      return { party, rows };
    });
    const page = half.querySelector(".page");
    const principal = page?.querySelector('div[style*="width:172px"]');
    const articleNumber = trackingLabel?.parentElement?.children[1];
    const topDateLine = dateLabel?.parentElement?.children[3];
    const intimationText = labels.find((element) => element.textContent?.includes("INTIMATION"));
    const intimationArea = intimationText?.parentElement?.parentElement;
    const headingIndex = intimationText?.parentElement ? [...(intimationArea?.children ?? [])].indexOf(intimationText.parentElement) : -1;
    const intimationRows = [...(intimationArea?.children ?? [])].slice(headingIndex + 1).map((row) => ({
      label: row.textContent?.trim().replace(/\s+/gu, " ").slice(0, 75),
      underlines: [...row.querySelectorAll("span,div")].filter((item) => item.style.borderBottom).map(mmRect),
      postalBoxes: [...row.querySelectorAll("div[style*='height: 16px']")].map(mmRect),
    }));
    return { partyLines, principal: principal ? mmRect(principal) : null, tracking: articleNumber ? mmRect(articleNumber) : null, topDate: topDateLine ? mmRect(topDateLine) : null, intimationRows };
  });
  console.log(JSON.stringify({ [`lp065N${batchSize}BeforeRepair`]: beforeRepair, artworkAnchors, pageErrors }));
  assert.deepEqual(beforeRepair.visiblePair, [1, partnerRow]);
  assert.equal(beforeRepair.downloadDisabled, true);
  assert.equal(beforeRepair.printDisabled, true);
  assert.match(beforeRepair.diagnostics, new RegExp(`affects ${batchSize} selected records`, "u"), "batch validation groups repeated layout errors by affected record count");
  assert.doesNotMatch(beforeRepair.diagnostics, /Validated declared principal.*affects \d+ selected records/u, "font line-box height alone must not create repeated principal-overflow failures");
  assert.doesNotMatch(beforeRepair.diagnostics, /declared principal.*overlaps printed MO text “Rs\.”/u, "the static Rs. label is only blocking when actual principal glyphs intersect it");
  assert.ok(!pageErrors.length, `unexpected synthetic page errors: ${pageErrors.join(" | ")}`);

  const storedBeforeRepair = await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1"));
  await page.evaluate(() => {
    window.__lp064RepairProgress = [];
    const observe = () => {
      const text = document.querySelector("#moRepairBatchStatus")?.textContent ?? "";
      const match = /\((\d+)\/(\d+) front\/back face documents\)/u.exec(text);
      if (match) window.__lp064RepairProgress.push(`${match[1]}/${match[2]}`);
    };
    window.__lp064RepairProgressObserver = new MutationObserver(observe);
    window.__lp064RepairProgressObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.locator("#moRepairLayout").click();
  await page.locator("#moFinalPreview").waitFor({ timeout: 30000 });
  await page.waitForFunction(() => {
    const status = document.querySelector("#moRepairBatchStatus")?.textContent ?? "";
    return status.startsWith("PASS ·") || status.includes("blocking diagnostics remain") || status.includes("Full-batch validation failed");
  }, undefined, { timeout: 180000 });
  const firstRepairStatus = await page.locator("#moRepairBatchStatus").innerText();
  const storedDuringPreview = await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1"));
  assert.equal(storedDuringPreview, storedBeforeRepair, "proposed positions must not overwrite the saved layout before Apply");
  assert.match(firstRepairStatus, /blocking diagnostics remain/u, `the copied saved SenderName field should remain blocked rather than be moved over stamp artwork: ${firstRepairStatus}`);
  const senderNameIssue = page.locator('#moRepairSummary [data-mo-repair-unresolved="saved-sender-name-intimation"]');
  assert.equal(await senderNameIssue.count(), 1, "unplaceable lower Intimation SenderName must be identified with a direct correction control");
  assert.equal(await senderNameIssue.locator('[data-mo-repair-select="saved-sender-name-intimation"]').count(), 1);
  assert.equal(await page.locator("#moApplyLayoutRepair").isEnabled(), true, "supported fields may be previewed/applied without hiding the unresolved field");

  // In this synthetic fixture only, explicitly remove the duplicate lower-Intimation SenderName field.
  // The production proposal never removes this custom binding automatically.
  await senderNameIssue.locator('[data-mo-repair-select="saved-sender-name-intimation"]').click();
  await page.locator("#moLayoutRemoveField").waitFor({ timeout: 30000 });
  assert.equal(await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1")), storedBeforeRepair, "selecting the direct correction must not persist automatically");
  await page.locator("#moLayoutRemoveField").click();
  assert.equal(await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1")), storedBeforeRepair, "removing the synthetic duplicate remains unsaved until Save Layout");
  await page.locator("#moLayoutSave").click();
  const manuallyCorrectedLayout = await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1"));
  assert.ok(manuallyCorrectedLayout);
  assert.equal(JSON.parse(manuallyCorrectedLayout).fields.length, 16);
  assert.ok(JSON.parse(manuallyCorrectedLayout).fields.some((field) => field.id === "saved-sender-name-top" && field.source === "senderName"), "the lower Sender block retains the SenderName source binding");
  await page.waitForFunction((count) => {
    const status = document.querySelector("#moMappingFitError")?.textContent ?? "";
    return status.startsWith(`PASS · ${count} eligible records checked`)
      || status.includes("Mapped layout fields require attention")
      || status.includes("Full-batch validation failed");
  }, batchSize, { timeout: 180000 });

  await page.evaluate(() => {
    window.__lp064RepairProgress.length = 0;
    window.__lp064ThrottledRafCalls = 0;
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const patchFrame = (frame) => {
      if (!frame.title.startsWith("Temporary Money Orders")) return;
      const throttle = () => {
        const view = frame.contentWindow;
        if (!view || view.__lp064ThrottledRafInstalled) return;
        Object.defineProperty(view, "__lp064ThrottledRafInstalled", { configurable: true, value: true });
        Object.defineProperty(view, "requestAnimationFrame", {
          configurable: true,
          value: (callback) => {
            window.__lp064ThrottledRafCalls += 1;
            return window.setTimeout(() => callback(view.performance.now()), 500);
          },
        });
      };
      frame.addEventListener("load", throttle, { once: true });
      if (frame.contentDocument?.readyState === "complete") throttle();
    };
    window.__lp064ThrottledRafObserver = new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes])) {
        if (node instanceof HTMLIFrameElement) patchFrame(node);
        if (node instanceof Element) for (const frame of node.querySelectorAll("iframe")) patchFrame(frame);
      }
    });
    window.__lp064ThrottledRafObserver.observe(document.body, { subtree: true, childList: true });
  });
  await page.locator("#moRepairLayout").click();
  await page.locator("#moFinalPreview").waitFor({ timeout: 30000 });
  await page.waitForFunction((count) => {
    const status = document.querySelector("#moRepairBatchStatus")?.textContent ?? "";
    return status.startsWith(`PASS · ${count} selected records checked`) || /\d+ blocking diagnostics remain/u.test(status) || status.includes("Full-batch validation failed");
  }, batchSize, { timeout: 180000 });
  const repairStatus = await page.locator("#moRepairBatchStatus").innerText();
  if (!repairStatus.startsWith(`PASS · ${batchSize} selected records checked`)) {
    const blockingDetails = await page.locator("#moRepairSummary li").allInnerTexts();
    console.log(JSON.stringify({ [`lp065N${batchSize}RepairBlocker`]: { repairStatus, blockingDetails, progress: await page.evaluate(() => window.__lp064RepairProgress) } }));
    throw new Error(`LP065_N${batchSize}_SAFE_REPAIR_BLOCKED`);
  }
  const throttledRafCalls = await page.evaluate(() => {
    window.__lp064RepairProgressObserver?.disconnect();
    window.__lp064ThrottledRafObserver?.disconnect();
    delete document.visibilityState;
    return window.__lp064ThrottledRafCalls;
  });
  assert.equal(throttledRafCalls, 0, "background validation must not wait on throttled iframe animation frames");
  const durationMs = Number(/\((\d+) ms; static artwork/u.exec(repairStatus)?.[1]);
  assert.ok(durationMs > 0 && durationMs < 30000, `background N${batchSize} validation should remain responsive, got ${durationMs} ms`);
  const repairProgress = await page.evaluate(() => window.__lp064RepairProgress);
  const distinctRepairProgress = repairProgress.filter((value, index) => index === 0 || value !== repairProgress[index - 1]);
  assert.deepEqual(distinctRepairProgress, Array.from({ length: faceDocumentCount }, (_, index) => `${index + 1}/${faceDocumentCount}`), `N${batchSize} progress must report every face and yield between checks`);
  if (!repairStatus.startsWith(`PASS · ${batchSize} selected records checked`)) {
    const blockingDetails = await page.locator("#moRepairSummary li").allInnerTexts();
    console.log(JSON.stringify({ n96RepairPreviewStatus: repairStatus, blockingDetails }));
  }
  assert.ok(repairStatus.startsWith(`PASS · ${batchSize} selected records checked`), "safe proposal plus explicit duplicate removal must validate every rendered face");
  assert.match(repairStatus, new RegExp(`static artwork 4 measured/${faceDocumentCount * 2 - 4} reused`, "u"), "static artwork geometry should be measured once per face/slot and safely reused");
  const storedBeforeApply = await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1"));
  assert.equal(storedBeforeApply, manuallyCorrectedLayout, "the corrected layout definition remains unchanged during the second proposal preview");
  const proposalText = await page.frameLocator("#moFinalPreview").locator(".mo-sheet").innerText();
  assert.match(proposalText, /VPL000001/u);
  assert.match(proposalText, new RegExp(`VPL${String(partnerRow).padStart(6, "0")}`, "u"));
  assert.match(proposalText, /Synthetic Receiver 1/u);
  assert.match(proposalText, new RegExp(`Synthetic Receiver ${partnerRow}`, "u"));
  assert.ok((proposalText.match(/VPL000001/gu) ?? []).length >= 2, "exact tracking must fill both article-number and lower Intimation number fields");
  assert.ok((proposalText.match(/20100/gu) ?? []).length >= 2, "validated principal must be repeated in lower Intimation without adding commission");
  assert.ok((proposalText.match(/Synthetic Receiver 1/gu) ?? []).length >= 2, "Receiver name must appear in the upper party block and lower Intimation line");
  const expectedFrontFieldIds = JSON.parse(manuallyCorrectedLayout).fields.filter((field) => field.face === "front" && field.source !== "senderCnic").map((field) => field.id).sort();
  const renderStructure = await page.frameLocator("#moFinalPreview").locator(".mo-half[data-mo-source-index]").evaluateAll((halves) => halves.map((half) => {
    const fields = [...half.querySelectorAll(":scope > .mo-layout-field")];
    const ids = fields.map((field) => field.dataset.moLayoutField);
    const placements = new Map();
    for (const field of fields) {
      const key = [field.dataset.moLayoutSource, field.style.left, field.style.top, field.style.width, field.style.height].join("|");
      placements.set(key, (placements.get(key) ?? 0) + 1);
    }
    return {
      fieldCount: fields.length,
      ids: ids.sort(),
      duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index),
      duplicateSourcePlacements: [...placements].filter(([, count]) => count > 1).map(([key]) => key),
      valuesPerField: fields.map((field) => field.querySelectorAll(":scope > [data-mo-layout-text]").length),
      editorOnlyNodes: half.querySelectorAll(".mo-editor-field,.mo-editor-binding,[data-mo-resize-handle],[data-mo-editor-only]").length,
    };
  }));
  assert.equal(renderStructure.length, 2, `the first and source-${partnerRow} forms must each have one clean output half`);
  for (const form of renderStructure) {
    assert.equal(form.fieldCount, expectedFrontFieldIds.length, "one layout node must be rendered for each configured non-CNIC field");
    assert.deepEqual(form.ids, expectedFrontFieldIds, "each intended field ID must render exactly once per form");
    assert.deepEqual(form.duplicateIds, [], "a duplicated field ID must never render twice in one form");
    assert.deepEqual(form.duplicateSourcePlacements, [], "repeated sources are allowed only at distinct designated MO positions");
    assert.ok(form.valuesPerField.every((count) => count === 1), "every configured layout box must contain exactly one value node");
    assert.equal(form.editorOnlyNodes, 0, "clean preview contains no editor values, labels, handles or selections");
  }
  const proposedPair = await page.frameLocator("#moFinalPreview").locator(".mo-half[data-mo-source-index]").evaluateAll((halves) => halves.map((half) => Number(half.getAttribute("data-mo-source-index")) + 1));
  assert.deepEqual(proposedPair, [1, partnerRow]);
  assert.equal(await page.frameLocator("#moFinalPreview").locator(".mo-editor-field,.mo-editor-binding,[data-mo-resize-handle]").count(), 0, "repair proposal preview must contain no editing handles/tags");
  await page.frameLocator("#moFinalPreview").locator(".mo-sheet").screenshot({ path: join(evidence, `lp065-n${batchSize}-proposed-firstpair.png`) });
  await page.locator("#moApplyLayoutRepair").click();
  await page.waitForFunction(() => {
    const download = document.querySelector("#downloadMoLayoutPdf");
    const print = document.querySelector("#printMoBatch");
    return download && print && !download.disabled && !print.disabled;
  }, undefined, { timeout: 180000 });
  const savedAfterRepair = await page.evaluate(() => localStorage.getItem("epost-money-orders-layout-v1"));
  assert.ok(savedAfterRepair, "explicit Apply Repair must save the MO layout definition");
  assert.doesNotMatch(savedAfterRepair, /LP065-SYN|Synthetic Receiver|Synthetic Address|03000000101|00000-1234567-8/u, "saved MO layout must contain no imported values or Sender CNIC");
  const savedLayout = JSON.parse(savedAfterRepair);
  assert.equal(savedLayout.fields.length, 16, "the explicit direct correction removes only the unfit duplicate; all other saved definitions remain");
  assert.equal(savedLayout.fields.find((field) => field.id === "saved-tracking-top").xMm, 103);
  assert.equal(savedLayout.fields.find((field) => field.id === "saved-principal-top").fontSizePt, 10);
  assert.equal(savedLayout.fields.find((field) => field.id === "saved-principal-top").bold, true);
  assert.equal(savedLayout.fields.find((field) => field.id === "saved-sender-name-top").fontSizePt, 9.5);
  assert.equal(savedLayout.fields.some((field) => field.id === "saved-sender-name-intimation"), false, "the unsafe duplicate lower SenderName was removed only by the explicit synthetic direct correction");
  assert.deepEqual({ xMm: savedLayout.fields.find((field) => field.id === "saved-original-amount-intimation").xMm, yMm: savedLayout.fields.find((field) => field.id === "saved-original-amount-intimation").yMm }, { xMm: 39.22, yMm: 169.11 }, "the original amount remains on the separate Price Payable line, never in declared principal");
  assert.deepEqual({ xMm: savedLayout.fields.find((field) => field.id === "saved-phone-intimation").xMm, yMm: savedLayout.fields.find((field) => field.id === "saved-phone-intimation").yMm }, { xMm: 108.72, yMm: 180.14 });
  await page.locator("#moPreviewFinal").click();
  await page.locator("#moReturnToLayout").waitFor();
  const cleanPreviewControls = await page.locator("#moFinalMoPreview").evaluate((preview) => ({
    editorControls: preview.querySelectorAll(".mo-clean-preview-adjust,#moPreviewAdjustField,#moPreviewFontSize,#moPreviewBold").length,
    editorOnlyNodes: preview.querySelectorAll(".mo-editor-field,.mo-editor-binding,[data-mo-resize-handle],[data-mo-editor-only]").length,
    finalFrameEditorNodes: preview.querySelector("#moFinalPreview")?.contentDocument?.querySelectorAll(".mo-editor-field,.mo-editor-binding,[data-mo-resize-handle],[data-mo-editor-only]").length ?? null,
  }));
  assert.deepEqual(cleanPreviewControls, { editorControls: 0, editorOnlyNodes: 0, finalFrameEditorNodes: 0 }, "Preview Final MO must not expose field/font/bold editing controls or editor overlays");
  await page.locator("#moReturnToLayout").click();
  assert.deepEqual(auditEvents.filter((event) => event.eventType === "PDF_GENERATED"), [], "repair preview alone must not claim a PDF was generated");

  const downloadStartedAt = performance.now();
  const downloadEvent = page.waitForEvent("download", { timeout: 180000 });
  await page.locator("#downloadMoLayoutPdf").click();
  const download = await downloadEvent;
  const browserDownloadMs = performance.now() - downloadStartedAt;
  const pdfTimingStatus = await page.evaluate(() => document.querySelector("#moPdfStatus")?.textContent ?? "PDF timing status node was not mounted after export");
  assert.match(download.suggestedFilename(), new RegExp(`mo51-layout-batch-${batchSize}-forms\\.pdf`, "u"));
  const pdfPath = join(evidence, `lp065-n${batchSize}-repaired.pdf`);
  await download.saveAs(pdfPath);
  const pdfBytes = await readFile(pdfPath);
  const pdf = await PDFDocument.load(pdfBytes);
  assert.equal(pdf.getPageCount(), faceDocumentCount, `N${batchSize} paired output must contain ${sheetCount} sheets × 2 pages`);
  const mediaBox = pdf.getPage(0).getSize();
  assert.ok(Math.abs(mediaBox.width * 25.4 / 72 - 297) < 0.1 && Math.abs(mediaBox.height * 25.4 / 72 - 210) < 0.1, "downloaded PDF must use A4 landscape MediaBox");
  const pdfJs = await getDocument({ data: new Uint8Array(pdfBytes), disableWorker: true, useSystemFonts: true }).promise;
  const firstRaster = await rasterPdfPage(pdfJs, 1, join(evidence, `lp065-n${batchSize}-pdf-front-first-1-${partnerRow}.png`));
  const lastRaster = await rasterPdfPage(pdfJs, faceDocumentCount - 1, join(evidence, `lp065-n${batchSize}-pdf-front-last-${sheetCount}-${batchSize}.png`));
  assert.equal(firstRaster.containsRaster, true, "actual downloaded PDF front page must contain rendered MO artwork/content");
  assert.equal(lastRaster.containsRaster, true);
  const verifyPrintTarget = process.env.LP_TEST_MO_REPAIR_SKIP_PRINT !== "1";
  let popupDetails;
  let popupFetch;
  let popupFetchAfterClose;
  if (verifyPrintTarget) {
  await page.evaluate(() => {
    const original = window.setTimeout;
    Object.defineProperty(window, "__moOriginalWindowSetTimeout", { value: original, configurable: true });
    window.setTimeout = function (handler, timeout, ...args) {
      if (timeout === 30 * 60 * 1000) Object.defineProperty(window, "__moPdfBlobCleanupDelayMs", { value: timeout, writable: true, configurable: true });
      return original.call(window, handler, timeout, ...args);
    };
  });
  const popupEvent = page.waitForEvent("popup", { timeout: 180000 });
  await page.locator("#printMoBatch").click();
  const popup = await popupEvent;
  await page.waitForFunction(() => document.querySelector("#moPdfStatus")?.textContent?.startsWith("Verified MO PDF opened;") === true, undefined, { timeout: 180000 }).catch(async (error) => {
    throw new Error(`${error.message}\nPrint status=${await page.locator("#moPdfStatus").innerText()}\nPopup=${popup.url()}`);
  });
  await popup.waitForURL((url) => url.href.startsWith("blob:"), { timeout: 30000 });
  popupDetails = { url: popup.url(), type: await popup.evaluate(() => document.contentType), printed: await popup.evaluate(() => window.__moPrintRequested === true) };
  assert.equal(new URL(popupDetails.url).protocol, "blob:");
  assert.equal(popupDetails.type, "application/pdf");
  assert.equal(popupDetails.printed, true, "Print MO Batch must call print only on the verified generated PDF target");
  assert.equal(await page.evaluate(() => window.__moPdfBlobCleanupDelayMs), 1800000);
  popupFetch = await page.evaluate(async (url) => {
    const response = await fetch(url);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return { ok: response.ok, type: response.headers.get("content-type"), bytes: bytes.length, base64: btoa(binary) };
  }, popupDetails.url);
  assert.equal(popupFetch.ok, true);
  assert.equal(popupFetch.type, "application/pdf");
  assert.ok(popupFetch.bytes > 0);
  const popupPdf = await PDFDocument.load(Buffer.from(popupFetch.base64, "base64"));
  assert.equal(popupPdf.getPageCount(), faceDocumentCount, "Print MO Batch popup must display the same generated paired PDF");
  delete popupFetch.base64;
  await popup.close();
  popupFetchAfterClose = await page.evaluate(async (url) => { try { const response = await fetch(url); return response.ok && (await response.arrayBuffer()).byteLength > 0; } catch { return false; } }, popupDetails.url);
  assert.equal(popupFetchAfterClose, true, "popup.closed after verification must not revoke the PDF blob");
  await page.evaluate(() => { window.setTimeout = window.__moOriginalWindowSetTimeout; delete window.__moOriginalWindowSetTimeout; delete window.__moPdfBlobCleanupDelayMs; });
  }
  const generatedAudit = auditEvents.filter((event) => event.eventType === "PDF_GENERATED");
  assert.equal(generatedAudit.length, verifyPrintTarget ? 2 : 1, "only actual PDF generation should emit the local synthetic audit event");
  assert.deepEqual(generatedAudit.map((event) => ({ rows: event.rows, pages: event.pages })), [
    ...Array.from({ length: verifyPrintTarget ? 2 : 1 }, () => ({ rows: batchSize, pages: faceDocumentCount })),
  ]);
  assert.deepEqual(pageErrors, []);
  await page.locator("#moPrintSideMode").selectOption("front-only");
  await page.locator("#cancelMoLayoutValidation").waitFor({ timeout: 30000 });
  await page.waitForFunction((sheets) => {
    const status = document.querySelector("#moMappingFitError")?.textContent ?? "";
    return /\(\d+\/\d+ rendered faces\)/u.test(status) && status.includes(`/${sheets} rendered faces`);
  }, sheetCount, { timeout: 30000 });
  const cancelProgress = await page.locator("#moMappingFitError").innerText();
  assert.match(cancelProgress, new RegExp(`Checking ${batchSize} records \\(\\d+\\/${sheetCount} rendered faces\\)`, "u"));
  await page.locator("#cancelMoLayoutValidation").click();
  await page.locator("#retryMoLayoutValidation").waitFor({ timeout: 30000 });
  assert.match(await page.locator("#moMappingFitError").innerText(), /MO_LAYOUT_BATCH_VALIDATION_CANCELLED/u);
  assert.equal(await page.locator("#downloadMoLayoutPdf").isDisabled(), true, "cancelled validation keeps download blocked");
  assert.equal(await page.locator("#printMoBatch").isDisabled(), true, "cancelled validation keeps print blocked");
  const groupedDiagnosticLines = beforeRepair.diagnostics.split(/\n/u).filter((line) => /affects \d+ selected records/u.test(line));
  const principalGroup = groupedDiagnosticLines.find((line) => /declared principal/u.test(line)) ?? null;
  console.log(JSON.stringify({ [`lp065N${batchSize}`]: {
    beforeRepair: { selectedRows: beforeRepair.visiblePair, groupedDiagnosticCount: groupedDiagnosticLines.length, principalGroup, firstIssues: groupedDiagnosticLines.slice(0, 4), downloadDisabled: beforeRepair.downloadDisabled, printDisabled: beforeRepair.printDisabled },
    initialRepairStatus: firstRepairStatus, directCorrection: "removed duplicate lower Intimation SenderName only in this synthetic acceptance fixture", repairStatus, savedFieldCount: savedLayout.fields.length,
    fieldRenderStructure: renderStructure.map(({ fieldCount, duplicateIds, duplicateSourcePlacements, editorOnlyNodes }) => ({ fieldCount, duplicateIds, duplicateSourcePlacements, editorOnlyNodes })),
    download: { filename: download.suggestedFilename(), browserDownloadMs, pdfTimingStatus, pageCount: pdf.getPageCount(), mediaBox, firstRaster, lastRaster },
    print: verifyPrintTarget ? { popupUrlScheme: new URL(popupDetails.url).protocol, contentType: popupDetails.type, printRequested: popupDetails.printed, popupFetch, popupFetchAfterClose } : { skippedForN96PerformanceProbe: true },
    pdfGeneratedAuditCounts: generatedAudit.map(({ rows, pages }) => ({ rows, pages })), evidence,
  } }));
  await context.close();
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
  monitoring.close();
}
