/**
 * Note types: `type:` autocomplete and setting a note's type with its `type/<value>` tag.
 * Run: node tests/note-types-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { currentNoteType, filterTypeSuggestions, setNoteType, typeQueryAt } from "../js/editor/noteTypes.js";

const { test, finish, assertEq } = createNodeHarness("note-types");
const caret = (raw) => [raw.replace("|", ""), raw.indexOf("|")];

try {
  await test("typeQueryAt only fires on the type: line of the properties block", () => {
    assertEq(JSON.stringify(typeQueryAt(...caret("---\ntype: pl|\n---\n"))), JSON.stringify({ from: 10, query: "pl" }));
    assertEq(JSON.stringify(typeQueryAt(...caret("---\ntype: |\n---\n"))), JSON.stringify({ from: 10, query: "" }));
    assertEq(typeQueryAt(...caret("---\ntitle: pl|\n---\n")), null);
    assertEq(typeQueryAt(...caret("type: pl|")), null);
    assertEq(typeQueryAt(...caret("---\ntype: p|lan\n---\n")), null);
  });

  await test("suggestions: prefix first, your common types first, everything when the value is complete", () => {
    assertEq(filterTypeSuggestions("res")[0], "resume");
    assertEq(filterTypeSuggestions("", [{ type: "class-note", count: 40 }])[0], "class-note");
    const all = filterTypeSuggestions("plan");
    assertEq(all[0], "plan");
    assertEq(all.length > 10, true);
    assertEq(filterTypeSuggestions("lab-report", [{ type: "lab-report", count: 2 }])[0], "lab-report");
  });

  await test("setNoteType adds properties, a type line, and keeps the type/ tag in step", () => {
    assertEq(setNoteType("# Hi\n", "plan").text, "---\ntype: plan\ntags: [type/plan]\n---\n# Hi\n");
    assertEq(setNoteType("---\ntitle: X\n---\nbody", "resume").text, "---\ntype: resume\ntags: [type/resume]\ntitle: X\n---\nbody");
    assertEq(
      setNoteType("---\ntype: plan\ntags: [type/plan, kula]\n---\nbody", "class-note").text,
      "---\ntype: class-note\ntags: [type/class-note, kula]\n---\nbody",
    );
    assertEq(
      setNoteType("---\ntype: plan\ntags:\n  - type/plan\n  - kula\n---\nbody", "moc").text,
      "---\ntype: moc\ntags:\n  - type/moc\n  - kula\n---\nbody",
    );
    assertEq(setNoteType("---\r\ntype: a\r\n---\r\nx", "b").text, "---\r\ntype: b\r\ntags: [type/b]\r\n---\r\nx");
    const r = setNoteType("body", "");
    assertEq(r.text, "---\ntype: \n---\nbody");
    assertEq(r.text.slice(0, r.caret), "---\ntype: ");
  });

  await test("currentNoteType reads the value", () => {
    assertEq(currentNoteType("---\ntype: plan\n---\n"), "plan");
    assertEq(currentNoteType("---\ntype: \"resume\"\n---\n"), "resume");
    assertEq(currentNoteType("type: plan"), "");
  });
} finally {
  finish();
}
