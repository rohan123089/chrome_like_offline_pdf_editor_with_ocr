/**
 * Word boxes for the shared OCR cache (Projects/_Shared/Shared-OCR-Cache.md).
 * Tesseract's boxes are on the upright rendered page. The cache stores them
 * normalised 0–1 on the unrotated page, origin top-left.
 */

export function unrotateNorm(u, v, rotate) {
  const r = ((Math.round(Number(rotate) || 0) % 360) + 360) % 360;
  switch (r) {
    case 90:
      return [v, 1 - u];
    case 180:
      return [1 - u, 1 - v];
    case 270:
      return [1 - v, u];
    default:
      return [u, v];
  }
}

/** Inverse of `unrotateNorm`: cache (unrotated) → canvas that was rendered with PDF `/Rotate`. */
export function rotateNorm(u, v, rotate) {
  const r = ((Math.round(Number(rotate) || 0) % 360) + 360) % 360;
  switch (r) {
    case 90:
      return [1 - v, u];
    case 180:
      return [1 - u, 1 - v];
    case 270:
      return [v, 1 - u];
    default:
      return [u, v];
  }
}

const COLOR_HEX = /^#[0-9a-f]{6}$/i;

export function normalizeColorHex(value) {
  const s = String(value || "").trim();
  return COLOR_HEX.test(s) ? s.toLowerCase() : "";
}

/** True when ink is clearly coloured (not ordinary black/gray body text). */
export function isColouredInk(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max - min >= 40;
}

/**
 * Sample non-background pixels in a normalised (canvas-space) box on `imageData`.
 * Returns `#rrggbb` for coloured ink, or "" when the ink looks black/gray or the box is empty.
 */
