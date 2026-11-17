/**
 * Printable documents: options from properties, resume rows, page CSS, saving the layout.
 * Run: node tests/print-layout-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { buildPrintHtml, printOptionsFromMeta, printOptionsToMeta, splitResumeRows, stripFrontmatter } from "../js/core/printLayout.js";
import { templateBody } from "../js/home/newNote.js";

const { test, finish, assert, assertEq } = createNodeHarness("print-layout");
const fakeRender = (md) =>
  md
    .split(/\n{2,}/)
    .map((b) => (b.startsWith("# ") ? `<h1>${b.slice(2)}</h1>` : b.startsWith("## ") ? `<h2>${b.slice(3)}</h2>` : `<p>${b}</p>`))
    .join("\n");

try {
  await test("layout follows type:, properties override, junk falls back", () => {
    assertEq(printOptionsFromMeta({ type: "resume" }).layout, "resume");
    assertEq(printOptionsFromMeta({ type: "bibliography" }).spacing, "double");
    assertEq(printOptionsFromMeta({}).layout, "document");
    const o = printOptionsFromMeta({ layout: "resume", paper: "A4", margins: "wide", font: "serif", "font-size": "12", "page-numbers": "true" });
    assertEq([o.paper, o.margins, o.font, o.fontSize, o.pageNumbers].join(","), "a4,wide,serif,12,true");
    assertEq(printOptionsFromMeta({ paper: "tabloid", "font-size": "99" }).paper, "letter");
    assertEq(printOptionsFromMeta({ "font-size": "99" }).fontSize, 14);
  });

  await test("saving writes only what differs from the layout's defaults", () => {
    assertEq(JSON.stringify(printOptionsToMeta(printOptionsFromMeta({ layout: "resume" }))), JSON.stringify({ layout: "resume" }));
    const changed = { ...printOptionsFromMeta({ layout: "resume" }), paper: "a4", pageNumbers: true };
    assertEq(JSON.stringify(printOptionsToMeta(changed)), JSON.stringify({ layout: "resume", paper: "a4", "page-numbers": "true" }));
  });

  await test("resume rows put the part after | on the right, tables untouched", () => {
    assertEq(
      splitResumeRows("<p><strong>RA</strong>, Lab | 2023 – 2025</p>"),
      '<p class="row"><span class="l"><strong>RA</strong>, Lab</span><span class="r">2023 – 2025</span></p>',
    );
    assertEq(splitResumeRows("<p>no bar here</p>"), "<p>no bar here</p>");
    assertEq(splitResumeRows("<td>a | b</td>"), "<td>a | b</td>");
  });

  await test("printable HTML: properties never print, @page carries paper and margins, page breaks work", async () => {
    const md = "---\ntype: resume\npaper: a4\n---\n# Jane\n\n**RA**, Lab | 2023\n\n\\pagebreak\n\nMore";
    const html = await buildPrintHtml(md, printOptionsFromMeta({ type: "resume", paper: "a4" }), { renderHtml: fakeRender, title: "Jane" });
    assert(!html.includes("type: resume"), "properties hidden");
    assert(html.includes("@page { size: A4; margin: 0.5in; }"), "A4, narrow margins for a resume");
    assert(html.includes('class="row"'), "resume rows");
    assert(html.includes('class="pagebreak"'), "page break");
    assertEq(stripFrontmatter("---\na: 1\n---\nbody"), "body");
  });

  await test("printable templates: resume, bibliography and document", () => {
    const resume = templateBody("resume", { title: "Resume 2026" });
    assert(resume.includes("layout: resume") && resume.includes("# Your Name") && resume.includes(" | 2023 – 2025"), "resume template");
    assertEq(printOptionsFromMeta({ type: "resume" }).layout, "resume");
    const bib = templateBody("bibliography", { title: "Sources" });
    assert(bib.includes("# References") && bib.includes("citation-style: APA 7"), "bibliography template");
    assert(templateBody("document", { title: "Handout" }).includes("# Handout"), "document template");
  });
} finally {
  finish();
}
