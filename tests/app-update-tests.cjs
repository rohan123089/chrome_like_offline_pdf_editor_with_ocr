/** Settings > Updates against real git repos in a temp folder. Run: node tests/app-update-tests.cjs */
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createUpdater, sourceRoot } = require("../electron/appUpdate.cjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-update-"));
const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (d, f, t) => fs.writeFileSync(path.join(d, f), t), read = (d, f) => fs.readFileSync(path.join(d, f), "utf8");
let n = 0, passed = 0, failed = 0;
function setup() { // GitHub, someone pushing to it, and this computer
  const d = path.join(tmp, String(n += 1)), hub = path.join(d, "hub.git"), dev = path.join(d, "dev"), pc = path.join(d, "My Kula & notes");
  fs.mkdirSync(d); git(d, "init", "-q", "--bare", "-b", "main", hub); git(d, "clone", "-q", hub, dev); git(dev, "checkout", "-q", "-B", "main");
  for (const [f, t] of [["a.txt", "1\n"], ["b.txt", "1\n"], ["package.json", '{"build":{"appId":"com.rohanw.kula"}}'], ["package-lock.json", "1\n"]]) put(dev, f, t);
  git(dev, "add", "."); git(dev, "commit", "-qm", "first"); git(dev, "push", "-q", "origin", "main"); git(d, "clone", "-q", hub, pc);
  return { hub, dev, pc, up: createUpdater({ root: pc }), push: (f, t, m) => { put(dev, f, t); git(dev, "add", "."); git(dev, "commit", "-qm", m); git(dev, "push", "-q", "origin", "main"); } };
}
async function test(name, fn) { try { await fn(); passed += 1; console.log(`✓ ${name}`); } catch (e) { failed += 1; console.error(`✗ ${name}\n  ${e.stack}`); } }
(async () => {
  await test("up to date, then sees and applies a change", async () => {
    const s = setup(); let r = await s.up.check(); assert.equal(r.behind, 0); assert.deepEqual(r.changes, []);
    s.push("a.txt", "2\n", "Better charts"); r = await s.up.check(); assert.deepEqual(r.changes, ["Better charts"]); assert.equal(read(s.pc, "a.txt"), "1\n", "checking changes nothing");
    await s.up.apply(); assert.equal(read(s.pc, "a.txt"), "2\n"); assert.equal((await s.up.check()).behind, 0);
  });
  await test("a pull request shows by its title", async () => { const s = setup(); git(s.dev, "checkout", "-qb", "x"); put(s.dev, "a.txt", "3\n"); git(s.dev, "commit", "-qam", "wip"); git(s.dev, "checkout", "-q", "main"); git(s.dev, "merge", "-q", "--no-ff", "x", "-m", "Merge pull request #9 from r/x\n\nWord comments"); git(s.dev, "push", "-q", "origin", "main"); assert.deepEqual((await s.up.check()).changes, ["Word comments"]); });
  await test("your own edits elsewhere are kept", async () => { const s = setup(); put(s.pc, "b.txt", "mine\n"); s.push("a.txt", "2\n", "x"); await s.up.apply(); assert.equal(read(s.pc, "b.txt"), "mine\n"); assert.equal(read(s.pc, "a.txt"), "2\n"); });
  await test("edits to the same file stop the update, named, with nothing changed", async () => { const s = setup(), head = git(s.pc, "rev-parse", "HEAD"); put(s.pc, "a.txt", "mine\n"); s.push("a.txt", "2\n", "x"); await assert.rejects(s.up.apply(), /a\.txt.*Nothing was changed/s); assert.equal(read(s.pc, "a.txt"), "mine\n"); assert.equal(git(s.pc, "rev-parse", "HEAD"), head); });
  await test("a new file of yours with the same name stops it too", async () => { const s = setup(); put(s.pc, "new.txt", "mine\n"); s.push("new.txt", "theirs\n", "x"); await assert.rejects(s.up.apply(), /new\.txt/); assert.equal(read(s.pc, "new.txt"), "mine\n"); });
  await test("a lock file npm rewrote doesn't block it", async () => { const s = setup(); put(s.pc, "package-lock.json", "npm\n"); s.push("package-lock.json", "2\n", "x"); await s.up.apply(); assert.equal(read(s.pc, "package-lock.json"), "2\n"); });
  await test("commits not on GitHub stop it", async () => { const s = setup(); put(s.pc, "b.txt", "2\n"); git(s.pc, "commit", "-qam", "local"); s.push("a.txt", "2\n", "x"); const head = git(s.pc, "rev-parse", "HEAD"); await assert.rejects(s.up.apply(), /Push them first/); assert.equal(git(s.pc, "rev-parse", "HEAD"), head); });
  await test("from a test branch it moves to main and keeps the branch", async () => { const s = setup(); git(s.pc, "checkout", "-qb", "try"); put(s.pc, "b.txt", "2\n"); git(s.pc, "commit", "-qam", "try"); s.push("a.txt", "2\n", "x"); assert.equal((await s.up.check()).switching, true); await s.up.apply(); assert.equal(git(s.pc, "branch", "--show-current"), "main"); assert.equal(read(s.pc, "a.txt"), "2\n"); assert.ok(git(s.pc, "rev-parse", "try")); });
  await test("blocked on a test branch, you stay on it", async () => { const s = setup(); git(s.pc, "checkout", "-qb", "try"); put(s.pc, "b.txt", "2\n"); git(s.pc, "commit", "-qam", "try"); put(s.pc, "a.txt", "mine\n"); s.push("a.txt", "2\n", "x"); await assert.rejects(s.up.apply(), /a\.txt/); assert.equal(git(s.pc, "branch", "--show-current"), "try"); assert.equal(read(s.pc, "a.txt"), "mine\n"); });
  await test("downloaded but not built is noticed", async () => { const s = setup(); fs.mkdirSync(path.join(s.pc, "dist")); put(s.pc, "dist/built-from.txt", git(s.pc, "rev-parse", "HEAD")); assert.equal((await s.up.check()).unbuilt, false); s.push("a.txt", "2\n", "x"); await s.up.apply(); assert.equal((await s.up.check()).unbuilt, true); });
  await test("no connection is said plainly; no Node stops before anything changes", async () => { const s = setup(); s.push("a.txt", "2\n", "x"); await assert.rejects(createUpdater({ root: s.pc, hasNode: () => false }).apply(), /Node\.js/); assert.equal(read(s.pc, "a.txt"), "1\n"); git(s.pc, "remote", "set-url", "origin", "http://127.0.0.1:9/x.git"); await assert.rejects(s.up.check(), /Couldn't reach GitHub/); });
  await test("finds the source folder from the built exe; an installed copy has none", () => { const s = setup(); assert.equal(sourceRoot({ isPackaged: true, execPath: path.join(s.pc, "dist", "win-unpacked", "Kula.exe") }), s.pc); assert.equal(sourceRoot({ isPackaged: true, execPath: path.join(tmp, "Programs", "Kula", "Kula.exe") }), ""); });
  fs.rmSync(tmp, { recursive: true, force: true }); console.log(`${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
