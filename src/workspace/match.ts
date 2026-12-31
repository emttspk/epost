/** Automatic column matching for the shared import: the label engine's own names first, then other common, unambiguous names. A name that could mean two things is left for the customer. */
import { detectMapping } from "../engine";
import { FIELDS, type ImportMapping, type Order } from "../types";

/** The columns an import may use. The sender is never read from a file: it comes from a saved sender profile. */
export const IMPORT_FIELDS = FIELDS.filter(({ key }) => key !== "senderName" && key !== "senderAddress");

const norm = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/gu, "");
export const MORE: Partial<Record<keyof ImportMapping, readonly string[]>> = {
  tracking: ["trackingno", "trackingid", "articlenumber", "articleno", "articleid", "article", "consignmentno", "barcodenumber", "barcodeno"],
  name: ["receivername", "recipientname", "receiver", "recipient", "consignee", "addressee"],
  phone: ["mobile1", "cell1", "phone1", "mobilenumber1", "contactnumber1", "cellno", "cellnumber", "mobileno", "mobilenumber", "phoneno", "phonenumber", "contactno", "receiverphone", "recipientphone"],
  mobile2: ["cellno2", "mobileno2", "mobilenumber2", "phoneno2", "phonenumber2", "contact2", "contactno2", "alternatenumber", "alternatemobile", "alternatecontact"],
  whatsapp: ["whatsappmobile", "whatsappcontact"],
  address: ["fulladdress", "receiveraddress", "recipientaddress", "consigneeaddress", "shippingaddress"],
  city: ["deliverycity", "destination", "receivercity", "recipientcity"],
  product: ["productname", "productdescription", "productdetails", "itemname", "itemdescription", "items", "productquantity", "productqty", "productsquantity", "productandquantity", "productandqty", "itemquantity", "itemqty"],
  weight: ["weightkg", "weightkgs", "weightinkg", "weightg", "weightgm", "weightgrams", "weightingrams"],
  cod: ["codamountpkr", "codamountrs", "amountreceivable", "valuepayableamount"],
};
export const DISPATCH = ["dispatchdate", "datedispatched", "dispatchedon", "bookingdate", "datebooked", "bookedon", "shipdate"];
const only = (headers: readonly string[], names: readonly string[], taken: ReadonlySet<string>) => { const found = headers.filter((h) => names.includes(norm(h)) && !taken.has(h)); return found.length === 1 ? found[0] : ""; };

const PHONE = /(?<!\d)(?:\+|00)?(?:92|0)[\s()-]*3(?:[\s()-]*\d){9}(?!\d)/gu, plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""), words = (value: string) => value.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const hasPhone = (value: string) => value.search(PHONE) >= 0;
/** True when this record's product is really its address or a phone number. Judged for each record, so valid products of the same file always stay. */
export function misplacedProduct(row: Order): boolean {
  if (!row.product) return false;
  const value = plain(row.product), address = [row.sourceAddress, row.address].map(plain).some((text) => text.length >= 8 && value.includes(text)), phone = hasPhone(row.product);
  if (!address && !phone) return false;
  const rest = words(row.product.replace(PHONE, " ")), known = new Set(words([row.sourceAddress, row.address, row.name, row.city, row.province, row.landmark].join(" "))), own = rest.filter((word) => known.has(word)).length;
  return phone ? address || own * 2 >= rest.length : own === rest.length;
}
/** Matched columns whose content does not look like the field: phone numbers in a text field, or the delivery address in the product. Such a match is a guess, so the customer decides. */
export function doubtfulColumns(rows: readonly Order[]): Array<"product" | "landmark" | "city" | "province" | "name"> {
  return (["product", "landmark", "city", "province", "name"] as const).filter((key) => {
    const filled = rows.filter((row) => row[key]).slice(0, 500);
    const odd = filled.filter((row) => (key === "product" ? misplacedProduct(row) : hasPhone(row[key]))).length;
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
