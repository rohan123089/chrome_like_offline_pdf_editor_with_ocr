/** Nook connect feedback outcome logic. Run: node tests/nook-connect-notice-tests.mjs */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const req = createRequire(import.meta.url);
const { describeSync, createConnectMonitor } = req("../electron/nookConnectNotice.cjs");
const nb = req("../electron/nookBundle.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("nook-connect-notice");

test("nothing to do", () => {
  const d = describeSync({ newItems: [], updatedItems: [], errors: [] });
  assertEq(d.kind, "nothing");
  assert(/nothing to do/i.test(d.text));
});
test("new documents are named", () => {
  const d = describeSync({ newItems: ["Renal"] });
  assertEq(d.kind, "sent");
  assert(d.text.includes("Renal"));
  assert(/new document/.test(d.text));
});
test("many names are truncated", () => {
  const d = describeSync({ newItems: ["a", "b", "c", "d", "e"] });
  assert(d.text.includes("5 new documents") && d.text.includes("+2 more"));
});
test("updates counted", () => {
  const d = describeSync({ updatedItems: ["J1", "J2"] });
  assertEq(d.kind, "updated");
  assert(d.text.includes("updated 2 existing items"));
});
test("error has plain reason", () => {
  const d = describeSync({ errors: [{ title: "Renal", message: "the Nook drive isn’t writable" }] });
  assertEq(d.kind, "error");
  assert(d.text.includes("Renal") && d.text.includes("writable"));
});
test("mixed combines into one line", () => {
  const d = describeSync({ newItems: ["A"], updatedItems: ["B"], errors: [{ title: "C", message: "x" }] });
  assertEq(d.kind, "mixed");
  assertEq(d.text.split("\n").length, 1);
});
test("monitor: connect notice once, first result always, no repeats", () => {
  const m = createConnectMonitor({ now: () => 1 });
  const idle = { newItems: [], updatedItems: [], errors: [] };
  assertEq(m.step({ root: "" , sync: null }).length, 0);
  const first = m.step({ root: "E:\\My Files\\Kula", sync: idle });
  assertEq(first.map((e) => e.type).join(), "connected,result");
  for (let i = 0; i < 5; i++) assertEq(m.step({ root: "E:\\My Files\\Kula", sync: idle }).length, 0);
});
test("monitor: later new doc notifies once; repeat same error is quiet; replug re-announces", () => {
  const m = createConnectMonitor();
  const root = "E:\\K";
  m.step({ root, sync: { newItems: [], updatedItems: [], errors: [] } });
  const sent = m.step({ root, sync: { newItems: ["X"], updatedItems: [], errors: [] } });
  assertEq(sent.length, 1);
  assertEq(m.step({ root, sync: { newItems: [], updatedItems: [], errors: [] } }).length, 0);
  const err = { newItems: [], updatedItems: [], errors: [{ title: "Y", message: "boom" }] };
  assertEq(m.step({ root, sync: err }).length, 1);
  assertEq(m.step({ root, sync: err }).length, 0);
  m.step({ root: "", sync: null });
  assertEq(m.step({ root, sync: { newItems: [], updatedItems: [], errors: [] } }).length, 2);
});
test("syncMirrorToUsb reports new vs updated", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nook-conn-"));
  const ud = path.join(tmp, "ud");
  const usb = path.join(tmp, "usb");
  fs.mkdirSync(usb, { recursive: true });
  const mirror = nb.localLibraryRoot(ud);
  fs.mkdirSync(path.join(mirror, "n1"), { recursive: true });
  fs.writeFileSync(path.join(mirror, "n1", "meta.json"), JSON.stringify({ hash: "h1" }));
  fs.writeFileSync(path.join(mirror, "index.json"), JSON.stringify({ version: 1, items: [{ id: "n1", folder: "n1", title: "Note One", hash: "h1" }] }));
  const r1 = nb.syncMirrorToUsb(usb, ud);
  assertEq(r1.newItems.join(), "Note One");
  assertEq(r1.errors.length, 0);
  const r2 = nb.syncMirrorToUsb(usb, ud);
  assertEq(r2.copied, 0);
  fs.writeFileSync(path.join(mirror, "index.json"), JSON.stringify({ version: 1, items: [{ id: "n1", folder: "n1", title: "Note One", hash: "h2" }] }));
  const r3 = nb.syncMirrorToUsb(usb, ud);
  assertEq(r3.updatedItems.join(), "Note One");
});
finish();
