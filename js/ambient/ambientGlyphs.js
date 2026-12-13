/** Shapes for the background motion layer: emoji, plain shapes, and line-art anatomy. */

export const EMOJI = ["✨", "🌿", "🎈", "🦋", "🐟", "🍃", "⭐", "🌙", "🐝", "🌸", "🐚", "🍂"];

const SV = (inner) => `<svg viewBox="0 0 48 48" width="100%" height="100%" aria-hidden="true">${inner}</svg>`;
const ST = 'fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"';

const ANATOMY = [
  () => SV(`<g ${ST}><circle cx="24" cy="24" r="4.5"/><path d="M20.5 21 12 12 6 10M12 12 10 5M27.5 21 34 14 40 15M34 14 36 7M24 28.5V36L18 43M24 36 31 43"/><circle cx="18" cy="43.5" r="1.6"/><circle cx="31" cy="43.5" r="1.6"/></g>`),
  () => SV(`<g ${ST}><circle cx="24" cy="24" r="16"/><circle cx="24" cy="24" r="7" opacity=".55"/></g>`),
  () => SV(`<g ${ST}><path d="M16 4C34 12 34 20 24 24S14 36 32 44"/><path d="M32 4C14 12 14 20 24 24S34 36 16 44"/><path d="M21.8 9.9h4.4M17.5 15.5h13M18.5 20.3h11M18.5 27.7h11M17.5 32.5h13M21.8 38.1h4.4" opacity=".7"/></g>`),
  () => SV(`<g ${ST}><ellipse cx="24" cy="30" rx="13" ry="8"/><circle cx="24" cy="19" r="4"/><path d="M24 15V5M11 26 4 21M37 26l7-5"/></g>`),
  () => SV(`<g ${ST} transform="rotate(-35 24 24)"><rect x="6" y="16" width="36" height="16" rx="8"/><path d="M24 16v16"/><path d="M12 21h6" opacity=".6"/></g>`),
  () => SV(`<path ${ST} d="M2 26H14L18 26 22 10 27 40 31 22 35 26H46"/>`),
  () => SV(`<g ${ST}><polygon points="24,6 40,15 40,33 24,42 8,33 8,15"/><path d="M24 12 34 18M34 30 24 36M14 30 14 18" opacity=".7"/></g>`),
];
const ANATOMY_COLORS = ["var(--color-teal-600)", "var(--note)", "var(--color-accent-400)", "var(--color-blue-500)"];

const PHARMACOLOGY = [
  () => SV(`<g ${ST}><circle cx="24" cy="24" r="15"/><path d="M10 24h28"/></g>`),
  () => SV(`<g ${ST}><path d="M12 36 30 18M26 14l8 8M32 8l8 8M10 38l-4 4M19 27l3 3"/><rect x="21" y="13" width="12" height="9" rx="1.5" transform="rotate(45 27 17.5)"/></g>`),
  () => SV(`<g ${ST}><path d="M19 6h10M21 6v12L10 38a3 3 0 0 0 3 4h22a3 3 0 0 0 3-4L27 18V6"/><path d="M14 32h20" opacity=".6"/></g>`),
  () => SV(`<g ${ST}><path d="M24 6C24 6 12 20 12 29a12 12 0 0 0 24 0C36 20 24 6 24 6z"/><path d="M18 30a6 6 0 0 0 5 5" opacity=".6"/></g>`),
  () => SV(`<g ${ST} transform="rotate(-35 24 24)"><rect x="6" y="16" width="36" height="16" rx="8"/><path d="M24 16v16"/></g>`),
];
const PHARMACOLOGY_COLORS = ["var(--color-accent-400)", "var(--color-teal-600)", "var(--warn)", "var(--color-blue-500)"];

