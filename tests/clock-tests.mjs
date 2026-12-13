/** Date and time given to AI agents (electron/clock.cjs). Run: node tests/clock-tests.mjs */
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
const require = createRequire(import.meta.url);
const { agoText, nowInfo, clockLine } = require("../electron/clock.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("clock");
const NOW = Date.UTC(2026, 11, 13, 22, 54);

await test("agoText: plain relative ages", () => {
  assertEq(agoText(NOW - 20000, NOW), "just now");
  assertEq(agoText(NOW - 5 * 60000, NOW), "5 minutes ago");
  assertEq(agoText(NOW - 3600000, NOW), "1 hour ago");
  assertEq(agoText(NOW - 3 * 86400000, NOW), "3 days ago");
  assertEq(agoText(NOW - 90 * 86400000, NOW), "3 months ago");
  assertEq(agoText(NOW + 2 * 3600000, NOW), "in 2 hours");
});

await test("nowInfo and clockLine name the day, time zone and offset", () => {
  const n = nowInfo(new Date(NOW), "America/Chicago");
  assertEq(n.weekday, "Sunday");
  assertEq(n.timezone, "America/Chicago");
  assert(/UTC-06:00/.test(n.utcOffset), n.utcOffset);
  assert(/December 13, 2026/.test(n.local) && /4:54/.test(n.local), n.local);
  assert(clockLine(new Date(NOW), "America/Chicago").startsWith("Right now it is Sunday, December 13, 2026"));
});

await test("every engine's system note starts with the clock", () => {
  const { createAgentHost } = require("../electron/agentHost.cjs");
  assert(typeof createAgentHost === "function");
  const src = require("node:fs").readFileSync(new URL("../electron/agentHost.cjs", import.meta.url), "utf8");
  assert(/clockLine\(\)\}\\n\\n\$\{VAULT_NOTE\}/.test(src), "modeNote leads with clockLine");
});

finish();
