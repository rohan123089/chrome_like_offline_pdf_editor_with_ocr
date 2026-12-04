#!/usr/bin/env node
/**
 * Contrast gate for the Paper & Ink look (Kula-Implementation-Plan, "The look").
 *
 * Reads the two marked blocks in tokens.css (`@theme paper-light`, `@theme paper-dark`) and checks the
 * token pairs: text pairs at 4.5:1, large text and icons at 3:1.
 *
 * The muted token fails 4.5:1 on tinted cards, so secondary text on a tint uses `--ink-2-on-tint`.
 * This script picks that value: the lightest mix from muted toward ink that passes on every tint.
 *
 *   node scripts/check-contrast.cjs           check (exit 1 on any failure)
 *   node scripts/check-contrast.cjs --write   pick --ink-2-on-tint for each theme and save it to tokens.css
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const TOKENS = path.resolve(__dirname, "..", "tokens.css");
const TEXT_MIN = 4.5;
const LARGE_MIN = 3;
const TINTS = ["butter", "blush", "sage", "sky", "lilac", "teal", "rose"];
const THEMES = [
  { name: "paper-light", marker: "@theme paper-light" },
  { name: "paper-dark", marker: "@theme paper-dark" },
];

function channel(c) {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
function ratio(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function mix(from, to, t) {
  const a = parseInt(from.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const ch = (shift) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Returns { start, end, body } of the `{ ... }` block that follows a marker comment. */
function blockAfter(css, marker) {
  const at = css.indexOf(marker);
  if (at < 0) return null;
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  if (open < 0 || close < 0) return null;
  return { start: open + 1, end: close, body: css.slice(open + 1, close) };
}
function hexVars(body) {
  const vars = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*[;}\n]/g)) vars[m[1]] = m[2].toUpperCase();
  return vars;
}

/** Lightest mix from muted toward ink that reaches `min` on every tint. */
function pickInk2(vars, min = TEXT_MIN + 0.1) {
  const muted = vars["--muted"];
  const ink = vars["--color-text"];
  for (let i = 0; i <= 100; i++) {
    const c = mix(muted, ink, i / 100);
    if (TINTS.every((t) => ratio(c, vars[`--tint-${t}`]) >= min)) return c;
  }
  return ink;
}

function pairsFor(vars) {
  const v = (n) => vars[n];
  const pairs = [
    ["ink on background", v("--color-text"), v("--color-bg"), TEXT_MIN],
    ["ink on surface", v("--color-text"), v("--color-surface"), TEXT_MIN],
    ["muted on background", v("--muted"), v("--color-bg"), TEXT_MIN],
    ["muted on surface", v("--muted"), v("--color-surface"), TEXT_MIN],
    ["text on accent fill", v("--accent-ink"), v("--color-accent"), TEXT_MIN],
    ["accent on background (large text, icons)", v("--color-accent"), v("--color-bg"), LARGE_MIN],
    ["accent on surface (large text, icons)", v("--color-accent"), v("--color-surface"), LARGE_MIN],
  ];
  for (const t of TINTS) {
    pairs.push([`ink on ${t}`, v("--color-text"), v(`--tint-${t}`), TEXT_MIN]);
    pairs.push([`secondary on ${t}`, v("--ink-2-on-tint"), v(`--tint-${t}`), TEXT_MIN]);
  }
  return pairs;
}

function check(css) {
  const failures = [];
  const lines = [];
  for (const theme of THEMES) {
    const block = blockAfter(css, theme.marker);
    if (!block) {
      failures.push(`${theme.name}: block not found in tokens.css`);
      continue;
    }
    const vars = hexVars(block.body);
    for (const [label, fg, bg, min] of pairsFor(vars)) {
      if (!fg || !bg) {
        failures.push(`${theme.name}: ${label} is missing a literal hex value`);
        continue;
      }
      const r = ratio(fg, bg);
      const ok = r >= min;
      lines.push(`${ok ? "ok  " : "FAIL"} ${theme.name.padEnd(11)} ${label.padEnd(42)} ${fg} on ${bg}  ${r.toFixed(2)}:1 (min ${min})`);
      if (!ok) failures.push(`${theme.name}: ${label} is ${r.toFixed(2)}:1, needs ${min}:1`);
    }
  }
  return { failures, lines };
}

function write() {
  let css = fs.readFileSync(TOKENS, "utf8");
  for (const theme of THEMES) {
    const block = blockAfter(css, theme.marker);
    if (!block) throw new Error(`${theme.name}: block not found`);
    const vars = hexVars(block.body);
    const picked = pickInk2(vars);
    const body = block.body.replace(/(--ink-2-on-tint\s*:\s*)#[0-9a-fA-F]{6}/, `$1${picked}`);
    css = css.slice(0, block.start) + body + css.slice(block.end);
    console.log(`${theme.name}: --ink-2-on-tint ${picked}`);
  }
  fs.writeFileSync(TOKENS, css);
}

if (require.main === module) {
  if (process.argv.includes("--write")) write();
  const { failures, lines } = check(fs.readFileSync(TOKENS, "utf8"));
  if (process.argv.includes("--verbose") || failures.length) console.log(lines.join("\n"));
  if (failures.length) {
    console.error(`\ncheck-contrast: ${failures.length} failing pair(s)`);
    for (const f of failures) console.error(`  - ${f}`);
    console.error("Run `node scripts/check-contrast.cjs --write` to re-pick the secondary-on-tint value.");
    process.exit(1);
  }
  console.log(`check-contrast: ${lines.length} pairs pass (text ${TEXT_MIN}:1, large ${LARGE_MIN}:1)`);
}

module.exports = { ratio, luminance, mix, pickInk2, hexVars, blockAfter, check };
