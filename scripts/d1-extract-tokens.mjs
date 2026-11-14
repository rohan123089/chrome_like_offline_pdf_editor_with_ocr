/**
 * One-shot D1 extract: write tokens.css from the current look, re-export via
 * theme.css, and replace raw hex in chrome HTML <style> + note.css with var(--…).
 * Run: node scripts/d1-extract-tokens.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const themeRaw = {
  f5ead8: "--color-bg",
  ebddc5: "--color-surface",
  "201e1d": "--color-text",
  c67139: "--color-accent",
  "7a8a5e": "--color-accent-2",
  f9f4ed: "--color-neutral-100",
  eee7db: "--color-neutral-200",
  dcd3c4: "--color-neutral-300",
  c0b6a5: "--color-neutral-400",
  a19786: "--color-neutral-500",
  "82796a": "--color-neutral-600",
  "645c50": "--color-neutral-700",
  "474238": "--color-neutral-800",
  "2e2b25": "--color-neutral-900",
  fff2eb: "--color-accent-100",
  ffe1d0: "--color-accent-200",
  ffc6a5: "--color-accent-300",
  f6a06b: "--color-accent-400",
  d67f48: "--color-accent-500",
  b2622d: "--color-accent-600",
  "8c491a": "--color-accent-700",
  "643312": "--color-accent-800",
  "402310": "--color-accent-900",
  f0fae1: "--color-accent-2-100",
  e1eecc: "--color-accent-2-200",
  ccdbb2: "--color-accent-2-300",
  "8fa073": "--color-accent-2-500",
  "728157": "--color-accent-2-600",
  b42318: "--danger",
  fff2c7: "--note",
  "4a3d12": "--note-dark",
};

const extras = {
  ffffff: "--color-white",
  "000000": "--color-black",
  "111111": "--color-ink-111",
  "141414": "--color-ink-141414",
  "111827": "--color-ink-111827",
  "1d1a17": "--color-ink-1d1a17",
  "2b2723": "--color-ink-2b2723",
  "26262a": "--color-zinc-900",
  "323238": "--color-zinc-800",
  f4f4f5: "--color-zinc-100",
  a1a1aa: "--color-zinc-400",
  dc2626: "--color-red-600",
  b91c1c: "--color-red-700",
  c62828: "--color-red-700-alt",
  e5484d: "--color-red-soft",
  c4462f: "--color-terracotta",
  c0392b: "--color-red-deep",
  d0453b: "--color-red-coral",
  c2413a: "--color-red-brick",
  "9f1239": "--color-rose-800",
  ef4444: "--color-red-500",
  fca5a5: "--color-red-300",
  fda4af: "--color-rose-300",
  fecaca: "--color-red-200",
  fef2f2: "--color-red-50",
  f2a19a: "--color-red-mist",
  f1a899: "--color-red-peach",
  d23b3b: "--color-proof-spell",
  f07178: "--color-proof-spell-dark",
  "16a34a": "--color-green-600",
  "4f8a4a": "--color-green-olive",
  "3d8b5a": "--color-green-600-alt",
  "2f9e5b": "--color-green-500",
  "2f6b45": "--color-green-800",
  "2f5a2b": "--color-green-900",
  "3f9a4a": "--color-green-callout",
  "9fd49a": "--color-green-mint",
  "2f9a9a": "--color-teal-callout",
  "2f9a7a": "--color-teal-green",
  "3b8f6b": "--color-teal-600",
  "4a7ab8": "--color-blue-callout",
  "3a78d4": "--color-blue-500",
  "2563eb": "--color-blue-600",
  "2f6fdb": "--color-proof-grammar",
  "7cb3ff": "--color-proof-grammar-dark",
  d7dce3: "--color-slate-200",
  "5b6472": "--color-slate-600",
  "9aa3af": "--color-slate-400",
  "868e96": "--color-gray-500",
  "8a8a8a": "--color-gray-mid",
  "666666": "--color-gray-666",
  a855f7: "--color-purple-500",
  "8255b8": "--color-purple-callout",
  "8e4ec6": "--color-purple-600",
  "8b5cf6": "--color-violet-500",
  c084fc: "--color-purple-300",
  b597e0: "--color-purple-soft",
  f9a8d4: "--color-pink-300",
  fde58a: "--color-find-hit",
  f5c542: "--color-amber-400",
  d9a43a: "--color-amber-500",
  f6a03c: "--color-amber-orange",
  d97706: "--color-amber-600",
  d8912a: "--color-amber-550",
  c2951c: "--color-amber-callout",
  "7a6520": "--color-amber-ink",
  c47a2f: "--color-orange-wood",
  d9480f: "--color-orange-600",
  d6772a: "--color-orange-callout",
  b5631c: "--color-orange-brown",
  fff7ed: "--color-orange-50",
  fed7aa: "--color-orange-200",
  "9a3412": "--color-orange-800",
  fffaf1: "--color-cream-50",
  "8c2c1b": "--color-rust",
  "3a362f": "--color-dark-surface",
};

function expand(hex) {
  let h = String(hex).toLowerCase().replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (h.length === 8) h = h.slice(0, 6);
  return h;
}

function styleBodies(html) {
  return (html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join("\n");
}

function collectHexes(text) {
  const found = new Map();
  const re = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
  let m;
  while ((m = re.exec(text))) {
    const e = expand(m[1]);
    found.set(e, (found.get(e) || 0) + 1);
  }
  return found;
}

const featureFiles = ["chrome_like_offline_pdf_editor.html", "note.css", "note.html"];
const found = new Map();
for (const f of featureFiles) {
  let t = fs.readFileSync(path.join(ROOT, f), "utf8");
  if (f.endsWith(".html")) t = styleBodies(t);
  for (const [hex, n] of collectHexes(t)) found.set(hex, (found.get(hex) || 0) + n);
}

const map = { ...themeRaw, ...extras };
for (const hex of found.keys()) {
  if (!map[hex]) map[hex] = `--tone-${hex}`;
}

const lines = [];
lines.push("/* Design tokens — D1 extract of the current look (no visual change). */");
lines.push("/* Layer 1 raw palette lives only here; feature CSS uses semantic / component vars. */");
lines.push(":root{");
lines.push("  /* Current chrome palette (was theme.css) */");
lines.push("  --color-bg:#f5ead8;--color-surface:#ebddc5;--color-text:#201e1d;--color-accent:#c67139;--color-accent-2:#7a8a5e;");
lines.push("  --color-divider:color-mix(in srgb,#201e1d 16%,transparent);");
lines.push("  --color-neutral-100:#f9f4ed;--color-neutral-200:#eee7db;--color-neutral-300:#dcd3c4;--color-neutral-400:#c0b6a5;");
lines.push("  --color-neutral-500:#a19786;--color-neutral-600:#82796a;--color-neutral-700:#645c50;--color-neutral-800:#474238;--color-neutral-900:#2e2b25;");
lines.push("  --color-accent-100:#fff2eb;--color-accent-200:#ffe1d0;--color-accent-300:#ffc6a5;--color-accent-400:#f6a06b;");
lines.push("  --color-accent-500:#d67f48;--color-accent-600:#b2622d;--color-accent-700:#8c491a;--color-accent-800:#643312;--color-accent-900:#402310;");
lines.push("  --color-accent-2-100:#f0fae1;--color-accent-2-200:#e1eecc;--color-accent-2-300:#ccdbb2;--color-accent-2-500:#8fa073;--color-accent-2-600:#728157;");
lines.push('  --font-heading:"Caprasimo",system-ui,sans-serif;--font-body:"Figtree",system-ui,sans-serif;--font-mono:ui-monospace,Consolas,"Cascadia Mono",monospace;');
lines.push("  --font-ui:var(--font-body);--font-read:var(--font-body);");
lines.push("  --radius-sm:8px;--radius-md:16px;--radius-lg:28px;");
lines.push("  --r-sm:3px;--r-md:6px;--r-lg:10px;--r-pill:999px;");
lines.push("  --s-1:4px;--s-2:8px;--s-3:12px;--s-4:16px;--s-5:24px;--s-6:32px;--s-7:48px;--s-8:64px;");
lines.push("  --dur-fast:120ms;--dur-base:200ms;--dur-slow:320ms;");
lines.push("  --ease-out:cubic-bezier(.2,.8,.2,1);--ease-in-out:cubic-bezier(.4,0,.2,1);");
lines.push("  --shadow-sm:0 1px 2px color-mix(in srgb,#2e2b25 14%,transparent);");
lines.push("  --shadow-md:0 3px 10px color-mix(in srgb,#2e2b25 16%,transparent);");
lines.push("  --shadow-lg:0 12px 32px color-mix(in srgb,#2e2b25 22%,transparent);");
lines.push("  /* Semantic aliases */");
lines.push("  --bg:var(--color-bg);--panel:var(--color-neutral-100);--surface:var(--color-surface);--surface-2:var(--color-neutral-100);");
lines.push("  --ink:var(--color-text);--muted:var(--color-neutral-600);--faint:var(--color-neutral-500);");
lines.push("  --line:var(--color-divider);--line-strong:var(--color-neutral-300);");
lines.push("  --border:var(--color-divider);--blue:var(--color-accent);--blue2:var(--color-accent-200);");
lines.push("  --accent:var(--color-accent);--accent-ink:var(--color-bg);");
lines.push("  --danger:#b42318;--ok:#2f6b3b;--warn:#d97706;");
lines.push("  --note:#fff2c7;--note-dark:#4a3d12;--shadow:var(--shadow-lg);--side:280px;--viewer-flex:1fr;");
lines.push("  /* Highlight defaults (fixed across themes later) */");
lines.push("  --hl-yellow:#fde58a;--hl-green:#9fd49a;--hl-pink:#f9a8d4;--hl-blue:#7cb3ff;");
lines.push("  /* D1 parity tokens for former raw hex in feature CSS */");

