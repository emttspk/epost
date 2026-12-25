// Entry of the label workspace. Signed-in customers get their saved profiles and mappings from their account before the workspace starts;
// signed-out visitors (and local development without the Worker) run exactly as before, with browser-local storage only.
import { startSync } from "../site/sync.js";

await startSync(["profiles", "templates", "lastMapping"]).catch(() => null);
await import("./main");
