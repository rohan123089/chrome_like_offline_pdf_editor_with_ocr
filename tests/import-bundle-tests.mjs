/**
 * Note bundle import (electron/importBundle.cjs): manifest and path checks, checksum verification,
 * re-importing, and reading zips that were re-compressed (deflate) or already extracted.
 * Run: node tests/import-bundle-tests.mjs
 */

import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const eb = requireCjs("../electron/exportBundle.cjs");
const ib = requireCjs("../electron/importBundle.cjs");
const zs = requireCjs("../electron/zipStore.cjs");
const nf = requireCjs("../electron/noteFiles.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("import-bundle");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "import-bundle-"));
const write = (p, data = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const vault = path.join(tmp, "Vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
write(path.join(vault, "Course", "Lecture 1.pdf"), "%PDF-1.4 lecture");
write(path.join(vault, "img", "fig.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9]));
write(path.join(vault, "Course", "Topic.md"), "# Topic\nSee [[Lecture 1.pdf#page=3]], [[Other]] and ![[fig.png]].\n");
write(path.join(vault, "Other.md"), "# Other\n## Part Two\nBack to [[Topic]].\n");

async function exportZip(name) {
  const plan = await eb.collectBundle(path.join(vault, "Course", "Topic.md"));
  const dest = path.join(tmp, name);
  await eb.writeBundle(plan, dest, { pages: {}, indexHtml: "<!doctype html><title>x</title>" });
  return dest;
}

/** A zip written from explicit entries, optionally deflated (like Windows' "Compressed folder"). */
function zipEntries(entries, { deflate = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const body = deflate ? zlib.deflateRawSync(data) : data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(zs.crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(zs.crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function manifestFor(files, extra = {}) {
  return Buffer.from(
    JSON.stringify({
      format: "ope-note-bundle",
      version: 1,
      root: files[0].bundlePath,
      files: files.map((f) => ({ bundlePath: f.bundlePath, kind: "note", size: f.data.length, sha256: sha(f.data) })),
      ...extra,
    }),
  );
}

try {
  await test("isSafeBundlePath refuses climbing, absolute, drive-letter and Windows-aliasing paths", () => {
    for (const ok of ["Topic.md", "pdfs/Lecture 1.pdf", "images/map é.png", "html/Topic.html"]) assert(ib.isSafeBundlePath(ok), ok);
    for (const bad of ["../evil.md", "pdfs/../../evil.pdf", "/abs.md", "C:/Windows/evil.md", "c:evil.md", "a\\b.md", "./a.md", "a/./b.md", "pdfs/.. /x", "x.md.", "x.md ", "NUL.md", "pdfs/con", "", "a//b.md", "a:b.md"]) {
      assert(!ib.isSafeBundlePath(bad), `refused ${JSON.stringify(bad)}`);
    }
  });

  await test("validateManifest refuses other formats, newer versions and unsafe paths", () => {
    const base = { format: "ope-note-bundle", version: 1, root: "a.md", files: [{ bundlePath: "a.md", size: 1, sha256: "0".repeat(64) }] };
    const code = (m) => {
      try {
        ib.validateManifest(m);
        return "ok";
      } catch (error) {
        return error.code;
      }
    };
    assertEq(code(base), "ok");
    assertEq(code({ ...base, format: "something-else" }), "not-bundle");
    assertEq(code({ ...base, version: 2 }), "newer");
    assertEq(code({ ...base, files: [{ ...base.files[0], bundlePath: "../a.md" }] }), "unsafe-path");
    assertEq(code({ ...base, files: [{ ...base.files[0], sha256: "nope" }] }), "bad-manifest");
    assertEq(code({ ...base, files: [base.files[0], { ...base.files[0], bundlePath: "A.md" }] }), "bad-manifest");
    assertEq(code({ ...base, root: "missing.md" }), "bad-manifest");
  });

  const zip1 = await exportZip("Topic-bundle.zip");
  const imports = path.join(tmp, "Imports");

  await test("imports an exported zip with its layout, and links resolve inside the app", async () => {
    const res = await ib.importBundle({ kind: "zip", path: zip1 }, imports);
    assertEq(res.already, false);
    assertEq(res.folderName, "Topic-bundle");
    assertEq(res.rootNote, "Topic.md");
    const dir = path.join(imports, "Topic-bundle");
    for (const p of ["manifest.json", "index.html", "Topic.md", "Other.md", "pdfs/Lecture 1.pdf", "images/fig.png"]) assert(fs.existsSync(path.join(dir, p)), p);
    assert(!fs.readdirSync(imports).some((n) => n.includes(".importing-")), "no temp folder left");
    const note = path.join(dir, "Topic.md");
    const text = fs.readFileSync(note, "utf8");
    assert(text.includes("(pdfs/Lecture%201.pdf#page=3)"), "page link");
    const hit = await nf.resolveNoteLink(note, "pdfs/Lecture%201.pdf");
    assertEq(hit?.kind, "pdf");
    assertEq(hit.path, path.join(dir, "pdfs", "Lecture 1.pdf"));
    assertEq((await nf.resolveNoteLink(note, "Other.md"))?.path, path.join(dir, "Other.md"));
  });

  await test("importing the same bundle again changes nothing", async () => {
    const res = await ib.importBundle({ kind: "zip", path: zip1 }, imports);
    assertEq(res.already, true);
    assertEq(res.folderName, "Topic-bundle");
    assertEq(fs.readdirSync(imports).length, 1);
  });

  await test("a bundle with different contents goes into '<name> 2'", async () => {
    write(path.join(vault, "Other.md"), "# Other\nChanged.\nBack to [[Topic]].\n");
    const zip2 = await exportZip("Topic-bundle-v2.zip");
    const res = await ib.importBundle({ kind: "zip", path: zip2 }, imports);
    assertEq(res.already, false);
    assertEq(res.folderName, "Topic-bundle 2");
    assert(fs.readFileSync(path.join(imports, "Topic-bundle", "Other.md"), "utf8").includes("Part Two"), "first import untouched");
    assert(fs.readFileSync(path.join(imports, "Topic-bundle 2", "Other.md"), "utf8").includes("Changed."));
    const again = await ib.importBundle({ kind: "zip", path: zip2 }, imports);
    assertEq(again.already, true);
    assertEq(again.folderName, "Topic-bundle 2");
  });

  await test("an extracted bundle folder imports too", async () => {
    const extracted = path.join(tmp, "Extracted", "Topic-bundle");
    for (const e of zs.unzipStore(fs.readFileSync(zip1))) write(path.join(tmp, "Extracted", ...e.name.split("/")), e.data);
    const other = path.join(tmp, "Imports-B");
    const res = await ib.importBundle({ kind: "folder", path: extracted }, other);
    assertEq(res.folderName, "Topic-bundle");
    assert(fs.existsSync(path.join(other, "Topic-bundle", "pdfs", "Lecture 1.pdf")));
  });

  await test("a re-compressed (deflated) zip imports", async () => {
    const entries = zs.unzipStore(fs.readFileSync(zip1));
    const deflated = path.join(tmp, "deflated.zip");
    fs.writeFileSync(deflated, zipEntries(entries, { deflate: true }));
    const res = await ib.importBundle({ kind: "zip", path: deflated }, path.join(tmp, "Imports-C"));
    assertEq(res.fileCount, entries.length - 1);
    const pdf = fs.readFileSync(path.join(tmp, "Imports-C", "Topic-bundle", "pdfs", "Lecture 1.pdf"));
    assertEq(pdf.toString(), "%PDF-1.4 lecture");
  });

  await test("a file that doesn't match its checksum fails and leaves nothing behind", async () => {
    const good = Buffer.from("# A\n");
    const manifest = manifestFor([{ bundlePath: "A.md", data: good }]);
    const zip = path.join(tmp, "tampered.zip");
    fs.writeFileSync(zip, zipEntries([{ name: "A-bundle/manifest.json", data: manifest }, { name: "A-bundle/A.md", data: Buffer.from("# B\n") }]));
    const dest = path.join(tmp, "Imports-D");
    let code = "";
    try {
      await ib.importBundle({ kind: "zip", path: zip }, dest);
    } catch (error) {
      code = error.code;
    }
    assertEq(code, "damaged");
    assertEq(fs.readdirSync(dest).length, 0, "no folder or temp left");
  });

  await test("a manifest path that climbs out is refused before anything is written", async () => {
    const data = Buffer.from("evil");
    const manifest = Buffer.from(JSON.stringify({ format: "ope-note-bundle", version: 1, root: "A.md", files: [{ bundlePath: "A.md", size: 4, sha256: sha(data) }, { bundlePath: "../../evil.md", size: 4, sha256: sha(data) }] }));
    const zip = path.join(tmp, "evil.zip");
    fs.writeFileSync(zip, zipEntries([{ name: "manifest.json", data: manifest }, { name: "A.md", data }, { name: "../../evil.md", data }]));
    const dest = path.join(tmp, "Imports-E");
    let code = "";
    try {
      await ib.importBundle({ kind: "zip", path: zip }, dest);
    } catch (error) {
      code = error.code;
    }
    assertEq(code, "unsafe-path");
    assert(!fs.existsSync(dest), "nothing created");
    assert(!fs.existsSync(path.join(tmp, "evil.md")) && !fs.existsSync(path.join(os.tmpdir(), "evil.md")), "nothing outside");
  });

  await test("files in the zip but not in the manifest are ignored; missing ones fail", async () => {
    const a = Buffer.from("# A\n");
    const manifest = manifestFor([{ bundlePath: "A.md", data: a }]);
    const zip = path.join(tmp, "extra.zip");
    fs.writeFileSync(zip, zipEntries([{ name: "manifest.json", data: manifest }, { name: "A.md", data: a }, { name: "run-me.exe", data: Buffer.from("MZ") }]));
    const res = await ib.importBundle({ kind: "zip", path: zip }, path.join(tmp, "Imports-F"));
    assert(!fs.existsSync(path.join(res.path, "run-me.exe")), "extra file ignored");
    const missing = path.join(tmp, "missing.zip");
    fs.writeFileSync(missing, zipEntries([{ name: "manifest.json", data: manifest }]));
    let code = "";
    try {
      await ib.importBundle({ kind: "zip", path: missing }, path.join(tmp, "Imports-G"));
    } catch (error) {
      code = error.code;
    }
    assertEq(code, "incomplete");
  });

  await test("a zip without a manifest isn't a bundle", async () => {
    const zip = path.join(tmp, "plain.zip");
    fs.writeFileSync(zip, zipEntries([{ name: "a.txt", data: Buffer.from("hi") }]));
    let code = "";
    try {
      await ib.importBundle({ kind: "zip", path: zip }, path.join(tmp, "Imports-H"));
    } catch (error) {
      code = error.code;
    }
    assertEq(code, "not-bundle");
  });

  await test("safeFolderName keeps a usable single folder name", () => {
    assertEq(ib.safeFolderName("Topic-bundle"), "Topic-bundle");
    assertEq(ib.safeFolderName("a/b\\c:d"), "a b c d");
    assertEq(ib.safeFolderName("trailing. "), "trailing");
    assertEq(ib.safeFolderName("CON"), "Imported bundle");
    assertEq(ib.safeFolderName(""), "Imported bundle");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
