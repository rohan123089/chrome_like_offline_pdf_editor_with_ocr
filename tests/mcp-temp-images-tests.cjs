// Temporary MCP pictures live outside the vault and are swept; images_audit only reports.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTempImages } = require("../electron/mcpTempImages.cjs");
const { auditVault, embeddedNames } = require("../electron/imageAudit.cjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-tmpimg-"));
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

// temp pictures: saved under their own folder, swept by age and by count
let t = 1_000_000_000_000;
const root = path.join(tmp, "kula-mcp", "images");
const ti = createTempImages({ root, now: () => t, maxAgeMs: 24 * 3600e3, maxFiles: 3 });
const a = ti.save(PNG, "Lecture: p1/2");
assert.ok(a.path.startsWith(root) && fs.existsSync(a.path) && /\.png$/.test(a.path) && !/[:/]/.test(a.name), "saved in the temp folder with a safe name");
assert.throws(() => ti.save(Buffer.alloc(0)), /empty/);
assert.equal(ti.sweep(), 0, "a fresh file stays");
assert.equal(a.id, a.name); assert.equal(ti.resolve(a.id), a.path, "resolves by id"); assert.equal(ti.resolve(a.path), a.path, "and by full path");
assert.equal(ti.resolve(path.join(tmp, "elsewhere.png")), null, "outside the temp folder: no"); assert.equal(ti.resolve("../x.png"), null); assert.equal(ti.resolve("nope.png"), null);
fs.writeFileSync(path.join(tmp, "secret.png"), PNG); assert.equal(ti.resolve(path.join(root, "..", "..", "secret.png")), null, "no climbing out");
const old = ti.save(PNG, "old"); fs.utimesSync(old.path, new Date(t - 25 * 3600e3), new Date(t - 25 * 3600e3));
assert.equal(ti.sweep(), 1); assert.ok(!fs.existsSync(old.path) && fs.existsSync(a.path), "only the old one is removed");
for (let i = 0; i < 4; i++) { const f = ti.save(PNG, "x" + i); fs.utimesSync(f.path, new Date(t - (10 - i) * 1000), new Date(t - (10 - i) * 1000)); }
ti.sweep(); assert.equal(fs.readdirSync(root).length, 3, "capped at maxFiles, oldest first");
fs.writeFileSync(path.join(root, "keep.txt"), "x"); fs.utimesSync(path.join(root, "keep.txt"), new Date(0), new Date(0));
ti.sweep(); assert.ok(fs.existsSync(path.join(root, "keep.txt")), "only .png files are ever removed");
assert.equal(createTempImages({ root: path.join(tmp, "missing") }).sweep(), 0, "no folder yet is fine");

// audit
const vault = path.join(tmp, "vault"); fs.mkdirSync(path.join(vault, "Notes", "attachments"), { recursive: true }); fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const att = (n) => path.join(vault, "Notes", "attachments", n);
fs.writeFileSync(att("Pharm L3 p12 fig2.png"), PNG); fs.writeFileSync(att("Pharm L3 p13.png"), PNG); fs.writeFileSync(att("Pharm L3 p13 2.png"), PNG); fs.writeFileSync(att("diagram.png"), PNG);
fs.writeFileSync(path.join(vault, ".obsidian", "Trash p1.png"), PNG);
fs.writeFileSync(path.join(vault, "Notes", "a.md"), "![[Pharm L3 p12 fig2.png]]\nand ![x](attachments/Pharm%20L3%20p13.png)\n");
const r = auditVault([vault]);
assert.equal(r.candidates, 3, "diagram.png and hidden folders are not AI-named candidates");
assert.equal(r.unusedCount, 1); assert.match(r.list[0].path, /p13 2\.png$/, "unused first");
assert.equal(r.list.find((c) => /fig2/.test(c.path)).usedByNotes, 1); assert.equal(r.list.find((c) => /p13\.png$/.test(c.path)).usedByNotes, 1, "markdown-style and %20 links count");
assert.ok(r.unusedBytes === PNG.length);
assert.ok(fs.existsSync(att("Pharm L3 p13 2.png")), "the audit deletes nothing");
assert.deepEqual([...embeddedNames("![[a/b.png|300]] ![](<x y/z.png>)")].sort(), ["b.png", "z.png"]);
console.log("mcp temp images ok");
