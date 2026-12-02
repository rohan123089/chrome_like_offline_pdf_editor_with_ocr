import { createNodeHarness } from "./node-harness.mjs";
import {
  filterNoteSuggestions,
  filterTagSuggestions,
  noteLinkSuggestions,
  tagQueryAt,
  wikilinkCreateStem,
  wikilinkNameQuery,
  wikilinkQueryAt,
} from "../js/editor/wikilinkComplete.js";

const { test, finish, assertEq } = createNodeHarness("wikilink-complete");

try {
  await test("wikilinkQueryAt finds an open wikilink before the caret", () => {
    assertEq(JSON.stringify(wikilinkQueryAt("see [[Ren", 9)), JSON.stringify({ from: 6, query: "Ren" }));
    assertEq(JSON.stringify(wikilinkQueryAt("[[", 2)), JSON.stringify({ from: 2, query: "" }));
    assertEq(JSON.stringify(wikilinkQueryAt("pre [[Ren", 9)), JSON.stringify({ from: 6, query: "Ren" }));
  });

  await test("wikilinkQueryAt rejects closed links, alias half, and bad positions", () => {
    assertEq(wikilinkQueryAt("[[Ren]]|", 9), null);
    assertEq(wikilinkQueryAt("[[Ren|ali", 10), null);
    assertEq(wikilinkQueryAt("no link", 3), null);
    assertEq(wikilinkQueryAt("x", -1), null);
  });

  await test("filterNoteSuggestions prefers prefix, then substring, dedupes and caps at 12", () => {
    const names = [
      "Renin",
      "Renal",
      "Adrenal",
      "Cortex",
      "renin-loop",
      "Z",
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
      "G",
      "H",
    ];
    assertEq(filterNoteSuggestions("ren", names).join(","), "Renin,Renal,renin-loop,Adrenal");
    assertEq(filterNoteSuggestions("cor", names).join(","), "Cortex");
    assertEq(filterNoteSuggestions("", names).length, 12);
    assertEq(filterNoteSuggestions("no", ["Note.md", "Note", "Other"]).join(","), "Note");
  });
  await test("filterNoteSuggestions tolerates missing letters and small typos after exact matches", () => {
    assertEq(filterNoteSuggestions("physiolgy", ["Renal Physiology", "Cortex"]).join(","), "Renal Physiology");
    assertEq(filterNoteSuggestions("cardoi", ["Cardiology", "Renal"]).join(","), "Cardiology");
    assertEq(filterNoteSuggestions("ren", ["Adrenal", "Renal"]).join(","), "Renal,Adrenal");
  });

  await test("noteLinkSuggestions adds New page when the name is missing", () => {
    assertEq(wikilinkNameQuery("Renal#Summary"), "Renal");
    assertEq(wikilinkCreateStem("  New Idea #x "), "New Idea");
    const withCreate = noteLinkSuggestions("Ren", ["Renal", "Adrenal"]);
    assertEq(withCreate.map((i) => `${i.create ? "new:" : ""}${i.name}`).join(","), "Renal,Adrenal,new:Ren");
    const onlyCreate = noteLinkSuggestions("Renal block", ["Renal", "Adrenal"]);
    assertEq(onlyCreate.map((i) => `${i.create ? "new:" : ""}${i.name}`).join(","), "new:Renal block");
    const exact = noteLinkSuggestions("renal", ["Renal", "Adrenal"]);
    assertEq(exact.some((i) => i.create), false);
    assertEq(exact.map((i) => i.name).join(","), "Renal,Adrenal");
    assertEq(noteLinkSuggestions("", ["Renal"]).some((i) => i.create), false);
    assertEq(noteLinkSuggestions("NoMatch", []).map((i) => `${i.create}:${i.name}`).join(","), "true:NoMatch");
  });

  const caret = (raw) => [raw.replace("|", ""), raw.indexOf("|")];
  await test("tagQueryAt finds inline #tags but not headings, code, links or mid-word", () => {
    assertEq(JSON.stringify(tagQueryAt(...caret("see #car|"))), JSON.stringify({ from: 5, query: "car", where: "inline" }));
    assertEq(JSON.stringify(tagQueryAt(...caret("x #|"))), JSON.stringify({ from: 3, query: "", where: "inline" }));
    assertEq(tagQueryAt(...caret("#|")), null);
    assertEq(tagQueryAt(...caret("a#b|")), null);
    assertEq(tagQueryAt(...caret("`#co|")), null);
    assertEq(tagQueryAt(...caret("[[N#He|")), null);
    assertEq(tagQueryAt(...caret("#1x|")), null);
    assertEq(tagQueryAt(...caret("#ca|rd")), null);
    assertEq(tagQueryAt(...caret("```\n#inc|\n```\n")), null);
  });

  await test("tagQueryAt completes the tags property, not other properties", () => {
    assertEq(JSON.stringify(tagQueryAt(...caret("---\ntags: [kula, ca|]\n---\n"))), JSON.stringify({ from: 17, query: "ca", where: "frontmatter" }));
    assertEq(JSON.stringify(tagQueryAt(...caret("---\ntags:\n  - typ|\n---\n"))), JSON.stringify({ from: 14, query: "typ", where: "frontmatter" }));
    assertEq(tagQueryAt(...caret("---\ntitle: #x|\n---\n")), null);
    assertEq(tagQueryAt(...caret("---\naliases:\n  - fo|\n---\n")), null);
  });

  await test("filterTagSuggestions ranks by use, tolerates typos, skips the exact tag", () => {
    const tags = [{ tag: "cardio", count: 3 }, { tag: "cardiology", count: 9 }, { tag: "type/plan", count: 20 }, { tag: "pharm", count: 5 }];
    assertEq(filterTagSuggestions("card", tags).join(","), "cardiology,cardio");
    assertEq(filterTagSuggestions("", tags)[0], "type/plan");
    assertEq(filterTagSuggestions("cardio", tags).join(","), "cardiology");
    assertEq(filterTagSuggestions("pharmm", tags).join(","), "pharm");
    assertEq(filterTagSuggestions("#ty", ["type/plan", "Type/plan"]).join(","), "type/plan");
  });
} finally {
  finish();
}