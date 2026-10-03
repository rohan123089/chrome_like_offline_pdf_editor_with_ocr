/**
 * electron/fileSave.cjs: the write-back into the user's real PDF.
 * Runs the real module against a temp folder with Electron's `app` stubbed.
 * Run: node tests/file-save-tests.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "file-save-"));
const userData = path.join(tmp, "userData");
require.cache[require.resolve("electron")] = {
  id: "electron",
  loaded: true,
  exports: { app: { getPath: () => userData }, ipcMain: { handle() {} }, dialog: {} },
};
const fsave = require("../electron/fileSave.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("file-save");

const P = (s) => Buffer.from(`%PDF-1.4 ${s}`);
const pdf = (name, text = "original") => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, P(text));
  return p;
};
const body = (p) => fs.readFileSync(p, "utf8").replace(/^%PDF-1\.4 /, "");
const leftovers = () => fs.readdirSync(tmp).filter((n) => n.endsWith(".ope-tmp"));
const rejects = async (fn) => {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  return null;
};

try {
  await test("refuses files not opened this session, and non-PDFs", async () => {
    const p = pdf("not-allowed.pdf");
    const err = await rejects(() => fsave.writePdfAtomic({ filePath: p, buffer: P("x") }));
    assert(err && /wasn't opened/.test(err.message), `got ${err?.message}`);
    const txt = path.join(tmp, "notes.txt");
    fs.writeFileSync(txt, "hi");
    fsave.allowPath(txt);
    const err2 = await rejects(() => fsave.writePdfAtomic({ filePath: txt, buffer: P("x") }));
    assert(err2 && /PDF/.test(err2.message), `got ${err2?.message}`);
    assertEq(fs.readFileSync(txt, "utf8"), "hi");
  });

  await test("writes the new bytes, reports mtime/size, leaves no temp file", async () => {
    const p = pdf("a.pdf");
    fsave.allowPath(p);
    const st = await fsave.statFile(p);
    const res = await fsave.writePdfAtomic({ filePath: p, buffer: P("edited"), expectMtime: st.mtimeMs, expectSize: st.size });
    assertEq(res.ok, true);
    assertEq(body(p), "edited");
    assertEq(res.size, P("edited").length);
    assertEq(leftovers().length, 0, "temp file cleaned up");
  });

  await test("a file changed by another program is a conflict and is not overwritten", async () => {
    const p = pdf("b.pdf");
    fsave.allowPath(p);
    const st = await fsave.statFile(p);
    fs.writeFileSync(p, P("changed elsewhere, longer"));
    const res = await fsave.writePdfAtomic({ filePath: p, buffer: P("mine"), expectMtime: st.mtimeMs, expectSize: st.size });
    assertEq(res.ok, false);
    assertEq(res.conflict, "changed");
    assertEq(body(p), "changed elsewhere, longer", "their version kept");
    const forced = await fsave.writePdfAtomic({ filePath: p, buffer: P("mine"), expectMtime: st.mtimeMs, force: true });
    assertEq(forced.ok, true, "Keep mine overwrites on purpose");
    assertEq(body(p), "mine");
  });

  await test("a deleted or renamed file is reported missing, not recreated", async () => {
    const p = pdf("c.pdf");
    fsave.allowPath(p);
    const st = await fsave.statFile(p);
    fs.unlinkSync(p);
    const res = await fsave.writePdfAtomic({ filePath: p, buffer: P("x"), expectMtime: st.mtimeMs });
    assertEq(res.conflict, "missing");
    assertEq(fs.existsSync(p), false);
  });

  await test("first save backs up the original once; at most 5 backups kept", async () => {
    const p = pdf("d.pdf", "v0");
    fsave.allowPath(p);
    const first = await fsave.writePdfAtomic({ filePath: p, buffer: P("v1"), docId: "doc-backup-1" });
    assert(first.backup, "backup made");
    assertEq(body(first.backup), "v0", "backup holds the original");
    const second = await fsave.writePdfAtomic({ filePath: p, buffer: P("v2"), docId: "doc-backup-1" });
    assertEq(second.backup, null, "only once per session");
    const dir = path.dirname(first.backup);
    for (let i = 0; i < 7; i++) fs.writeFileSync(path.join(dir, `2000-01-0${i} old.pdf`), "old");
    const other = pdf("d2.pdf");
    fsave.allowPath(other);
    await fsave.writePdfAtomic({ filePath: other, buffer: P("x"), docId: "doc-backup-1" });
    assertEq(fs.readdirSync(dir).filter((n) => n.endsWith(".pdf")).length, 5);
  });

  await test("overlapping saves of one file both land intact (no shared temp file)", async () => {
    const p = pdf("e.pdf");
    fsave.allowPath(p);
    const big = (ch) => Buffer.concat([P(""), Buffer.alloc(2_000_000, ch)]);
    const [r1, r2] = await Promise.all([
      fsave.writePdfAtomic({ filePath: p, buffer: big("a") }),
      fsave.writePdfAtomic({ filePath: p, buffer: big("b") }),
    ]);
    assert(r1.ok && r2.ok, "both writes succeed");
    const out = fs.readFileSync(p).subarray(P("").length);
    assertEq(out.length, 2_000_000, "file not truncated");
    assert(out.every((b) => b === out[0]), "file is one write's bytes, not a mix");
    assertEq(leftovers().length, 0);
  });

  await test("empty or non-PDF bytes never replace the file", async () => {
    const p = pdf("f.pdf", "keep me");
    fsave.allowPath(p);
    for (const bad of [Buffer.alloc(0), { length: -1 }, Buffer.from("<html>not a pdf</html>")]) {
      const err = await rejects(() => fsave.writePdfAtomic({ filePath: p, buffer: bad, force: true }));
      assert(err && /valid PDF/.test(err.message), `rejected: ${err?.message}`);
    }
    assertEq(body(p), "keep me");
    assertEq(leftovers().length, 0);
  });

  await test("our own writes are recognised by the folder watcher for a few seconds", async () => {
    const p = pdf("g.pdf");
    fsave.allowPath(p);
    await fsave.writePdfAtomic({ filePath: p, buffer: P("x") });
    assertEq(fsave.isSelfWrite(p), true);
    assertEq(fsave.isSelfWrite(path.join(tmp, "other.pdf")), false);
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