const skipHex = new Set(["b42318", "fff2c7", "4a3d12", "2f6b3b", "d97706", "fde58a", "9fd49a", "f9a8d4", "7cb3ff"]);
const extraDecls = [];
for (const [hex, token] of Object.entries(map)) {
  if (themeRaw[hex]) continue;
  if (skipHex.has(hex)) continue;
  if (token === "--danger" || token === "--note" || token === "--note-dark") continue;
  extraDecls.push(`  ${token}:#${hex};`);
}
extraDecls.sort();
lines.push(...extraDecls);
lines.push("}");
lines.push("body.dark{");
lines.push("  --color-bg:#2e2b25;--color-surface:#3a362f;--color-text:#f5ead8;--color-divider:color-mix(in srgb,#f5ead8 18%,transparent);");
lines.push("  --color-neutral-100:#3a362f;--color-neutral-200:#474238;--color-neutral-300:#645c50;");
lines.push("  --panel:#3a362f;--surface:#3a362f;--surface-2:#474238;--ink:#f5ead8;");
lines.push("  --muted:#c0b6a5;--faint:#a19786;--border:var(--color-divider);--line:var(--color-divider);");
lines.push("  --blue2:#643312;--note:#4a3d12;--shadow:0 12px 32px rgba(0,0,0,.45);");
lines.push("}");
lines.push("");
lines.push("/* Comfort writing-surface vars (match current note chrome until Comfort applies). */");
lines.push(":root{");
lines.push("  --comfort-page:var(--color-neutral-100);");
lines.push("  --comfort-ink:var(--color-text);");
lines.push("  --comfort-line-height:1.65;");
lines.push("  --comfort-font-size:15px;");
lines.push("  --comfort-font-writing:var(--font-body);");
lines.push("  --comfort-font-app:var(--font-body);");
lines.push("  --comfort-font-mono:var(--font-mono);");
lines.push("  --comfort-brightness:1;");
lines.push("  --comfort-pdf-tint:none;");
lines.push("}");
lines.push("");

