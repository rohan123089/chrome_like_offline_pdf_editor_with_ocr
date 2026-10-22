/**
 * Save engine: the editor's objects as real, editable PDF annotations (pdf-lib + fontkit).
 *
 * Every annotation written here carries /NM (ope:<id>) and /OPEData (the editor record as JSON),
 * so reopening restores the exact editable object, while Chrome/Acrobat/Notability draw the
 * appearance stream. The document gets /OPEDocId in its Info dictionary and the study deck as
 * the attachment ope-study.json.
 *
 * Coordinates: editor records live in "view space" — page points at scale 1 with the page's
 * effective rotation applied (pdf.js viewport convention, y down). Linked notes (recorder
 * transcripts) ride along as the attachment ope-links.json. Appearances are drawn in
 * box-local, view-aligned units and placed with a form /Matrix, so text stays upright on
 * rotated pages and matches the screen.
 *
 * Environment-agnostic: callers pass the PDFLib namespace and fontkit (worker, page, or Node tests).
 */

import { TEXT_PAD, CHANGETEXT_PAD, LINE_HEIGHT, textPadFor, wrapLines } from "./textLayout.js";
import { DEFAULT_MARKUP_COLOR, PDF_MARKUP_SUBTYPE, isLineMarkup, markupKind, markupPath } from "./textMarkup.js";
import { writeOutline } from "./outlineTree.js";

export { TEXT_PAD, CHANGETEXT_PAD, LINE_HEIGHT, wrapLines };
export const OPE_NM_PREFIX = "ope:";
export const STUDY_ATTACHMENT = "ope-study.json";
export const DOC_ID_KEY = "OPEDocId";
export const LINKS_ATTACHMENT = "ope-links.json";
const OUR_ATTACHMENTS = new Set([STUDY_ATTACHMENT, LINKS_ATTACHMENT]);

const MARKERS = ["OPEData", DOC_ID_KEY, STUDY_ATTACHMENT, LINKS_ATTACHMENT].map((s) => Uint8Array.from(s, (c) => c.charCodeAt(0)));

function toU8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new Uint8Array(bytes || 0);
}

function indexOfBytes(hay, needle) {
  const first = needle[0];
  let from = 0;
  while (from <= hay.length - needle.length) {
    const i = hay.indexOf(first, from);
    if (i < 0 || i > hay.length - needle.length) return -1;
    let ok = true;
    for (let k = 1; k < needle.length; k++) {
      if (hay[i + k] !== needle[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
    from = i + 1;
  }
  return -1;
}

/** Cheap pre-check before a full parse. We always save without object streams, so markers stay greppable. */
export function hasOpeMarkers(bytes) {
  const u8 = toU8(bytes);
  return MARKERS.some((m) => indexOfBytes(u8, m) >= 0);
}

const ENCRYPT_KEY = Uint8Array.from("/Encrypt", (c) => c.charCodeAt(0));

/**
 * True for encrypted PDFs, including owner-password-only files that open without a prompt.
 * The trailer (or xref stream dictionary) holding /Encrypt is never compressed, so a byte scan finds it.
 */
export function isEncryptedPdf(bytes) {
  return indexOfBytes(toU8(bytes), ENCRYPT_KEY) >= 0;
}

/* ------------------------------------------------------------------ geometry */

export function normRotation(deg) {
  const r = ((Math.round(Number(deg) / 90) * 90) % 360 + 360) % 360;
  return r;
}

/** Intersection of CropBox and MediaBox as [x1, y1, x2, y2] (pdf.js `page.view`). */
export function pageViewBox(page) {
  const m = page.getMediaBox();
  let c = m;
  try {
    c = page.getCropBox();
  } catch {
    /* no crop box */
  }
  const x1 = Math.max(Math.min(m.x, m.x + m.width), Math.min(c.x, c.x + c.width));
  const y1 = Math.max(Math.min(m.y, m.y + m.height), Math.min(c.y, c.y + c.height));
  const x2 = Math.min(Math.max(m.x, m.x + m.width), Math.max(c.x, c.x + c.width));
  const y2 = Math.min(Math.max(m.y, m.y + m.height), Math.max(c.y, c.y + c.height));
  if (x2 - x1 < 1 || y2 - y1 < 1) return [m.x, m.y, m.x + m.width, m.y + m.height];
  return [x1, y1, x2, y2];
}

/** pdf.js PageViewport transform at scale 1 (PDF user space → view space). */
export function viewTransform(viewBox, rotation) {
  const [x1, y1, x2, y2] = viewBox;
  switch (normRotation(rotation)) {
    case 90:
      return [0, 1, 1, 0, -y1, -x1];
    case 180:
      return [-1, 0, 0, 1, x2, -y1];
    case 270:
      return [0, -1, -1, 0, y2, x2];
    default:
      return [1, 0, 0, -1, -x1, y2];
  }
}

export function invertMatrix([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** First m1, then m2. */
export function mulMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

export function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function bboxOf(points) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const [x, y] of points) {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x);
    y2 = Math.max(y2, y);
  }
  return [x1, y1, x2, y2];
}

/** Page geometry helper: view space ↔ PDF space for one page. */
export function pageGeometry(page, viewRotation = 0) {
  const pageRot = normRotation(page.getRotation?.().angle || 0);
  const rotation = normRotation(pageRot + Number(viewRotation || 0));
  const viewBox = pageViewBox(page);
  const toView = viewTransform(viewBox, rotation);
  const toPdf = invertMatrix(toView);
  const w = viewBox[2] - viewBox[0];
  const h = viewBox[3] - viewBox[1];
  const swap = rotation === 90 || rotation === 270;
  return {
    rotation,
    toView,
    toPdf,
    viewWidth: swap ? h : w,
    viewHeight: swap ? w : h,
    /** Box-local (u right, v up, view-aligned) → PDF. */
    boxMatrix(x, y, bw, bh) {
      return mulMatrix([1, 0, 0, -1, x, y + bh], toPdf);
    },
    pdfPoint(vx, vy) {
      return applyMatrix(toPdf, vx, vy);
    },
  };
}

/* ------------------------------------------------------------------ text layout */

/** Baseline offset of the first line from the top of the content box, CSS line-box style. */
export function firstBaseline(fontSize, ascent, descent, lineHeight = LINE_HEIGHT) {
  return ((lineHeight + ascent - descent) / 2) * fontSize;
}

/* ------------------------------------------------------------------ colors & numbers */

export function parseColor(css, fallback = [0, 0, 0]) {
  const s = String(css || "").trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return m[1].split("").map((h) => parseInt(h + h, 16) / 255);
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (m) return [m[1], m[2], m[3]].map((v) => Math.min(1, Number(v) / 255));
  return fallback;
}

const num = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};
const rgbOp = (c, stroke = false) => `${c.map(num).join(" ")} ${stroke ? "RG" : "rg"}`;

function strokeWidthForPressure(base, p) {
  const pressure = Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0.5;
  return base * (0.35 + 0.8 * pressure);
}

function dataUrlBytes(dataUrl) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(dataUrl || ""));
  if (!m) return null;
  const isB64 = Boolean(m[2]);
  const payload = m[3];
  let bin;
  if (isB64) {
    if (typeof atob === "function") bin = atob(payload);
    else bin = Buffer.from(payload, "base64").toString("binary");
  } else {
    bin = decodeURIComponent(payload);
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { mime: (m[1] || "").toLowerCase(), bytes: out };
}

