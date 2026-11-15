/**
 * Note heading next/prev navigation (Node).
 * Run: node tests/heading-nav-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  HEADING_NAV_PALETTE_COMMANDS,
  NEXT_HEADING_COMMAND_ID,
  PREV_HEADING_COMMAND_ID,
} from "../js/core/headingNavCommands.js";
import {
  MAX_HEADING_LEVEL,
  headingIndexAt,
  listHeadings,
  nextHeading,
  prevHeading,
} from "../js/core/headingNav.js";

const { test, finish, assert, assertEq } = createNodeHarness("heading-nav");

const SAMPLE = [
  "# One",
  "body under one",
  "## Two",
  "more text",
  "### Three",
  "tail",
].join("\n");

await test("listHeadings captures levels, text, offsets, and line", () => {
  assertEq(MAX_HEADING_LEVEL, 3);
  const hs = listHeadings(SAMPLE);
  assertEq(hs.length, 3);
  assertEq(hs[0].level, 1);
  assertEq(hs[0].text, "One");
  assertEq(hs[0].offset, 0);
  assertEq(hs[0].line, 0);
  assertEq(hs[1].level, 2);
  assertEq(hs[1].text, "Two");
  assertEq(hs[1].offset, SAMPLE.indexOf("## Two"));
  assertEq(hs[1].line, 2);
  assertEq(hs[2].level, 3);
  assertEq(hs[2].text, "Three");
  assertEq(hs[2].offset, SAMPLE.indexOf("### Three"));
});

await test("ignores level 4+ and headings inside fenced blocks", () => {
  const md = [
    "# Real",
    "#### Not a nav heading",
    "```",
    "# Fake in fence",
    "```",
    "## After fence",
  ].join("\n");
  const hs = listHeadings(md);
  assertEq(hs.map((h) => h.text).join("|"), "Real|After fence");
  assertEq(hs[0].level, 1);
  assertEq(hs[1].level, 2);
});

await test("headingIndexAt tracks section under current heading", () => {
  const hs = listHeadings(SAMPLE);
  assertEq(headingIndexAt(hs, 0), 0);
  assertEq(headingIndexAt(hs, hs[1].offset - 1), 0);
  assertEq(headingIndexAt(hs, hs[1].offset), 1);
  assertEq(headingIndexAt(hs, hs[1].offset + 5), 1);
  assertEq(headingIndexAt(hs, hs[2].offset + 20), 2);
});

await test("nextHeading from mid-body, on heading line, and at end", () => {
  const hs = listHeadings(SAMPLE);
  const mid = nextHeading(SAMPLE, hs[0].offset + 3);
  assert(mid.ok, "mid under h1");
  if (mid.ok) assertEq(mid.heading.text, "Two");

  const onH2 = nextHeading(SAMPLE, hs[1].offset);
  assert(onH2.ok && onH2.heading.text === "Three", "on h2 line → three");

  const end = nextHeading(SAMPLE, hs[2].offset + 50);
  assert(!end.ok && end.reason === "at-end", "past last");
  assert(/last heading/i.test(end.message), end.message);
  assertEq(end.index, 2);
  assertEq(end.total, 3);
});

await test("prevHeading from mid-body, on heading line, and before first", () => {
  const hs = listHeadings(SAMPLE);
  const mid = prevHeading(SAMPLE, hs[2].offset + 5);
  assert(mid.ok && mid.heading.text === "Three", "mid section → same heading");

  const onH2 = prevHeading(SAMPLE, hs[1].offset);
  assert(onH2.ok && onH2.heading.text === "One", "on h2 offset → one");

  const before = prevHeading(SAMPLE, hs[0].offset);
  assert(!before.ok && before.reason === "at-start", "at first heading offset");
  assert(/first heading/i.test(before.message));

  const start = prevHeading(SAMPLE, 0);
  assert(!start.ok && start.reason === "at-start");
});

await test("empty note and note with no headings", () => {
  const e1 = nextHeading("", 0);
  assert(!e1.ok && e1.reason === "empty");
  const e2 = prevHeading("plain\nparagraph", 3);
  assert(!e2.ok && e2.reason === "empty");
  assertEq(e1.total, 0);
});

await test("nextHeading / prevHeading accept a precomputed heading list", () => {
  const hs = listHeadings(SAMPLE);
  const n = nextHeading(hs, hs[0].offset);
  assert(n.ok && n.heading.text === "Two");
  const again = nextHeading(hs, hs[0].offset);
  assert(again.ok && again.heading.text === "Two", "list not mutated");
  const p = prevHeading(hs, hs[2].offset);
  assert(p.ok && p.heading.text === "Two");
});

await test("palette command descriptors exist without app wiring", () => {
  assertEq(HEADING_NAV_PALETTE_COMMANDS.length, 2);
  assertEq(NEXT_HEADING_COMMAND_ID, "nav.next-heading");
  assertEq(PREV_HEADING_COMMAND_ID, "nav.prev-heading");
  assertEq(HEADING_NAV_PALETTE_COMMANDS[0].action, "next");
  assertEq(HEADING_NAV_PALETTE_COMMANDS[1].action, "prev");
  assert(HEADING_NAV_PALETTE_COMMANDS[0].title.includes("Next"));
  assertEq(HEADING_NAV_PALETTE_COMMANDS[0].category, "Navigation");
});

finish();