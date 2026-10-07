/**
 * Underline, strikethrough and squiggly marks on selected text.
 * A text markup is a "highlight" record with `markup` set; its box is the selected line of text
 * in page points (top-left origin), the same box a highlight would cover: from the font's
 * ascent to its descent, baseline about 83% of the way down. The line is drawn from the box
 * height so it matches on screen, in the saved PDF and when flattened.
 */

export const MARKUP_KINDS = ["highlight", "underline", "strikeout", "squiggly"];
export const MARKUP_LABELS = { highlight: "Highlight", underline: "Underline", strikeout: "Strikethrough", squiggly: "Squiggly" };
export const PDF_MARKUP_SUBTYPE = { highlight: "Highlight", underline: "Underline", strikeout: "StrikeOut", squiggly: "Squiggly" };
export const DEFAULT_MARKUP_COLOR = "#dc2626";

export function normalizeMarkupKind(kind) {
  return MARKUP_KINDS.includes(kind) ? kind : "highlight";
}

/** "highlight" for plain highlights and anything that isn't a highlight record. */
export function markupKind(ann) {
  return ann?.type === "highlight" ? normalizeMarkupKind(ann.markup) : "highlight";
}

export function isLineMarkup(ann) {
  return markupKind(ann) !== "highlight";
}

/** Line width in page points for a line of text `h` points tall. */
export function markupThickness(h) {
  return Math.max(0.6, Math.min(3, Number(h) * 0.07 || 0));
}

/**
 * The mark as a polyline in box units (top-left origin): { points: [[x, y], ...], width }.
 * Null for a plain highlight (that's a filled box).
 */
export function markupPath(kind, w, h) {
  const width = markupThickness(h);
  const half = width / 2;
  if (kind === "underline") {
    const y = Math.min(h - half, h * 0.93);
    return { points: [[0, y], [w, y]], width };
  }
  if (kind === "strikeout") {
    const y = h * 0.55;
    return { points: [[0, y], [w, y]], width };
  }
  if (kind === "squiggly") {
    const amp = Math.max(half, h * 0.05);
    const mid = Math.min(h - amp - half, h * 0.94);
    const step = Math.max(1, h * 0.12);
    const yAt = (i) => mid + (i % 2 ? amp : -amp);
    const points = [];
    let i = 0;
    for (; i * step < w; i += 1) points.push([i * step, yAt(i)]);
    const lastX = (i - 1) * step;
    const t = (w - lastX) / step;
    points.push([w, yAt(i - 1) + (yAt(i) - yAt(i - 1)) * t]);
    return { points, width };
  }
  return null;
}

const HEX = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
const round = (n) => Math.round(n * 100) / 100;

/** Inline SVG for a line markup, sized to fill its box; "" for a plain highlight. */
export function markupSvg(kind, w, h, color = DEFAULT_MARKUP_COLOR) {
  const path = markupPath(kind, w, h);
  if (!path) return "";
  const stroke = HEX.test(String(color)) ? color : DEFAULT_MARKUP_COLOR;
  const pts = path.points.map(([x, y]) => `${round(x)},${round(y)}`).join(" ");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(w)} ${round(h)}" width="100%" height="100%" ` +
    `preserveAspectRatio="none" aria-hidden="true" style="display:block;overflow:visible;pointer-events:none">` +
    `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${round(path.width)}" stroke-linejoin="round"/></svg>`
  );
}
