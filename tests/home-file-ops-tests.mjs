/**
 * Moving and deleting files from Home (electron/homeFileOps.cjs), against a temp folder.
 * Run: node tests/home-file-ops-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const ops = requireCjs("../electron/homeFileOps.cjs");
const { allowPath, isAllowed, isSelfWrite } = requireCjs("../electron/fileSave.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("home-file-ops");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "home-file-ops-"));
const root = path.join(tmp, "Pinned");
const other = path.join(tmp, "Other pinned");
const outside = path.join(tmp, "Not pinned");
const write = (p, text = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const at = (...parts) => path.join(root, ...parts);
const trashDir = path.join(tmp, "trash");
const trash = ops.trashIntoFolder(trashDir);

write(at("Lecture.pdf"), "%PDF-1.4 lecture");
write(at("Lecture - Study.md"), "# study");
write(at("Notes.md"), "# notes");
write(at("Block 1", "Cardio.pdf"), "%PDF cardio");
write(at("Block 1", "Deep", "Inner.pdf"), "%PDF inner");
write(at("Block 2", "Lecture.pdf"), "%PDF other lecture");
fs.mkdirSync(at("Empty"), { recursive: true });
write(path.join(other, "keep.pdf"), "%PDF keep");
write(path.join(outside, "secret.pdf"), "%PDF secret");
ops.registerHomeRoot(root);
ops.registerHomeRoot(other);

try {
  await test("resolveInside refuses paths that climb out or use drive/stream syntax", () => {
    assertEq(ops.resolveInside(root, "Block 1/Cardio.pdf"), at("Block 1", "Cardio.pdf"));
    assertEq(ops.resolveInside(root, ""), path.resolve(root));
    for (const bad of ["../x.pdf", "a/../../x.pdf", "a//b.pdf", "./x.pdf", "C:x.pdf", "x.pdf:stream"]) {
      let threw = false;
      try {
        ops.resolveInside(root, bad);
      } catch {
        threw = true;
      }
      assert(threw, bad);
    }
  });

  await test("numberedName puts the number before the extension (files) or at the end (folders)", () => {
    assertEq(ops.numberedName("Lecture.pdf", 2), "Lecture (2).pdf");
    assertEq(ops.numberedName("Lecture.pdf", 1), "Lecture.pdf");
    assertEq(ops.numberedName("Block 1", 3, true), "Block 1 (3)");
    assertEq(ops.numberedName("a.b.md", 2), "a.b (2).md");
  });

  await test("only registered Home folders can be changed", async () => {
    let threw = false;
    try {
      await ops.moveEntries({ rootPath: outside, items: [{ rel: "secret.pdf" }], destRootPath: root });
    } catch {
      threw = true;
    }
    assert(threw, "move from an unpinned folder refused");
    threw = false;
    try {
      await ops.moveEntries({ rootPath: root, items: [{ rel: "Notes.md" }], destRootPath: outside });
    } catch {
      threw = true;
    }
    assert(threw, "move into an unpinned folder refused");
    threw = false;
    try {
      await ops.trashEntries({ rootPath: outside, rels: ["secret.pdf"] }, { trash });
    } catch {
      threw = true;
    }
    assert(threw, "delete in an unpinned folder refused");
    assert(fs.existsSync(path.join(outside, "secret.pdf")), "untouched");
    const climb = await ops.moveEntries({ rootPath: root, items: [{ rel: "../Not pinned/secret.pdf" }], destDirRel: "Empty" });
    assertEq(climb.results[0].ok, false, "a rel that climbs out fails");
    assert(fs.existsSync(path.join(outside, "secret.pdf")), "still untouched");
  });

  await test("a PDF moves with its Study companion and stays writable at its new path", async () => {
    allowPath(at("Lecture.pdf"));
    const out = await ops.moveEntries({
      rootPath: root,
      items: [{ rel: "Lecture.pdf", companions: ["Lecture - Study.md"] }],
      destDirRel: "Block 1",
    });
    const r = out.results[0];
    assertEq(r.ok, true, JSON.stringify(r));
    assertEq(r.toRel, "Block 1/Lecture.pdf");
    assertEq(r.renamed, false);
    assertEq(r.companions.length, 1);
    assertEq(r.companions[0].toRel, "Block 1/Lecture - Study.md");
    assert(!fs.existsSync(at("Lecture.pdf")) && !fs.existsSync(at("Lecture - Study.md")), "gone from the old place");
    assertEq(fs.readFileSync(at("Block 1", "Lecture.pdf"), "utf8"), "%PDF-1.4 lecture");
    assertEq(fs.readFileSync(at("Block 1", "Lecture - Study.md"), "utf8"), "# study");
    assert(isAllowed(at("Block 1", "Lecture.pdf")), "new path writable");
    assert(!isAllowed(at("Lecture.pdf")), "old path forgotten");
    assert(isSelfWrite(at("Block 1", "Lecture.pdf")) && isSelfWrite(at("Lecture.pdf")), "watcher ignores both ends");
  });

  await test("a taken name is reported, never overwritten; rename numbers file and companion together", async () => {
    write(at("Block 1", "Lecture - Study.md"), "# study");
    const asked = await ops.moveEntries({
      rootPath: root,
      items: [{ rel: "Block 1/Lecture.pdf", companions: ["Block 1/Lecture - Study.md"] }],
      destDirRel: "Block 2",
    });
    assertEq(asked.results[0].ok, false);
    assertEq(asked.results[0].exists, true);
    assertEq(fs.readFileSync(at("Block 2", "Lecture.pdf"), "utf8"), "%PDF other lecture", "existing file untouched");
    assert(fs.existsSync(at("Block 1", "Lecture.pdf")), "source untouched");

    const renamed = await ops.moveEntries({
      rootPath: root,
      items: [{ rel: "Block 1/Lecture.pdf", companions: ["Block 1/Lecture - Study.md"] }],
      destDirRel: "Block 2",
      onConflict: "rename",
    });
    const r = renamed.results[0];
    assertEq(r.ok, true, JSON.stringify(r));
    assertEq(r.toRel, "Block 2/Lecture (2).pdf");
    assertEq(r.renamed, true);
    assertEq(r.companions[0]?.toRel, "Block 2/Lecture (2) - Study.md");
    assertEq(fs.readFileSync(at("Block 2", "Lecture.pdf"), "utf8"), "%PDF other lecture");
  });

  await test("a companion name that's taken also forces a new number", async () => {
    write(at("Solo.pdf"), "%PDF solo");
    write(at("Solo - Study.md"), "solo study");
    write(at("Empty", "Solo - Study.md"), "someone else's study");
    const out = await ops.moveEntries({ rootPath: root, items: [{ rel: "Solo.pdf", companions: ["Solo - Study.md"] }], destDirRel: "Empty", onConflict: "rename" });
    assertEq(out.results[0].toRel, "Empty/Solo (2).pdf");
    assertEq(fs.readFileSync(at("Empty", "Solo - Study.md"), "utf8"), "someone else's study");
    assertEq(fs.readFileSync(at("Empty", "Solo (2) - Study.md"), "utf8"), "solo study");
  });

  await test("companions must be siblings named after the PDF", async () => {
    write(at("A.pdf"), "%PDF a");
    const out = await ops.moveEntries({ rootPath: root, items: [{ rel: "A.pdf", companions: ["Notes.md", "Block 2/Lecture.pdf"] }], destDirRel: "Empty" });
    assertEq(out.results[0].ok, true);
    assertEq(out.results[0].companions.length, 0);
    assert(fs.existsSync(at("Notes.md")) && fs.existsSync(at("Block 2", "Lecture.pdf")), "unrelated files stay");
  });

  await test("moving into the folder it's already in, or a folder into itself, is refused", async () => {
    const same = await ops.moveEntries({ rootPath: root, items: [{ rel: "Notes.md" }], destDirRel: "" });
    assertEq(same.results[0].ok, false);
    const self = await ops.moveEntries({ rootPath: root, items: [{ rel: "Block 1" }], destDirRel: "Block 1/Deep" });
    assertEq(self.results[0].ok, false);
    assert(fs.existsSync(at("Block 1", "Deep", "Inner.pdf")), "folder untouched");
    const top = await ops.moveEntries({ rootPath: root, items: [{ rel: "" }], destDirRel: "Empty" });
    assertEq(top.results[0].ok, false, "the pinned folder itself can't move");
  });

  await test("a folder moves with everything in it, and into another pinned folder", async () => {
    const out = await ops.moveEntries({ rootPath: root, items: [{ rel: "Block 1" }], destRootPath: other, destDirRel: "" });
    const r = out.results[0];
    assertEq(r.ok, true, JSON.stringify(r));
    assertEq(r.isDir, true);
    assertEq(r.toRel, "Block 1");
    assert(fs.existsSync(path.join(other, "Block 1", "Deep", "Inner.pdf")), "contents moved");
    assert(!fs.existsSync(at("Block 1")), "gone from the old root");
  });

  await test("missing items fail on their own; the rest of the batch still moves", async () => {
    write(at("B.pdf"), "%PDF b");
    const out = await ops.moveEntries({ rootPath: root, items: [{ rel: "nope.pdf" }, { rel: "B.pdf" }], destDirRel: "Empty" });
    assertEq(out.results[0].ok, false);
    assertEq(out.results[1].ok, true);
  });

  await test("the cross-drive fallback copies with the date kept, then removes the original", async () => {
    const src = at("Drive.pdf");
    write(src, "%PDF drive");
    const old = new Date("2024-02-03T04:05:06Z");
    fs.utimesSync(src, old, old);
    const dst = path.join(other, "Drive.pdf");
    await ops.copyAcrossDrives(src, dst, false);
    assert(!fs.existsSync(src), "original removed");
    assertEq(fs.readFileSync(dst, "utf8"), "%PDF drive");
    assertEq(Math.round(fs.statSync(dst).mtimeMs / 1000), Math.round(old.getTime() / 1000), "modified date kept");
    write(src, "%PDF again");
    let threw = false;
    try {
      await ops.copyAcrossDrives(src, dst, false);
    } catch {
      threw = true;
    }
    assert(threw, "never copies over an existing file");
    assertEq(fs.readFileSync(dst, "utf8"), "%PDF drive", "existing copy untouched");
    assert(fs.existsSync(src), "original kept when the copy fails");
    write(at("CopyDir", "a.pdf"), "%PDF a");
    write(at("CopyDir", "sub", "b.md"), "b");
    await ops.copyAcrossDrives(at("CopyDir"), path.join(other, "CopyDir"), true);
    assert(fs.existsSync(path.join(other, "CopyDir", "sub", "b.md")) && !fs.existsSync(at("CopyDir")), "folder copied then removed");
  });

  await test("entryInfo counts what's inside a folder", async () => {
    const info = await ops.entryInfo({ rootPath: other, rel: "Block 1" });
    assertEq(info.kind, "folder");
    assertEq(info.files, 2);
    assertEq(info.folders, 1);
    const file = await ops.entryInfo({ rootPath: root, rel: "Notes.md" });
    assertEq(file.kind, "file");
    assertEq((await ops.entryInfo({ rootPath: root, rel: "gone.md" })).exists, false);
  });

  await test("delete sends files and folders to the trash function, never removing them itself", async () => {
    const seen = [];
    const spy = async (abs) => {
      seen.push(abs);
      await trash(abs);
    };
    const out = await ops.trashEntries({ rootPath: root, rels: ["Notes.md", "Empty", "missing.pdf"] }, { trash: spy });
    assertEq(out.results.map((r) => r.ok).join(","), "true,true,false");
    assertEq(out.results[1].isDir, true);
    assertEq(seen.length, 2);
    assert(!fs.existsSync(at("Notes.md")) && !fs.existsSync(at("Empty")), "removed from the folder");
    const trashed = fs.readdirSync(trashDir);
    assert(trashed.some((n) => n.endsWith("-Notes.md")) && trashed.some((n) => n.endsWith("-Empty")), "kept in the trash");
    const top = await ops.trashEntries({ rootPath: root, rels: [""] }, { trash: spy });
    assertEq(top.results[0].ok, false, "the pinned folder itself can't be deleted");
    assert(fs.existsSync(root), "pinned folder still there");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
