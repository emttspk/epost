/** Settings: the only place where saved sender profiles are changed. */
import { $ } from "../../site/api.js";
import { startSync } from "../../site/sync.js";
import { SenderPicker } from "./sender";

if (await startSync(["profiles"]).catch(() => null)) new SenderPicker($("#senderBox"), () => { $("#senderStatus").textContent = "Saved. New labels use this sender."; }, true);
export {};
