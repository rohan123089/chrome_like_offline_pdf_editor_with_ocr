/**
 * ASR engine router: resolve, stub engines, segment shape.
 * Run: node tests/asr-engine-tests.mjs
 */
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const {
  ASR_ENGINES,
  DEFAULT_ENGINE,
  resolveEngineId,
  notInstalled,
  normalizeSegment,
  listEngines,
  transcribeChunk,
  pass2Allowed,
} = requireCjs("../electron/asrEngine.cjs");

const { test, finish } = createNodeHarness("asr-engine");

await test("resolveEngineId defaults and accepts known ids", ({ assertEq }) => {
  assertEq(resolveEngineId(undefined), "whisper");
  assertEq(resolveEngineId(""), "whisper");
  assertEq(resolveEngineId("  WHISPER "), "whisper");
  assertEq(resolveEngineId("parakeet"), "parakeet");
  assertEq(resolveEngineId("deepgram"), "deepgram");
  assertEq(resolveEngineId("assemblyai"), "assemblyai");
});

await test("unknown engine id falls back to whisper", ({ assertEq }) => {
  assertEq(resolveEngineId("watson"), DEFAULT_ENGINE);
  assertEq(resolveEngineId(null), DEFAULT_ENGINE);
});

await test("stub engines return a clear not-installed error", ({ assertEq }) => {
  for (const id of ["parakeet", "deepgram", "assemblyai"]) {
    const res = notInstalled(id);
    assertEq(res.ok, false);
    assertEq(res.error.includes("not installed yet"), true, id);
  }
});

await test("transcribeChunk does not fake success for stub engines", async ({ assertEq }) => {
  const parakeet = await transcribeChunk({ engine: "parakeet", pcm: Buffer.alloc(4) });
  assertEq(parakeet.ok, false);
  assertEq(parakeet.error, notInstalled("parakeet").error);
  const cloud = await transcribeChunk({ engine: "deepgram", pcm: Buffer.alloc(4) });
  assertEq(cloud.ok, false);
});

await test("pass2 rejects stub engines before whisper work", async ({ assertEq }) => {
  const res = await pass2Allowed({ engine: "assemblyai", requestId: "x", recId: "y" });
  assertEq(res.ok, false);
  assertEq(res.error, notInstalled("assemblyai").error);
});

await test("normalizeSegment maps whisper verbose_json fields", ({ assertEq }) => {
  assertEq(
    JSON.stringify(normalizeSegment({ start: 1.5, end: 3.25, text: " hi ", no_speech_prob: 0.9 })),
    JSON.stringify({ t0: 1.5, t1: 3.25, text: " hi ", noSpeech: 0.9 }),
  );
});

await test("listEngines marks whisper active and others pending", ({ assert, assertEq }) => {
  assertEq(ASR_ENGINES.length, 4);
  const engines = listEngines();
  assertEq(engines.length, 4);
  const whisper = engines.find((e) => e.id === "whisper");
  assert(whisper.active);
  const parakeet = engines.find((e) => e.id === "parakeet");
  assertEq(parakeet.available, false);
  assertEq(parakeet.error, notInstalled("parakeet").error);
});

finish();