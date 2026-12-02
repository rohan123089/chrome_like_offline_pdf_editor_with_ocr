/**
 * Note id: + path→id→name resolution.
 * Run: node tests/link-identity-tests.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { ensureIdInText, readNoteId, ensureNoteId, resolveById, findAllByBasename } = require("../electron/linkIdentity.cjs");
const { resolveNoteLink } = require("../electron/noteFiles.cjs");
const { resetIgnoreCache } = require("../electron/kulaIgnore.cjs");

const { test, finish, assert, assertEq } = createNodeHarness("link-identity");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "kula-id-"));
fs.mkdirSync(path.join(root, ".obsidian"));
const w = (rel, text) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
};

try {
  resetIgnoreCache();

  await test("ensureIdInText adds id to frontmatter or creates it", () => {
    const a = ensureIdInText("# bare\n");
    assert(a.changed && readNoteId(a.text));
    const b = ensureIdInText("---\ntitle: X\n---\n\nbody\n");
    assert(b.changed && b.text.includes("id: "));
    const c = ensureIdInText(b.text);
    assertEq(c.changed, false);
    assertEq(c.id, b.id);
  });

  await test("ensureNoteId writes once and resolveById finds it after move", async () => {
    const note = w("Topics/Alpha.md", "# Alpha\n");
    const id = await ensureNoteId(note);
    assert(id);
    assert(readNoteId(fs.readFileSync(note, "utf8")) === id);
    const dest = path.join(root, "Archive", "Alpha.md");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(note, dest);
    const hit = await resolveById(root, id);
    assert(hit?.path, JSON.stringify(hit));
    assertEq(path.resolve(hit.path), path.resolve(dest));
  });

  await test("resolveNoteLink: path first, then id, ambiguous bare names", async () => {
    const a = w("A/Dup.md", "---\nid: idaaaa111111\n---\nA\n");
    const b = w("B/Dup.md", "---\nid: idbbbb222222\n---\nB\n");
    const from = w("From.md", "x\n");
    const pathHit = await resolveNoteLink(from, "A/Dup");
    assertEq(path.resolve(pathHit.path), path.resolve(a));
    const byId = await resolveNoteLink(from, "missing/path", { hintId: "idbbbb222222" });
    assert(byId?.pathCorrected);
    assertEq(path.resolve(byId.path), path.resolve(b));
    const amb = await resolveNoteLink(from, "Dup");
    assert(amb?.ambiguous, JSON.stringify(amb));
    assertEq(amb.candidates.length, 2);
  });

  await test("findAllByBasename lists every copy", async () => {
    const hits = await findAllByBasename(root, "Dup.md");
    assertEq(hits.length, 2);
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

finish();
