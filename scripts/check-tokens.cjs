#!/usr/bin/env node
/**
 * Token gate (Kula-Implementation-Plan, rule 5 and P3e).
 *
 * 1. New feature folders use tokens only: no hex or rgb()/hsl() colours, no font names,
 *    no pixel radii, no millisecond durations. Use the variables from tokens.css.
 * 2. The Paper & Ink light and dark sets define the same colour variables, and keep the Classic names.
 *
 * Old folders (Library, Notes, PDF reader, Sync, Home) are a worklist, not a gate: they are
 * counted for information only. Add a folder to NEW_FOLDERS when it is created.
 *
 *   node scripts/check-tokens.cjs
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const TOKENS = path.join(ROOT, "tokens.css");

/** Folders that must be clean. Missing folders are skipped (they are added by later steps). */
const NEW_FOLDERS = ["js/ui", "js/inbox", "js/keep", "js/satchel", "js/calendar", "js/todo"];
/** Old files counted for information only. */
const LEGACY_REPORT = ["js", "homeBase.css", "note.css", "chrome_like_offline_pdf_editor.html"];
const EXT = new Set([".js", ".mjs", ".cjs", ".css", ".html"]);

const FONT_NAMES = [
  "IBM Plex", "Newsreader", "Caprasimo", "Figtree", "Inter", "Roboto", "Arial", "Helvetica", "Georgia", "Times New Roman",
  "Courier", "Consolas", "Cascadia", "Segoe UI", "SF Pro", "system-ui", "sans-serif", "monospace", "serif",
  "Lora", "Literata", "Merriweather", "Lexend", "Atkinson", "OpenDyslexic", "JetBrains", "Fira Code",
];

const RULES = [
  { id: "hex colour", re: /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,4}\b(?![\w-])/g, skip: (line, m) => isIdSelector(line, m) },
  { id: "rgb/hsl colour", re: /\b(?:rgba?|hsla?)\(\s*\d/g },
  { id: "font name", re: new RegExp(`font-family\\s*:[^;}]*(?:${FONT_NAMES.map(esc).join("|")})|["'](?:${FONT_NAMES.map(esc).join("|")})["']`, "gi") },
  { id: "pixel radius", re: /border-radius\s*:\s*(?:[^;}]*\s)?\d+(?:\.\d+)?px/g },
  { id: "ms duration", re: /(?:transition|animation)[\w-]*\s*:[^;}]*\b\d+(?:\.\d+)?m?s\b/g },
];

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** `#foo` in a CSS selector or an anchor/id string is not a colour: hex digits only count when 3/4/6/8 long and letters a-f. */
function isIdSelector(line, m) {
  const text = m[0];
  if (/^#[0-9]+$/.test(text) && text.length !== 4 && text.length !== 7) return true;
  const before = line.slice(0, m.index);
  return /(?:getElementById|querySelector(?:All)?|href=|\.closest)\(?\s*["'`]?[^"'`]*$/.test(before) && !/(?:color|background|border|fill|stroke|shadow)[^;]*$/.test(before);
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const st = fs.statSync(dir);
  if (st.isFile()) {
    if (EXT.has(path.extname(dir))) out.push(dir);
    return out;
  }
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    walk(path.join(dir, name), out);
  }
  return out;
}

function stripComments(text, ext) {
  let t = text;
  if (ext !== ".html") t = t.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") t = t.replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));
  return t;
}

function scanFile(file) {
  const ext = path.extname(file);
  const text = stripComments(fs.readFileSync(file, "utf8"), ext);
  const hits = [];
  text.split("\n").forEach((line, i) => {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line))) {
        if (rule.skip && rule.skip(line, m)) continue;
        hits.push({ line: i + 1, rule: rule.id, text: m[0].trim().slice(0, 60) });
      }
    }
  });
  return hits;
}

/** Variable names a token block defines (colour-ish only). */
function blockVarNames(css, marker) {
  const at = css.indexOf(marker);
  if (at < 0) return null;
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  const names = new Set();
  for (const m of css.slice(open + 1, close).matchAll(/(--[\w-]+)\s*:/g)) names.add(m[1]);
  return names;
}

function checkThemes(css) {
  const problems = [];
  const light = blockVarNames(css, "@theme paper-light");
  const dark = blockVarNames(css, "@theme paper-dark");
  if (!light || !dark) return ["tokens.css: the paper-light and paper-dark blocks are missing"];
  const classic = new Set();
  const rootEnd = css.indexOf("body.dark{");
  for (const m of css.slice(0, rootEnd < 0 ? css.length : rootEnd).matchAll(/(--[\w-]+)\s*:/g)) classic.add(m[1]);
  const mustDefine = ["--color-bg", "--color-surface", "--color-text", "--color-accent", "--color-divider", "--muted", "--ink", "--bg", "--panel", "--surface", "--line", "--accent", "--accent-ink"];
  for (const n of mustDefine) {
    if (!light.has(n)) problems.push(`paper-light does not define ${n}`);
    if (!dark.has(n)) problems.push(`paper-dark does not define ${n}`);
  }
  for (const n of light) {
    if (/^--(color|tint|ink-2|muted|faint|line|bg|panel|surface|accent|ink)/.test(n) && !dark.has(n) && !/^--color-(accent|neutral)-(?:[1-9]00|50)$|^--color-accent-2-(?:100|200|500|600)$|^--font|^--comfort/.test(n)) {
      problems.push(`paper-dark is missing ${n}, which paper-light defines`);
    }
  }
  const invented = [...light].filter((n) => /^--(color|dur|ease)-/.test(n) && !classic.has(n));
  if (invented.length) problems.push(`paper-light invents colour names Classic does not have: ${invented.join(", ")}`);
  return problems;
}

function main() {
  let bad = 0;
  for (const folder of NEW_FOLDERS) {
    const dir = path.join(ROOT, folder);
    for (const file of walk(dir)) {
      for (const h of scanFile(file)) {
        bad++;
        console.error(`${path.relative(ROOT, file).replace(/\\/g, "/")}:${h.line}  ${h.rule}: ${h.text}`);
      }
    }
  }
  const problems = checkThemes(fs.readFileSync(TOKENS, "utf8"));
  for (const p of problems) {
    bad++;
    console.error(p);
  }
  if (bad) {
    console.error(`\ncheck-tokens: ${bad} problem(s). Use the variables in tokens.css instead of literal colours, fonts, radii and durations.`);
    process.exit(1);
  }
  const checked = NEW_FOLDERS.filter((f) => fs.existsSync(path.join(ROOT, f)));
  let legacy = 0;
  for (const entry of LEGACY_REPORT) {
    for (const file of walk(path.join(ROOT, entry))) {
      if (checked.some((f) => path.relative(ROOT, file).replace(/\\/g, "/").startsWith(f + "/"))) continue;
      legacy += scanFile(file).filter((h) => h.rule === "hex colour" || h.rule === "rgb/hsl colour").length;
    }
  }
  console.log(`check-tokens: clean (${checked.join(", ") || "no new folders yet"}); Paper & Ink light and dark match. Old screens still carry ${legacy} literal colours (worklist, not a gate).`);
}

if (require.main === module) main();
module.exports = { scanFile, checkThemes, RULES };
