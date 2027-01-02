export type Order = {
  rowNumber: number;
  serial: string;
  orderId: string;
  orderDate: string;
  name: string;
  email: string;
  /** Mobile 1. */
  phone: string;
  mobile2: string;
  whatsapp: string;
  address: string;
  sourceAddress: string;
  facebookName: string;
  tracking: string;
  cod: string;
  product: string;
  /** Whole grams as text; "" = unknown (src/weight.ts). */
  weight: string;
  city: string;
  province: string;
  landmark: string;
  /** «yes» prints the sender's re-delivery request on the back of this record's money order (owner, 2027-01-02). */
  reforward: string;
  senderName: string;
  senderAddress: string;
  warnings: string[];
};

export type ImportMapping = Record<keyof Omit<Order, "rowNumber" | "sourceAddress" | "warnings">, string>;

export type AuditEvent = {
  eventType: "FILE_PROCESSED" | "LABELS_GENERATED" | "PDF_GENERATED" | "PRINT_REQUESTED" | "PRINT_CONFIRMED" | "REPRINT_REQUESTED" | "APP_ERROR";
  batchId: string;
  templateVersion: string;
  counts: { rows?: number; labels?: number; warnings?: number; failed?: number; pages?: number };
  errorCode?: string;
};

export const FIELDS: Array<{ key: keyof ImportMapping; label: string; aliases: string[]; required: boolean }> = [
  { key: "serial", label: "Sr. no", aliases: ["Sr. no", "Sr no", "Serial no", "S.no"], required: false },
  { key: "orderId", label: "Order ID", aliases: ["Order ID", "Order Number", "Order No", "Order Reference/ID"], required: false },
  { key: "orderDate", label: "Order Date / Month Stamp", aliases: ["Order Date"], required: false },
  { key: "name", label: "Name", aliases: ["Name", "Customer Name", "Consignee Name"], required: true },
  { key: "email", label: "consigneeEmail", aliases: ["consigneeEmail", "Email", "Email Address"], required: false },
  { key: "phone", label: "Mobile 1", aliases: ["Mobile 1", "Cell #", "Cell", "Phone", "Contact Number", "Mobile"], required: true },
  { key: "mobile2", label: "Mobile 2", aliases: ["Mobile 2", "Cell 2", "Phone 2", "Contact Number 2"], required: false },
  { key: "whatsapp", label: "WhatsApp number", aliases: ["WhatsApp Number", "WhatsApp", "WhatsApp No", "WhatsApp #"], required: false },
  { key: "address", label: "Address", aliases: ["Address", "Delivery Address", "Full Delivery Address"], required: true },
  { key: "facebookName", label: "Facebook Name", aliases: ["Facebook Name"], required: false },
  { key: "tracking", label: "Tracking Number", aliases: ["Tracking Number", "Tracking", "Consignment Number"], required: true },
  { key: "cod", label: "Amount to collect (VPL, VPP, COD)", aliases: ["COD", "VPL COD", "COD Amount", "Declared Amount", "VPP COD"], required: false },
  { key: "product", label: "Product", aliases: ["Product", "Products", "Item", "Product/Quantity", "Product / Qty"], required: false },
  { key: "weight", label: "Weight (g)", aliases: ["Weight (g)", "Weight (grams)", "Weight grams", "Weight in grams", "Weight (kg)", "Weight kg", "Weight in kg"], required: false },
  { key: "city", label: "City", aliases: ["City", "Destination City"], required: true },
  { key: "province", label: "Province", aliases: ["Province", "State"], required: true },
  { key: "landmark", label: "Near by", aliases: ["Nearby Landmark", "Near by", "Landmark", "Nearby Famous Place"], required: false },
  { key: "reforward", label: "Reforward (yes prints a re-delivery request)", aliases: ["Reforward", "Re-forward"], required: false },
  { key: "senderName", label: "Sender Name", aliases: ["Sender Name", "Sender"], required: false },
  { key: "senderAddress", label: "Sender Address", aliases: ["Sender Address", "S.Address"], required: false },
];

export const EMPTY_ORDER = (): Order => ({
  rowNumber: 0, serial: "", orderId: "", orderDate: "", name: "", email: "", phone: "", mobile2: "", whatsapp: "", address: "", sourceAddress: "", facebookName: "", tracking: "", cod: "", product: "", weight: "", city: "", province: "", landmark: "", reforward: "", senderName: "", senderAddress: "", warnings: [],
});
