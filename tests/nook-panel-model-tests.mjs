/** Nook panel view-model. Run: node tests/nook-panel-model-tests.mjs */
import { createNodeHarness } from "./node-harness.mjs";
import { statusLine, itemStates } from "../js/home/nookPanelModel.js";

const { test, finish, assert, assertEq } = createNodeHarness("nook-panel-model");
const now = Date.now();

test("status line: idle, ok, error, mixed", () => {
  assertEq(statusLine([], false).tone, "idle");
  const ok = statusLine([{ at: now, kind: "updated", text: "Nook: Updated 2 existing items (“A”, “B”)." }], false);
  assertEq(ok.tone, "ok");
  assert(ok.text.startsWith("Last plug-in") && ok.text.includes("Updated 2"));
  assertEq(statusLine([{ at: now, kind: "error", text: "Nook: Error: x." }], true).tone, "error");
  assert(statusLine([{ at: now, kind: "mixed", text: "Nook: Sent a; error" }], true).text.startsWith("Nook connected."));
  assertEq(statusLine([{ at: now, kind: "mixed", text: "x" }]).tone, "warn");
});

test("item states: one state each, wifi never a failure", () => {
  const items = [
    { title: "A", onUsb: true },
    { title: "B", onUsb: true },
    { title: "C", onUsb: true },
    { title: "D", onUsb: false },
  ];
  const log = [{ at: now - 1000, kind: "mixed", detail: { newItems: [], updatedItems: ["B"], errors: [{ title: "C", message: "disk full" }] } }];
  const s = Object.fromEntries(itemStates({ items, log, usbConnected: true, now }).map((x) => [x.title, x]));
  assertEq(s.A.label, "Up to date");
  assertEq(s.B.label, "Updated just now");
  assertEq(s.C.label, "Failed");
  assert(s.C.reason.includes("disk full"));
  assertEq(s.D.label, "Waiting to send");
});

test("old results are not 'just now'; queued items appear", () => {
  const log = [{ at: now - 3600_000, kind: "updated", detail: { newItems: [], updatedItems: ["A"], errors: [] } }];
  const out = itemStates({ items: [{ title: "A", onUsb: null }], queue: [{ title: "Q", id: "1" }], log, now });
  assertEq(out[0].label, "Up to date");
  assertEq(out[1].label, "Waiting to send");
});
finish();
