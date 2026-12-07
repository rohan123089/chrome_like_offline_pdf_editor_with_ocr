/**
 * One-QR phone pairing text.
 * Run: node tests/phone-pairing-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import { combinePhonePairing, splitPhonePairing, isPhonePairing, syncPairingText } from "../js/phonePairing.js";

const { test, finish, assert, assertEq, assertThrows } = createNodeHarness("phone-pairing");

const CLOUD = ["kula-cloud-v1", "KULA-AAAA-BBBB", "https://vault.example.workers.dev", "ingest-token"].join("\n");
const LIVE = ["kula-live-v1", "ws-id", "key-b64", "https://relay.example.dev", "relay-token", "Laptop"].join("\n");

await test("combine joins both with the separator under one header", () => {
  const p = combinePhonePairing({ cloud: CLOUD, live: LIVE });
  assertEq(p, `kula-phone-v1\n${CLOUD}\n~~~\n${LIVE}`);
  assert(isPhonePairing(p));
});

await test("split gives back exactly the two single codes", () => {
  const s = splitPhonePairing(combinePhonePairing({ cloud: CLOUD, live: LIVE }));
  assertEq(s.cloud, CLOUD);
  assertEq(s.live, LIVE);
});

await test("either part alone still works", () => {
  const c = splitPhonePairing(combinePhonePairing({ cloud: CLOUD }));
  assertEq(c.cloud, CLOUD);
  assertEq(c.live, null);
  const l = splitPhonePairing(combinePhonePairing({ live: LIVE }));
  assertEq(l.cloud, null);
  assertEq(l.live, LIVE);
});

await test("a single code on its own splits too (what Satchel also accepts)", () => {
  assertEq(splitPhonePairing(CLOUD).cloud, CLOUD);
  assertEq(splitPhonePairing(LIVE).live, LIVE);
  assert(!isPhonePairing(CLOUD));
});

await test("tolerates CRLF and blank lines", () => {
  const messy = `kula-phone-v1\r\n\r\n${CLOUD.replace(/\n/g, "\r\n")}\r\n~~~\r\n${LIVE.replace(/\n/g, "\r\n")}\r\n`;
  const s = splitPhonePairing(messy);
  assertEq(s.cloud, CLOUD);
  assertEq(s.live, LIVE);
});

await test("nothing to pair, or a wrong code, is an error", () => {
  assertThrows(() => combinePhonePairing({}));
  assertThrows(() => combinePhonePairing({ cloud: LIVE }));
  assertThrows(() => combinePhonePairing({ live: CLOUD }));
});

await test("combined text stays small enough for one QR (v40 holds ~2300 bytes)", () => {
  const longCloud = ["kula-cloud-v1", "KULA-" + "ABCD-".repeat(11) + "ABCD", "https://kula-vault.some-account.workers.dev", "x".repeat(43)].join("\n");
  const longLive = ["kula-live-v1", "0".repeat(36), "k".repeat(44), "https://relay.some-account.workers.dev", "t".repeat(64), "Laptop"].join("\n");
  const p = combinePhonePairing({ cloud: longCloud, live: longLive });
  assert(p.length < 600, `payload ${p.length} chars`);
});

const DEV = "MFZWI3D-BONSGYC-YLTMRWG-C43ENR5-QXGZDMM-FZWI3DP-BONSGYY-LTMRWAD";

await test("sync block rides along as v2 and splits back out", () => {
  const sync = syncPairingText({ deviceId: DEV, name: "Rohan PC" });
  assertEq(sync, ["kula-sync-v1", DEV, "organized", "Rohan PC"].join("\n"));
  const p = combinePhonePairing({ cloud: CLOUD, live: LIVE, sync });
  assert(p.startsWith("kula-phone-v2\n"));
  assert(isPhonePairing(p));
  const s = splitPhonePairing(p);
  assertEq(s.cloud, CLOUD);
  assertEq(s.live, LIVE);
  assertEq(s.sync, sync);
  assert(p.length < 650, `payload ${p.length} chars`);
});

await test("sync alone works; a bad device id is an error", () => {
  const sync = syncPairingText({ deviceId: DEV });
  assertEq(splitPhonePairing(combinePhonePairing({ sync })).sync, sync);
  assertThrows(() => syncPairingText({ deviceId: "nope" }));
  assertThrows(() => combinePhonePairing({ sync: CLOUD }));
});

finish();