fs.writeFileSync(path.join(ROOT, "tokens.css"), `${lines.join("\n")}\n`);
fs.writeFileSync(
  path.join(ROOT, "theme.css"),
  "/* Re-exports tokens for existing <link href=\"theme.css\">. Source of truth: tokens.css */\n@import url(\"./tokens.css\");\n",
);

function replaceHexesInCss(css) {
  return css.replace(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g, (full, raw) => {
    const token = map[expand(raw)];
    return token ? `var(${token})` : full;
  });
}

function transformHtml(file) {
  let t = fs.readFileSync(path.join(ROOT, file), "utf8");
  t = t.replace(/<style(\b[^>]*)>([\s\S]*?)<\/style>/gi, (_all, attrs, body) => `<style${attrs}>${replaceHexesInCss(body)}</style>`);
  if (!t.includes('href="tokens.css"') && t.includes('href="theme.css"')) {
    t = t.replace(
      '<link rel="stylesheet" href="theme.css" />',
      '<link rel="stylesheet" href="tokens.css" />\n<link rel="stylesheet" href="theme.css" />',
    );
  }
  fs.writeFileSync(path.join(ROOT, file), t);
}

function transformCssFile(file) {
  const t = fs.readFileSync(path.join(ROOT, file), "utf8");
  fs.writeFileSync(path.join(ROOT, file), replaceHexesInCss(t));
}

transformHtml("chrome_like_offline_pdf_editor.html");
transformHtml("note.html");
transformCssFile("note.css");

function countHex(file) {
  let t = fs.readFileSync(path.join(ROOT, file), "utf8");
  if (file.endsWith(".html")) t = styleBodies(t);
  return collectHexes(t).size ? [...collectHexes(t).values()].reduce((a, b) => a + b, 0) : 0;
}

console.log(
  JSON.stringify(
    {
      tokensBytes: fs.statSync(path.join(ROOT, "tokens.css")).size,
      mapSize: Object.keys(map).length,
      remaining: {
        html: countHex("chrome_like_offline_pdf_editor.html"),
        noteCss: countHex("note.css"),
        noteHtml: countHex("note.html"),
      },
    },
    null,
    2,
  ),
);
