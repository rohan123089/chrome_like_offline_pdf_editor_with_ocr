/**
 * Bundle the CodeMirror 6 pieces the note editor uses into one ES module,
 * libs/codemirror/codemirror.mjs, so the editor works offline with no bundler at runtime.
 * @codemirror/lang-markdown is left out on purpose: it pulls in the HTML, CSS and JavaScript
 * languages. The editor builds its markdown language from @lezer/markdown directly.
 *
 * Usage: npm run sync:codemirror
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "libs", "codemirror");

const EXPORTS = {
  "@codemirror/state": [
    "EditorState",
    "EditorSelection",
    "StateField",
    "StateEffect",
    "RangeSetBuilder",
    "Compartment",
    "Prec",
    "Transaction",
    "Annotation",
  ],
  "@codemirror/view": ["EditorView", "Decoration", "ViewPlugin", "WidgetType", "keymap", "drawSelection", "placeholder"],
  "@codemirror/commands": [
    "defaultKeymap",
    "history",
    "historyKeymap",
    "indentMore",
    "indentLess",
    "undo",
    "redo",
    "isolateHistory",
  ],
  "@codemirror/language": [
    "Language",
    "defineLanguageFacet",
    "syntaxTree",
    "ensureSyntaxTree",
    "syntaxHighlighting",
    "HighlightStyle",
    "indentUnit",
  ],
  "@lezer/markdown": ["parser", "GFM", "Strikethrough", "Table", "TaskList"],
  "@lezer/highlight": ["tags", "Tag", "styleTags"],
};

// Yjs + yCollab must ship in THIS bundle so they share one @codemirror/state (two copies break CM).
const YJS_EXPORTS = `
export { Doc, Text, Map as YMap, Array as YArray, UndoManager, applyUpdate, encodeStateAsUpdate, encodeStateVector } from "yjs";
export {
  Awareness,
  encodeAwarenessUpdate,
  applyAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
export { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
`;

const entry = `${Object.entries(EXPORTS)
  .map(([pkg, names]) => `export { ${names.join(", ")} } from "${pkg}";`)
  .join("\n")}\n${YJS_EXPORTS}`;
const versions = Object.fromEntries(
  [...Object.keys(EXPORTS), "yjs", "y-protocols", "y-codemirror.next"].map((p) => [
    p,
    require(path.join(ROOT, "node_modules", ...p.split("/"), "package.json")).version,
  ]),
);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: ROOT, sourcefile: "codemirror-entry.js" },
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  legalComments: "eof",
  outfile: path.join(OUT, "codemirror.mjs"),
  logLevel: "warning",
});
fs.writeFileSync(path.join(OUT, "VERSION.json"), `${JSON.stringify(versions, null, 2)}\n`);
console.log(`synced libs/codemirror (${Object.entries(versions).map(([k, v]) => `${k} ${v}`).join(", ")})`);
