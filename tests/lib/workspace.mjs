// LP-087: project-owned temporary storage lives on F:, never on C:. Import this module FIRST in every test script:
// it points TEMP/TMP of this process (and of every child process it spawns, e.g. vite and Chrome) at the workspace.
// Override the root with LP_WORKSPACE. System-wide TEMP/TMP are NOT changed.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const WORKSPACE = resolve(process.env.LP_WORKSPACE ?? "F:\\Garden-Shop-Label-Printer-Workspace");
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
