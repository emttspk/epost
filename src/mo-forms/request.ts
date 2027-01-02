/**
 * The re-delivery request (owner, 2027-01-02): the SENDER's own request to the delivery postmaster, printed on the back of a VPL, VPP or COD
 * money order when the uploaded record says «yes» under Reforward. It is signed with the seller's name and must stay recognisably the sender's:
 * it never carries a postal office heading, reference number or official's signature, and states nothing the seller has not seen happen.
 */
export type RedeliveryRequest = Readonly<{ form: "vp" | "cod"; article: string; date: string; seller: string }>;

export const wantsRequest = (value: string | undefined) => (value ?? "").trim().toLowerCase() === "yes";

/** Isolates Latin text inside an Urdu line. */
const ltr = (value: string) => `\u2066${value}\u2069`;

export type RequestLine = Readonly<{ role: "heading" | "subject" | "body" | "from"; text: string }>;
export function requestText(r: RedeliveryRequest): Readonly<{ date: string; lines: readonly RequestLine[] }> {
  const article = r.form === "cod" ? "سی او ڈی آرٹیکل" : "وی پی آرٹیکل";
  return {
    date: `تاریخ: ${ltr(r.date)}`,
    lines: [
      { role: "heading", text: "بخدمت جناب پوسٹ ماسٹر صاحب، ڈیلیوری پوسٹ آفس" },
      { role: "subject", text: `عنوان: ${article} ${ltr(r.article)} کی دوبارہ ڈیلیوری کی درخواست` },
      { role: "body", text: `جنابِ عالی! گزارش ہے کہ مذکورہ ${article} مکتوب الیہ کو ڈیلیور ہوئے بغیر واپس آ گیا ہے۔ آپ سے درخواست ہے کہ اسے دوبارہ ڈیلیوری کے لیے متعلقہ ڈاکیے کے سپرد فرمایا جائے اور ڈیلیوری سے پہلے سامنے درج ٹیلیفون نمبر پر مکتوب الیہ سے رابطہ کر لیا جائے۔` },
      { role: "body", text: "اگر دوبارہ کوشش کے باوجود ڈیلیوری ممکن نہ ہو تو آرٹیکل پر واضح اور مکمل وجہ، تاریخ، دستخط اور ڈاکیے یا پوسٹ ماسٹر کے موبائل نمبر کے ساتھ درج فرما کر واپس ارسال کریں، تاکہ نامکمل ریمارکس کی وجہ سے مزید تاخیر نہ ہو۔ آپ کی فوری توجہ اور تعاون کا شکریہ۔" },
      { role: "from", text: `منجانب: ${ltr(r.seller)}` },
    ],
  };
}

/** Where it sits on the 148 x 210 form, below the fold line of each back page (mm), and its type. */
export const REQUEST_BOX = Object.freeze({ left: 7.3, width: 133.4, top: Object.freeze({ vp: 155.3, cod: 157 }), bottom: 208 });
export const REQUEST_TYPE = Object.freeze({
  heading: Object.freeze({ mm: 4.43, line: 1.5, after: 0.55 }), subject: Object.freeze({ mm: 3.27, line: 1.64, after: 0.55 }),
  body: Object.freeze({ mm: 3.27, line: 1.64, after: 0.55 }), from: Object.freeze({ mm: 3.27, line: 1.64, after: 0 }),
});