export function sampleInkHex(imageData, x0, y0, x1, y1) {
  const w = imageData?.width | 0;
  const h = imageData?.height | 0;
  const data = imageData?.data;
  if (!data || !(w > 0) || !(h > 0)) return "";
  const left = Math.max(0, Math.floor(Math.min(x0, x1) * w));
  const right = Math.min(w, Math.ceil(Math.max(x0, x1) * w));
  const top = Math.max(0, Math.floor(Math.min(y0, y1) * h));
  const bottom = Math.min(h, Math.ceil(Math.max(y0, y1) * h));
  if (right - left < 1 || bottom - top < 1) return "";
  const stepX = Math.max(1, Math.floor((right - left) / 24));
  const stepY = Math.max(1, Math.floor((bottom - top) / 24));
  let rs = 0;
  let gs = 0;
  let bs = 0;
  let n = 0;
  for (let y = top; y < bottom; y += stepY) {
    for (let x = left; x < right; x += stepX) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 128) continue;
      // Skip near-white page background.
      if (r > 235 && g > 235 && b > 235) continue;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > 220) continue;
      rs += r;
      gs += g;
      bs += b;
      n += 1;
    }
  }
  if (n < 4) return "";
  const r = Math.round(rs / n);
  const g = Math.round(gs / n);
  const b = Math.round(bs / n);
  if (!isColouredInk(r, g, b)) return "";
  const hex = (v) => v.toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function plainBlockText(text) {
  return String(text || "")
    .replace(/<\/?u>/gi, "")
    .replace(/<\/?span\b[^>]*>/gi, "")
    .replace(/\*\*/g, "")
    .replace(/^#\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Attach `color` to OCR blocks by sampling the rendered page at matching word boxes.
 * `words` are cache boxes `[text,x0,y0,x1,y1]` in unrotated space; `imageData` is from the
 * same upright canvas OCR used (`renderPageToCanvas`). Existing block colours are kept.
 */
export function colorizeOcrBlocks(blocks, words, imageData, pageRotate = 0) {
  if (!Array.isArray(blocks) || !blocks.length || !imageData) return blocks || [];
  const list = Array.isArray(words) ? words : [];
  return blocks.map((block) => {
    if (!block || normalizeColorHex(block.color)) return block;
    const needle = plainBlockText(block.text);
    if (!needle) return block;
    let bx0 = 1;
    let by0 = 1;
    let bx1 = 0;
    let by1 = 0;
    let hit = 0;
    for (const w of list) {
      if (!Array.isArray(w) || w.length < 5) continue;
      const t = String(w[0] || "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
      if (!t || !needle.includes(t)) continue;
      const [cx0, cy0] = rotateNorm(Number(w[1]), Number(w[2]), pageRotate);
      const [cx1, cy1] = rotateNorm(Number(w[3]), Number(w[4]), pageRotate);
      bx0 = Math.min(bx0, cx0, cx1);
      by0 = Math.min(by0, cy0, cy1);
      bx1 = Math.max(bx1, cx0, cx1);
      by1 = Math.max(by1, cy0, cy1);
      hit += 1;
    }
    if (!hit) return block;
    const color = sampleInkHex(imageData, bx0, by0, bx1, by1);
    if (!color) return block;
    return { ...block, color };
  });
}

function pushWord(out, text, bbox, width, height, rotate) {
  const t = String(text || "").trim();
  if (!t || !bbox || !(width > 0) || !(height > 0)) return;
  const x0 = Number(bbox.x0);
  const y0 = Number(bbox.y0);
  const x1 = Number(bbox.x1);
  const y1 = Number(bbox.y1);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return;
  const [ax, ay] = unrotateNorm(x0 / width, y0 / height, rotate);
  const [bx, by] = unrotateNorm(x1 / width, y1 / height, rotate);
  out.push([t, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]);
}

function takeWord(word, width, height, rotate) {
  const text = String(word?.text || "").trim();
  if (!text) return null;
  const bbox = word.bbox;
  let box = null;
  let h = 0;
  if (bbox && width > 0 && height > 0) {
    const x0 = Number(bbox.x0);
    const y0 = Number(bbox.y0);
    const x1 = Number(bbox.x1);
    const y1 = Number(bbox.y1);
    if ([x0, y0, x1, y1].every(Number.isFinite)) {
      const [ax, ay] = unrotateNorm(x0 / width, y0 / height, rotate);
      const [bx, by] = unrotateNorm(x1 / width, y1 / height, rotate);
      box = [text, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
      h = Math.abs(y1 - y0);
    }
  }
  const font = String(word?.font_name || word?.fontName || "");
  const bold = word?.is_bold === true || word?.isBold === true || /bold/i.test(font);
  const underline = word?.is_underlined === true || word?.isUnderline === true || /underline/i.test(font);
  return { text, box, h, bold, underline };
}

function underlineRun(words) {
  const parts = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    parts.push(`<u>${run.join(" ")}</u>`);
    run = [];
  };
  for (const w of words) {
    if (w.underline) run.push(w.text);
    else {
      flush();
      parts.push(w.text);
    }
  }
  flush();
  return parts.join(" ");
}

function plainOcrText(text) {
  return String(text || "").replace(/<\/?u>/gi, "");
}

function paragraphFrom(para, width, height, rotate) {
  const lines = [];
  for (const line of para?.lines || []) {
    const words = [];
    for (const word of line.words || []) {
      const taken = takeWord(word, width, height, rotate);
      if (taken) words.push(taken);
    }
    const text = words.map((w) => w.text).join(" ").trim();
    if (!text) continue;
    const heights = words.map((w) => w.h).filter((n) => n > 0).sort((a, b) => a - b);
    lines.push({
      text,
      words,
      height: heights.length ? heights[Math.floor(heights.length / 2)] : 0,
      bold: words.length > 0 && words.filter((w) => w.bold).length * 2 >= words.length,
    });
  }
  if (!lines.length) {
    const text = String(para?.text || "").replace(/\s+/g, " ").trim();
    return text ? { text, marked: text, words: [], lineCount: 1, height: 0, bold: false, underline: false } : null;
  }
  const words = lines.flatMap((l) => l.words);
  const plain = lines.map((l) => l.text).join(" ");
  const underlined = words.filter((w) => w.underline).length;
  const underline = words.length > 0 && underlined === words.length;
  const heights = lines.map((l) => l.height).filter((n) => n > 0).sort((a, b) => a - b);
  return {
    text: plain,
    marked: underline || underlined === 0 ? plain : underlineRun(words),
    words,
    lineCount: lines.length,
    height: heights.length ? heights[Math.floor((heights.length - 1) / 2)] : 0,
    lineHeights: heights,
    bold: lines.every((l) => l.bold),
    underline,
  };
}

function isHeading(para, typical, onlyOne) {
  if (para.lineCount !== 1) return false;
  if (para.text.length > 80 || /[.?,;:]$/.test(para.text)) return false;
  if (para.bold) return true;
  if (typical > 0 && para.height >= typical * 1.25) return true;
  return Boolean(onlyOne && para.text.length <= 40);
}

/** Typical body-line height: the lower median of the shorter 60% of lines, so a few tall headings don't set it. */
function typicalLineHeight(heights) {
  if (!heights.length) return 0;
  const sorted = [...heights].sort((a, b) => a - b);
  const body = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.6)));
  return body[Math.floor((body.length - 1) / 2)];
}

