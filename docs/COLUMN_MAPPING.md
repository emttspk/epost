# Column mapping (protected, EPOST-007A)

Since EPOST-007B the screen is a two-column table, **ePost Field | Uploaded Column Header**, and shows column headers only: no sample values and nothing from any record. Suggestions come from approved header names alone (below), never from the position of a column or from what it holds. The content rules below can only hold back or refuse a choice; they never make one.

How a customer's columns become fields. Change this only with the owner's approval. Guarded by `tests/column-map.test.ts`, `tests/mapping.mjs` and `tests/protocol-guard.test.ts`.

## Rules

1. **Every upload is confirmed.** After a CSV or XLSX file is chosen, the column screen shows before anything is validated, stored or printed: each field with the chosen column header or "Not in my file", the required fields, the warnings, and the worksheet choice. Only **Confirm columns** builds records. The same applies to a tracking or payments file.
2. **Address data is never assigned to a phone or product field automatically.** **A column is judged by its values, not only its name** (`site/column-map.js`, first 200 non-empty values). A column that does not suit a field is not suggested for it, and the reason is shown.
3. **Refused** (no tick overrides it): text such as names or addresses in Mobile 1, Mobile 2 or WhatsApp; text or phone numbers as an amount; phone numbers or addresses as the article number; phone numbers as the address; one column in two fields. Only the three contact fields may share a column, with a tick.
4. **Needs a tick:** a Product column that is mostly addresses or phone numbers, and other doubtful matches.
5. **Nothing is guessed to fill a gap.** An optional field without a suitable column stays blank. A column without a header is ignored: it is never suggested, is listed last as "Column N (no name)" for a customer who wants it, and never answers for an unmapped field.
6. **Saved mappings** are kept in the customer's own account, one for each set of column names (any order), column names only, at most 50. They fill the screen in; the customer still confirms. A saved choice never puts a doubtful column into the product field. A repeated column name is never preselected. The earlier single "last mapping" is no longer read for columns.
7. **Edit mapping** on the dashboard reopens the screen for an imported batch. The file is kept in this browser (never uploaded) until the batch is deleted or the customer signs out; without it the customer chooses the file again, and a file with other records is refused. Fields whose column did not change keep the customer's corrections. The batch keeps its identity, so no duplicate appears. Shipments, payments and complaints already recorded are never changed.
8. **Older batches** (imported before this release) are pointed out on the dashboard until their columns are confirmed.
9. **Payments file:** a column named like the amount to collect (Amount, COD, Value) is never offered as Amount received.

## Approved header names (EPOST-007B)

A column is suggested only when its header is one of these, and only one column of the file is. Letter case, spaces and punctuation are ignored: the first list is compared word by word, the second letter by letter. Adding a name needs the owner's approval; `tests/column-map.test.ts` fails when the code and this table differ.

| Field | Names of the label engine | Further approved names (letters and digits only) |
|---|---|---|
| Sr. no (`serial`) | `Sr. no`, `Sr no`, `Serial no`, `S.no` |  |
| Order ID (`orderId`) | `Order ID`, `Order Number`, `Order No`, `Order Reference/ID` |  |
| Order Date / Month Stamp (`orderDate`) | `Order Date` |  |
| Name (`name`) | `Name`, `Customer Name`, `Consignee Name` | `receivername`, `recipientname`, `receiver`, `recipient`, `consignee`, `addressee` |
| consigneeEmail (`email`) | `consigneeEmail`, `Email`, `Email Address` |  |
| Mobile 1 (`phone`) | `Mobile 1`, `Cell #`, `Cell`, `Phone`, `Contact Number`, `Mobile` | `mobile1`, `cell1`, `phone1`, `mobilenumber1`, `contactnumber1`, `cellno`, `cellnumber`, `mobileno`, `mobilenumber`, `phoneno`, `phonenumber`, `contactno`, `receiverphone`, `recipientphone` |
| Mobile 2 (`mobile2`) | `Mobile 2`, `Cell 2`, `Phone 2`, `Contact Number 2` | `cellno2`, `mobileno2`, `mobilenumber2`, `phoneno2`, `phonenumber2`, `contact2`, `contactno2`, `alternatenumber`, `alternatemobile`, `alternatecontact` |
| WhatsApp number (`whatsapp`) | `WhatsApp Number`, `WhatsApp`, `WhatsApp No`, `WhatsApp #` | `whatsappmobile`, `whatsappcontact` |
| Weight (g) (`weight`) | `Weight (g)`, `Weight (grams)`, `Weight grams`, `Weight in grams`, `Weight (kg)`, `Weight kg`, `Weight in kg` | `weightkg`, `weightkgs`, `weightinkg`, `weightg`, `weightgm`, `weightgrams`, `weightingrams` |
| Address (`address`) | `Address`, `Delivery Address`, `Full Delivery Address` | `fulladdress`, `receiveraddress`, `recipientaddress`, `consigneeaddress`, `shippingaddress` |
| Facebook Name (`facebookName`) | `Facebook Name` |  |
| Tracking Number (`tracking`) | `Tracking Number`, `Tracking`, `Consignment Number` | `trackingno`, `trackingid`, `articlenumber`, `articleno`, `articleid`, `article`, `consignmentno`, `barcodenumber`, `barcodeno` |
| Amount to collect (VPL, VPP, COD) (`cod`) | `COD`, `VPL COD`, `COD Amount`, `Declared Amount`, `VPP COD` | `codamountpkr`, `codamountrs`, `amountreceivable`, `valuepayableamount` |
| Product (`product`) | `Product`, `Products`, `Item`, `Product/Quantity`, `Product / Qty` | `productname`, `productdescription`, `productdetails`, `itemname`, `itemdescription`, `items`, `productquantity`, `productqty`, `productsquantity`, `productandquantity`, `productandqty`, `itemquantity`, `itemqty` |
| City (`city`) | `City`, `Destination City` | `deliverycity`, `destination`, `receivercity`, `recipientcity` |
| Province (`province`) | `Province`, `State` |  |
| Near by (`landmark`) | `Nearby Landmark`, `Near by`, `Landmark`, `Nearby Famous Place` |  |
| Reforward (`reforward`) | `Reforward`, `Re-forward` | A value of yes prints the sender's re-delivery request on the back of that record's VPL, VPP or COD money order |
| Dispatch date | | `dispatchdate`, `datedispatched`, `dispatchedon`, `bookingdate`, `datebooked`, `bookedon`, `shipdate` |

Weight is stored in grams. The unit must be in the column name or in the value; a plain Weight column chosen by hand is not converted and the record says so.
