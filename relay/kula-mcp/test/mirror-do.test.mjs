// Runs the real KulaMirror class against node:sqlite (FTS5) with a stand-in for cloudflare:workers.
// Skipped when this Node has no node:sqlite.
import { register } from "node:module";
import assert from "node:assert/strict";
let DatabaseSync;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { console.log("mirror DO test skipped (no node:sqlite)"); process.exit(0); }
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s,c,n){ if(s==="cloudflare:workers") return {url:"data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}}",shortCircuit:true}; return n(s,c);}`));
const { tokenize, dirPrefixes } = await import("../src/tokenize.js");
const { hmacHex } = await import("../src/crypto.js");
const { KulaMirror } = await import("../src/mirror.js");

const db = new DatabaseSync(":memory:");
const sql = { exec(q, ...a) {
  if (a.length === 0 && /;\s*\S/.test(q)) { db.exec(q); return { toArray: () => [] }; }
  const st = db.prepare(q);
  if (/^\s*SELECT/i.test(q) || /RETURNING/i.test(q)) { const rows = st.all(...a); return { toArray: () => rows }; }
  st.run(...a); return { toArray: () => [] };
}, databaseSize: 0 };
const b64 = (n) => Buffer.alloc(32, n).toString("base64");
const env = { CONTENT_KEY: b64(1), SEARCH_KEY: b64(2) };
const m = new KulaMirror({ storage: { sql } }, env);

async function sealText(text, aad) {
  const key = await crypto.subtle.importKey("raw", Buffer.from(env.CONTENT_KEY, "base64"), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, key, new TextEncoder().encode(text)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return Buffer.from(out).toString("base64");
}
async function record(path, body, kind = "md", mtime = 1_000) {
  const id = await hmacHex(env.SEARCH_KEY, "f:" + path.toLowerCase(), 16);
  const toks = (await Promise.all(tokenize(body).map((t) => hmacHex(env.SEARCH_KEY, "w:" + t)))).join(" ");
  const ptoks = (await Promise.all(tokenize(path).map((t) => hmacHex(env.SEARCH_KEY, "w:" + t)))).join(" ");
  const dirs = await Promise.all(dirPrefixes(path).map((d) => hmacHex(env.SEARCH_KEY, "d:" + d)));
  return { id, kind, mtime, size: body.length, hash: id + mtime, truncated: false, encPath: await sealText(path, `p:${id}`), encBody: await sealText(body, `b:${id}`), toks, ptoks, dirs };
}
await m.upsert([
  await record("Med/Hub.md", "---\ntags: [exam/6, hub]\nstatus: active\n---\n# Hub\nSee [[Alpha]] and [[Beta Note#Part|b]].\n", "md", 3000),
  await record("Med/Alpha.md", "---\naliases: [Alf]\ntags:\n  - exam/6/x\n---\n# Alpha\n## Part\nold part text\n## Other\nx\n", "md", 2000),
  await record("Med/Beta Note.md", "# Beta\n#exam/7 inline tag. Links back to [[Alf]].\n", "md", 1500),
  await record("Med/Lonely.md", "# Lonely\nnobody links here\n", "md", 4000),
  await record("Med/Sub/LONELY.md", "x", "md", 100),
  await record("Slides/Deck.pdf", "page one cardiology\fpage two brugada syndrome\fpage three", "pdf", 500),
  await record("Slides/_duplicates/Deck copy.pdf", "page one", "pdf", 400),
]);

// find by tag / property
let r = await m.findNotes({ tag: "exam/6" });
assert.deepEqual(r.notes.map((n) => n.path).sort(), ["Med/Alpha.md", "Med/Hub.md"], "frontmatter list and array tags, with sub-tags");
assert.equal((await m.findNotes({ tag: "exam/7" })).notes[0].path, "Med/Beta Note.md", "inline #tag");
assert.deepEqual((await m.findNotes({ property: "status", value: "ACTIVE" })).notes.map((n) => n.path), ["Med/Hub.md"]);
assert.equal(r.fullyScanned, true);
await assert.rejects(() => m.findNotes({}), /tag/);
// folders
let f = await m.folders({});
assert.deepEqual(f.folders.map((x) => [x.name, x.notes, x.pdfs]), [["Med", 5, 0], ["Slides", 0, 2]]);
f = await m.folders({ folder: "Med" }); assert.deepEqual(f.folders.map((x) => x.name), ["Sub"]); assert.equal(f.files.length, 4);
// orphans: Alpha is linked, Beta Note is linked (heading + alias form), Hub and Lonely are not
r = await m.orphans({});
assert.deepEqual(r.orphans.map((o) => o.path).sort(), ["Med/Hub.md", "Med/Lonely.md", "Med/Sub/LONELY.md"]);
assert.equal(r.fullySearched, true);
// duplicates
r = await m.duplicates({});
assert.ok(r.groups.some((g) => g.paths.length === 2 && /lonely/.test(g.title)), JSON.stringify(r.groups));
assert.deepEqual(r.inDuplicateFolders, ["Slides/_duplicates/Deck copy.pdf"]);
// backlinks: by name, by alias, by heading
r = await m.backlinks("Med/Alpha.md");
assert.deepEqual(r.backlinks.map((b) => b.path).sort(), ["Med/Beta Note.md", "Med/Hub.md"], "the alias link in Beta counts");
assert.equal(r.fullySearched, true);
r = await m.backlinks("Med/Beta Note.md", { heading: "Part" });
assert.deepEqual(r.backlinks.map((b) => b.path), ["Med/Hub.md"], "heading-specific link");
assert.deepEqual((await m.backlinks("Med/Beta Note.md", { heading: "Nope" })).backlinks, []);
// PDF pages
let s = await m.search("brugada");
assert.equal(s[0].page, 2, "search names the PDF page");
r = await m.read("Slides/Deck.pdf", { pages: "2-3" });
assert.deepEqual(r.pages.map((p) => p.page), [2, 3]); assert.equal(r.totalPages, 3);
await assert.rejects(() => m.read("Slides/Deck.pdf", { pages: "x" }), /pages must/);
// batch proposals: validated first, deduped, grouped
await assert.rejects(() => m.proposeBatch({ changes: [{ op: "create", path: "A/new.md", content: "x" }, { op: "append", path: "../bad.md", content: "y" }] }), /change 2.*Nothing was queued/);
assert.equal((await m.recentChanges()).length, 0, "a refused batch queues nothing");
const b = await m.proposeBatch({ changes: [{ op: "create", path: "Med/New.md", content: "# New\n" }, { op: "replace_section", path: "Med/Alpha.md", heading: "Part", content: "new part text" }, { op: "delete", path: "Med/Lonely.md" }], note: "why" });
assert.equal(b.ids.length, 3); assert.match(b.group, /^g[a-f0-9]{16}$/);
const again = await m.proposeBatch({ changes: [{ op: "create", path: "Med/New.md", content: "# New\n" }, { op: "replace_section", path: "Med/Alpha.md", heading: "Part", content: "new part text" }, { op: "delete", path: "Med/Lonely.md" }] });
assert.equal(again.duplicate, true); assert.deepEqual(again.ids, b.ids);
const pend = await m.pending();
assert.equal(pend.length, 3); assert.ok(pend.every((p) => p.group === b.group));
// diff
let d = await m.diff(b.ids[1]); assert.equal(d.before, "old part text"); assert.equal(d.after, "new part text");
d = await m.diff(b.ids[0]); assert.equal(d.adds, "# New\n"); assert.equal(d.problem, undefined);
const bad = await m.propose({ op: "replace_section", path: "Med/Alpha.md", heading: "Missing", content: "z" });
assert.match((await m.diff(bad.id)).problem, /not found/);
assert.equal(await m.diff(999), null);
// list since/offset/total still fine
const l = await m.list({ since: 2500 }); assert.equal(l.total, 2); assert.equal(l.files[0].path, "Med/Lonely.md");
console.log("mirror (real class on sqlite) ok");
