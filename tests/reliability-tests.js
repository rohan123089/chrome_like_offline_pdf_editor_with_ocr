import { createHarness } from "./harness.js";
import { validateImportedProject, cleanAnnotation } from "../js/validation.js";

const out = document.getElementById("out");
const { test, finish, assert } = createHarness(out);

await test("validateImportedProject accepts annotations array", () => {
  const valid = validateImportedProject({ annotations: [], pdfFingerprint: "abc" });
  assert(Array.isArray(valid.annotations), "annotations should remain an array");
  assert(valid.pdfFingerprint === "abc", "fingerprint kept");
  assert(validateImportedProject({ annotations: [], pdfFingerprint: 5 }).pdfFingerprint === "", "non-string fingerprint dropped");
});

await test("validateImportedProject rejects invalid payloads", () => {
  for (const bad of [null, "str", 7, { bad: true }, { annotations: "x" }, { annotations: {} }]) {
    let failed = false;
    try {
      validateImportedProject(bad);
    } catch {
      failed = true;
    }
    assert(failed, `invalid project must throw: ${JSON.stringify(bad)}`);
  }
});

await test("cleanAnnotation normalizes geometry + Phase 6 types", () => {
  const cleaned = cleanAnnotation({ id: "1", type: "text", page: 1, x: -10, y: -20, w: -3, h: 0 });
  assert(cleaned.x === 0, "x should be clamped to 0");
  assert(cleaned.y === 0, "y should be clamped to 0");
  assert(cleaned.w === 2 && cleaned.h === 2, `w/h floor at 2, got ${cleaned.w}x${cleaned.h}`);
  assert(cleaned.text === "", "text coerced to string");
  const nan = cleanAnnotation({ id: "1b", type: "image", page: 1, x: NaN, y: Infinity, w: "40", h: null });
  assert(nan.x === 0 && nan.y === 0 && nan.w === 20 && nan.h === 20, "non-finite geometry → defaults");
  assert(cleanAnnotation({ id: "2", type: "formtext", page: 1, x: 0, y: 0, w: 40, h: 20 }).text === "", "formtext gets empty text");
  assert(cleanAnnotation({ id: "3", type: "sigfield", page: 1, x: 0, y: 0, w: 40, h: 20 }).label === "Sign here", "sigfield label default");
});

await test("cleanAnnotation rejects entries the editor can't show, without throwing", () => {
  for (const bad of [null, undefined, 42, "x", { type: "bogus", id: "a", page: 1 }, { type: "text", page: 1 }, { type: "text", id: "a" }]) {
    assert(cleanAnnotation(bad) === null, `should reject ${JSON.stringify(bad)}`);
  }
});

finish("reliability");
