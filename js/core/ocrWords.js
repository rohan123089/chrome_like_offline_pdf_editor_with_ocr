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

/** How a reader shows `blocks`: headings get a markdown heading, bold gets `**`, underline gets `<u>`. */
export function formatOcrBlocks(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return "";
  return blocks
    .map((b) => {
      let text = String(b?.text || "").trim();
      if (!text) return "";
      if (b.underline === true && !/<\/?u>/i.test(text)) text = `<u>${text}</u>`;
      if (b.bold === true) text = `**${text}**`;
      if (b.type === "heading") text = `# ${text}`;
      return text;
    })
    .filter(Boolean)
    .join("\n\n");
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
