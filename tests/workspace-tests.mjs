/**
 * Local share workspaces (W1): create, refuse inside pinned/Syncthing, add file,
 * add with linked files, rename keeps fileId.
 * Run: node tests/workspace-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const ws = requireCjs("../electron/workspaces.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("workspace");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-workspace-"));
const userData = path.join(tmp, "userData");
const documents = path.join(tmp, "Documents");
const vault = path.join(tmp, "Vault");
const syncFolder = path.join(tmp, "SyncVault");
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(documents, { recursive: true });
fs.mkdirSync(path.join(vault, "Notes"), { recursive: true });
fs.mkdirSync(path.join(syncFolder, ".stfolder"), { recursive: true });

const write = (p, data = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};

const pdfBytes = Buffer.from("%PDF-1.4\n% workspace test\n");
write(path.join(vault, "Notes", "Alpha.md"), "# Alpha\n\nSee [[Beta]] and [[Lecture.pdf]].\n");
write(path.join(vault, "Notes", "Beta.md"), "# Beta\n");
write(path.join(vault, "Notes", "Lecture.pdf"), pdfBytes);

const api = ws.createWorkspaceApi({
  userDataDir: userData,
  documentsDir: documents,
  getPinnedRoots: () => [vault],
  getSyncthingPaths: async () => [syncFolder],
});

try {
  await test("create workspace under Documents/PDF Editor Workspaces", async () => {
    const created = await api.createWorkspace({ name: "Class notes" });
    assert(created.id && created.path, "id and path");
    assertEq(created.name, "Class notes");
    assert(created.path.includes(ws.PARENT_DIR_NAME), "default parent folder name");
    assert(fs.existsSync(path.join(created.path, ws.META_DIR, "workspace.json")), "meta on disk");
    const meta = await api.loadMeta(created.path);
    assertEq(meta.format, ws.FORMAT);
    assertEq(meta.files.length, 0);
    assertEq(api.listWorkspaces().length, 1);
    const regPath = path.join(userData, "workspaces.json");
    assert(fs.existsSync(regPath), "registry written");
    const reg = JSON.parse(fs.readFileSync(regPath, "utf8"));
    assertEq(reg.workspaces.length, 1);
    assertEq(reg.workspaces[0].id, created.id);
    const leftovers = fs.readdirSync(userData).filter((n) => n.startsWith(".workspaces.json.tmp-"));
    assertEq(leftovers.length, 0, "atomic registry write left no tmp file");
  });

  await test("refuse workspace inside pinned vault", async () => {
    let err = null;
    try {
      await api.createWorkspace({ name: "Bad", parentPath: vault });
    } catch (e) {
      err = e;
    }
    assert(err?.code === "inside-pinned", `expected inside-pinned, got ${err?.code || err}`);
  });

  await test("default parent still works when Documents is pinned", async () => {
    const pinnedDocs = ws.createWorkspaceApi({
      userDataDir: path.join(tmp, "userData-docs-pin"),
      documentsDir: documents,
      getPinnedRoots: () => [documents],
      getSyncthingPaths: async () => [],
    });
    fs.mkdirSync(path.join(tmp, "userData-docs-pin"), { recursive: true });
    const created = await pinnedDocs.createWorkspace({ name: "Under Documents" });
    assert(created.path.includes(ws.PARENT_DIR_NAME), "still under designated parent");
    assert(created.path.startsWith(documents), "under Documents");
  });

  await test("removePaths drops meta after a cross-root leave", async () => {
    const created = await api.createWorkspace({ name: "Leave me" });
    const src = path.join(vault, "Notes", "Beta.md");
    const added = await api.addFile(created.id, src);
    const { removed, meta } = await api.removePaths(created.id, [added.path]);
    assertEq(removed, 1);
    assertEq(meta.files.length, 0);
  });

  await test("adoptPresentFiles registers a file already on disk", async () => {
    const created = await api.createWorkspace({ name: "Adopt me" });
    const rel = "Dropped.md";
    const abs = path.join(created.path, rel);
    write(abs, "# dropped\n");
    const { added, meta } = await api.adoptPresentFiles(created.id, [{ absPath: abs, rel, originPath: abs }]);
    assertEq(added, 1);
    assertEq(meta.files[0].path, rel);
    assert(meta.files[0].fileId, "fileId assigned");
  });

  await test("refuse workspace inside Syncthing folder (.stfolder)", async () => {
    let err = null;
    try {
      await api.createWorkspace({ name: "Synced", parentPath: syncFolder });
    } catch (e) {
      err = e;
    }
    assert(err?.code === "inside-syncthing", `expected inside-syncthing, got ${err?.code || err}`);
  });

  await test("add file copy keeps origin and leaves vault untouched", async () => {
    const [entry] = api.listWorkspaces();
    const src = path.join(vault, "Notes", "Lecture.pdf");
    const before = fs.readFileSync(src);
    const added = await api.addFile(entry.id, src);
    assert(added.fileId, "fileId");
    assert(fs.existsSync(added.destPath), "copy exists");
    assertEq(fs.readFileSync(src).equals(before), true, "vault untouched");
    assertEq(added.origin.path, path.resolve(src));
    const meta = await api.loadMeta(entry.path);
    assertEq(meta.files.length, 1);
    assertEq(meta.files[0].fileId, added.fileId);
  });

  await test("add with linked files copies note + links", async () => {
    const created = await api.createWorkspace({ name: "Bundle pack" });
    const note = path.join(vault, "Notes", "Alpha.md");
    const res = await api.addWithLinkedFiles(created.id, note, { depth: 1, includeFiles: true });
    assert(res.counts.notes >= 2, `expected ≥2 notes, got ${res.counts.notes}`);
    assert(res.counts.pdfs >= 1, "pdf included");
    assert(fs.existsSync(path.join(created.path, res.root)), "root note in workspace");
    const meta = await api.loadMeta(created.path);
    assert(meta.files.length >= 3, "meta lists copied files");
    assert(fs.existsSync(path.join(vault, "Notes", "Alpha.md")), "vault note still there");
  });

  await test("add with linked files renames on collision with an untracked file", async () => {
    const created = await api.createWorkspace({ name: "Collision pack" });
    const note = path.join(vault, "Notes", "Alpha.md");
    // Preview the bundle plan path for the root note, then plant a blocker at that path.
    const first = await api.addWithLinkedFiles(created.id, note, { depth: 0, includeFiles: false });
    const rootRel = first.root;
    const blocker = path.join(created.path, "Beta.md");
    // Leave an untracked Beta.md so the next linked add must rename instead of overwrite.
    write(blocker, "BLOCKER");
    const before = fs.readFileSync(blocker);
    const res = await api.addWithLinkedFiles(created.id, note, { depth: 1, includeFiles: false });
    assertEq(fs.readFileSync(blocker).equals(before), true, "untracked collision file untouched");
    const meta = await api.loadMeta(created.path);
    const betaRows = meta.files.filter((f) => /Beta/i.test(f.path));
    assert(betaRows.some((f) => f.path !== "Beta.md"), "linked Beta landed under a renamed path");
    assert(fs.existsSync(path.join(created.path, rootRel)) || meta.files.some((f) => f.path === rootRel), "root still present");
  });

  await test("rename keeps fileId", async () => {
    const created = await api.createWorkspace({ name: "Rename me" });
    const src = path.join(vault, "Notes", "Beta.md");
    const added = await api.addFile(created.id, src);
    const fileId = added.fileId;
    const fromRel = added.path;
    const toRel = "Renamed-Beta.md";
    fs.renameSync(path.join(created.path, fromRel), path.join(created.path, toRel));
    const { changed, meta } = await api.applyPathMoves(created.id, [{ oldRel: fromRel, newRel: toRel }]);
    assertEq(changed, 1);
    assertEq(meta.files[0].fileId, fileId);
    assertEq(meta.files[0].path, toRel);
  });

  await test(".ope-workspace is a dot-dir (Home scan already skips)", () => {
    assert(ws.META_DIR.startsWith("."), "meta dir hidden from Home scans via shouldSkipDir");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