/* ------------------------------------------------------------------ record encoding */

/**
 * /OPEData as an ASCII literal string: non-ASCII becomes JSON \u escapes, so it's 1 byte per
 * character instead of the 4 hex digits per character of PDFHexString.fromText (UTF-16). Image
 * records carry the whole data URL, so that difference is megabytes per pasted screenshot.
 * PDFDocEncoding equals ASCII here, so older readers (the tablet's PDFBox) decode it unchanged.
 */
export function encodeRecordString(PDFLib, json) {
  const ascii = String(json).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return PDFLib.PDFString.of(ascii.replace(/[\\()]/g, "\\$&"));
}

const CHUNK = 0x4000;

function charCodesToString(codes) {
  let out = "";
  for (let i = 0; i < codes.length; i += CHUNK) out += String.fromCharCode.apply(null, codes.subarray(i, i + CHUNK));
  return out;
}

/**
 * Text of a PDF string object of any length. pdf-lib's decodeText spreads every character into one
 * call (String.fromCodePoint.apply), which overflows the stack past ~100k characters.
 */
export function decodeLongText(PDFLib, obj) {
  if (!(obj instanceof PDFLib.PDFString || obj instanceof PDFLib.PDFHexString)) return "";
  const bytes = obj.asBytes();
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const units = new Uint16Array((bytes.length - 2) >> 1);
    for (let i = 0; i < units.length; i++) units[i] = (bytes[2 + i * 2] << 8) | bytes[3 + i * 2];
    return charCodesToString(units);
  }
  if (bytes.every((b) => b < 0x80)) return charCodesToString(bytes);
  return obj.decodeText();
}

/* ------------------------------------------------------------------ writer */

const TEXT_TYPES = new Set(["text", "note", "changetext"]);

function fontKey(ann) {
  return `${ann.bold ? "b" : ""}${ann.italic ? "i" : ""}` || "r";
}

/**
 * @param {{
 *   PDFLib: any, fontkit: any, baseBytes: ArrayBuffer|Uint8Array, annotations: object[],
 *   docId?: string, studyDeck?: object|null, viewRotation?: number,
 *   fonts?: { regular?: ArrayBuffer, bold?: ArrayBuffer, italic?: ArrayBuffer, boldItalic?: ArrayBuffer },
 *   modDate?: Date,
 *   flatten?: boolean,  // bake appearances into page content (Export flattened copy); fields stay fillable
 *   outline?: object[]|null,  // edited bookmarks (core/outlineTree.js) replacing the file's; null keeps it
 * }} opts
 * @returns {Promise<{ bytes: Uint8Array, warnings: { missingGlyphs: number, skipped: string[] } }>}
 */
