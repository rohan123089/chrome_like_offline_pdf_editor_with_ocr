/**
 * D1 hex budget: feature chrome CSS outside tokens.css should not carry raw hex.
 * Run: node tests/tokens-hex-budget-tests.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const { test, finish, assert, assertEq } = createNodeHarness("tokens-hex-budget");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const HEX_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

/** Soft budget: prefer 0; allow a few escapes if CSS syntax forces them. */
const FEATURE_HEX_BUDGET = 5;

function styleBodies(html) {
  return (html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join("\n");
}

function countHex(text) {
  return (String(text).match(HEX_RE) || []).length;
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

await test("tokens.css exists and declares the current palette", () => {
  const css = read("tokens.css");
  assert(css.includes("--color-bg:"), "missing --color-bg");
  assert(css.includes("--color-text:"), "missing --color-text");
  assert(css.includes("--s-1:"), "missing spacing scale");
  assert(css.includes("--r-pill:"), "missing radius tokens");
  assert(css.includes("--dur-fast:"), "missing motion tokens");
  assert(css.includes("--comfort-page:"), "missing comfort vars");
  assert(countHex(css) > 20, "tokens.css should own the raw palette");
});

await test("theme.css re-exports tokens.css", () => {
  const theme = read("theme.css");
  assert(theme.includes('url("./tokens.css")') || theme.includes("url('./tokens.css')"), "theme.css should @import tokens.css");
});

await test("feature CSS hex budget (HTML styles + note.css)", () => {
  const html = countHex(styleBodies(read("chrome_like_offline_pdf_editor.html")));
  const noteCss = countHex(read("note.css"));
  const noteHtml = countHex(styleBodies(read("note.html")));
  const total = html + noteCss + noteHtml;
  assert(
    total <= FEATURE_HEX_BUDGET,
    `feature CSS raw hex ${total} (html=${html}, note.css=${noteCss}, note.html=${noteHtml}) exceeds budget ${FEATURE_HEX_BUDGET}`,
  );
});

await test("main HTML and note.html link tokens.css", () => {
  assert(read("chrome_like_offline_pdf_editor.html").includes('href="tokens.css"'));
  assert(read("note.html").includes('href="tokens.css"'));
});

await test("every var(--color-*) in note/chrome CSS is declared in tokens.css", () => {
  const tokens = read("tokens.css");
  const declared = new Set([...tokens.matchAll(/--([a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
  const sources = [
    read("note.css"),
    styleBodies(read("chrome_like_offline_pdf_editor.html")),
    styleBodies(read("note.html")),
  ].join("\n");
  const missing = new Set();
  for (const m of sources.matchAll(/var\(--(color-[a-z0-9-]+)(?:,[^)]*)?\)/gi)) {
    if (!declared.has(m[1])) missing.add(m[1]);
  }
  assertEq([...missing].sort().join(","), "", `undefined color tokens: ${[...missing].join(", ")}`);
  assert(declared.has("color-find-hit"), "missing --color-find-hit alias");
});

finish();
