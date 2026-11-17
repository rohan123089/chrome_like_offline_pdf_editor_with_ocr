import { createNodeHarness } from "./node-harness.mjs";
import { filterNoteSlashCommands, NOTE_SLASH_COMMANDS, slashTokenAt } from "../js/editor/noteSlash.js";

const { test, finish, assertEq } = createNodeHarness("note-slash");

try {
  await test("matches a slash token at line start or after whitespace", () => {
    assertEq(JSON.stringify(slashTokenAt("/h2", 3)), JSON.stringify({ from: 0, to: 3, query: "h2" }));
    assertEq(JSON.stringify(slashTokenAt("text /bul", 9)), JSON.stringify({ from: 5, to: 9, query: "bul" }));
    assertEq(JSON.stringify(slashTokenAt("line\n\t/wiki", 11)), JSON.stringify({ from: 6, to: 11, query: "wiki" }));
  });

  await test("rejects embedded, completed, selected-away, and invalid slash text", () => {
    assertEq(slashTokenAt("word/link", 9), null);
    assertEq(slashTokenAt("/link done", 10), null);
    assertEq(slashTokenAt("/link!", 6), null);
    assertEq(slashTokenAt("/h2", 4), null);
  });

  await test("empty query returns the complete v1 command set", () => {
    const names = filterNoteSlashCommands("").map((command) => command.name);
    assertEq(names.join(","), "h1,h2,h3,h4,promote,demote,split,bullet,number,task,quote,link,wikilink,callout,code,type");
    assertEq(names.length, NOTE_SLASH_COMMANDS.length);
  });

  await test("filters names first, then labels and keywords", () => {
    assertEq(filterNoteSlashCommands("h").map((command) => command.name).join(","), "h1,h2,h3,h4,promote,demote,split");
    assertEq(filterNoteSlashCommands("split").map((command) => command.name).join(","), "split");
    assertEq(filterNoteSlashCommands("wiki").map((command) => command.name).join(","), "wikilink");
    assertEq(filterNoteSlashCommands("ordered").map((command) => command.name).join(","), "number");
    assertEq(filterNoteSlashCommands("missing").length, 0);
  });
} finally {
  finish();
}
