/** Applies a customer's correction to one record and refreshes the validation of the batch (duplicates are checked across all records). */
import { normalizeAddressText, normalizePakistaniPhone, safeContactRemoval } from "./engine";
import { normalizeTrackingReference, trackingLabelDisplay } from "./tracking-rules";
import type { Order } from "./types";

export type OrderText = Omit<Order, "rowNumber" | "warnings" | "sourceAddress">;

/** `requireSender` is off for the shared batch: the sender comes from the profile chosen in each module. */
export function reviseOrder(rows: Order[], index: number, values: Partial<OrderText>, requireSender = true): void {
  const order = rows[index];
  const previousAddress = order.address;
  for (const key of Object.keys(values) as Array<keyof OrderText>) order[key] = values[key]!;
  const enteredAddress = values.address ?? order.address;
  if (enteredAddress !== previousAddress) order.sourceAddress = enteredAddress;
  order.address = normalizeAddressText(enteredAddress);
  const repeatedContact = safeContactRemoval(order.address, order.phone);
  if (repeatedContact.removed) order.address = repeatedContact.address;
  const normalizedPhone = normalizePakistaniPhone(order.phone);
  if (normalizedPhone) order.phone = normalizedPhone;
  order.warnings = order.warnings.filter(
    (warning) =>
      !warning.startsWith("Duplicate") &&
      !warning.startsWith("Exact contact match") &&
      !warning.startsWith("Phone cell was numeric") &&
      !warning.startsWith("Contact number is invalid") &&
      !warning.startsWith("Receiver name") &&
      !warning.startsWith("Contact number") &&
      !warning.startsWith("Delivery address") &&
      !warning.startsWith("Tracking number") &&
      !warning.startsWith("Sender ") &&
      !warning.startsWith("VPL amount") &&
      !warning.startsWith("Declared VPL amount") &&
      !warning.startsWith("Declared VPP amount") &&
      !warning.startsWith("Declared COD amount") &&
      !warning.startsWith("Enter a positive declared") &&
      !warning.startsWith("Unsupported tracking prefix") &&
      !warning.startsWith("Destination city or province") &&
      !warning.startsWith("Text does not fit") &&
      !warning.startsWith("Tracking barcode is too dense") &&
      !warning.startsWith("Generated barcode"),
  );
  if (!order.name) order.warnings.push("Receiver name is required.");
  if (requireSender && !order.senderName.trim()) order.warnings.push("Sender name is missing.");
  if (requireSender && !order.senderAddress.trim()) order.warnings.push("Sender address is missing.");
  if (!order.phone) order.warnings.push("Contact number is missing.");
  else if (!normalizedPhone) order.warnings.push("Contact number is invalid; enter a Pakistani mobile number with 11 digits.");
  if (repeatedContact.removed)
    order.warnings.push("Exact contact match removed from displayed address; original source is retained in the editor.");
  if (!order.address) order.warnings.push("Delivery address is required.");
  if (!order.tracking)
    order.warnings.push(
      "Tracking number is missing; barcode cannot be generated.",
    );
  else {
    const display = trackingLabelDisplay(order.tracking, order.cod);
    if (display.error) order.warnings.push(display.error);
  }
  if (!order.city || !order.province) order.warnings.push("Destination city or province is missing; confirm before printing.");
  if (repeatedContact.removed)
    order.warnings.push(
      "Exact contact match removed from displayed address; original source is available in the editor.",
    );
  for (const row of rows)
    row.warnings = row.warnings.filter(
      (warning) => !warning.startsWith("Duplicate"),
    );
  const duplicates = (
    field: "phone" | "tracking",
    normalize: (value: string) => string,
  ) => {
    const groups = new Map<string, Order[]>();
    rows.forEach((item) => {
      const normalized = normalize(item[field]);
      if (!normalized) return;
      const group = groups.get(normalized);
      if (group) group.push(item); else groups.set(normalized, [item]);
    });
    for (const group of groups.values())
      if (group.length > 1)
        group.forEach((item) =>
          item.warnings.push(
            `Duplicate ${field === "phone" ? "contact number" : "tracking number"}.`,
          ),
        );
  };
  duplicates("phone", (value) => value.replace(/\D/g, ""));
  duplicates("tracking", normalizeTrackingReference);
}
