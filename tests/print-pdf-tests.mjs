/**
 * The page document handed to the print dialog (js/core/printPdf.js).
 * Run: node tests/print-pdf-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { printDocumentHtml } from "../js/core/printPdf.js";

const { test, finish } = createNodeHarness("print-pdf");

const LETTER = { widthPt: 612, heightPt: 792 };
const LANDSCAPE = { widthPt: 792, heightPt: 612 };

await test("one named @page per paper size", ({ assertEq }) => {
  const html = printDocumentHtml([
    { url: "blob:a", ...LETTER },
    { url: "blob:b", ...LANDSCAPE },
    { url: "blob:c", ...LETTER },
  ]);
  assertEq((html.match(/@page s\d/g) || []).length, 2, "two distinct sizes");
  assertEq(html.includes("@page s0{size:612pt 792pt;margin:0}"), true, "portrait page rule");
  assertEq(html.includes("@page s1{size:792pt 612pt;margin:0}"), true, "landscape page rule");
  const classes = [...html.matchAll(/<img class="(s\d)"/g)].map((m) => m[1]);
  assertEq(classes.join(","), "s0,s1,s0", "each image uses its own size");
});

await test("images are sized in points and only the last skips the page break", ({ assert }) => {
  const html = printDocumentHtml([{ url: "blob:a", widthPt: 595.276, heightPt: 841.89 }]);
  assert(html.includes("width:595.28pt;height:841.89pt"), "A4 rounded to 2 decimals");
  assert(html.includes("img{display:block;break-after:page"), "page break after each image");
  assert(html.includes("img:last-child{break-after:auto}"), "no blank trailing page");
});

await test("title and urls are escaped", ({ assert }) => {
  const html = printDocumentHtml([{ url: 'blob:"x"<y>', ...LETTER }], "Q&A <draft>.pdf");
  assert(html.includes("<title>Q&amp;A &lt;draft&gt;.pdf</title>"), "title escaped");
  assert(html.includes('src="blob:&quot;x&quot;&lt;y&gt;"'), "url escaped");
});

await test("empty page list still yields a valid document", ({ assert }) => {
  const html = printDocumentHtml([]);
  assert(html.startsWith("<!doctype html>"), "doctype");
  assert(!html.includes("<img"), "no images");
});

finish();
