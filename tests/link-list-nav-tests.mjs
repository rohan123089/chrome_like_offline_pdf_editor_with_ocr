/**
 * Link-list next/prev (opened-from note order). Run: node tests/link-list-nav-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  listOrderedLinkTargets,
  pathKey,
  resolveLinkListItems,
  stepLinkList,
} from "../js/core/linkListNav.js";

const { test, finish, assert, assertEq } = createNodeHarness("link-list-nav");

await test("listOrderedLinkTargets keeps document order and skips embeds/dupes", () => {
  const text = `---
related: "[[Zulu]]"
---

See [[Charlie]] then [[Alpha]] and ![[Embed Me]] and [[Charlie]] again.
`;
  const targets = listOrderedLinkTargets(text).map((t) => t.target);
  assertEq(targets.join("|"), "Zulu|Charlie|Alpha");
});

await test("stepLinkList next from source opens first; prev on first returns to source", () => {
  const items = [
    { path: "C:/vault/B.md", name: "B.md" },
    { path: "C:/vault/A.md", name: "A.md" },
    { path: "C:/vault/C.md", name: "C.md" },
  ];
  const source = "C:/vault/Index.md";
  const fromSource = stepLinkList(items, source, "next", { sourcePath: source });
  assert(fromSource.ok, "next from source");
  assertEq(fromSource.file.name, "B.md");

  const back = stepLinkList(items, items[0].path, "prev", { sourcePath: source });
  assert(back.ok, "prev to source");
  assertEq(pathKey(back.file.path), pathKey(source));

  const mid = stepLinkList(items, items[0].path, "next", { sourcePath: source });
  assert(mid.ok && mid.file.name === "A.md", "document order not A–Z");
});

await test("stepLinkList stops at ends", () => {
  const items = [{ path: "C:/vault/Only.md", name: "Only.md" }];
  const source = "C:/vault/Index.md";
  const end = stepLinkList(items, items[0].path, "next", { sourcePath: source });
  assert(!end.ok && end.reason === "at-end");
  const start = stepLinkList(items, source, "prev", { sourcePath: source });
  assert(!start.ok && start.reason === "at-start");
});

await test("stepLinkList keeps document order across multiple next steps (not A–Z)", () => {
  const items = [
    { path: "C:/vault/Zebra.md", name: "Zebra.md" },
    { path: "C:/vault/Alpha.md", name: "Alpha.md" },
    { path: "C:/vault/Middle.md", name: "Middle.md" },
  ];
  const source = "C:/vault/Parent.md";
  let cur = source;
  const names = [];
  for (let i = 0; i < 3; i += 1) {
    const step = stepLinkList(items, cur, "next", { sourcePath: source });
    assert(step.ok, `next #${i + 1}`);
    names.push(step.file.name);
    cur = step.file.path;
  }
  assertEq(names.join("|"), "Zebra.md|Alpha.md|Middle.md");
  const backToParent = stepLinkList(items, items[0].path, "prev", { sourcePath: source });
  assert(backToParent.ok && pathKey(backToParent.file.path) === pathKey(source), "prev from first kid → parent");
});

await test("resolveLinkListItems uses resolver and keeps order", async () => {
  const text = "[[Second]] [[First]]";
  const map = {
    Second: { path: "C:/vault/Second.md", kind: "md" },
    First: { path: "C:/vault/First.md", kind: "md" },
  };
  const items = await resolveLinkListItems("C:/vault/Index.md", text, async (_from, target) => map[target] || null);
  assertEq(items.map((i) => i.name).join("|"), "Second.md|First.md");
});

finish();
