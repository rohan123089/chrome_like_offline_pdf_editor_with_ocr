import { createNodeHarness } from "./node-harness.mjs";
import { resolveDocIdentity, newDocId } from "../js/core/docIdentity.js";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const { migrateRecentPdf, upsertRecentPdf, listRecentPdfs } = await import("../js/core/recentPdfs.js");

const { test, finish } = createNodeHarness("doc-identity");

await test("id stored in the file wins over everything", async ({ assertEq }) => {
  const r = resolveDocIdentity({
    fileDocId: "file-id",
    sourcePath: "C:\\a.pdf",
    contentHash: "h1",
    recent: [{ docId: "other", sourcePath: "C:\\a.pdf", contentHash: "h1" }],
  });
  assertEq(r.docId, "file-id");
  assertEq(r.isNew, false);
  assertEq(r.legacyKeys.join(","), "h1");
});

await test("same path (any case / slash) reuses the Recent id", async ({ assertEq }) => {
  const r = resolveDocIdentity({
    sourcePath: "c:/Notes/Lecture.PDF",
    contentHash: "changed-bytes",
    recent: [{ docId: "keep-me", sourcePath: "C:\\Notes\\Lecture.pdf", contentHash: "old" }],
  });
  assertEq(r.docId, "keep-me");
});

await test("unchanged bytes from a new location match by content hash", async ({ assertEq }) => {
  const r = resolveDocIdentity({
    sourcePath: "D:\\copy.pdf",
    contentHash: "h2",
    recent: [{ docId: "by-hash", sourcePath: "C:\\orig.pdf", contentHash: "h2" }],
  });
  assertEq(r.docId, "by-hash");
});

await test("legacy entries without a doc id are not reused; data migrates from the hash", async ({ assertEq, assert }) => {
  const r = resolveDocIdentity({
    contentHash: "legacy-hash",
    recent: [{ fingerprint: "legacy-hash", pdfName: "old.pdf" }],
  });
  assert(r.isNew, "should mint a new id");
  assert(r.docId && r.docId !== "legacy-hash", "new id differs from the hash");
  assertEq(r.legacyKeys.join(","), "legacy-hash");
});

await test("legacy key equal to the id is not listed for migration", async ({ assertEq }) => {
  const r = resolveDocIdentity({ fileDocId: "same", contentHash: "same" });
  assertEq(r.legacyKeys.length, 0);
});

await test("new ids are unique", async ({ assert }) => {
  const ids = new Set(Array.from({ length: 50 }, () => newDocId()));
  assert(ids.size === 50, `expected 50 unique ids, got ${ids.size}`);
});

await test("Recent entry migrates from hash key to doc id and keeps Drive links", async ({ assertEq }) => {
  store.clear();
  upsertRecentPdf({ fingerprint: "hash-1", pdfName: "a.pdf", drivePdfFileId: "drv", sourcePath: "C:\\a.pdf" });
  assertEq(migrateRecentPdf("hash-1", "doc-1"), true);
  const list = listRecentPdfs();
  assertEq(list.length, 1);
  assertEq(list[0].fingerprint, "doc-1");
  assertEq(list[0].docId, "doc-1");
  assertEq(list[0].contentHash, "hash-1");
  assertEq(list[0].drivePdfFileId, "drv");
  assertEq(migrateRecentPdf("hash-1", "doc-1"), false, "second migration is a no-op");
});

await test("re-saving (new bytes) updates the same Recent row by doc id", async ({ assertEq }) => {
  store.clear();
  upsertRecentPdf({ fingerprint: "doc-9", docId: "doc-9", pdfName: "x.pdf", contentHash: "h-old" });
  upsertRecentPdf({ fingerprint: "doc-9", docId: "doc-9", pdfName: "x.pdf", contentHash: "h-new" }, { edited: true });
  const list = listRecentPdfs();
  assertEq(list.length, 1);
  assertEq(list[0].contentHash, "h-new");
});

finish();
