/**
 * Note → Word export (js/core/docxExport.js), checked by reading the file back with mammoth.
 * Run: node tests/docx-export-tests.mjs
 */

import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
import { inlineRuns, markdownBlocks, noteToDocx } from "../js/core/docxExport.js";

const require = createRequire(import.meta.url);
const mammoth = require("mammoth");
const { test, finish, assert, assertEq } = createNodeHarness("docx-export");

const NOTE = [
  "---",
  "type: class-note",
  "---",
  "# Renal Physiology",
  "",
  "The **kidney** filters *blood* — see [the guide](https://example.org/guide) and [[GFR Notes|GFR]].",
  "",
  "## Steps",
  "",
  "- Filtration",
  "  - Glomerulus",
  "- Reabsorption",
  "",
  "1. First",
  "2. Second",
  "",
  "Between lists.",
  "",
  "1. Again one",
  "",
  "- [x] Done task",
  "- [ ] Open task",
  "",
  "> [!tip] Remember",
  "> Body of the callout",
  "",
  "| Drug | Class |",
  "|---|---|",
  "| Furosemide | Loop |",
  "",
  "```",
  "const x = 1 < 2;",
  "```",
  "",
  "\\pagebreak",
  "",
  "Last `code` and ~~gone~~ and ==marked==.",
].join("\n");

try {
  await test("block parser: headings, nested and separate lists, tasks, callout, table, code, page break", () => {
    const b = markdownBlocks(NOTE);
    const kinds = b.map((x) => x.type).join(",");
    assertEq(kinds, "heading,para,heading,item,item,item,item,item,para,item,item,item,quote,quote,table,code,pagebreak,para");
    const items = b.filter((x) => x.type === "item");
    assertEq(items.map((i) => i.level).join(""), "01000000");
    assertEq(new Set(items.filter((i) => i.ordered).map((i) => i.list)).size, 2, "two numbered lists");
    assertEq(items[6].task, true);
    assertEq(items[7].task, false);
    assert(!kinds.includes("frontmatter") && !JSON.stringify(b).includes("class-note"), "properties not exported");
  });

  await test("inline runs: bold, italic, links, wikilink alias, code, strike, highlight", () => {
    const runs = inlineRuns("**b** *i* [t](https://x.org) [[Note|alias]] `c` ~~s~~ ==m== ![[Pic.png]]");
    const pick = (f) => runs.filter(f).map((r) => r.text).join("|");
    assertEq(pick((r) => r.b), "b");
    assertEq(pick((r) => r.i), "i");
    assertEq(pick((r) => r.href === "https://x.org"), "t");
    assertEq(pick((r) => r.code), "c");
    assertEq(pick((r) => r.s), "s");
    assertEq(pick((r) => r.mark), "m");
    assert(runs.some((r) => r.text === "alias") && runs.some((r) => r.text === "[embedded: Pic.png]"), "wikilink and embed text");
  });

  await test("Word reads it back with real structure", async () => {
    const bytes = noteToDocx(NOTE, { title: "ignored: note has an H1" });
    const { value: html, messages } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
    assertEq(messages.filter((m) => m.type === "error").length, 0);
    assert(html.includes("<h1>Renal Physiology</h1>") && html.includes("<h2>Steps</h2>"), `headings: ${html.slice(0, 200)}`);
    assert(html.includes("<strong>kidney</strong>") && html.includes("<em>blood</em>"), "bold/italic");
    assert(html.includes('<a href="https://example.org/guide">the guide</a>'), "hyperlink");
    assert(/<ul><li>Filtration<ul><li>Glomerulus<\/li><\/ul><\/li><li>Reabsorption<\/li><\/ul>/.test(html), `nested bullets: ${html}`);
    assert(/<ol><li>First<\/li><li>Second<\/li><\/ol>/.test(html), "numbered list");
    assert(html.includes("<table>") && html.includes("Furosemide"), "table");
    assert(html.includes("const x = 1 &lt; 2;"), "code escaped");
    assert(!html.includes("ignored"), "title only added when there is no H1");
  });

  await test("a note without an H1 gets the title as one", async () => {
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(noteToDocx("Just text.", { title: "My Note" })) });
    assert(value.startsWith("<h1>My Note</h1>"), value);
  });
} finally {
  finish();
}
