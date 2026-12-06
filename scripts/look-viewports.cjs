/**
 * Look-gate screenshot sizes (Kula-Implementation-Plan look gate).
 * Shared by scripts/look-shots.cjs and tests/look-tests.mjs.
 */
"use strict";

/** @type {ReadonlyArray<{ id: string, width: number, height: number }>} */
const VIEWPORTS = Object.freeze([
  Object.freeze({ id: "desktop", width: 1280, height: 800 }),
  Object.freeze({ id: "phone", width: 390, height: 844 }),
  Object.freeze({ id: "tablet", width: 768, height: 1024 }),
]);

module.exports = { VIEWPORTS };
