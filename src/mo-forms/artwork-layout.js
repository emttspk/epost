// Owner, 2027-01-02: how the supplied forms are drawn around the two party blocks and the bottom of the reverse. The artwork files are not
// changed; these are the only alterations, shared by the screen and print (render.ts) and the PDF backgrounds (scripts/render-mo-artwork.mjs).
// A form without these parts is returned unchanged.

/** Width of the Urdu label beside each party block, px on the form page. The bracket stands against it and the ruled lines get the rest. */
const LABEL_PX = 70;
const toMm = (px) => Math.round(((px * 25.4) / 96) * 10) / 10;
/** How much longer the party lines become: the supplied label was 118 px (M.O.B 112 px) and the space beside the bracket is narrower. */
export const PARTY_GAIN_MM = Object.freeze({ vp: toMm(118 - LABEL_PX + 2), cod: toMm(118 - LABEL_PX + 2), mob: toMm(112 - LABEL_PX + 5) });

// The sender's wording unchanged, on narrower lines so that its label is no wider than the receiver's.
const SENDER = /<div>بھیجنے والے کا نام،<\/div>\s*<div>مکمل پتہ، ٹیلیفون نمبر،<\/div>\s*<div>شناختی کارڈ نمبر اور<\/div>\s*<div>رشتہ داری\/تعلق، ذریعہ آمدن،<\/div>\s*<div>رقم بھیجنے کی وجہ<\/div>/gu;
const SENDER_LINES = ["بھیجنے والے کا نام،", "مکمل پتہ، ٹیلیفون", "نمبر، شناختی کارڈ", "نمبر اور رشتہ داری/", "تعلق، ذریعہ آمدن،", "رقم بھیجنے کی وجہ"]
  .map((line) => `<div style="line-height:1.4;font-size:104%">${line}</div>`).join("");

// The price note and the printer's line stand at the very bottom of the paper. The form is drawn at 95.45 % from the top, which leaves about
// 9.5 mm below it, so these lines hang just under the form's own box and end about 5 mm from the edge of the sheet.
const BOTTOM = "position:absolute;bottom:-18px";
/** Height of the PDF background pages: the 210 mm form and the lines hanging below it. */
export const ARTWORK_PAGE_MM = 216;
// Smaller than supplied (owner, 2027-01-02): the printer's line 7 px, the price note 8 px.
function footer(section) {
  if (!section.includes("Pakistan Post Foundation")) return section;
  return section
    .replace(/font-size:9px(?=;font-style:italic;font-weight:700[^>]*>Pakistan Post Foundation)/u, "font-size:7px")
    .replace(/font-size:12px(?=;font-weight:500;margin-top:auto;padding-top:24px)/u, "font-size:8px")
    .replace(/font-size:9\.5px(?=;order:2;white-space:nowrap)/u, "font-size:8px")
    .replace(/^<section class="page" style="(position:relative;)?/u, '<section class="page" style="position:relative;overflow:visible;')
    .replace("margin-top:auto;padding-top:24px", `${BOTTOM};right:22px`)
    .replace(/margin-top:(?:-15px;align-self:flex-start|8px)(?=">Pakistan Post Foundation)/u, `${BOTTOM};left:20px`)
    .replace(/justify-content:space-between;align-items:flex-end;margin-top:auto(?="><div dir="rtl")/u, `justify-content:space-between;align-items:flex-end;${BOTTOM};left:25px;right:25px`);
}

/** @param {string} section one <section> page of a supplied form */
export function layoutArtwork(section) {
  return footer(section)
    .replace(/width:1(?:18|12)px;white-space:nowrap/gu, `width:${LABEL_PX}px;white-space:nowrap;font-size:104%`)
    .replace(SENDER, SENDER_LINES)
    .replace(/margin:\s*0 3px 0 5px/gu, "margin:0 1px 0 5px")
    .replace(/margin:0 6px(?=;[^>]*><span style="display:inline-block;transform:scaleY\(5\.3\))/gu, "margin:0 1px 0 6px")
    .replace(/transform:scaleY\(5\.3\)/gu, "transform:scaleY(4.2)"); // the two M.O.B brackets ran into each other
}
