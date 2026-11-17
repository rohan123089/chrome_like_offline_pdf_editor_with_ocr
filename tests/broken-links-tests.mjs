/**
 * Broken-links report and one-link fix (electron/brokenLinks.cjs).
 * Run: node tests/broken-links-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { findBrokenLinks, fixBrokenLink, similarity } = require("../electron/brokenLinks.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("broken-links");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "kula-broken-"));
const w = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const opts = { requireRoot: false };

try {
  fs.mkdirSync(path.join(root, ".obsidian"));
  w("Topics/Renal Physiology.md", "# Renal\n");
  w("Topics/Cardiac Cycle — Overview.md", "x");
  w("Lectures/Lec 5.pdf", "%PDF");
  w(
    "Index.md",
    [
      "Good: [[Renal Physiology]], [[Topics/Renal Physiology#GFR|gfr]], [[Lec 5.pdf#page=2]], [[#Local]].",
      "Broken: [[Renal Phsyiology]] and [[Cardiac Cycle - Overview|cycle]].",
      "`[[Not a link]]` in code, and [md](Topics/Renal%20Physiology.md) is fine but [bad](Topics/Nope.md) isn't.",
      "```",
      "[[Inside a fence]]",
      "```",
      "",
    ].join("\n"),
  );

  await test("finds only the links that point nowhere, with line numbers", async () => {
    const res = await findBrokenLinks({ rootPaths: [root] }, opts);
    assertEq(res.notesScanned, 3);
    assertEq(res.broken.map((b) => `${b.line}:${b.target}`).join(", "), "2:Renal Phsyiology, 2:Cardiac Cycle - Overview, 3:Topics/Nope.md");
  });

  await test("suggests the closest real names (typos, dash styles)", async () => {
    const res = await findBrokenLinks({ rootPaths: [root] }, opts);
    assertEq(res.broken[0].suggestions[0].name, "Renal Physiology");
    assertEq(res.broken[1].suggestions[0].name, "Cardiac Cycle — Overview");
    assert(similarity("Renal Phys", "Renal Physiology") >= 0.5, "prefix-ish names are close");
    assert(similarity("Krebs cycle", "Renal Physiology") < 0.5, "unrelated names are not");
  });

  await test("fix rewrites just that link, keeping alias", async () => {
    const res = await findBrokenLinks({ rootPaths: [root] }, opts);
    const b = res.broken[1];
    await fixBrokenLink({ note: b.note, line: b.line, raw: b.raw, newName: "Cardiac Cycle — Overview" }, opts);
    const text = fs.readFileSync(path.join(root, "Index.md"), "utf8");
    assert(text.includes("[[Cardiac Cycle — Overview|cycle]]"), "alias kept");
    assert(text.includes("[[Renal Phsyiology]]"), "other links untouched");
    const again = await findBrokenLinks({ rootPaths: [root] }, opts);
    assertEq(again.broken.length, 2);
  });

  await test("table links resolve, folder hubs are suggested, fixes keep a table's escape", async () => {
    w("CSI/README.md", "# CSI hub");
    w("Table.md", "| x |\n|---|\n| [[Renal Physiology\\|renal]] [[Renal Physilogy\\|r2]] |\n\nSee [[CSI]].\n");
    const res = await findBrokenLinks({ rootPaths: [root] }, opts);
    const inTable = res.broken.filter((b) => b.note.endsWith("Table.md"));
    assertEq(inTable.map((b) => b.target).join(","), "Renal Physilogy,CSI");
    assertEq(inTable[1].suggestions[0].name, "CSI/README");
    await fixBrokenLink({ note: inTable[0].note, line: inTable[0].line, raw: inTable[0].raw, newName: "Renal Physiology" }, opts);
    assert(fs.readFileSync(path.join(root, "Table.md"), "utf8").includes("[[Renal Physiology\\|r2]]"), "escape kept");
  });

  await test("a fix refuses when the line changed since the report", async () => {
    let failed = false;
    await fixBrokenLink({ note: path.join(root, "Index.md"), line: 1, raw: "[[Gone]]", newName: "X" }, opts).catch(() => (failed = true));
    assertEq(failed, true);
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  finish();
}
