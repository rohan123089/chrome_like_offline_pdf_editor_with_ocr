/**
 * Obsidian-flavored Markdown (js/core/obsidianMarkdown.js): link/tag parsing rules and the HTML
 * renderer's extensions. DOMPurify has no DOM in Node, so this checks marked's output directly.
 * Run: node tests/obsidian-markdown-tests.mjs
 */

import assert from "node:assert/strict";
import {
  calloutGroup,
  extractLinks,
  extractSection,
  extractTags,
  headingKey,
  noteAliases,
  renderObsidianHtml,
  setMarkdownLibLoader,
  splitLinkInner,
  stripHidden,
} from "../js/core/obsidianMarkdown.js";

setMarkdownLibLoader(() => Promise.all([import("marked"), import("dompurify")]));
import { parseFrontmatter, splitFrontmatter } from "../js/home/homeModel.js";
import { addQuestions, createDeck, serializeDeck } from "../js/core/studyDeck.js";

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${err?.stack || err}`);
  }
}

const html = async (md) => (await renderObsidianHtml(md)).html;

await test("wikilink parts: target, heading, block, alias", () => {
  assert.deepEqual(splitLinkInner("Note#Heading|Alias"), { target: "Note", subpath: "Heading", alias: "Alias" });
  assert.deepEqual(splitLinkInner("#^q1"), { target: "", subpath: "^q1", alias: "" });
  assert.deepEqual(splitLinkInner("a/b.pdf#page=4|p. 4"), { target: "a/b.pdf", subpath: "page=4", alias: "p. 4" });
  assert.deepEqual(splitLinkInner("Table\\|Alias"), { target: "Table", subpath: "", alias: "Alias" });
});

await test("links: code blocks, inline code, %% and HTML comments ignored; frontmatter links kept", () => {
  const note = [
    "---",
    'hub: "[[CSI README|CSI]]"',
    "---",
    "Real [[Alpha]] and ![[Pic.png]].",
    "```",
    "[[InFence]]",
    "```",
    "Inline `[[InCode]]` here. %% [[InComment]] %% <!-- [[InHtml]] -->",
    "%%",
    "[[InBlockComment]]",
    "%%",
    "[[Beta#Section|B]]",
  ].join("\n");
  const links = extractLinks(note);
  assert.deepEqual(links.map((l) => l.target), ["CSI README", "Alpha", "Pic.png", "Beta"]);
  assert.equal(links[0].frontmatter, true);
  assert.equal(links[2].embed, true);
  assert.equal(links[3].subpath, "Section");
  assert.doesNotMatch(stripHidden("x `[[a]]` y"), /\[\[/);
});

await test("tags: frontmatter + inline, not in code, headings or link anchors", () => {
  const note = "---\ntags: [type/topic-note, Endocrine]\n---\n# Heading\nText #adrenal/crisis and (#renal) but not a#b, `#code`, [x](#anchor), [[Note#Heading]]\n## Also #inHeading";
  assert.deepEqual(extractTags(note), ["type/topic-note", "Endocrine", "adrenal/crisis", "renal", "inHeading"]);
});

await test("aliases property and heading keys match Obsidian's loose heading links", () => {
  assert.deepEqual(noteAliases(parseFrontmatter(splitFrontmatter("---\naliases:\n  - Addison\n  - AI\n---\n").fm)), ["Addison", "AI"]);
  assert.deepEqual(noteAliases({ alias: "One, Two" }), ["One", "Two"]);
  assert.equal(headingKey("Adrenal **Crisis**: Workup"), headingKey("Adrenal Crisis Workup"));
  assert.equal(headingKey("Weak spots"), "weak spots");
  assert.equal(headingKey("[[CYP450]] inhibitors"), "cyp450 inhibitors");
});

await test("render: callouts with titles, groups and folding", async () => {
  const out = await html("> [!warning] Weak spots\n> - [[A|Alpha]] - 2 missed\n\n> [!tip]- Hidden\n> body\n\n> [!faq]+\n> open\n\n> plain quote");
  assert.match(out, /<div class="obsCallout" data-callout="warning" data-callout-group="warning"><div class="obsCalloutTitle">Weak spots<\/div><div class="obsCalloutBody"><ul>\s*<li><a href="#" class="qlWikilink" data-wikilink="A" data-subpath="">Alpha<\/a> - 2 missed<\/li>/);
  assert.match(out, /<details class="obsCallout" data-callout="tip" data-callout-group="tip"><summary class="obsCalloutTitle">Hidden<\/summary>/);
  assert.match(out, /<details class="obsCallout" data-callout="faq" data-callout-group="question" open><summary class="obsCalloutTitle">Faq<\/summary>/);
  assert.match(out, /<blockquote>\s*<p>plain quote<\/p>/);
  assert.equal(calloutGroup("bug"), "danger");
  assert.equal(calloutGroup("unknown"), "note");
});

