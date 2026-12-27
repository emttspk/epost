/** The approved Money Orders layout (14 fields, the layout behind tests/fixtures/mo-reference). Used unless this browser holds a calibrated layout. */
import { loadMoLayout, validateMoLayout, type MoLayout } from "../mo/layout";

const FIELDS: ReadonlyArray<readonly [string, number, number, number, number, number, boolean, string, boolean]> = [
  ["tracking", 91.53136, 42.75603, 36, 5.6, 11, true, "left", false], ["declaredPrincipal", 13.76159, 44.01608, 43.36996, 12.23327, 26.5, true, "center", false],
  ["senderName", 7.65, 112.8, 100.72, 4.8, 12, true, "left", false], ["senderAddress", 7.65, 118.59731, 100.72, 4.8, 10, true, "left", false],
  ["name", 7.65, 85.78, 100.72, 4.8, 10, false, "left", true], ["address", 7.65, 91.82665, 102.14836, 12.90402, 7.5, false, "left", true],
  ["declaredPrincipal", 87.17705, 151.85334, 41.42332, 3.04002, 9, false, "center", false], ["tracking", 39.22, 174.67, 89.61, 4.8, 9, true, "center", false],
  ["phone", 59.80969, 183.05864, 28.81312, 4.8, 9, true, "left", false], ["sourceAmount", 86.00376, 168.494, 37.43994, 4.21334, 10, true, "left", false],
  ["name", 39.65998, 178.27735, 67.5, 4.8, 10, false, "left", false], ["senderCnic", 8.18251, 131, 42, 5, 10, false, "left", false],
  ["senderName", 2.80483, 180.98287, 33.11459, 9.99196, 17, false, "center", true], ["tracking", 0, 191.70407, 41.28752, 7.748, 13, false, "center", false],
];
export const APPROVED_MO_LAYOUT: MoLayout = validateMoLayout({ version: 2, partyPositionVersion: 2, fields: FIELDS.map(([source, xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap], i) => ({ id: `approved_${i + 1}`, source, face: "front", xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap })) });
export function moLayoutInUse(storage: Pick<Storage, "getItem">): MoLayout { const saved = loadMoLayout(storage); return saved.fields.length ? saved : APPROVED_MO_LAYOUT; }