export async function writeOpeFile(opts) {
  const { PDFLib, fontkit, baseBytes, annotations = [], docId = "", studyDeck = null, links = null, viewRotation = 0, fonts = {}, flatten = false, fast = false, outline = null } = opts;
  const { PDFDocument, PDFName, PDFString, PDFHexString, PDFArray } = PDFLib;
  const doc = await PDFDocument.load(toU8(baseBytes), { updateMetadata: false, ...loadSpeed(fast) });
  if (fontkit) doc.registerFontkit(fontkit);
  if (Array.isArray(outline)) {
    writeOutline(PDFLib, doc, outline);
    removeUnreachableObjects(PDFLib, doc);
  }
  const ctx = doc.context;
  const pages = doc.getPages();
  const warnings = { missingGlyphs: 0, skipped: [] };
  const now = opts.modDate instanceof Date ? opts.modDate : new Date();
  const pdfDate = PDFString.fromDate(now);

  const fontCache = new Map();
  async function getFont(ann) {
    const key = fontKey(ann);
    if (fontCache.has(key)) return fontCache.get(key);
    const src = { r: fonts.regular, b: fonts.bold, i: fonts.italic, bi: fonts.boldItalic }[key] || fonts.regular;
    let font;
    if (src && fontkit) {
      font = await doc.embedFont(toU8(src), { subset: true });
    } else {
      const S = PDFLib.StandardFonts;
      font = await doc.embedFont(
        { r: S.Helvetica, b: S.HelveticaBold, i: S.HelveticaOblique, bi: S.HelveticaBoldOblique }[key] || S.Helvetica,
      );
    }
    fontCache.set(key, font);
    return font;
  }

  /** Replace characters the font can't draw with a visible box so nothing vanishes silently. */
  function safeText(font, text) {
    const raw = String(text ?? "");
    const fk = font.embedder?.font;
    if (fk?.hasGlyphForCodePoint) {
      let missing = 0;
      const box = fk.hasGlyphForCodePoint(0x25a1) ? "\u25a1" : "?";
      const out = Array.from(raw)
        .map((ch) => {
          const cp = ch.codePointAt(0);
          if (cp === 10 || cp === 13 || cp === 9 || fk.hasGlyphForCodePoint(cp)) return ch;
          missing += 1;
          return box;
        })
        .join("");
      warnings.missingGlyphs += missing;
      return out;
    }
    try {
      font.encodeText(raw);
      return raw;
    } catch {
      const cleaned = raw.replace(/[^\t\n\r\x20-\x7E\xA0-\xFF]/g, "?");
      warnings.missingGlyphs += Array.from(raw).length - Array.from(raw.replace(/[^\t\n\r\x20-\x7E\xA0-\xFF]/g, "")).length;
      return cleaned;
    }
  }

  function fontMetrics(font) {
    const fk = font.embedder?.font;
    if (fk?.unitsPerEm) return { ascent: fk.ascent / fk.unitsPerEm, descent: Math.abs(fk.descent) / fk.unitsPerEm };
    return { ascent: 0.718, descent: 0.207 };
  }

  function appearance(boxW, boxH, matrix, ops, resources = {}) {
    const stream = ctx.flateStream(ops, {
      Type: "XObject",
      Subtype: "Form",
      FormType: 1,
      BBox: [0, 0, Math.max(0.01, boxW), Math.max(0.01, boxH)],
      Matrix: matrix,
      Resources: resources,
    });
    return ctx.register(stream);
  }

  function gsDict(opacity, blend) {
    const d = { Type: "ExtGState" };
    if (opacity != null && opacity < 1) {
      d.CA = opacity;
      d.ca = opacity;
    }
    if (blend) d.BM = blend;
    return d;
  }

  function baseAnnotDict(ann, subtype, rect, apRef, extra = {}) {
    const dict = ctx.obj({
      Type: "Annot",
      Subtype: subtype,
      Rect: rect,
      F: 4,
      AP: { N: apRef },
      ...extra,
    });
    dict.set(PDFName.of("NM"), PDFString.of(`${OPE_NM_PREFIX}${ann.id}`));
    dict.set(PDFName.of("M"), pdfDate);
    if (ann.author) dict.set(PDFName.of("T"), PDFHexString.fromText(String(ann.author)));
    return dict;
  }

  function tagWithData(dict, ann, geom, extra = null) {
    if (flatten) {
      dict.delete(PDFName.of("NM"));
      return;
    }
    const record = { ...ann, ...extra, _viewRotation: geom.rotation, _v: 1 };
    dict.set(PDFName.of("OPEData"), encodeRecordString(PDFLib, JSON.stringify(record)));
  }

  /** Flatten mode: draw the appearance into the page content instead of adding an annotation. */
  function bakeAppearance(page, dict) {
    const ap = dict.lookup(PDFName.of("AP"));
    const apRef = ap?.get?.(PDFName.of("N"));
    if (!apRef) return null;
    // The appearance /Matrix already maps its box onto /Rect, so it's drawn in page space as-is.
    const key = page.node.newXObject("OpeAp", apRef);
    const stream = ctx.flateStream(`q\n${key.toString()} Do\nQ\n`);
    page.node.addContentStream(ctx.register(stream));
    return apRef;
  }

  function addAnnot(page, dict) {
    if (flatten) return bakeAppearance(page, dict);
    const ref = ctx.register(dict);
    page.node.addAnnot(ref);
    return ref;
  }

  for (const ann of annotations) {
    const page = pages[(Number(ann.page) || 0) - 1];
    if (!page) {
      warnings.skipped.push(ann.id);
      continue;
    }
    const geom = pageGeometry(page, viewRotation);
    const x = Number(ann.x) || 0;
    const y = Number(ann.y) || 0;
    const w = Math.max(1, Number(ann.w) || 1);
    const h = Math.max(1, Number(ann.h) || 1);
    const M = geom.boxMatrix(x, y, w, h);
    const rect = bboxOf([applyMatrix(M, 0, 0), applyMatrix(M, w, 0), applyMatrix(M, 0, h), applyMatrix(M, w, h)]);

    try {
      if (TEXT_TYPES.has(ann.type)) {
        const font = await getFont(ann);
        const size = Math.max(4, Number(ann.fontSize) || 16);
        const pad = textPadFor(ann.type);
        const color = parseColor(ann.color, [0.07, 0.09, 0.16]);
        const text = safeText(font, ann.text);
        const lines = wrapLines(text, w - pad * 2, (s) => font.widthOfTextAtSize(s, size));
        const { ascent, descent } = fontMetrics(font);
        const base = firstBaseline(size, ascent, descent);
        let ops = "q\n";
        if (ann.type === "note") ops += `${rgbOp([1, 0.97, 0.55])}\n0 0 ${num(w)} ${num(h)} re f\n`;
        if (ann.type === "changetext") ops += `${rgbOp(parseColor(ann.coverColor || "#ffffff", [1, 1, 1]))}\n0 0 ${num(w)} ${num(h)} re f\n`;
        ops += `0 0 ${num(w)} ${num(h)} re W n\nBT\n/F1 ${num(size)} Tf\n${rgbOp(color)}\n`;
        lines.forEach((line, i) => {
          const lw = line ? font.widthOfTextAtSize(line, size) : 0;
          const u = ann.align === "center" ? Math.max(pad, (w - lw) / 2) : ann.align === "right" ? Math.max(pad, w - pad - lw) : pad;
          const v = h - pad - base - i * size * LINE_HEIGHT;
          if (!line) return;
          ops += `1 0 0 1 ${num(u)} ${num(v)} Tm\n${font.encodeText(line).toString()} Tj\n`;
        });
        ops += "ET\nQ\n";
        const ap = appearance(w, h, M, ops, { Font: { F1: font.ref } });
        const dict = baseAnnotDict(ann, "FreeText", rect, ap, {
          DA: PDFString.of(`/Helv ${num(size)} Tf ${color.map(num).join(" ")} rg`),
          BS: { W: 0 },
        });
        dict.set(PDFName.of("Contents"), PDFHexString.fromText(String(ann.text || "")));
        if (ann.type === "note") dict.set(PDFName.of("IC"), ctx.obj([1, 0.97, 0.55]));
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if (isLineMarkup(ann)) {
        const kind = markupKind(ann);
        const color = parseColor(ann.color, parseColor(DEFAULT_MARKUP_COLOR));
        const opacity = ann.opacity ?? 1;
        const path = markupPath(kind, w, h);
        const [first, ...rest] = path.points.map(([px, py]) => `${num(px)} ${num(h - py)}`);
        const resources = opacity < 1 ? { ExtGState: { GS1: gsDict(opacity) } } : {};
        const ops = `q\n${opacity < 1 ? "/GS1 gs\n" : ""}${rgbOp(color, true)}\n${num(path.width)} w\n1 j\n${first} m\n${rest.map((p) => `${p} l`).join("\n")}\nS\nQ\n`;
        const ap = appearance(w, h, M, ops, resources);
        const quad = [applyMatrix(M, 0, h), applyMatrix(M, w, h), applyMatrix(M, 0, 0), applyMatrix(M, w, 0)].flat();
        const dict = baseAnnotDict(ann, PDF_MARKUP_SUBTYPE[kind], rect, ap, { C: color, CA: opacity, QuadPoints: quad });
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if (ann.type === "highlight") {
        const color = parseColor(ann.color, [1, 0.92, 0]);
        const opacity = ann.opacity ?? 0.35;
        const ops = `q\n/GS1 gs\n${rgbOp(color)}\n0 0 ${num(w)} ${num(h)} re f\nQ\n`;
        const ap = appearance(w, h, M, ops, { ExtGState: { GS1: gsDict(opacity, "Multiply") } });
        const quad = [applyMatrix(M, 0, h), applyMatrix(M, w, h), applyMatrix(M, 0, 0), applyMatrix(M, w, 0)].flat();
        const dict = baseAnnotDict(ann, "Highlight", rect, ap, { C: color, CA: opacity, QuadPoints: quad });
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if (ann.type === "drawing" && Array.isArray(ann.points) && ann.points.length) {
        const color = parseColor(ann.color, ann.highlighter ? [1, 0.92, 0] : [0.06, 0.09, 0.16]);
        const base = Number(ann.stroke) || (ann.highlighter ? 14 : 3);
        const local = ann.points.map((p) => [Number(p.x) - x, y + h - Number(p.y), p.p]);
        let ops = "q\n1 J 1 j\n";
        const resources = {};
        if (ann.highlighter) {
          resources.ExtGState = { GS1: gsDict(ann.opacity ?? 0.38, "Multiply") };
          ops += `/GS1 gs\n${rgbOp(color, true)}\n${num(base)} w\n`;
          const pts = local.length === 1 ? [local[0], [local[0][0] + 0.01, local[0][1]]] : local;
          ops += `${num(pts[0][0])} ${num(pts[0][1])} m\n`;
          for (let i = 1; i < pts.length; i++) ops += `${num(pts[i][0])} ${num(pts[i][1])} l\n`;
          ops += "S\n";
        } else {
          if (ann.opacity != null && ann.opacity < 1) {
            resources.ExtGState = { GS1: gsDict(ann.opacity) };
            ops += "/GS1 gs\n";
          }
          ops += `${rgbOp(color, true)}\n${rgbOp(color)}\n`;
          if (local.length === 1) {
            const r = Math.max(0.5, strokeWidthForPressure(base, local[0][2] ?? 0.5) / 2);
            const [cx, cy] = local[0];
            const k = 0.5523 * r;
            ops += `${num(cx + r)} ${num(cy)} m ${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c ${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c ${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c ${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c f\n`;
          } else {
            const pressured = !ann.shape && local.some((p) => Number.isFinite(p[2]) && Math.abs(p[2] - 0.5) > 0.02);
            if (pressured) {
              for (let i = 1; i < local.length; i++) {
                const a = local[i - 1];
                const b = local[i];
                const width = Math.max(0.5, strokeWidthForPressure(base, b[2] ?? a[2] ?? 0.5));
                ops += `${num(width)} w ${num(a[0])} ${num(a[1])} m ${num(b[0])} ${num(b[1])} l S\n`;
              }
            } else {
              ops += `${num(Math.max(0.5, strokeWidthForPressure(base, 0.5)))} w\n${num(local[0][0])} ${num(local[0][1])} m\n`;
              for (let i = 1; i < local.length; i++) ops += `${num(local[i][0])} ${num(local[i][1])} l\n`;
              ops += "S\n";
            }
          }
        }
        ops += "Q\n";
        const ap = appearance(w, h, M, ops, resources);
        const inkList = [ann.points.flatMap((p) => geom.pdfPoint(Number(p.x), Number(p.y)))];
        const extra = { InkList: inkList, C: color, BS: { W: base } };
        if (ann.highlighter) extra.CA = ann.opacity ?? 0.38;
        const dict = baseAnnotDict(ann, "Ink", rect, ap, extra);
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if ((ann.type === "image" || ann.type === "signature") && ann.imageDataUrl) {
        const parsed = dataUrlBytes(ann.imageDataUrl);
        if (!parsed) throw new Error("bad image data");
        let image;
        const isJpeg = /jpe?g/.test(parsed.mime);
        try {
          image = isJpeg ? await doc.embedJpg(parsed.bytes) : await doc.embedPng(parsed.bytes);
        } catch {
          image = isJpeg ? await doc.embedPng(parsed.bytes) : await doc.embedJpg(parsed.bytes);
        }
        const ops = `q\n${num(w)} 0 0 ${num(h)} 0 0 cm\n/Im1 Do\nQ\n`;
        const ap = appearance(w, h, M, ops, { XObject: { Im1: image.ref } });
        const dict = baseAnnotDict(ann, "Stamp", rect, ap, { Name: ann.type === "signature" ? "Approved" : "Draft" });
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if (ann.type === "watermark") {
        const font = await getFont(ann);
        const size = Math.max(6, Number(ann.fontSize) || 48);
        const label = safeText(font, ann.text || "WATERMARK");
        const lw = font.widthOfTextAtSize(label, size);
        const color = parseColor(ann.color, [0.07, 0.09, 0.16]);
        const angle = ((Number(ann.angle ?? -32) || 0) * Math.PI) / 180;
        const cos = Math.cos(-angle);
        const sin = Math.sin(-angle);
        const cx = w / 2;
        const cy = h / 2;
        const tx = cx - (cos * lw) / 2 + (sin * size * 0.35);
        const ty = cy - (sin * lw) / 2 - (cos * size * 0.35);
        const ops = `q\n/GS1 gs\nBT\n/F1 ${num(size)} Tf\n${rgbOp(color)}\n${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${num(tx)} ${num(ty)} Tm\n${font.encodeText(label).toString()} Tj\nET\nQ\n`;
        const ap = appearance(w, h, M, ops, { Font: { F1: font.ref }, ExtGState: { GS1: gsDict(ann.opacity ?? 0.18) } });
        const dict = baseAnnotDict(ann, "Stamp", rect, ap, { Name: "Draft" });
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if (ann.type === "sticker" || ann.type === "redact") {
        const color = ann.type === "redact" ? parseColor(ann.color, [0, 0, 0]) : parseColor(ann.color, [0.78, 0.44, 0.22]);
        const ops = `q\n${rgbOp(color)}\n0 0 ${num(w)} ${num(h)} re f\nQ\n`;
        const ap = appearance(w, h, M, ops);
        const dict = baseAnnotDict(ann, "Square", rect, ap, { C: color, IC: color, BS: { W: 0 } });
        if (ann.type === "redact") dict.set(PDFName.of("Contents"), PDFHexString.fromText("Pending redaction (not applied)"));
        tagWithData(dict, ann, geom);
        addAnnot(page, dict);
      } else if (ann.type === "formtext" || ann.type === "sigfield" || ann.type === "formcheck") {
        await writeFormField(ann, page, geom, rect);
      } else {
        warnings.skipped.push(ann.id);
      }
    } catch (error) {
      warnings.skipped.push(`${ann.id}:${error?.message || error}`);
    }
  }

  async function writeFormField(ann, page, geom, rect) {
    const form = doc.getForm();
    const { rgb, degrees } = PDFLib;
    const [rx1, ry1, rx2, ry2] = rect;
    const box = { x: rx1, y: ry1, width: rx2 - rx1, height: ry2 - ry1 };
    const rotate = degrees((360 - geom.rotation) % 360);
    let field;
    let written = null;
    // Dots would make pdf-lib build a field hierarchy the reader can't cleanly remove.
    const safeId = String(ann.id).replace(/[.\s]/g, "_");
    if (ann.type === "formcheck") {
      field = form.createCheckBox(`ope_check_${safeId}`);
      const s = Math.min(box.width, box.height);
      field.addToPage(page, { x: box.x, y: box.y + (box.height - s) / 2, width: s, height: s, borderWidth: 1.5, borderColor: rgb(0.15, 0.39, 0.92), backgroundColor: rgb(1, 1, 1), rotate });
      if (ann.checked) field.check();
      else field.uncheck();
    } else {
      const font = await getFont({});
      const name = ann.type === "sigfield" ? `ope_sig_${safeId}` : `ope_text_${safeId}`;
      field = form.createTextField(name);
      written = ann.type === "sigfield" ? "" : safeText(font, ann.text || "");
      field.setText(written);
      field.addToPage(page, {
        ...box,
        borderWidth: ann.type === "sigfield" ? 1.5 : 1,
        borderColor: rgb(0.15, 0.39, 0.92),
        backgroundColor: ann.type === "sigfield" ? rgb(0.95, 0.97, 1) : rgb(0.93, 0.96, 1),
        font,
        rotate,
      });
      field.setFontSize(Math.max(6, Number(ann.fontSize) || (ann.type === "sigfield" ? 11 : 13)));
      field.updateAppearances(font);
      if (ann.type === "sigfield") {
        const label = safeText(font, ann.label || "Sign here");
        const size = 9;
        const lw = font.widthOfTextAtSize(label, size) + 4;
        const lh = size * 1.4;
        const lx = Number(ann.x) || 0;
        const ly = (Number(ann.y) || 0) - lh;
        const LM = geom.boxMatrix(lx, ly, lw, lh);
        const lrect = bboxOf([applyMatrix(LM, 0, 0), applyMatrix(LM, lw, 0), applyMatrix(LM, 0, lh), applyMatrix(LM, lw, lh)]);
        const ops = `q\nBT\n/F1 ${size} Tf\n${rgbOp([0.15, 0.35, 0.85])}\n1 0 0 1 2 ${num(lh * 0.28)} Tm\n${font.encodeText(label).toString()} Tj\nET\nQ\n`;
        const ap = appearance(lw, lh, LM, ops, { Font: { F1: font.ref } });
        const labelDict = baseAnnotDict({ id: `${ann.id}#label` }, "FreeText", lrect, ap, {
          DA: PDFString.of("/Helv 9 Tf 0.15 0.35 0.85 rg"),
          BS: { W: 0 },
        });
        addAnnot(page, labelDict);
      }
    }
    // Flattened copies keep fields fillable but untagged, so the app doesn't treat them as its own.
    if (!flatten) {
      for (const widget of field.acroField.getWidgets()) {
        widget.dict.set(PDFName.of("NM"), PDFString.of(`${OPE_NM_PREFIX}${ann.id}`));
        tagWithData(widget.dict, ann, geom, ann.type === "formtext" ? { _fieldValue: written } : null);
      }
    }
  }

  const info = doc.getInfoDict();
  if (docId) info.set(PDFName.of(DOC_ID_KEY), PDFHexString.fromText(String(docId)));
  doc.setModificationDate(now);

  if (studyDeck) {
    const json = new TextEncoder().encode(JSON.stringify(studyDeck));
    await doc.attach(json, STUDY_ATTACHMENT, {
      mimeType: "application/json",
      description: "Offline PDF Editor study deck",
      creationDate: now,
      modificationDate: now,
    });
  }

  if (links?.transcripts?.length) {
    await doc.attach(new TextEncoder().encode(JSON.stringify(links)), LINKS_ATTACHMENT, {
      mimeType: "application/json",
      description: "Offline PDF Editor linked notes",
      creationDate: now,
      modificationDate: now,
    });
  }

  void PDFArray;
  const bytes = await doc.save({ useObjectStreams: false, addDefaultPage: false, ...saveSpeed(fast) });
  return { bytes, warnings };
}

/** In the worker nothing waits on us, so pdf-lib needn't yield between objects. */
function loadSpeed(fast) {
  return fast ? { parseSpeed: Infinity } : {};
}

function saveSpeed(fast) {
  return fast ? { objectsPerTick: Infinity } : {};
}

/* ------------------------------------------------------------------ reader */

/** True when `value` is `text` with some characters swapped for the missing-glyph stand-ins. */
function isFontSafeCopy(value, text) {
  if (value == null) return true;
  const a = Array.from(String(value));
  const b = Array.from(String(text ?? ""));
  if (a.length !== b.length) return false;
  return a.every((ch, i) => ch === b[i] || ch === "?" || ch === "\u25a1");
}

function decodeTextObj(PDFLib, obj) {
  if (!obj) return "";
  if (obj instanceof PDFLib.PDFString || obj instanceof PDFLib.PDFHexString) return obj.decodeText();
  return "";
}

/** Re-express a record saved under one view rotation in another (via PDF space, exact). */
function transformRecord(rec, fromGeom, toGeom) {
  const map = (vx, vy) => {
    const [px, py] = applyMatrix(fromGeom.toPdf, vx, vy);
    return applyMatrix(toGeom.toView, px, py);
  };
  const x = Number(rec.x) || 0;
  const y = Number(rec.y) || 0;
  const w = Number(rec.w) || 0;
  const h = Number(rec.h) || 0;
  const [x1, y1, x2, y2] = bboxOf([map(x, y), map(x + w, y), map(x, y + h), map(x + w, y + h)]);
  const out = { ...rec, x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  if (Array.isArray(rec.points)) {
    out.points = rec.points.map((p) => {
      const [nx, ny] = map(Number(p.x), Number(p.y));
      return { ...p, x: nx, y: ny };
    });
  }
  return out;
}

/**
 * Pull our annotations, doc id and study deck out of a PDF.
 * `baseBytes` is the file without our annotations (for rendering without double-drawing), or
 * null when nothing of ours was found (render the original bytes).
 */
export async function readOpeFile({ PDFLib, bytes, viewRotation = 0, fast = false }) {
  const { PDFDocument, PDFName, PDFArray, PDFDict, PDFRef } = PDFLib;
  // unreadableIds: ours by /NM but without usable data, so left on the page as plain annotations.
  const result = { docId: "", annotations: [], studyDeck: null, links: null, baseBytes: null, opeCount: 0, unreadableIds: [] };
  const u8 = toU8(bytes);
  if (!hasOpeMarkers(u8)) return result;
  const doc = await PDFDocument.load(u8, { updateMetadata: false, ...loadSpeed(fast) });
  const ctx = doc.context;
  const N = (s) => PDFName.of(s);
  let changed = false;

  try {
    result.docId = decodeTextObj(PDFLib, doc.getInfoDict().lookup(N(DOC_ID_KEY))) || "";
  } catch {
    /* no info dict */
  }

  const removedFieldRefs = new Set();
  const seenIds = new Set();
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    const annots = page.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) return;
    const keep = [];
    let removedHere = false;
    for (let i = 0; i < annots.size(); i++) {
      const raw = annots.get(i);
      const dict = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
      if (!(dict instanceof PDFDict)) {
        keep.push(raw);
        continue;
      }
      const nm = decodeTextObj(PDFLib, dict.lookup(N("NM")));
      if (!nm.startsWith(OPE_NM_PREFIX)) {
        keep.push(raw);
        continue;
      }
      const parent = dict.get(N("Parent"));
      let rec = null;
      try {
        rec = JSON.parse(decodeLongText(PDFLib, dict.lookup(N("OPEData"))) || "null");
      } catch {
        rec = null;
      }
      const isLabel = nm.endsWith("#label");
      // Without its data we can't rebuild it as ours; leave it in the file as a plain annotation
      // rather than dropping it from the page and deleting it on the next save.
      if (!isLabel && (!rec?.id || !rec?.type)) {
        keep.push(raw);
        result.unreadableIds.push(nm.slice(OPE_NM_PREFIX.length));
        continue;
      }
      removedHere = true;
      result.opeCount += 1;
      if (raw instanceof PDFRef) removedFieldRefs.add(raw.toString());
      if (parent instanceof PDFRef) removedFieldRefs.add(parent.toString());
      if (isLabel) continue;
      // Older builds could write one annotation twice (see unreadableIds); one editable copy is enough.
      if (seenIds.has(rec.id)) continue;
      seenIds.add(rec.id);
      rec.page = index + 1;
      if (rec.type === "formtext") {
        const parentDict = parent instanceof PDFRef ? ctx.lookup(parent) : null;
        const v = dict.lookup(N("V")) || parentDict?.lookup?.(N("V"));
        // Clearing a field elsewhere usually removes /V; that's an edit when we had written a value.
        const value = v ? decodeTextObj(PDFLib, v) : rec._fieldValue ? "" : null;
        // /V holds a font-safe copy (unencodable characters replaced); only an edit made in another
        // app should override the exact text in OPEData.
        const written = typeof rec._fieldValue === "string" ? rec._fieldValue : null;
        const unchanged = written != null ? value === written : isFontSafeCopy(value, rec.text);
        if (value != null && !unchanged) rec.text = value;
        delete rec._fieldValue;
      } else if (rec.type === "formcheck") {
        const parentDict = parent instanceof PDFRef ? ctx.lookup(parent) : null;
        const v = dict.lookup(N("V")) || parentDict?.lookup?.(N("V")) || dict.lookup(N("AS"));
        if (v instanceof PDFName) rec.checked = v.asString() !== "/Off";
      }
      const geom = pageGeometry(page, viewRotation);
      const savedRot = Number.isFinite(rec._viewRotation) ? normRotation(rec._viewRotation) : geom.rotation;
      if (savedRot !== geom.rotation) {
        const savedGeom = pageGeometry(page, Number(viewRotation || 0) + (savedRot - geom.rotation));
        rec = transformRecord(rec, savedGeom, geom);
      }
      delete rec._viewRotation;
      delete rec._v;
      result.annotations.push(rec);
    }
    if (removedHere) {
      changed = true;
      if (keep.length) page.node.set(N("Annots"), ctx.obj(keep));
      else page.node.delete(N("Annots"));
    }
  });

  const acro = doc.catalog.lookup(N("AcroForm"));
  if (acro instanceof PDFDict && removedFieldRefs.size) {
    const fields = acro.lookup(N("Fields"));
    if (fields instanceof PDFArray) {
      const kept = [];
      for (let i = 0; i < fields.size(); i++) {
        const f = fields.get(i);
        if (!(f instanceof PDFRef && removedFieldRefs.has(f.toString()))) kept.push(f);
      }
      if (kept.length !== fields.size()) {
        acro.set(N("Fields"), ctx.obj(kept));
        changed = true;
      }
    }
  }

  const names = doc.catalog.lookup(N("Names"));
  const ef = names instanceof PDFDict ? names.lookup(N("EmbeddedFiles")) : null;
  const efNames = ef instanceof PDFDict ? ef.lookup(N("Names")) : null;
  if (efNames instanceof PDFArray) {
    const kept = [];
    const droppedSpecs = new Set();
    for (let i = 0; i + 1 < efNames.size(); i += 2) {
      const nameObj = efNames.lookup(i);
      const specRaw = efNames.get(i + 1);
      const name = decodeTextObj(PDFLib, nameObj);
      if (!OUR_ATTACHMENTS.has(name)) {
        kept.push(efNames.get(i), specRaw);
        continue;
      }
      changed = true;
      if (specRaw instanceof PDFRef) droppedSpecs.add(specRaw.toString());
      try {
        const spec = specRaw instanceof PDFRef ? ctx.lookup(specRaw) : specRaw;
        const efDict = spec.lookup(N("EF"));
        const stream = efDict.lookup(N("F"));
        const data = PDFLib.decodePDFRawStream(stream).decode();
        const parsed = JSON.parse(new TextDecoder().decode(data));
        const key = name === STUDY_ATTACHMENT ? "studyDeck" : "links";
        if (!result[key] || (parsed?.updated || "") >= (result[key]?.updated || "")) result[key] = parsed;
      } catch {
        /* unreadable attachment: drop it */
      }
    }
    ef.set(N("Names"), ctx.obj(kept));
    // pdf-lib's attach() also lists the file spec in the catalog's /AF (PDF/A associated files).
    const af = doc.catalog.lookup(N("AF"));
    if (af instanceof PDFArray && droppedSpecs.size) {
      const keptAf = af.asArray().filter((r) => !(r instanceof PDFRef && droppedSpecs.has(r.toString())));
      if (keptAf.length) doc.catalog.set(N("AF"), ctx.obj(keptAf));
      else doc.catalog.delete(N("AF"));
    }
  }

  if (changed) {
    removeUnreachableObjects(PDFLib, doc);
    result.baseBytes = await doc.save({ useObjectStreams: false, addDefaultPage: false, ...saveSpeed(fast) });
  }
  return result;
}

/**
 * pdf-lib writes every object it holds, referenced or not. Without this, stripped annotations,
 * their appearance streams and each save's embedded fonts would pile up in the file.
 */
export function removeUnreachableObjects(PDFLib, doc) {
  const { PDFRef, PDFDict, PDFArray } = PDFLib;
  const ctx = doc.context;
  const seen = new Set();
  const stack = [];
  const push = (obj) => {
    if (obj) stack.push(obj);
  };
  const t = ctx.trailerInfo || {};
  push(t.Root);
  push(t.Info);
  push(t.Encrypt);
  push(t.ID);
  while (stack.length) {
    const obj = stack.pop();
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      push(ctx.lookup(obj));
    } else if (obj instanceof PDFDict) {
      for (const [, v] of obj.entries()) push(v);
    } else if (obj instanceof PDFArray) {
      for (const v of obj.asArray()) push(v);
    } else if (obj?.dict instanceof PDFDict) {
      push(obj.dict);
    }
  }
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.toString())) {
      ctx.delete(ref);
      removed += 1;
    }
  }
  return removed;
}