await test("render: ==highlight==, hidden %% comments, #tags, block ids", async () => {
  const out = await html("A ==key **point**== here %%secret%% end #renal/acid\n\n%%\nhidden block\n%%\n\nLast line ^q1");
  assert.match(out, /<mark>key <strong>point<\/strong><\/mark>/);
  assert.doesNotMatch(out, /secret|hidden block/);
  assert.match(out, /<span class="obsTag">#renal\/acid<\/span>/);
  assert.match(out, /Last line<span class="obsBlockId" data-block="q1"><\/span>/);
});

await test("render: footnotes numbered by first reference with a list at the end", async () => {
  const out = await html("One[^b] two[^a] again[^b].\n\n[^a]: Alpha note.\n[^b]: Beta **note**.");
  assert.match(out, /One<sup class="obsFnRef"><a href="#" data-footnote="b">1<\/a><\/sup> two<sup class="obsFnRef"><a href="#" data-footnote="a">2<\/a><\/sup> again<sup class="obsFnRef"><a href="#" data-footnote="b">1<\/a><\/sup>/);
  assert.match(out, /<section class="obsFootnotes"><ol><li data-footnote-def="b">Beta <strong>note<\/strong>\.<\/li><li data-footnote-def="a">Alpha note\.<\/li><\/ol><\/section>$/);
});

await test("render: math, but prices stay text", async () => {
  const r = await renderObsidianHtml("Energy $E = mc^2$ and $x$.\n\n$$\n\\frac{a}{b}\n$$\n");
  assert.equal(r.hasMath, true);
  assert.match(r.html, /<span class="obsMath" data-tex="E = mc\^2">/);
  assert.match(r.html, /<span class="obsMath" data-tex="x">/);
  assert.match(r.html, /<div class="obsMath obsMathBlock" data-tex="\\frac\{a\}\{b\}">/);
  const prices = await renderObsidianHtml("It cost $5 and $10, or $3.50 to $4.");
  assert.equal(prices.hasMath, false);
  assert.match(prices.html, /\$5 and \$10, or \$3\.50 to \$4\./);
  assert.equal((await renderObsidianHtml("Use `$x$` literally")).hasMath, false);
});

await test("render: heading/block links, embeds, images, mermaid, checklists", async () => {
  const out = await html(
    [
      "## Adrenal **Crisis**",
      "See [[Note#Heading]], [[#^q2]] and [[Lecture.pdf#page=4|p. 4]].",
      "",
      "![[Other note#Part]] ![[slide.png|300]] ![[Lecture.pdf#page=2]] ![local](img/a%20b.png) ![web](https://x.test/a.png)",
      "",
      "- [ ] todo",
      "- [x] done",
      "",
      "```mermaid",
      "graph LR; A-->B",
      "```",
      "```js",
      "const a = '[[not a link]]';",
      "```",
    ].join("\n"),
  );
  assert.match(out, /<h2 data-heading="adrenal crisis">Adrenal <strong>Crisis<\/strong><\/h2>/);
  assert.match(out, /data-wikilink="Note" data-subpath="Heading">Note › Heading<\/a>/);
  assert.match(out, /data-wikilink="" data-subpath="\^q2">q2<\/a>/);
  assert.match(out, /data-wikilink="Lecture.pdf" data-subpath="page=4">p. 4<\/a>/);
  assert.match(out, /<span class="obsEmbed" data-embed="Other note" data-subpath="Part">/);
  assert.match(out, /<img class="obsEmbedImg" data-local-src="slide.png" alt="slide.png" data-width="300">/);
  assert.match(out, /<span class="obsEmbed obsEmbedPdf" data-embed="Lecture.pdf" data-subpath="page=2">/);
  assert.match(out, /<img class="obsEmbedImg" data-local-src="img\/a b.png" alt="local">/);
  assert.match(out, /<img src="https:\/\/x.test\/a.png" alt="web">/);
  assert.match(out, /<input (checked="" )?disabled="" type="checkbox"> todo/);
  assert.match(out, /<div class="obsMermaid"><pre class="obsMermaidSrc"><code>graph LR; A--&gt;B/);
  assert.match(out, /<code class="language-js">const a = &#39;\[\[not a link\]\]&#39;;/);
});

await test("sections for heading and block embeds", () => {
  const md = "# Top\nintro\n## Part\npart text\n### Sub\nsub text\n## Next\nnext\n\nPara one\nline two ^blk\n\nafter";
  assert.equal(extractSection(md, "Part"), "## Part\npart text\n### Sub\nsub text");
  assert.equal(extractSection(md, "Note#Sub"), "### Sub\nsub text");
  assert.equal(extractSection(md, "^blk"), "Para one\nline two");
  assert.equal(extractSection(md, "Missing"), md);
});

await test("render: color styles stay and other CSS is dropped", async () => {
  const { safeColorStyle } = await import("../js/core/obsidianMarkdown.js");
  assert.equal(safeColorStyle("color:#2e7d32"), "color: #2e7d32");
  assert.equal(safeColorStyle("color: #1565c0; background: #fff"), "color: #1565c0; background-color: #fff");
  assert.equal(safeColorStyle("color:red;position:fixed;background:url(https://evil.test/x)"), "color: red");
  assert.equal(safeColorStyle("background:url(javascript:alert(1))"), "");
  assert.equal(safeColorStyle("color: expression(alert(1))"), "");
  const out = await html('<span style="color:#2e7d32">**Bethanechol**</span> <span style="color:red;position:fixed">no</span>');
  assert.match(out, /style="color: #2e7d32"/);
  assert.match(out, /<strong>Bethanechol<\/strong>/);
  assert.match(out, /style="color: red"/);
  assert.doesNotMatch(out, /position|expression|url\(/);
});

await test("study file block ids and stable headings work in the renderer", async () => {
  const deck = createDeck({ pdfName: "L1.pdf", pageCount: 3 });
  addQuestions(deck, [{ prompt: "What is $K^+$ doing?", answer: "Moving", sourcePage: 1, sourceText: "potassium" }]);
  const md = serializeDeck(deck);
  const { body } = splitFrontmatter(md);
  const r = await renderObsidianHtml(body);
  assert.match(r.html, /data-block="q1"/);
  assert.match(r.html, /<h2 data-heading="questions">/);
  assert.match(r.html, /<h2 data-heading="sessions">/);
  assert.match(r.html, /data-callout="info"/);
  assert.doesNotMatch(r.html, /study id=q1/, "state comment stays hidden");
  assert.match(extractSection(body, "^q1"), /^\*\*Q:\*\* What is \$K\^\+\$ doing\?$/);
});

console.log(`\nobsidian-markdown: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
