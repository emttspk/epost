// Builds the downloadable sample files (public/samples/): fictional records, article and phone columns stored as TEXT so leading zeros survive.
import { mkdirSync, writeFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
// One record for each postal service, every column the import supports. The sender is not a column: it comes from the saved sender profile.
const header = ["Sr. no", "Order ID", "Order Date", "Name", "Mobile 1", "Mobile 2", "WhatsApp Number", "Email", "Facebook Name", "Address", "City", "Province", "Nearby Landmark", "Tracking Number", "COD", "Product", "Weight (g)", "Dispatch Date"];
const rows = [
  ["1", "SAMPLE-1", "2026-01-01", "Sample Receiver One", "0300-0000001", "0300-0000011", "0300-0000001", "receiver@example.com", "Sample Page", "House 1, Example Street", "Lahore", "Punjab", "Example Park", "VPL00000001", "1250", "Tomato seeds 10 g", "50", ""],
  ["2", "SAMPLE-2", "2026-01-01", "Sample Receiver Two", "0300-0000002", "", "", "", "", "Shop 2, Example Market", "Karachi", "Sindh", "", "VPP00000002", "3400", "Cotton shirt, blue", "400", ""],
  ["3", "SAMPLE-3", "2026-01-01", "Sample Receiver Three", "", "", "0300-0000003", "", "", "Flat 3, Example Plaza", "Peshawar", "KPK", "", "RGL00000003", "", "School books (3)", "1500", ""],
  ["4", "SAMPLE-4", "2026-01-01", "Sample Receiver Four", "0300-0000004", "0300-0000014", "", "", "", "Plot 4, Example Block", "Quetta", "Balochistan", "Example School", "UMS00000004", "", "Phone cover", "", ""],
  ["5", "SAMPLE-5", "2026-01-01", "Sample Receiver Five", "0300-0000005", "", "0300-0000015", "", "", "House 5, Example Colony", "Multan", "Punjab", "Example Mosque", "COD00000005", "2100", "Kitchen knife set", "2000", ""],
  ["6", "SAMPLE-6", "2026-01-01", "Sample Receiver Six", "0300-0000006", "", "", "", "", "Office 6, Example Tower", "Islamabad", "Islamabad", "", "PAR00000006", "", "Table lamp", "3000", ""],
];
const x = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="${header.length}" width="22" style="1" customWidth="1"/></cols><sheetData>${[header, ...rows].map((r, i) => `<row r="${i + 1}">${r.map((v, c) => (v === "" ? "" : `<c r="${String.fromCharCode(65 + c)}${i + 1}" s="1" t="inlineStr"><is><t>${x(v)}</t></is></c>`)).join("")}</row>`).join("")}</sheetData></worksheet>`;
const files = {
  "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
  "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Shipments" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": sheet,
};
mkdirSync("public/samples", { recursive: true });
writeFileSync("public/samples/epost-sample.xlsx", zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { mtime: new Date("2026-01-01T00:00:00Z") }));
writeFileSync("public/samples/epost-sample.csv", "\ufeff" + [header, ...rows].map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\r\n") + "\r\n");
console.log("samples written");
