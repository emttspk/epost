// Shared PDF content-stream measurement helpers for the label audits (synthetic PDFs only).
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";
export const PT = 25.4 / 72;
// ---- minimal content-stream interpreter for pdf-lib output (q/Q/cm/re/m/l/c/h/paint ops, BT Tf Td Tm Tj) ----
export function multiply(a, b) { return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]; }
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function tokenize(text) {
  const out = []; const re = /\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>|\/[^\s/\[\]()<>]+|\[|\]|[^\s/\[\]()<>]+/g; let m;
  while ((m = re.exec(text))) out.push(m[0]); return out;
}
export function interpret(text, helv, helvB) {
  const t = tokenize(text), stack = [], paths = [], texts = [];
  let ctm = [1, 0, 0, 1, 0, 0], gs = [], cur = [], lw = 1, fill = "0", font = { size: 0, bold: false }, tm = [1, 0, 0, 1, 0, 0], lm = tm;
  const nums = []; let name = null; let lastColor = [0, 0, 0];
  const flush = (paint) => { if (cur.length) { const xs = cur.map((p) => p[0]), ys = cur.map((p) => p[1]); paths.push({ paint, lw: lw * Math.hypot(ctm[0], ctm[1]), x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), color: lastColor.slice() }); } cur = []; };
  for (const tok of t) {
    if (/^-?\d*\.?\d+(?:e-?\d+)?$/i.test(tok)) { nums.push(Number(tok)); continue; }
    if (tok.startsWith("/")) { name = tok; continue; }
    if (tok.startsWith("<") || tok.startsWith("(") || tok === "[" || tok === "]") { nums.push(tok); continue; }
    switch (tok) {
      case "q": gs.push({ ctm: ctm.slice(), lw }); break;
      case "Q": { const s = gs.pop(); if (s) { ctm = s.ctm; lw = s.lw; } break; }
      case "cm": ctm = multiply(nums.slice(-6), ctm); break;
      case "w": lw = nums.at(-1); break;
      case "rg": lastColor = nums.slice(-3); break;
      case "g": lastColor = [nums.at(-1), nums.at(-1), nums.at(-1)]; break;
      case "re": { const [x, y, w, h] = nums.slice(-4); cur.push(apply(ctm, x, y), apply(ctm, x + w, y), apply(ctm, x + w, y + h), apply(ctm, x, y + h)); break; }
      case "m": case "l": cur.push(apply(ctm, nums.at(-2), nums.at(-1))); break;
      case "c": { const n = nums.slice(-6); cur.push(apply(ctm, n[0], n[1]), apply(ctm, n[2], n[3]), apply(ctm, n[4], n[5])); break; }
      case "v": case "y": { const n = nums.slice(-4); cur.push(apply(ctm, n[0], n[1]), apply(ctm, n[2], n[3])); break; }
      case "S": case "s": flush("stroke"); break;
      case "f": case "F": case "f*": flush("fill"); break;
      case "B": case "B*": case "b": case "b*": flush("both"); break;
      case "n": cur = []; break;
      case "BT": tm = [1, 0, 0, 1, 0, 0]; lm = tm; break;
      case "Tf": font = { size: nums.at(-1), bold: name === "/F2" || /bold/i.test(String(name)) }; break;
      case "Td": lm = multiply([1, 0, 0, 1, nums.at(-2), nums.at(-1)], lm); tm = lm; break;
      case "Tm": tm = nums.slice(-6); lm = tm; break;
      case "Tj": { const s = nums.at(-1); let str = ""; if (s.startsWith("<")) { const hex = s.slice(1, -1).replace(/\s/g, ""); for (let i = 0; i < hex.length; i += 2) str += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16)); } else str = s.slice(1, -1);
        const m = multiply(tm, ctm); const [x, y] = apply(m, 0, 0); texts.push({ x, y, size: font.size * Math.hypot(m[0], m[1]), str, bold: font.bold }); break; }
      default: break;
    }
    nums.length = 0;
  }
  return { paths, texts };
}

export let helvBold;
export async function pdfPages(bytes) {
  helvBold = await (await PDFDocument.create()).embedFont(StandardFonts.HelveticaBold);
  const pdf = await PDFDocument.load(bytes), helv = await pdf.embedFont(StandardFonts.Helvetica), helvB = await pdf.embedFont(StandardFonts.HelveticaBold);
  return pdf.getPages().map((page) => {
    const fontMap = page.node.Resources()?.lookup(PDFName.of("Font"));
    const names = {}; fontMap?.entries().forEach(([k, ref]) => { const f = pdf.context.lookup(ref); names[k.asString()] = /Bold/i.test(String(f.get(PDFName.of("BaseFont")))); });
    const contents = page.node.Contents(); const refs = contents.asArray ? contents.asArray() : [contents];
    let text = ""; for (const r of refs) { const s = pdf.context.lookup(r); text += Buffer.from(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents()).toString("latin1") + "\n"; }
    const { width, height } = page.getSize(); const res = interpret(text); res.texts.forEach((x) => { x.bold = x.bold; });
    return { widthMm: width * PT, heightMm: height * PT, ...res, names };
  });
}
export const r3 = (v) => Math.round(v * 1000) / 1000;

