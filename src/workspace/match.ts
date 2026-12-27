/** Automatic column matching for the shared import: the label engine's own names first, then other common, unambiguous names. A name that could mean two things is left for the customer. */
import { detectMapping } from "../engine";
import { FIELDS, type ImportMapping, type Order } from "../types";

/** The columns an import may use. The sender is never read from a file: it comes from a saved sender profile. */
export const IMPORT_FIELDS = FIELDS.filter(({ key }) => key !== "senderName" && key !== "senderAddress");

const norm = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/gu, "");
const MORE: Partial<Record<keyof ImportMapping, readonly string[]>> = {
  tracking: ["trackingno", "trackingid", "articlenumber", "articleno", "articleid", "article", "consignmentno", "barcodenumber", "barcodeno"],
  name: ["receivername", "recipientname", "receiver", "recipient", "consignee", "addressee"],
  phone: ["mobile1", "cell1", "phone1", "mobilenumber1", "contactnumber1", "cellno", "cellnumber", "mobileno", "mobilenumber", "phoneno", "phonenumber", "contactno", "receiverphone", "recipientphone"],
  mobile2: ["cellno2", "mobileno2", "mobilenumber2", "phoneno2", "phonenumber2", "contact2", "contactno2", "alternatenumber", "alternatemobile", "alternatecontact"],
  whatsapp: ["whatsappmobile", "whatsappcontact"],
  address: ["fulladdress", "receiveraddress", "recipientaddress", "consigneeaddress", "shippingaddress"],
  city: ["deliverycity", "destination", "receivercity", "recipientcity"],
  cod: ["codamountpkr", "codamountrs", "amountreceivable", "valuepayableamount"],
};
const DISPATCH = ["dispatchdate", "datedispatched", "dispatchedon", "bookingdate", "datebooked", "bookedon", "shipdate"];
const only = (headers: readonly string[], names: readonly string[], taken: ReadonlySet<string>) => { const found = headers.filter((h) => names.includes(norm(h)) && !taken.has(h)); return found.length === 1 ? found[0] : ""; };

const PHONE = /(?:\+?92|0)3\d{9}(?!\d)/u, plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Matched columns whose content does not look like the field: phone numbers in a text field, or the delivery address in the product. Such a match is a guess, so the customer decides. */
export function doubtfulColumns(rows: readonly Order[]): Array<"product" | "landmark" | "city" | "province" | "name"> {
  return (["product", "landmark", "city", "province", "name"] as const).filter((key) => {
    const filled = rows.filter((row) => row[key]).slice(0, 500);
    const odd = filled.filter((row) => { if (PHONE.test(row[key].replace(/[\s()-]/gu, ""))) return true; const address = plain(row.sourceAddress || row.address), value = plain(row[key]); return key === "product" && address.length >= 8 && value.includes(address); }).length;
    return odd > 0 && odd >= filled.length * 0.2;
  });
}

export function matchColumns(headers: string[], duplicates: readonly string[] = []): { mapping: ImportMapping; dispatchColumn: string } {
  const mapping = { ...detectMapping(headers, duplicates), senderName: "", senderAddress: "" }, usable = headers.filter((h) => h && !duplicates.includes(h)), taken = new Set(Object.values(mapping).filter(Boolean));
  for (const key of Object.keys(MORE) as Array<keyof ImportMapping>) {
    // Several columns with the engine's own names: the customer decides (importer.ts shows that field).
    if (mapping[key]) continue;
    const found = only(usable, MORE[key]!, taken); if (found) { mapping[key] = found; taken.add(found); }
  }
  return { mapping, dispatchColumn: only(usable, DISPATCH, taken) };
}
