// Plain-text shipment summary the customer asks for (or opts into). Counts only; internal business reminders, not official delivery information.
import { BAND_NAMES } from "../site/ship-core.js";
import type { Tracking } from "./account";
import type { Rendered } from "./mail";

export function summaryMail(origin: string, name: string, t: Tracking, today: string): Rendered {
  const who = name.trim() || "there";
  const lines = [`Hello ${who},`, "", `Your ePost.pk shipment summary for ${today}:`, "",
    `Shipments recorded: ${t.total}`, `Awaiting delivery: ${t.awaiting} (pending verification: ${t.pendingVerification})`, `Delivered: ${t.delivered}`, `Returned: ${t.returned}`,
    `Outstanding payments: ${t.outstanding.count} shipment(s), Rs. ${t.outstanding.amount.toLocaleString("en-PK")}`, "", "Aging of open shipments (your own reminder levels, not official delivery times):",
    ...BAND_NAMES.map((n, i) => `  ${n}: ${t.bands[i]}`), "", `Complaints to follow up today: ${t.followUpsDue}`, "", `Open your dashboard: ${origin}/tracking/`, "",
    "You received this because you asked for a summary in your ePost.pk account. ePost.pk is independent software and is not connected to Pakistan Post."];
  return { subject: `Your ePost.pk shipment summary: ${t.alerts} need attention`, text: lines.join("\n") };
}