/**
 * Paragraphs in reading order, plus word boxes. `text` joins paragraphs with a blank line
 * and does not add heading marks. A heading is a short single line that is bold, taller than
 * the page's typical line, or the only short line on the page.
 */
export function structureFromRecognition(data, width, height, rotate = 0) {
  const paras = [];
  for (const block of data?.blocks || []) {
    for (const para of block.paragraphs || []) {
      const made = paragraphFrom(para, width, height, rotate);
      if (made?.text) paras.push(made);
    }
  }
  if (!paras.length) {
    const words = wordBoxesFromRecognition(data, width, height, rotate);
    const text = String(data?.text || words.map((w) => w[0]).join(" ")).replace(/[ \t]+/g, " ").trim();
    return { text, words, blocks: [] };
  }
  const typical = typicalLineHeight(paras.flatMap((p) => p.lineHeights || []));
  const blocks = paras.map((p) => {
    const heading = isHeading(p, typical, paras.length === 1);
    const item = { type: heading ? "heading" : "para", text: p.marked || p.text };
    if (p.bold) item.bold = true;
    if (p.underline) item.underline = true;
    return item;
  });
  return {
    text: blocks.map((b) => plainOcrText(b.text)).join("\n\n"),
    words: paras.flatMap((p) => p.words.map((w) => w.box).filter(Boolean)),
    blocks,
  };
}

/**
 * How a reader shows `blocks`: headings get a markdown heading, bold gets `**`, underline gets
 * `<u>`, coloured ink gets `<span color="#rrggbb">…</span>`.
 */
export function formatOcrBlocks(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return "";
  return blocks
    .map((b) => {
      let text = String(b?.text || "").trim();
      if (!text) return "";
      if (b.underline === true && !/<\/?u>/i.test(text)) text = `<u>${text}</u>`;
      if (b.bold === true) text = `**${text}**`;
      const color = normalizeColorHex(b.color);
      if (color && !/color="/i.test(text)) text = `<span color="${color}">${text}</span>`;
      if (b.type === "heading") text = `# ${text}`;
      return text;
    })
    .filter(Boolean)
    .join("\n\n");
}

/** Strip mark-up from a block or page string for plain format. */
export function plainFromOcrMarkup(text) {
  return String(text || "")
    .replace(/<\/?u>/gi, "")
    .replace(/<\/?span\b[^>]*>/gi, "")
    .replace(/\*\*/g, "")
    .replace(/^#\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Structured blocks from a PDF text layer (`getTextContent` items + styles).
 * Bold comes from the font name; colour is left for a later canvas sample when wanted.
 */
export function blocksFromTextContent(items, styles = null) {
  if (!Array.isArray(items) || !items.length) return [];
  const lines = [];
  let buf = [];
  let lineBold = true;
  let saw = false;
  const flushLine = () => {
    const text = buf.join("").replace(/[ \t]+/g, " ").trim();
    if (text) lines.push({ text, bold: saw && lineBold });
    buf = [];
    lineBold = true;
    saw = false;
  };
  for (const item of items) {
    if (typeof item?.str !== "string") continue;
    const font = styles?.[item.fontName]?.fontFamily || item.fontName || "";
    const bold = /bold|black|heavy|extrabold|semibold/i.test(font);
    if (item.str) {
      buf.push(item.str);
      lineBold = lineBold && bold;
      saw = true;
    }
    if (item.hasEOL) flushLine();
    else if (item.str && !/\s$/.test(item.str) && buf.length) {
      /* keep runs tight; spaces come from the PDF when present */
    }
  }
  flushLine();
  if (!lines.length) return [];
  // One visual line → one block (lecture slides rarely wrap a heading mid-line).
  return lines.map((line) => {
    const text = line.text;
    const heading = text.length <= 80 && !/[.?,;:]$/.test(text) && (line.bold || text.length <= 40);
    const item = { type: heading ? "heading" : "para", text };
    if (line.bold) item.bold = true;
    return item;
  });
}

/** `data` is a Tesseract recognize() payload (`blocks` preferred, else `words`). */
export function wordBoxesFromRecognition(data, width, height, rotate = 0) {
  const out = [];
  const blocks = data?.blocks;
  if (Array.isArray(blocks) && blocks.length) {
    for (const block of blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          for (const word of line.words || []) pushWord(out, word.text, word.bbox, width, height, rotate);
        }
      }
    }
  }
  if (!out.length) {
    for (const word of data?.words || []) pushWord(out, word.text, word.bbox, width, height, rotate);
  }
  return out;
}
