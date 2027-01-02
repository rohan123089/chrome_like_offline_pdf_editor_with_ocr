import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const {
  SCHEMA,
  writeDeviceRecord,
  readDeviceRecords,
  mergeSyncthingDevices,
  parseConflictName,
  findConflicts,
} = requireCjs("../electron/deviceRegistry.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("device-registry");

await test("writes and reads per-device files without conflicts", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-dev-"));
  try {
    assert(writeDeviceRecord(dir, {
      id: "kula:LAPTOP1",
      name: "Work Laptop",
      kind: "desktop",
      app: "kula",
      platform: "win32",
      lastSeen: "2026-12-21T19:00:00Z",
      channels: ["syncthing", "online-copy", "live"],
      syncthingId: "LAPTOP1-AAAA",
    }));
    assert(writeDeviceRecord(dir, {
      id: "satchel:PHONE12",
      name: "Pixel 7 Pro",
      kind: "phone",
      app: "satchel",
      platform: "android",
      lastSeen: "2026-12-21T19:05:00Z",
      channels: ["syncthing", "online-copy"],
      syncthingId: "PHONE12-BBBB",
    }));
    const recs = readDeviceRecords(dir);
    assertEq(recs.length, 2);
    assertEq(recs[0].schema, SCHEMA);
    assertEq(recs[0].id, "satchel:PHONE12");
    assertEq(recs[1].id, "kula:LAPTOP1");

    const merged = mergeSyncthingDevices(
      recs,
      [
        { deviceID: "LAPTOP1-AAAA", name: "Laptop" },
        { deviceID: "PHONE12-BBBB", name: "Phone" },
        { deviceID: "TABLET9-CCCC", name: "Galaxy Tab" },
      ],
      { "PHONE12-BBBB": { connected: true } },
      "LAPTOP1-AAAA",
    );
    assertEq(merged.length, 3);
    assertEq(merged[0].self, true);
    assertEq(merged[1].id, "satchel:PHONE12");
    assertEq(merged[1].connected, true);
    assertEq(merged[2].id, "syncthing:TABLET9");
    assertEq(merged[2].connected, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test("parses and finds Syncthing conflict copies while skipping quarantine", () => {
  const info = parseConflictName("Renal Lecture.sync-conflict-20261221-143012-ABCDEFG.md");
  assert(info);
  assertEq(info.originalName, "Renal Lecture.md");
  assertEq(info.deviceHint, "ABCDEFG");
  assertEq(info.timestamp, "2026-12-21 14:30:12");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-conf-"));
  try {
    fs.mkdirSync(path.join(dir, "Notes"), { recursive: true });
    fs.mkdirSync(path.join(dir, "_Quarantine", "Conflicts"), { recursive: true });
    fs.writeFileSync(path.join(dir, "Notes", "a.md"), "mine");
    fs.writeFileSync(path.join(dir, "Notes", "a.sync-conflict-20261221-143012-ABCDEFG.md"), "other");
    fs.writeFileSync(path.join(dir, "_Quarantine", "Conflicts", "old.sync-conflict-20261201-010101-ZZZ.md"), "ignored");
    const found = findConflicts(dir);
    assertEq(found.length, 1);
    assertEq(found[0].originalRel, "Notes/a.md");
    assertEq(found[0].conflictRel, "Notes/a.sync-conflict-20261221-143012-ABCDEFG.md");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

finish();
