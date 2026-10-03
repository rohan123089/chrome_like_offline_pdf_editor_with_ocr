/**
 * Shared Syncthing client helpers (js/core/syncthingClient.js) and engine manager (electron/syncEngine.cjs).
 * Run: node tests/syncthing-client-tests.mjs          (pure helpers only)
 *      node tests/syncthing-client-tests.mjs --live   (also starts the real shared engine, uses a temp folder, stops it if it started it)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  createSyncthingClient,
  describeFolderSync,
  excludedTopFolders,
  folderForPath,
  ignoreLines,
  isConflictName,
  isSyncthingInternalName,
  isSyncthingTempName,
  normalizeDeviceId,
  parseConflictName,
} from "../js/core/syncthingClient.js";

const requireCjs = createRequire(import.meta.url);
const eng = requireCjs("../electron/syncEngine.cjs");
const LIVE = process.argv.includes("--live");
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${err?.stack || err}`);
  }
}

await test("temp and internal names", () => {
  assert(isSyncthingTempName("~syncthing~Lecture.pdf.tmp"));
  assert(isSyncthingTempName(".syncthing.Lecture.pdf.tmp"));
  assert(!isSyncthingTempName("Lecture.pdf"));
  assert(isSyncthingInternalName(".stfolder"));
  assert(isSyncthingInternalName(".stversions"));
  assert(!isSyncthingInternalName("stfolder"));
});

await test("conflict names", () => {
  const c = parseConflictName("19-26 Adrenal.sync-conflict-20260930-221500-RMOVYDD.pdf");
  assert.equal(c.original, "19-26 Adrenal.pdf");
  assert.equal(c.device, "RMOVYDD");
  assert.equal(c.at.toISOString(), "2026-09-30T22:15:00.000Z");
  assert.equal(parseConflictName("notes.sync-conflict-20260101-000000-ABCDEF2").original, "notes");
  assert(!isConflictName("Lecture.pdf"));
  assert(!isConflictName("Lecture.sync-conflict.pdf"));
});

await test("device IDs", () => {
  const id = "RMOVYDD-FMRZFD6-DB5J2L7-OUKRVD2-GWV3KJR-KNERKTT-BM4HZFT-XUZ42QQ";
  assert.equal(normalizeDeviceId(id), id);
  assert.equal(normalizeDeviceId(id.toLowerCase().replace(/-/g, " ")), id);
  assert.equal(normalizeDeviceId(id.replace(/-/g, "")), id);
  assert.equal(normalizeDeviceId("RMOVYDD-FMRZFD6"), "");
  assert.equal(normalizeDeviceId(id.replace("R", "1")), "");
});

await test("folderForPath picks the deepest folder, case-insensitive", () => {
  const folders = [
    { id: "organized", path: "C:\\Users\\Rohan Waghray\\Organized" },
    { id: "inbox", path: "C:\\Users\\Rohan Waghray\\Device Inbox\\" },
  ];
  const hit = folderForPath(folders, "c:\\users\\rohan waghray\\organized\\Medical School\\a.pdf");
  assert.equal(hit.folder.id, "organized");
  assert.equal(hit.rel, "Medical School/a.pdf");
  assert.equal(folderForPath(folders, "C:\\Users\\Rohan Waghray\\Device Inbox").rel, "");
  assert.equal(folderForPath(folders, "C:\\Users\\Rohan Waghray\\OrganizedOld\\x.pdf"), null);
  assert.equal(folderForPath([{ id: "t", path: "/storage/emulated/0/Organized" }], "/storage/emulated/0/Organized/x.pdf").rel, "x.pdf");
});

await test("ignore lines round-trip top-level exclusions", () => {
  const lines = ignoreLines(["Photos", "/Media/"]);
  assert(lines.includes("node_modules"));
  assert(lines.includes("/Photos"));
  assert(lines.includes("/Media"));
  assert.deepEqual(excludedTopFolders(lines), ["Photos", "Media"]);
});

await test("describeFolderSync", () => {
  assert.equal(describeFolderSync({ state: "idle", needBytes: 0 }, [{ connected: true }]).text, "Up to date");
  assert.equal(describeFolderSync({ state: "syncing", needBytes: 58, globalBytes: 100 }).text, "Syncing 42%");
  const now = Date.parse("2026-09-30T22:00:00Z");
  const off = describeFolderSync({ state: "idle" }, [{ name: "Tablet", connected: false, lastSeen: "2026-09-30T20:00:00Z" }], now);
  assert.equal(off.text, "Tablet offline, last seen 2 h ago");
  assert.equal(describeFolderSync({ state: "error" }).tone, "error");
});

await test("Sync panel chip: a failed status read is never shown as Up to date", async () => {
  const { folderChip } = await import("../js/core/syncFolderChip.js");
  const peer = [{ name: "Tablet", connected: true }];
  assert.deepEqual(folderChip(null, peer), { tone: "idle", text: "Status unknown" });
  assert.deepEqual(folderChip(undefined, peer), { tone: "idle", text: "Status unknown" });
  assert.deepEqual(folderChip({}, peer), { tone: "idle", text: "Status unknown" });
  assert.deepEqual(folderChip({ state: "unknown" }, peer), { tone: "idle", text: "Status unknown" });
  assert.equal(folderChip(null, []).text, "Not shared yet");
  assert.equal(folderChip({ state: "idle", needBytes: 0 }, peer).text, "Up to date");
  assert.equal(folderChip({ state: "error" }, peer).tone, "error");
  assert.equal(folderChip({ state: "sync-waiting", needBytes: 25, globalBytes: 100 }, peer).text, "Syncing 75%");
});

await test("client without a transport reports unavailable", async () => {
  const c = createSyncthingClient(null);
  assert.equal(c.available, false);
  await assert.rejects(() => c.status(), /isn't available/);
});

await test("engine version compare", () => {
  assert(eng.compareVersions("v2.1.10", "v2.1.5") > 0);
  assert(eng.compareVersions("v2.1.5", "v2.1.5") === 0);
  assert(eng.compareVersions("v2.0.9", "v2.1.0") < 0);
});

if (LIVE) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const bundled = { bundledExe: path.join(repo, "vendor", "syncthing", "syncthing.exe"), version: "v2.1.5" };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-live-"));
  let startedHere = false;
  const folderId = `test-${Date.now().toString(36)}`;
  await test("live: engine starts or is reused", async () => {
    const res = await eng.ensureEngine({ ...bundled, startedBy: "test" });
    assert(res.ok, res.message);
    startedHere = res.started;
  });
  const client = createSyncthingClient((method, route, body) => eng.api(method, route, body));
  await test("live: status and folders", async () => {
    const status = await client.status();
    assert.equal(normalizeDeviceId(status.myID), status.myID);
    assert(Array.isArray(await client.folders()));
  });
  await test("live: folder, ignores and status round-trip", async () => {
    await client.putFolder({ id: folderId, label: "Test", path: tmp, versioning: { type: "simple", params: { keep: "5" } } });
    await client.setIgnores(folderId, ignoreLines(["Photos"]));
    assert.deepEqual(excludedTopFolders(await client.getIgnores(folderId)), ["Photos"]);
    const st = await client.folderStatus(folderId);
    assert(typeof st.state === "string");
    assert.equal(folderForPath(await client.folders(), path.join(tmp, "a.pdf")).folder.id, folderId);
    await client.patchFolder(folderId, { paused: true });
    await eng.api("DELETE", `/rest/config/folders/${folderId}`);
    assert(!(await client.folders()).some((f) => f.id === folderId));
  });
  await test("live: pending devices list is readable", async () => {
    const pending = await client.pendingDevices();
    assert.equal(typeof pending, "object");
  });
  if (startedHere) await eng.stopEngine();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}

console.log(`\nsyncthing-client: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
