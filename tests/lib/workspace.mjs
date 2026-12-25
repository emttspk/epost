// LP-087 / EPOST-002: project-owned temporary storage lives OUTSIDE the repository (a sibling folder by default),
// so the Vite file watcher never sees Chrome's locked profile files. Import this module FIRST in every test script:
// it points TEMP/TMP of this process (and of every child process it spawns, e.g. vite and Chrome) at the workspace.
// Override the root with LP_WORKSPACE. System-wide TEMP/TMP are NOT changed.
import { mkdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const WORKSPACE = resolve(process.env.LP_WORKSPACE ?? join(fileURLToPath(new URL("../../..", import.meta.url)), "epost-app-test-workspace"));
// Fail closed: test output stays inside the ePost root and never reaches another project.
const EPOST_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
if (!(WORKSPACE + sep).toLowerCase().startsWith((EPOST_ROOT + sep).toLowerCase())) throw new Error(`LP_WORKSPACE must stay inside ${EPOST_ROOT}: ${WORKSPACE}`);
const sub = (name) => { const dir = join(WORKSPACE, name); mkdirSync(dir, { recursive: true }); return dir; };
export const EVIDENCE_DIR = sub("evidence");
export const TMP_DIR = sub("tmp");
export const PDF_DIR = sub("pdf");
export const CACHE_DIR = sub("cache");
export const PLAYWRIGHT_DIR = sub("playwright");
process.env.TEMP = TMP_DIR;
process.env.TMP = TMP_DIR;
process.env.TMPDIR = TMP_DIR;

export const evidenceFor = (name) => { const dir = join(EVIDENCE_DIR, name); mkdirSync(dir, { recursive: true }); return dir; };
