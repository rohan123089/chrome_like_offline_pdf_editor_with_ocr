/**
 * One text layout for both the on-screen box and the saved PDF appearance: same font files
 * (bundled Noto Sans, loaded on screen via @font-face as TEXT_FONT_FAMILY), same padding, same
 * line height, same wrapping rules (CSS `white-space: pre-wrap; overflow-wrap: anywhere`).
 *
 * No DOM access at import time — the save worker and Node tests import this too.
 */

export const TEXT_PAD = 4;
export const NOTE_PAD = 6;
export const CHANGETEXT_PAD = 1;
export const LINE_HEIGHT = 1.25;
export const TEXT_FONT_FAMILY = "OPE Noto Sans";
export const TEXT_FONT_STACK = `"${TEXT_FONT_FAMILY}", "Noto Sans", Arial, sans-serif`;

/** Inner padding in page units (multiply by zoom for CSS px). */
export function textPadFor(type) {
  if (type === "changetext") return CHANGETEXT_PAD;
  if (type === "note") return NOTE_PAD;
  return TEXT_PAD;
}

export function normalizeAlign(align) {
  return align === "center" || align === "right" ? align : "left";
}

/**
 * Greedy wrap: explicit newlines always break; lines break at spaces; a word wider than the
 * box breaks by character.
 * @param {(s: string) => number} measure width of a string
 */
export function wrapLines(text, maxWidth, measure) {
  const out = [];
  const width = Math.max(1, maxWidth);
  for (const para of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    if (!para) {
      out.push("");
      continue;
    }
    const tokens = para.match(/\S+\s*|\s+/g) || [""];
    let line = "";
    for (const token of tokens) {
      const candidate = line + token;
      if (measure(candidate.replace(/\s+$/, "")) <= width) {
        line = candidate;
        continue;
      }
      if (line) {
        out.push(line.replace(/\s+$/, ""));
        line = "";
      }
      if (measure(token.replace(/\s+$/, "")) <= width) {
        line = token;
        continue;
      }
      let chunk = "";
      for (const ch of Array.from(token)) {
        if (chunk && measure((chunk + ch).replace(/\s+$/, "")) > width) {
          out.push(chunk);
          chunk = "";
        }
        chunk += ch;
      }
      line = chunk;
    }
    out.push(line.replace(/\s+$/, ""));
  }
  return out;
}

export function cssFont({ fontSize = 16, bold = false, italic = false } = {}) {
  return `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${Math.max(1, Number(fontSize) || 16)}px ${TEXT_FONT_STACK}`;
}

let measureCtx = null;
function canvasContext() {
  if (measureCtx) return measureCtx;
  if (typeof OffscreenCanvas === "function") measureCtx = new OffscreenCanvas(1, 1).getContext("2d");
  else if (typeof document !== "undefined") measureCtx = document.createElement("canvas").getContext("2d");
  return measureCtx;
}

/**
 * Lines and content height for a text record, measured with canvas in the same font the PDF
 * writer embeds. Units follow the inputs (page units at zoom 1, or CSS px if scaled).
 */
export function layoutTextBox(text, { width, fontSize = 16, bold = false, italic = false, type = "text", scale = 1 } = {}) {
  const ctx = canvasContext();
  const size = Math.max(1, Number(fontSize) || 16);
  const pad = textPadFor(type) * scale;
  const inner = Math.max(1, (Number(width) || 1) - pad * 2);
  let measure = (s) => s.length * size * 0.55;
  if (ctx) {
    ctx.font = cssFont({ fontSize: size, bold, italic });
    measure = (s) => ctx.measureText(s).width;
  }
  const lines = wrapLines(text, inner, measure);
  const height = lines.length * size * LINE_HEIGHT + pad * 2;
  return { lines, height, pad };
}

/** Make a node edit plain text only (Enter = "\n", paste drops formatting). */
export function makePlainTextEditable(node) {
  node.contentEditable = "plaintext-only";
  if (node.contentEditable !== "plaintext-only") node.contentEditable = "true";
  return node;
}

export function isEditableNode(node) {
  const v = node?.contentEditable;
  return v === "true" || v === "plaintext-only";
}

/**
 * The text the user typed, newlines included. Plain text nodes carry "\n" directly; when the
 * browser inserted <br>/<div> (rich fallback), innerText maps those to newlines, minus the
 * trailing placeholder <br> Chromium adds after a final newline.
 */
export function readEditableText(node) {
  if (!node) return "";
  if (!node.firstElementChild) return String(node.textContent || "").replace(/\r\n?/g, "\n");
  let text = String(node.innerText ?? node.textContent ?? "").replace(/\r\n?/g, "\n");
  if (node.lastChild?.nodeName === "BR" && text.endsWith("\n")) text = text.slice(0, -1);
  return text;
}
