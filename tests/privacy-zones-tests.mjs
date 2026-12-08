/**
 * P2 privacy zones: path deny helpers for MCP / Door C.
 * Run: node tests/privacy-zones-tests.mjs
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const { test, finish, assert, assertEq } = createNodeHarness("privacy-zones");
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pz = require("../electron/privacyZones.cjs");
const pzJs = await import(pathToFileURL(path.join(root, "js", "privacyZones.js")).href);

await test("defaults cover Personal Documents, Records, Photos, Receipts", () => {
  assertEq(pz.DEFAULT_ZONES.length, 4);
  assert(pz.DEFAULT_ZONES.some((z) => z.name === "Personal Documents" && z.level === "ai-ok-local"));
  assert(pz.DEFAULT_ZONES.some((z) => z.name === "Photos" && z.level === "local-only"));
});

await test("zoneForPath matches nested vault paths", () => {
  const z = pz.zoneForPath("C:/Users/x/Organized/Personal Documents/tax/w2.pdf");
  assertEq(z?.name, "Personal Documents");
  assert(pz.blocksOnlineAi(z));
  assertEq(pz.privacyTagForPath("Vault/Records/lab.md"), "ai-ok-local");
  assertEq(pz.privacyTagForPath("Vault/Photos/img.png"), "local-only");
  assertEq(pz.privacyTagForPath("Medical School/note.md"), "open");
});

await test("blocksAiFacingIndex only for local-only", () => {
  assert(!pz.blocksAiFacingIndex(pz.zoneForPath("x/Personal Documents/a")));
  assert(pz.blocksAiFacingIndex(pz.zoneForPath("x/Photos/a")));
});

await test("normalizeZones accepts string list", () => {
  const z = pz.normalizeZones(["Secrets"]);
  assertEq(z[0].name, "Secrets");
  assertEq(z[0].level, "local-only");
});

await test("custom Settings zones tag ingest + block Atlas/MCP", () => {
  const zones = pz.normalizeZones([{ name: "Secrets", level: "local-only" }, { name: "Photos", level: "open" }]);
  assertEq(pz.privacyTagForPath("Vault/Secrets/tax.md", zones), "local-only");
  assertEq(pz.privacyTagForPath("Vault/Photos/img.png", zones), "open");
  assert(pz.blocksOnlineAi(pz.zoneForPath("Vault/Secrets/a", zones)));
  assert(!pz.blocksOnlineAi(pz.zoneForPath("Vault/Photos/a", zones)));
});

await test("renderer js/privacyZones.js stays in sync with electron", () => {
  assertEq(pzJs.DEFAULT_ZONES.length, pz.DEFAULT_ZONES.length);
  assertEq(pzJs.privacyTagForPath("Vault/Photos/img.png"), pz.privacyTagForPath("Vault/Photos/img.png"));
  assertEq(pzJs.privacyTagForPath("Vault/Records/lab.md"), pz.privacyTagForPath("Vault/Records/lab.md"));
  const custom = [{ name: "Secrets", level: "local-only" }];
  assertEq(pzJs.privacyTagForPath("a/Secrets/b", pzJs.normalizeZones(custom)), "local-only");
  assert(pzJs.blocksOnlineAi(pzJs.zoneForPath("a/Secrets/b", pzJs.normalizeZones(custom))));
});

finish();
