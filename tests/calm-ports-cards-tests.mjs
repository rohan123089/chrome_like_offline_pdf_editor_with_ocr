/**
 * Files written by Calm Ports (its own code made the fixtures), read with Kula's code.
 * If a format changes on one side only, this fails. Fixtures: tests/fixtures/calm-ports.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseCaptureItem } from "../js/capture/captureFormat.js";
import { readFrontmatter } from "../js/capture/frontmatter.js";
import { isOpenStatus } from "../js/inbox/trail.js";
import { parseCard } from "../js/keep/cardModel.js";
import { parseTaskText } from "../js/todo/todoModel.js";

const read = (n) => fs.readFileSync(new URL(`./fixtures/calm-ports/${n}`, import.meta.url), "utf8");
const TITLE = 'Buy milk: "tomorrow" #home';
const open = (n) => isOpenStatus(parseCaptureItem(read(n), `Inbox/${n}`).status);

// A memo waits in the Inbox until it is sent on, and only then leaves the open list.
assert.equal(open("inbox-new.md"), true);
assert.equal(open("inbox-sent.md"), false);
assert.equal(open("inbox-back.md"), true);
assert.equal(open("inbox-gone.md"), false);
assert.equal(parseCaptureItem(read("inbox-sent.md"), "Inbox/a.md").title, TITLE);
const trail = readFrontmatter(read("inbox-sent.md")).fm.routed;
assert.deepEqual([trail[0].to, trail[0].as, trail[0].by], ["To-do", "task", "calm-ports"]);

const reel = parseCaptureItem(read("inbox-reel.md"), "Inbox/r.md");
assert.deepEqual([reel.title, reel.kind, reel.labels], ["Easy: dal", "link", ["recipe"]]);

const keep = parseCard(read("keep.md"));
assert.deepEqual([keep.title, keep.kind, keep.archived, keep.trashed], [TITLE, "note", false, false]);

const line = read("todo.md").split("\n").find((l) => l.startsWith("- [ ] "));
const task = parseTaskText(line.slice(6));
assert.deepEqual([task.title, task.due], [TITLE, "2026-12-28"]);

const page = readFrontmatter(read("saved.md")).fm;
assert.deepEqual([page.type, page.title, page.url], ["saved-page", "Green: a river", "https://x.org/a"]);

console.log("calm-ports-cards: ok");
