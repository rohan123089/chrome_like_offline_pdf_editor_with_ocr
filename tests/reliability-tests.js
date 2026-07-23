import { createHarness } from "./harness.js";
import { validateImportedProject, clampAnnotation } from "../js/validation.js";

const out = document.getElementById("out");
const { test, finish, assert } = createHarness(out);

await test("validateImportedProject accepts annotations array", () => {
  const valid = validateImportedProject({ annotations: [], pdfFingerprint: "abc" });
  assert(Array.isArray(valid.annotations), "annotations should remain an array");
});

await test("validateImportedProject rejects invalid payloads", () => {
  let failed = false;
  try {
    validateImportedProject({ bad: true });
  } catch {
    failed = true;
  }
  assert(failed, "invalid project must throw");
});

await test("clampAnnotation normalizes geometry + Phase 6 types", () => {
  const cleaned = clampAnnotation(
    { id: "1", type: "text", page: 1, x: -10, y: -20, w: -3, h: 0 },
    { width: 500, height: 700 },
  );
  assert(cleaned.x === 0, "x should be clamped to 0");
  assert(cleaned.y === 0, "y should be clamped to 0");
  assert(cleaned.w >= 20, "w should be normalized");
  assert(cleaned.h >= 20, "h should be normalized");
  assert(
    clampAnnotation({ id: "2", type: "formtext", page: 1, x: 0, y: 0, w: 40, h: 20 }),
    "formtext must be allowed",
  );
  assert(
    clampAnnotation({ id: "3", type: "sigfield", page: 1, x: 0, y: 0, w: 40, h: 20 }),
    "sigfield must be allowed",
  );
});

finish("reliability");
