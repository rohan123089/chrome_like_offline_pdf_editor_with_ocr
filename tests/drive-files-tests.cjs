/** electron/driveFiles.cjs against a fake Google: nothing is ever lost or overwritten. Run: node tests/drive-files-tests.cjs */
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { createDriveFiles } = require("../electron/driveFiles.cjs");
const { fakeGoogle, FOLDER } = require("./helpers/fake-google.cjs");
const A = "one@gmail.com", B = "two@school.edu";
let failed = 0;

async function test(name, fn) {
  const g = await fakeGoogle(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "drive-files-")), events = [];
  let t = 0;
  const make = () => createDriveFiles({ cacheDir: path.join(tmp, "cache"), base: g.base, getToken: async (a) => `a:${a}:${(t += 1)}`, onChange: (e) => events.push(e) });
  const d = make();
  try { await fn({ g, d, tmp, events, make, text: (who, id) => g.drives[who].get(id).body.toString() }); console.log(`PASS  ${name}`); }
  catch (e) { failed += 1; console.log(`FAIL  ${name}\n${e.stack}`); }
  finally { d.stop(); g.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
}

(async () => {
  await test("two accounts stay separate, even with the same file id", async ({ g, d, text }) => {
    g.put(A, "n.md", "mine", { id: "x" }); g.put(B, "n.md", "school", { id: "x" });
    const a = await d.openFile(A, "x"), b = await d.openFile(B, "x");
    assert.notEqual(a.path, b.path);
    fs.writeFileSync(b.path, "school 2");
    await d.flushAll();
    assert.deepEqual([text(A, "x"), text(B, "x")], ["mine", "school 2"]);
  });
  await test("folders, search with a quote, shared", async ({ g, d }) => {
    const dir = g.put(A, "Class", "", { mimeType: FOLDER });
    g.put(A, "in.pdf", "x", { parents: [dir] }); g.put(A, "Rohan's list.md", "x", { shared: true });
    assert.deepEqual((await d.list(A, { folderId: dir })).files.map((f) => f.name), ["in.pdf"]);
    assert.deepEqual((await d.list(A, { query: "Rohan's" })).files.map((f) => f.name), ["Rohan's list.md"]);
    assert.equal((await d.list(A, { view: "shared" })).files.length, 1);
  });
  await test("opening without changing anything sends nothing", async ({ g, d, events }) => {
    const id = g.put(A, "a.md", "hello"); await d.openFile(A, id); await d.flushAll();
    assert.equal(events.length, 0); assert.ok(!g.calls.some((c) => c.startsWith("PATCH")));
  });
  await test("a changed copy is noticed and saved by itself", async ({ g, d, text, events }) => {
    const id = g.put(A, "a.md", "hello"), r = await d.openFile(A, id);
    const tmp = `${r.path}.new`; fs.writeFileSync(tmp, "hello again"); fs.renameSync(tmp, r.path); // how Kula saves
    for (let i = 0; i < 60 && !events.length; i += 1) await new Promise((x) => setTimeout(x, 100));
    assert.equal(events[0]?.state, "saved"); assert.equal(text(A, id), "hello again");
  });
  await test("changed on Drive meanwhile: both versions kept", async ({ g, d, text, events }) => {
    const id = g.put(A, "a.md", "v1"), r = await d.openFile(A, id);
    g.drives[A].get(id).body = Buffer.from("theirs"); fs.writeFileSync(r.path, "mine"); await d.flushAll();
    assert.equal(text(A, id), "theirs"); assert.equal(events[0].state, "conflict");
    const other = [...g.drives[A].values()].find((f) => f.name === "a (edited in Kula).md");
    assert.equal(other.body.toString(), "mine");
    fs.writeFileSync(r.path, "mine 2"); await d.flushAll();
    assert.equal(other.body.toString(), "mine 2"); assert.equal(text(A, id), "theirs");
  });
  await test("deleted on Drive meanwhile: the edit still goes up", async ({ g, d }) => {
    const id = g.put(A, "a.md", "v1"), r = await d.openFile(A, id);
    g.drives[A].get(id).trashed = true; fs.writeFileSync(r.path, "mine"); await d.flushAll();
    assert.ok([...g.drives[A].values()].some((f) => !f.trashed && f.body.toString() === "mine"));
  });
  await test("offline edit survives a restart and a re-open, then goes up", async ({ g, d, make, text, events }) => {
    const id = g.put(A, "a.md", "v1"), r = await d.openFile(A, id);
    g.down = true; fs.writeFileSync(r.path, "offline work"); await d.flushAll();
    assert.equal(events.at(-1).state, "waiting"); assert.deepEqual(await d.unsent(A), ["a.md"]);
    d.stop(); const d2 = make();
    assert.equal((await d2.openFile(A, id)).pending, true); assert.equal(fs.readFileSync(r.path, "utf8"), "offline work");
    g.down = false; await d2.catchUp(); assert.equal(text(A, id), "offline work"); d2.stop();
  });
  await test("re-open picks up Drive's newer version", async ({ g, d }) => {
    const id = g.put(A, "a.md", "v1"); await d.openFile(A, id); g.drives[A].get(id).body = Buffer.from("v2");
    assert.equal(fs.readFileSync((await d.openFile(A, id)).path, "utf8"), "v2");
  });
  await test("view-only file can't be saved over, and can be refreshed", async ({ g, d }) => {
    const id = g.put(A, "a.md", "v1", { can: false }), r = await d.openFile(A, id);
    assert.equal(r.editable, false); assert.equal(fs.statSync(r.path).mode & 0o222, 0);
    g.drives[A].get(id).body = Buffer.from("v2"); await d.openFile(A, id); assert.equal(fs.readFileSync(r.path, "utf8"), "v2");
  });
  await test("Google Doc opens as a PDF to read", async ({ g, d }) => {
    const r = await d.openFile(A, g.put(A, "Essay", "", { mimeType: "application/vnd.google-apps.document" }));
    assert.ok(r.googleDoc && !r.editable && r.name === "Essay.pdf");
  });
  await test("move between Drive folders", async ({ g, d }) => {
    const dir = g.put(A, "Class", "", { mimeType: FOLDER }), id = g.put(A, "a.md", "x"); await d.move(A, id, dir);
    assert.deepEqual(g.drives[A].get(id).parents, [dir]);
  });
  await test("move into the vault: verified copy first, never overwrites, unsent edit included", async ({ g, d, tmp }) => {
    const id = g.put(A, "a.md", "v1"), r = await d.openFile(A, id), to = path.join(tmp, "vault"); fs.mkdirSync(to); fs.writeFileSync(path.join(to, "a.md"), "other");
    fs.writeFileSync(r.path, "v2");
    const out = await d.saveTo(A, id, to, { remove: true });
    assert.equal(path.basename(out.path), "a (2).md"); assert.equal(fs.readFileSync(out.path, "utf8"), "v2");
    assert.equal(fs.readFileSync(path.join(to, "a.md"), "utf8"), "other"); assert.equal(g.drives[A].get(id).trashed, true); assert.ok(out.removed);
    assert.deepEqual(fs.readdirSync(to).sort(), ["a (2).md", "a.md"]);
  });
  await test("failed download leaves the Drive file alone", async ({ g, d, tmp }) => {
    const id = g.put(A, "a.md", "v1"); await assert.rejects(d.saveTo(A, id, path.join(tmp, "a.txt\0"), { remove: true }));
    assert.ok(!g.drives[A].get(id).trashed);
  });
  await test("someone else's file is copied, not removed", async ({ g, d, tmp }) => {
    const id = g.put(A, "a.md", "v1", { can: false }), out = await d.saveTo(A, id, tmp, { remove: true });
    assert.equal(out.removed, false); assert.ok(!g.drives[A].get(id).trashed);
  });
  await test("add files, and an expired token is renewed once", async ({ g, d, tmp }) => {
    const f = path.join(tmp, "é notes.md"); fs.writeFileSync(f, "bytes ☕"); g.expireAccess = true;
    assert.deepEqual(await d.addFiles(A, "root", [f]), ["é notes.md"]);
    assert.equal([...g.drives[A].values()][0].body.toString(), "bytes ☕");
  });
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
})();
