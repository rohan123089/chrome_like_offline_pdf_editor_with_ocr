/**
 * Clipboard channel: two devices over a real local relay (no vault, no Yjs).
 * Run: node tests/clip-channel-tests.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const req = createRequire(import.meta.url);
const { createLocalRelay } = req("../electron/syncKit/localRelay.cjs");
const { createClipChannel, createRing } = req("../electron/clipChannel.cjs");
const cryptoKit = req("../electron/syncKit/crypto.cjs");

const { test, finish, assert, assertEq } = createNodeHarness("clip-channel");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-clip-"));
const relay = createLocalRelay({ rootDir: path.join(tmp, "relay"), host: "127.0.0.1", token: "tok" });
const info = await relay.start();
const key = cryptoKit.randomKey();
const creds = (k = key) => async () => ({
  workspaceId: "ws-personal",
  keyB64: cryptoKit.keyToB64url(k),
  relayUrl: info.urls[0],
  relayToken: "tok",
});
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
};

function device(name, k) {
  const ring = createRing(path.join(tmp, name));
  const remote = [];
  const ch = createClipChannel({ ring, getCreds: creds(k), device: name, onRemote: (it, bytes) => remote.push({ it, bytes }), pingMs: 500 });
  return { ring, ch, remote };
}

const a = device("laptop");
const b = device("phone");
a.ch.start();
b.ch.start();
await until(() => a.ch.status() === "live" && b.ch.status() === "live");

await test("both devices connect", () => assertEq(a.ch.status() + b.ch.status(), "livelive"));

await test("text copy on A reaches B live and is announced", async () => {
  await a.ch.publish({ kind: "text", text: "hello from laptop" });
  assert(await until(() => b.remote.length === 1), "B received");
  assertEq(b.remote[0].it.text, "hello from laptop");
  assertEq(b.remote[0].it.device, "laptop");
  assertEq(b.ring.list()[0].text, "hello from laptop");
});

await test("no echo back to sender", async () => {
  await new Promise((r) => setTimeout(r, 200));
  assertEq(a.remote.length, 0);
});

await test("photo goes encrypted through blobs and arrives intact", async () => {
  const bytes = Buffer.from("fake-jpeg-bytes-" + "x".repeat(5000));
  await b.ch.publish({ kind: "image", bytes, hash: "abc123abc123", mime: "image/jpeg", w: 10, h: 20 });
  assert(await until(() => a.remote.length === 1), "A received photo");
  assertEq(a.remote[0].bytes.toString(), bytes.toString());
  const stored = fs.readFileSync(path.join(info ? tmp : tmp, "relay", "ws-personal", "blobs", "clip-abc123abc123.json"), "utf8");
  assert(!stored.includes("fake-jpeg"), "relay stores ciphertext only");
});

await test("duplicate text within 5s is not re-sent", async () => {
  const n = b.remote.length;
  await a.ch.publish({ kind: "text", text: "dup" });
  await a.ch.publish({ kind: "text", text: "dup" });
  await until(() => b.remote.length === n + 1);
  await new Promise((r) => setTimeout(r, 200));
  assertEq(b.remote.length, n + 1);
});

await test("late device catches up from snapshot without auto-applying", async () => {
  await new Promise((r) => setTimeout(r, 400)); // snapshot debounce
  const c = device("mac");
  c.ch.start();
  assert(await until(() => c.ring.list().length >= 3), "caught up");
  assertEq(c.remote.length, 0, "catch-up must not overwrite the live clipboard");
  assert(c.ring.list().some((x) => x.text === "hello from laptop"));
  c.ch.stop();
});

await test("offline publish queues and delivers after reconnect", async () => {
  b.ch.stop();
  await a.ch.publish({ kind: "text", text: "while phone offline" });
  b.ch.start();
  assert(await until(() => b.ring.list().some((x) => x.text === "while phone offline")), "synced after reconnect");
});

await test("wrong key cannot read or inject", async () => {
  const evil = device("evil", cryptoKit.randomKey());
  evil.ch.start();
  await until(() => evil.ch.status() === "live");
  const n = a.ring.list().length;
  await evil.ch.publish({ kind: "text", text: "injected" });
  await new Promise((r) => setTimeout(r, 300));
  assertEq(a.ring.list().length, n);
  assertEq(evil.ring.list().filter((x) => x.device !== "evil").length, 0);
  evil.ch.stop();
});

await test("a deleted clip goes everywhere and stays deleted after reconnecting", async () => {
  const it = await a.ch.publish({ kind: "text", text: "delete me" });
  assert(await until(() => b.ring.has(it.id)), "B has it");
  await new Promise((r) => setTimeout(r, 300));
  b.ch.remove(it.id);
  assert(await until(() => !a.ring.has(it.id)), "gone on A too");
  await new Promise((r) => setTimeout(r, 400));
  a.ch.reconnect();
  b.ch.reconnect();
  await until(() => a.ch.status() === "live" && b.ch.status() === "live");
  await new Promise((r) => setTimeout(r, 500));
  assertEq(a.ring.has(it.id) || b.ring.has(it.id), false);
  const late = device("late");
  late.ch.start();
  assert(await until(() => late.ring.list().length > 0), "caught up");
  assertEq(late.ring.has(it.id), false, "not in the shared history");
  late.ch.stop();
});

await test("the cards signal reaches the other device, not the sender, and needs the key", async () => {
  const got = { a: 0, x: 0 };
  const mk = (name, k) => createClipChannel({ ring: createRing(path.join(tmp, name)), getCreds: creds(k), device: name, onCards: () => got[name]++, pingMs: 500 });
  const evil = createClipChannel({ ring: createRing(path.join(tmp, "evil2")), getCreds: creds(cryptoKit.randomKey()), device: "evil2", pingMs: 500 });
  const l = mk("a"), p = mk("x");
  l.start(); p.start(); evil.start();
  await until(() => [l, p, evil].every((c) => c.status() === "live"));
  evil.nudgeCards();
  assert(l.nudgeCards(), "sent");
  assert(await until(() => got.x === 1), "received");
  await new Promise((r) => setTimeout(r, 200));
  assertEq(got.a, 0);
  assertEq(got.x, 1);
  l.stop(); p.stop(); evil.stop();
});

a.ch.stop();
b.ch.stop();
await relay.stop();
fs.rmSync(tmp, { recursive: true, force: true });
finish();