const MICROBIOLOGY = [
  () => SV(`<g ${ST}><rect x="6" y="18" width="26" height="12" rx="6"/><path d="M32 24c4-5 6 5 10 0"/></g>`),
  () => SV(`<g ${ST}><circle cx="17" cy="19" r="7"/><circle cx="31" cy="19" r="7"/><circle cx="24" cy="31" r="7"/></g>`),
  () => SV(`<g ${ST}><circle cx="24" cy="24" r="8"/><path d="M24 16V8M24 32v8M16 24H8M32 24h8M18.3 18.3 12.6 12.6M29.7 29.7l5.7 5.7M29.7 18.3l5.7-5.7M18.3 29.7l-5.7 5.7"/><circle cx="24" cy="7" r="1.6"/><circle cx="24" cy="41" r="1.6"/><circle cx="7" cy="24" r="1.6"/><circle cx="41" cy="24" r="1.6"/></g>`),
  () => SV(`<g ${ST}><ellipse cx="24" cy="24" rx="17" ry="14"/><ellipse cx="24" cy="24" rx="11" ry="8" opacity=".6"/><circle cx="20" cy="22" r="1.5"/><circle cx="28" cy="26" r="1.5"/></g>`),
  () => SV(`<path ${ST} d="M4 24c5-12 8-12 10 0s5 12 10 0 5-12 10 0 5 12 10 0"/>`),
];
const MICROBIOLOGY_COLORS = ["var(--color-teal-600)", "var(--accent)", "var(--color-blue-500)", "var(--note)"];

const blocks = (cells) => {
  const w = Math.max(...cells.map((c) => c[0])) + 1;
  const h = Math.max(...cells.map((c) => c[1])) + 1;
  const cs = Math.floor(40 / Math.max(w, h));
  const ox = (48 - w * cs) / 2;
  const oy = (48 - h * cs) / 2;
  return SV(
    cells
      .map((c) => `<rect x="${ox + c[0] * cs + 1}" y="${oy + c[1] * cs + 1}" width="${cs - 2}" height="${cs - 2}" rx="2.5" fill="currentColor"/>`)
      .join(""),
  );
};
const SHAPES = [
  () => SV(`<rect x="8" y="8" width="32" height="32" rx="7" fill="currentColor"/>`),
  () => SV(`<circle cx="24" cy="24" r="16" fill="currentColor"/>`),
  () => SV(`<polygon points="24,7 42,40 6,40" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>`),
  () => SV(`<circle cx="24" cy="24" r="15" fill="none" stroke="currentColor" stroke-width="5"/>`),
  () => blocks([[0, 0], [1, 0], [2, 0], [1, 1]]),
  () => blocks([[0, 0], [0, 1], [0, 2], [1, 2]]),
  () => blocks([[1, 0], [2, 0], [0, 1], [1, 1]]),
  () => blocks([[0, 0], [1, 0], [0, 1], [1, 1]]),
  () => blocks([[0, 0], [1, 0], [2, 0], [3, 0]]),
];
const SHAPE_COLORS = ["var(--accent)", "var(--color-teal-600)", "var(--warn)", "var(--color-violet-500)", "var(--color-neutral-200)"];

const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

/** Subject packs are themes too: pick one, or Mix to cycle through every pack. */
export const PACKS = ["emoji", "shapes", "anatomy", "pharmacology", "microbiology"];
export const THEMES = ["mix", ...PACKS];
export const THEME_LABELS = { mix: "Mix", emoji: "Emoji", shapes: "Shapes", anatomy: "Anatomy", pharmacology: "Pharmacology", microbiology: "Microbiology" };

/** One glyph: { kind, html, color }. `kind` is one of PACKS. */
export function makeGlyph(kind, size, emojis = null) {
  if (kind === "emoji") {
    const set = Array.isArray(emojis) && emojis.length ? emojis : EMOJI;
    return { kind, html: `<span style="font-size:${(size * 0.78).toFixed(0)}px">${escapeHtml(pick(set))}</span>`, color: "" };
  }
  if (kind === "shapes") return { kind, html: pick(SHAPES)(), color: pick(SHAPE_COLORS) };
  if (kind === "pharmacology") return { kind, html: pick(PHARMACOLOGY)(), color: pick(PHARMACOLOGY_COLORS) };
  if (kind === "microbiology") return { kind, html: pick(MICROBIOLOGY)(), color: pick(MICROBIOLOGY_COLORS) };
  return { kind: "anatomy", html: pick(ANATOMY)(), color: pick(ANATOMY_COLORS) };
}
