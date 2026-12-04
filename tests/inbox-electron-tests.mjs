/**
 * Inbox main-process pieces: link fetch safety, 30-day quarantine purge, preview picture save.
 * Run: node tests/inbox-electron-tests.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { linkFetch, isPublicAddress } = require("../electron/linkFetch.cjs");
const { purgeQuarantine, purgeVault } = require("../electron/quarantinePurge.cjs");
const home = require("../electron/homeFileOps.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("inbox-electron");

const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const resp = (status, headers, body = "") => ({ ok: status >= 200 && status < 300, status, headers: new Map(Object.entries(headers)), arrayBuffer: async () => new TextEncoder().encode(body).buffer });
// Map.get is case sensitive; the code asks for lower-case names.

await test("isPublicAddress refuses loopback, private, link-local and metadata addresses", () => {
  for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.9", "172.20.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) assert(!isPublicAddress(ip), ip);
  for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) assert(isPublicAddress(ip), ip);
});

await test("linkFetch: returns the page; refuses non-web, private hosts and a redirect into the home network", async () => {
  const ok = await linkFetch({ url: "https://example.org/a" }, { lookup: pub, fetchImpl: async () => resp(200, { "content-type": "text/html" }, "<title>x</title>") });
  assertEq(ok.ok, true);
  assertEq(ok.text, "<title>x</title>");
  assertEq((await linkFetch({ url: "file:///c:/x" }, { lookup: pub })).ok, false);
  assertEq((await linkFetch({ url: "http://192.168.0.1/router" }, { lookup: pub, fetchImpl: async () => { throw new Error("must not fetch"); } })).error, "That address isn't on the public internet.");
  const dnsPrivate = await linkFetch({ url: "https://evil.example/" }, { lookup: async () => [{ address: "127.0.0.1" }], fetchImpl: async () => { throw new Error("must not fetch"); } });
  assertEq(dnsPrivate.ok, false);
  let calls = 0;
  const redirected = await linkFetch({ url: "https://example.org/r" }, { lookup: async (h) => [{ address: h === "internal.example" ? "10.1.1.1" : "93.184.216.34" }], fetchImpl: async () => { calls += 1; return resp(302, { location: "https://internal.example/secret" }); } });
  assertEq(redirected.ok, false);
  assertEq(calls, 1);
});

await test("linkFetch: follows a normal redirect, caps the body, reports a bad status and a timeout", async () => {
  let n = 0;
  const r = await linkFetch({ url: "https://example.org/a" }, { lookup: pub, fetchImpl: async () => (n++ === 0 ? resp(301, { location: "/b" }) : resp(200, { "content-type": "text/html" }, "z".repeat(5000))) });
  assertEq(r.finalUrl, "https://example.org/b");
  const capped = await linkFetch({ url: "https://example.org/", maxBytes: 1024 }, { lookup: pub, fetchImpl: async () => resp(200, {}, "z".repeat(5000)) });
  assertEq(capped.text.length, 1024);
  assertEq((await linkFetch({ url: "https://example.org/" }, { lookup: pub, fetchImpl: async () => resp(404, {}) })).error, "The site answered 404.");
  const slow = await linkFetch({ url: "https://example.org/", timeoutMs: 500 }, { lookup: pub, fetchImpl: (u, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("a"), { name: "AbortError" })))) });
  assertEq(slow.error, "The site took too long.");
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-q-"));
const DAY = 86400000;

await test("purgeQuarantine: files older than 30 days go, newer stay, nothing outside _Quarantine is touched", async () => {
  const vault = path.join(tmp, "v1");
  fs.mkdirSync(path.join(vault, "_Quarantine", "Inbox"), { recursive: true });
  fs.mkdirSync(path.join(vault, "Inbox"), { recursive: true });
  const old = path.join(vault, "_Quarantine", "Inbox", "old.md");
  const fresh = path.join(vault, "_Quarantine", "Inbox", "fresh.md");
  fs.writeFileSync(old, "o");
  fs.writeFileSync(fresh, "f");
  fs.writeFileSync(path.join(vault, "Inbox", "keep.md"), "k");
  const t = new Date(Date.now() - 40 * DAY);
  fs.utimesSync(old, t, t);
  const res = await purgeQuarantine(vault);
  assertEq(JSON.stringify(res.removed), '["_Quarantine/Inbox/old.md"]');
  assert(!fs.existsSync(old) && fs.existsSync(fresh) && fs.existsSync(path.join(vault, "Inbox", "keep.md")), "state");
});

await test("purge age comes from the journal's quarantine time, not the file's old modified time", async () => {
  const vault = path.join(tmp, "v2");
  fs.mkdirSync(path.join(vault, "_Quarantine", "Inbox"), { recursive: true });
  const f = path.join(vault, "_Quarantine", "Inbox", "recent-throw.md");
  fs.writeFileSync(f, "x");
  const longAgo = new Date(Date.now() - 200 * DAY);
  fs.utimesSync(f, longAgo, longAgo); // an old note, thrown away yesterday
  const readMerged = async () => ({ entries: [{ op: "quarantine", moved_to: "_Quarantine/Inbox/recent-throw.md", ts: new Date(Date.now() - DAY).toISOString() }] });
  const res = await purgeVault(vault, { readMerged });
  assertEq(res.removed.length, 0);
  assert(fs.existsSync(f), "kept");
  const later = await purgeVault(vault, { readMerged, now: Date.now() + 31 * DAY });
  assertEq(later.removed.length, 1);
  assert(!fs.existsSync(path.join(vault, "_Quarantine", "Inbox")), "empty folder cleaned");
});

await test("saveInboxAttachment: a real picture under Inbox/_attachments only; never overwrites", async () => {
  const vault = path.join(tmp, "v3");
  fs.mkdirSync(vault, { recursive: true });
  home.registerHomeRoot(vault);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const r = await home.saveInboxAttachment({ rootPath: vault, rel: "Inbox/_attachments/cap1/preview.png", bytes: png });
  assertEq(r.saved, true);
  assert(fs.existsSync(path.join(vault, "Inbox", "_attachments", "cap1", "preview.png")), "written");
  assertEq((await home.saveInboxAttachment({ rootPath: vault, rel: "Inbox/_attachments/cap1/preview.png", bytes: png })).exists, true);
  for (const [rel, bytes] of [["Keep/x.png", png], ["Inbox/_attachments/c/../../x.png", png], ["Inbox/_attachments/c/a.png", new Uint8Array([1, 2, 3])], ["Inbox/_attachments/c/a.exe", png]]) {
    let threw = false;
    try {
      await home.saveInboxAttachment({ rootPath: vault, rel, bytes });
    } catch {
      threw = true;
    }
    assert(threw, `refused ${rel}`);
  }
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
