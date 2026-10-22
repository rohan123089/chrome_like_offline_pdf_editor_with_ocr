/**
 * Unit checks for the AI engine layer (js/core/ai.js, aiPrompts.js, aiText.js, aiEngines/*).
 * No network: Ollama / online engines are faked through runAiAction's `deps`.
 * Run: node tests/ai-engines-tests.mjs
 */

import assert from "node:assert/strict";
import { runAiAction, resolveEngine, preferredEngine, legacyAiMigration } from "../js/core/ai.js";
import {
  chunkPages,
  condensePages,
  inputBudget,
  parseQuestionsReply,
  pickPassages,
  salvageQuestionObjects,
  spreadPick,
  MAX_SUMMARY_PARTS,
} from "../js/core/aiPrompts.js";
import { bm25Rank, estimateTokens, locateQuotePage, normalizePages, quoteAppearsIn, splitSentences } from "../js/core/aiText.js";
import { createRequire } from "node:module";
import { answerQuestionLocal, generateQuestions, rankSentences, textRankScores, typePlan } from "../js/core/aiEngines/basic.js";
import { BUILTIN_MODELS, getBuiltinModel, manifest as builtinManifest } from "../js/core/aiEngines/builtin.js";
import { aiJson, aiStreamLines, nativeHttpFor } from "../js/core/aiEngines/transport.js";
import { pickOllamaModel, isLoopbackUrl, makeOllamaEngine } from "../js/core/aiEngines/ollama.js";
import { browserKeyFor, getOnlineProvider, makeOnlineEngine, testOnlineKey } from "../js/core/aiEngines/online.js";
import { isTabletLike, recommendEngine, recommendOllamaModel } from "../js/core/aiRecommend.js";

const requireCjs = createRequire(import.meta.url);
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${err?.stack || err}`);
  }
}

const SENT = (topic, i) => `The ${topic} section describes process number ${i} in careful and specific detail for students.`;
function makePages(n, sentencesPerPage = 20, topic = "renal") {
  return Array.from({ length: n }, (_, p) => ({
    page: p + 1,
    text: Array.from({ length: sentencesPerPage }, (_, i) => SENT(topic, p * 100 + i)).join(" "),
  }));
}

function fakeEngine({ id = "ollama", model = "llama3.2", contextTokens = 4096, reply = () => "reply", onCall } = {}) {
  const calls = [];
  return {
    calls,
    engine: {
      id,
      label: id === "ollama" ? "Ollama" : "Google Gemini",
      model,
      contextTokens,
      async chat(req) {
        calls.push(req);
        onCall?.(req);
        if (req.signal?.aborted) {
          const e = new Error("Stopped.");
          e.name = "AbortError";
          throw e;
        }
        const text = typeof reply === "function" ? reply(req, calls.length) : reply;
        if (req.onToken) {
          let full = "";
          for (const part of text.match(/.{1,5}/gs) || []) {
            full += part;
            req.onToken(part, full);
          }
        }
        return text;
      },
    },
  };
}

function deps({ reachable = true, models = [{ name: "llama3.2:latest" }], engine, ensure, online, builtin } = {}) {
  return {
    detectOllama: async () => ({ reachable, models: reachable ? models : [] }),
    ensureOllamaRunning: ensure || (async () => ({ running: false, installed: false })),
    makeOllamaEngine: ({ model, contextTokens }) => ({ ...engine, model, contextTokens }),
    checkOllamaOffload: async () => null,
    makeOnlineEngine: () => online,
    hasOnlineKey: async () => true,
    isOnline: () => true,
    builtin: builtin || null,
  };
}

console.log("ai-engines-tests");

await test("text: BM25 ranks the matching passage first", () => {
  const docs = ["The kidney filters blood.", "Cardiac output rises with exercise.", "Nephrons in the kidney regulate sodium."];
  const ranked = bm25Rank("kidney sodium", docs);
  assert.equal(ranked[0].index, 2);
  assert.ok(ranked.every((r) => r.index !== 1));
});

await test("text: quote matching ignores punctuation and case", () => {
  assert.ok(quoteAppearsIn("Nephrons  regulate SODIUM", "Most nephrons regulate sodium, water, and potassium."));
  const pages = [{ page: 1, text: "Alpha text here." }, { page: 2, text: "Nephrons regulate sodium balance." }];
  assert.equal(locateQuotePage("nephrons regulate sodium", pages, 1), 2);
  assert.equal(locateQuotePage("completely made up sentence", pages, 1), null);
});

await test("prompts: chunks stay within budget and keep page numbers", () => {
  const pages = makePages(12);
  const budget = 600;
  const chunks = chunkPages(pages, budget);
  assert.ok(chunks.length > 1);
  for (const c of chunks) {
    assert.ok(estimateTokens(c.text) <= budget + 40, `chunk too big: ${estimateTokens(c.text)}`);
    assert.ok(/\[Page \d+\]/.test(c.text));
    assert.ok(c.pageStart <= c.pageEnd);
  }
  assert.equal(chunks[0].pageStart, 1);
  assert.equal(chunks.at(-1).pageEnd, 12);
});

await test("prompts: condense shrinks a long document toward the target", () => {
  const pages = makePages(40);
  const total = pages.reduce((n, p) => n + estimateTokens(p.text), 0);
  const condensed = condensePages(pages, Math.floor(total / 5));
  const after = condensed.reduce((n, p) => n + estimateTokens(p.text), 0);
  assert.ok(after < total / 3, `expected big shrink, got ${after} of ${total}`);
  assert.equal(condensed.length, 40);
});

await test("prompts: spreadPick covers start and end", () => {
  const picked = spreadPick([...Array(100).keys()], 8);
  assert.equal(picked.length, 8);
  assert.equal(picked[0], 0);
  assert.ok(picked.at(-1) >= 80);
});

await test("prompts: pickPassages returns relevant excerpts in page order", () => {
  const pages = makePages(10, 10, "cardiac");
  pages[6].text += " Aldosterone increases sodium reabsorption in the collecting duct.";
  const res = pickPassages("What does aldosterone do to sodium?", pages, 300);
  assert.ok(res.matched);
  assert.ok(res.text.includes("Aldosterone"));
  assert.ok(res.text.includes("[Page 7]"));
});

await test("prompts: structured questions are parsed and invented quotes dropped", () => {
  const pages = [
    { page: 1, text: "Osmosis moves water across a semipermeable membrane." },
    { page: 2, text: "Active transport uses ATP to move ions against their gradient." },
  ];
  const raw = JSON.stringify({
    questions: [
      { type: "short", prompt: "What is osmosis?", answer: "Water movement", sourcePage: 1, sourceText: "Osmosis moves water across a semipermeable membrane" },
      { type: "mcq", prompt: "What powers active transport?", answer: "ATP", choices: ["ATP", "GTP", "Light", "Heat"], sourcePage: 1, sourceText: "uses ATP to move ions" },
      { type: "truefalse", prompt: "Osmosis needs ATP.", answer: "False", sourcePage: 2, sourceText: "a quote that does not exist anywhere" },
    ],
  });
  const { questions, structured } = parseQuestionsReply(raw, { order: 1, count: 5, pages });
  assert.ok(structured);
  assert.equal(questions.length, 3);
  assert.equal(questions[0].sourcePage, 1);
  assert.equal(questions[1].sourcePage, 2, "wrong page claim corrected to where the quote is");
  assert.deepEqual(questions[1].choices, ["ATP", "GTP", "Light", "Heat"]);
  assert.equal(questions[2].sourcePage, null);
  assert.equal(questions[2].sourceText, "");
});

await test("prompts: numbered-list reply still yields questions", () => {
  const raw = "1. What is osmosis?\nAnswer: Water moving across a membrane.\n2) Define diffusion.\n";
  const { questions, structured } = parseQuestionsReply(raw, { order: 1, count: 5, pages: [] });
  assert.equal(structured, false);
  assert.equal(questions.length, 2);
  assert.equal(questions[0].answer, "Water moving across a membrane.");
});

await test("basic: questions carry structured fields and pages", () => {
  const pages = [
    { page: 1, text: "Photosynthesis converts light energy into chemical energy in chloroplasts." },
    { page: 2, text: "The Calvin cycle fixes carbon dioxide into sugars for the plant." },
  ];
  const res = generateQuestions(pages.map((p) => p.text).join(" "), { order: 1, count: 3, pages });
  assert.ok(res.questions.length >= 1);
  for (const q of res.questions) {
    assert.equal(q.type, "short");
    assert.ok(q.prompt);
    assert.ok("sourcePage" in q && "sourceText" in q && "answer" in q);
  }
  assert.ok(res.questions.some((q) => q.sourcePage === 2));
});

await test("basic: BM25 ask cites pages", () => {
  const pages = [
    { page: 1, text: "Intro text about the course and grading." },
    { page: 3, text: "The payment due date is July 1 for invoice 42." },
  ];
  const res = answerQuestionLocal("When is payment due?", pages.map((p) => p.text).join(" "), { pages });
  assert.ok(/July 1/.test(res.text));
  assert.ok(/page 3/.test(res.text));
});

await test("ollama: model picking prefers saved, then llama3.2", () => {
  const models = [{ name: "gemma3:1b" }, { name: "llama3.2:latest" }];
  assert.equal(pickOllamaModel(models, "gemma3:1b"), "gemma3:1b");
  assert.equal(pickOllamaModel(models, "missing"), "llama3.2:latest");
  assert.equal(pickOllamaModel(models, "llama3.2"), "llama3.2:latest");
  assert.equal(pickOllamaModel([], ""), "");
  assert.ok(isLoopbackUrl("http://127.0.0.1:11434"));
  assert.ok(!isLoopbackUrl("http://192.168.1.20:11434"));
});

await test("engine: default is Basic; legacy cloud maps to Online", () => {
  assert.equal(preferredEngine({}), "basic");
  assert.equal(preferredEngine({ preferCloud: true, config: { aiApiUrl: "https://x" } }), "online");
  assert.equal(preferredEngine({ engine: "auto" }), "auto");
});

await test("engine: Auto uses Ollama when reachable", async () => {
  const { engine } = fakeEngine();
  const r = await resolveEngine("auto", {}, deps({ engine }));
  assert.equal(r.engine.id, "ollama");
  assert.equal(r.engine.model, "llama3.2:latest");
  assert.equal(r.engine.contextTokens, 4096);
});

await test("engine: Auto never picks Online, falls back to Quick silently", async () => {
  const { engine: online } = fakeEngine({ id: "online" });
  const r = await resolveEngine("auto", { aiOnlineAllowed: true }, deps({ reachable: false, online }));
  assert.equal(r.engine, null);
  assert.equal(r.note, "");
});

await test("engine: Ollama choice starts Ollama, explains when not installed", async () => {
  let started = 0;
  const { engine } = fakeEngine();
  const r = await resolveEngine(
    "ollama",
    {},
    deps({ reachable: false, engine, ensure: async () => ((started += 1), { running: false, installed: false }) }),
  );
  assert.equal(started, 1);
  assert.equal(r.engine, null);
  assert.ok(/isn't installed/.test(r.note));
  const noStart = await resolveEngine("ollama", { aiOllamaAutoStart: false }, deps({ reachable: false, engine }));
  assert.equal(started, 1, "auto-start off must not launch Ollama");
  assert.ok(/isn't running/.test(noStart.note));
});

await test("engine: Online requires its switch and a key", async () => {
  const { engine: online } = fakeEngine({ id: "online" });
  const off = await resolveEngine("online", { aiOnlineProvider: "gemini" }, deps({ online }));
  assert.equal(off.engine, null);
  assert.ok(/isn't turned on/.test(off.note));
  const on = await resolveEngine("online", { aiOnlineProvider: "gemini", aiOnlineAllowed: true }, deps({ online }));
  assert.equal(on.engine.id, "online");
  const noKey = await resolveEngine(
    "online",
    { aiOnlineProvider: "gemini", aiOnlineAllowed: true },
    { ...deps({ online }), hasOnlineKey: async () => false },
  );
  assert.ok(/No Google Gemini key/.test(noKey.note));
});

await test("run: short summarize streams one call with page markers", async () => {
  const fake = fakeEngine({ reply: "- Point one\n- Point two" });
  const tokens = [];
  const progress = [];
  const res = await runAiAction({
    action: "summarize",
    engine: "auto",
    pages: makePages(2, 5),
    deps: deps({ engine: fake.engine }),
    onToken: (_d, full) => tokens.push(full),
    onProgress: (p) => progress.push(p.message),
  });
  assert.equal(fake.calls.length, 1);
  assert.ok(fake.calls[0].user.includes("[Page 1]"));
  assert.equal(res.engine, "ollama");
  assert.equal(res.text, "- Point one\n- Point two");
  assert.equal(tokens.at(-1), "- Point one\n- Point two");
  assert.ok(progress.some((m) => /Loading/.test(m)));
});

await test("run: long summarize uses at most 8 parts plus one combine", async () => {
  const fake = fakeEngine({ reply: (req, n) => `- note ${n}` });
  const progress = [];
  const res = await runAiAction({
    action: "summarize",
    engine: "ollama",
    pages: makePages(120),
    deps: deps({ engine: fake.engine }),
    onProgress: (p) => progress.push(p.message),
  });
  assert.ok(fake.calls.length >= 3 && fake.calls.length <= MAX_SUMMARY_PARTS + 1, `calls=${fake.calls.length}`);
  const budget = inputBudget(4096, 800);
  for (const c of fake.calls) assert.ok(estimateTokens(c.user) <= budget + 60, `prompt too big: ${estimateTokens(c.user)}`);
  assert.ok(progress.some((m) => /part 1 of/.test(m)));
  assert.ok(progress.some((m) => /Combining/.test(m)));
  assert.ok(fake.calls.slice(0, -1).every((c) => !c.onToken), "only the final combine streams");
  assert.equal(typeof fake.calls.at(-1).onToken, "function", "the final combine streams");
  assert.ok(/part|Long document/i.test(res.note));
});

await test("run: ask sends only relevant passages", async () => {
  const pages = makePages(30, 10, "cardiac");
  pages[20].text += " Aldosterone increases sodium reabsorption in the collecting duct.";
  const fake = fakeEngine({ reply: "It increases sodium reabsorption (p. 21)." });
  await runAiAction({ action: "ask", engine: "auto", pages, question: "What does aldosterone do?", deps: deps({ engine: fake.engine }) });
  assert.equal(fake.calls.length, 1);
  assert.ok(fake.calls[0].user.includes("Aldosterone"));
  assert.ok(estimateTokens(fake.calls[0].user) < inputBudget(4096, 700) + 60);
});

await test("run: questions request JSON and return structured questions", async () => {
  const pages = [{ page: 1, text: "Osmosis moves water across a semipermeable membrane. Diffusion moves solutes down a gradient." }];
  const fake = fakeEngine({
    reply: JSON.stringify({
      questions: [{ type: "short", prompt: "What is osmosis?", answer: "Water movement", sourcePage: 1, sourceText: "Osmosis moves water across a semipermeable membrane" }],
    }),
  });
  const res = await runAiAction({ action: "questions", engine: "auto", pages, order: 1, count: 1, deps: deps({ engine: fake.engine }) });
  assert.ok(fake.calls[0].schema, "schema passed for JSON mode");
  assert.equal(fake.calls[0].onToken, undefined, "raw JSON is not streamed");
  assert.equal(res.questions.length, 1);
  assert.equal(res.questions[0].sourcePage, 1);
  assert.ok(/Generated questions/.test(res.text));
});

await test("run: engine error falls back to Quick with a note", async () => {
  const fake = fakeEngine({ reply: () => { throw new Error("boom"); } });
  const res = await runAiAction({ action: "summarize", engine: "auto", pages: makePages(1, 5), deps: deps({ engine: fake.engine }) });
  assert.equal(res.engine, "basic");
  assert.ok(/failed: boom/.test(res.note));
  assert.ok(/Summary/.test(res.text));
});

await test("run: engine error prefers a downloaded built-in model", async () => {
  const fake = fakeEngine({ reply: () => { throw new Error("boom"); } });
  const local = fakeEngine({ id: "builtin", model: "Smart", reply: "- built-in summary" });
  local.engine.label = "Built-in model";
  const builtin = { status: async () => ({ downloaded: true }), makeEngine: async () => local.engine };
  const res = await runAiAction({ action: "summarize", engine: "ollama", pages: makePages(1, 5), deps: deps({ engine: fake.engine, builtin }) });
  assert.equal(res.engine, "builtin");
  assert.equal(res.text, "- built-in summary");
});

await test("run: the student's instructions reach the questions prompt", async () => {
  const pages = [{ page: 1, text: "Osmosis moves water across a semipermeable membrane. Diffusion moves solutes down a gradient." }];
  const reply = JSON.stringify({ questions: [{ type: "short", prompt: "What is osmosis?", answer: "Water movement", choices: [], sourcePage: 1, sourceText: "Osmosis moves water" }] });
  const fake = fakeEngine({ reply });
  await runAiAction({ action: "questions", engine: "auto", pages, count: 1, instructions: "Clinical vignettes, \"Step 1\" style", deps: deps({ engine: fake.engine }) });
  assert.ok(fake.calls[0].system.includes("Clinical vignettes, 'Step 1' style"), fake.calls[0].system);
  const plain = fakeEngine({ reply });
  await runAiAction({ action: "questions", engine: "auto", pages, count: 1, deps: deps({ engine: plain.engine }) });
  assert.ok(!/student's instructions/.test(plain.calls[0].system), "no instructions line when none given");
});

await test("run: Quick says it can't follow written instructions", async () => {
  const res = await runAiAction({ action: "questions", engine: "basic", text: "Mitosis produces two identical daughter cells. Meiosis produces gametes.", count: 2, instructions: "make them hard" });
  assert.ok(/can't follow written instructions/.test(res.note || ""), res.note);
});

await test("run: a questions reply with nothing usable falls back to Quick, not raw text", async () => {
  const fake = fakeEngine({ reply: "<html>oops</html>" });
  const res = await runAiAction({ action: "questions", engine: "auto", pages: makePages(2, 8), order: 1, count: 3, deps: deps({ engine: fake.engine }) });
  assert.equal(res.engine, "basic");
  assert.ok(/no usable questions/.test(res.note), res.note);
  assert.ok(!res.text.includes("<html>"), "raw reply not shown");
  assert.ok(res.questions?.length > 0, "Quick produced questions");
});

/** fetch stand-in: `chunks` are written to the body; `stall` leaves the body open with no data. */
function fakeFetch({ status = 200, chunks = [], stall = false, text } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(enc.encode(c));
        if (!stall) controller.close();
        init.signal?.addEventListener("abort", () => controller.error(Object.assign(new Error("aborted"), { name: "AbortError" })));
      },
    });
    return {
      ok: status >= 200 && status < 300,
      status,
      body,
      text: async () => text ?? chunks.join(""),
    };
  };
  fn.calls = calls;
  return fn;
}

async function usingFetch(fake, run) {
  const prev = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    return await run();
  } finally {
    globalThis.fetch = prev;
  }
}

await test("ollama: chat streams NDJSON, surfaces server errors, rejects empty or non-chat replies", async () => {
  const eng = makeOllamaEngine({ baseUrl: "http://127.0.0.1:11434", model: "qwen3:8b", contextTokens: 8192 });
  const tokens = [];
  const ok = fakeFetch({ chunks: ['{"message":{"content":"Hel"}}\n{"message":{"con', 'tent":"lo"}}\n{"done":true}\n'] });
  const text = await usingFetch(ok, () => eng.chat({ user: "hi", schema: { type: "object" }, onToken: (d) => tokens.push(d) }));
  assert.equal(text, "Hello", "a line split across chunks is reassembled");
  assert.deepEqual(tokens, ["Hel", "lo"]);
  const sent = JSON.parse(ok.calls[0].init.body);
  assert.equal(sent.think, false, "thinking model gets think:false");
  assert.deepEqual(sent.format, { type: "object" });
  assert.equal(sent.options.num_ctx, 8192);
  await assert.rejects(usingFetch(fakeFetch({ chunks: ['{"error":"model requires more memory"}\n'] }), () => eng.chat({ user: "x" })), /Ollama: model requires more memory/);
  await assert.rejects(usingFetch(fakeFetch({ chunks: ["<html><body>proxy login</body></html>"] }), () => eng.chat({ user: "x" })), /wasn't a chat stream/);
  await assert.rejects(usingFetch(fakeFetch({ chunks: ['{"done":true}\n'] }), () => eng.chat({ user: "x" })), /empty reply/);
  await assert.rejects(usingFetch(fakeFetch({ status: 404, text: '{"error":"model \\"x\\" not found"}' }), () => eng.chat({ user: "x" })), /HTTP 404.*not found/);
});

await test("transport: a stream that goes quiet fails as stalled; Stop still reads as an abort", async () => {
  const quiet = fakeFetch({ chunks: ['{"message":{"content":"a"}}\n'], stall: true });
  const lines = [];
  const t0 = Date.now();
  await assert.rejects(
    usingFetch(quiet, () => aiStreamLines({ target: "ollama", url: "http://x/api/chat", body: {}, label: "Ollama failed", idleTimeoutMs: 150 }, (l) => lines.push(l))),
    /Ollama failed: stopped responding/,
  );
  assert.equal(lines.length, 1, "data before the stall was delivered");
  assert.ok(Date.now() - t0 < 3000, "gave up promptly");
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    usingFetch(fakeFetch({ stall: true }), () => aiStreamLines({ url: "http://x", body: {}, signal: controller.signal, idleTimeoutMs: 5000 }, () => {})),
    (err) => err.name === "AbortError",
  );
});

await test("transport: aiJson labels a 200 reply that isn't JSON", async () => {
  await assert.rejects(
    usingFetch(fakeFetch({ text: "<!doctype html><title>Captive portal</title>" }), () => aiJson({ url: "http://x/api/tags", label: "Ollama check" })),
    /Ollama check: the server's reply wasn't JSON \(<!doctype html>/,
  );
  const tags = await usingFetch(fakeFetch({ text: '{"models":[]}' }), () => aiJson({ url: "http://x/api/tags" }));
  assert.deepEqual(tags, { models: [] });
  assert.equal(await usingFetch(fakeFetch({ text: "" }), () => aiJson({ url: "http://x" })), null, "empty body → null");
});

await test("run: Stop aborts instead of falling back", async () => {
  const controller = new AbortController();
  const fake = fakeEngine({ reply: "x", onCall: () => controller.abort() });
  await assert.rejects(
    runAiAction({ action: "summarize", engine: "ollama", pages: makePages(120), deps: deps({ engine: fake.engine }), signal: controller.signal }),
    (err) => err.name === "AbortError",
  );
});

await test("run: Basic engine unchanged for legacy callers", async () => {
  const res = await runAiAction({
    action: "questions",
    text: "Mitosis produces two identical daughter cells. Meiosis produces gametes with half the chromosomes.",
    preferCloud: false,
    order: 1,
    count: 2,
  });
  assert.equal(res.mode, "local-questions");
  assert.ok(res.questions.length >= 1);
});

await test("online: presets have endpoints and key links", () => {
  for (const id of ["gemini", "openai"]) {
    const p = getOnlineProvider(id);
    assert.ok(p.url.startsWith("https://"));
    assert.ok(p.keyUrl.startsWith("https://"));
    assert.ok(p.defaultModel);
  }
  assert.ok(getOnlineProvider("gemini").freeTierWarning);
});

function sseResponse(events, status = 200) {
  const body = events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
  const bytes = new TextEncoder().encode(body);
  return new Response(
    new ReadableStream({
      start(controller) {
        // Split mid-line to exercise buffering across chunks.
        const mid = Math.floor(bytes.length / 2);
        controller.enqueue(bytes.slice(0, mid));
        controller.enqueue(bytes.slice(mid));
        controller.close();
      },
    }),
    { status, headers: { "Content-Type": "text/event-stream" } },
  );
}

async function withFetch(handler, fn) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const req = { url: String(url), headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null };
    requests.push(req);
    return handler(req);
  };
  try {
    await fn(requests);
  } finally {
    globalThis.fetch = original;
  }
}

await test("online: Gemini streams SSE with a bearer key and JSON schema", async () => {
  await withFetch(
    () => sseResponse([{ choices: [{ delta: { content: "Hel" } }] }, { choices: [{ delta: { content: "lo" } }] }, "[DONE]"]),
    async (requests) => {
      const engine = makeOnlineEngine({ providerId: "gemini", config: { aiApiKeys: { gemini: "g-key" } } });
      const seen = [];
      const text = await engine.chat({ system: "s", user: "u", onToken: (_d, full) => seen.push(full), json: true, schema: { type: "object" } });
      assert.equal(text, "Hello");
      assert.deepEqual(seen, ["Hel", "Hello"]);
      assert.equal(requests[0].url, getOnlineProvider("gemini").url);
      assert.equal(requests[0].headers.Authorization, "Bearer g-key");
      assert.equal(requests[0].body.model, getOnlineProvider("gemini").defaultModel);
      assert.equal(requests[0].body.response_format.type, "json_schema");
      assert.equal(requests[0].body.stream, true);
    },
  );
});

await test("online: OpenAI reasoning models get no temperature", async () => {
  await withFetch(
    () => sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]),
    async (requests) => {
      const engine = makeOnlineEngine({ providerId: "openai", config: { aiApiKeys: { openai: "o-key" } } });
      await engine.chat({ user: "u", temperature: 0.2 });
      assert.equal(requests[0].body.temperature, undefined);
      const custom = makeOnlineEngine({ providerId: "custom", model: "llama-3-70b", config: { aiApiUrl: "https://llm.example/v1/chat/completions" } });
      await custom.chat({ user: "u", temperature: 0.2 });
      assert.equal(requests[1].url, "https://llm.example/v1/chat/completions");
      assert.equal(requests[1].body.temperature, 0.2);
    },
  );
});

await test("online: Anthropic uses the Messages format and x-api-key", async () => {
  await withFetch(
    () =>
      sseResponse([
        { type: "message_start" },
        { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } },
        { type: "content_block_delta", delta: { type: "text_delta", text: " there" } },
        { type: "message_stop" },
      ]),
    async (requests) => {
      const engine = makeOnlineEngine({ providerId: "anthropic", config: { aiApiKeys: { anthropic: "a-key" } } });
      const text = await engine.chat({ system: "sys", user: "u" });
      assert.equal(text, "Hi there");
      assert.equal(requests[0].headers["x-api-key"], "a-key");
      assert.equal(requests[0].headers["anthropic-version"], "2023-06-01");
      assert.equal(requests[0].body.system, "sys");
      assert.ok(requests[0].body.max_tokens > 0);
      assert.equal(requests[0].headers.Authorization, undefined);
    },
  );
});

await test("online: HTTP errors carry the provider message", async () => {
  await withFetch(
    () => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 }),
    async () => {
      const engine = makeOnlineEngine({ providerId: "gemini", config: { aiApiKeys: { gemini: "bad" } } });
      await assert.rejects(engine.chat({ user: "u" }), /HTTP 400.*API key not valid/);
      const test = await testOnlineKey({ providerId: "gemini", config: { aiApiKeys: { gemini: "bad" } } });
      assert.equal(test.ok, false);
      assert.ok(/API key not valid/.test(test.message));
    },
  );
});

await test("online: Test key succeeds on a short reply", async () => {
  await withFetch(
    () => new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200 }),
    async (requests) => {
      const r = await testOnlineKey({ providerId: "gemini", config: { aiApiKeys: { gemini: "g" } } });
      assert.equal(r.ok, true);
      assert.equal(requests[0].body.stream, false);
    },
  );
});

await test("online: keys are separate from the sign-in token", () => {
  assert.equal(browserKeyFor("gemini", { authToken: "signin", aiApiKeys: {} }), "");
  assert.equal(browserKeyFor("custom", { authToken: "legacy" }), "legacy");
  assert.equal(browserKeyFor("custom", { authToken: "legacy", aiApiKeys: { custom: "new" } }), "new");
});

await test("migration: Prefer cloud + aiApiUrl becomes Online (Custom)", () => {
  assert.deepEqual(legacyAiMigration({ aiApiUrl: "https://x/v1", enableOnlineModules: true }), {
    aiEngine: "online",
    aiOnlineProvider: "custom",
    aiOnlineAllowed: true,
    aiSetupDone: true,
  });
  assert.equal(legacyAiMigration({ aiApiUrl: "https://x/v1" }).aiOnlineAllowed, false);
  assert.equal(legacyAiMigration({ aiApiUrl: "https://x", aiEngine: "basic" }), null);
  assert.equal(legacyAiMigration({}), null);
});

await test("online: legacy custom endpoint still runs under the global online switch", async () => {
  const { engine: online } = fakeEngine({ id: "online" });
  const r = await resolveEngine("online", { aiOnlineProvider: "custom", aiApiUrl: "https://x", enableOnlineModules: true }, deps({ online }));
  assert.equal(r.engine.id, "online");
  const gem = await resolveEngine("online", { aiOnlineProvider: "gemini", enableOnlineModules: true }, deps({ online }));
  assert.equal(gem.engine, null, "Gemini needs the AI-only switch, not the global one");
});

await test("recommend: Ollama first, Online never preselected", () => {
  const desktop = { tablet: false, memoryGB: 7.7, hasGpu: true, hasWebGpu: true };
  assert.equal(recommendEngine({ ollamaAvailable: true, builtinAvailable: true, profile: desktop }).preselect, "ollama");
  assert.equal(recommendEngine({ ollamaAvailable: false, builtinAvailable: false, profile: desktop }).preselect, "basic");
  const smarter = recommendEngine({ ollamaAvailable: false, builtinAvailable: true, profile: desktop });
  assert.equal(smarter.preselect, "builtin-smarter");
  assert.ok(smarter.showSmart && smarter.showSmarter);
  const small = recommendEngine({ ollamaAvailable: false, builtinAvailable: true, profile: { ...desktop, memoryGB: 4 } });
  assert.equal(small.preselect, "builtin-smart");
  assert.equal(small.showSmarter, false);
  const weakTablet = recommendEngine({ ollamaAvailable: false, builtinAvailable: true, profile: { tablet: true, memoryGB: 3, hasGpu: false, hasWebGpu: false } });
  assert.equal(weakTablet.recommended, "online");
  assert.equal(weakTablet.preselect, "basic", "Online is suggested but never preselected");
  assert.equal(weakTablet.showSmarter, false, "Smarter hidden on weak tablets");
  assert.ok(weakTablet.weakTablet);
});

await test("recommend: tablet detection", () => {
  assert.equal(isTabletLike({ Capacitor: { isNativePlatform: () => true } }), true);
  assert.equal(isTabletLike({ electronAPI: {}, matchMedia: () => ({ matches: true }) }), false);
  const coarseOnly = { matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }) };
  assert.equal(isTabletLike(coarseOnly), true);
  assert.equal(isTabletLike({ matchMedia: () => ({ matches: true }) }), false, "touch laptop with a mouse is not a tablet");
});

await test("text: normalizePages falls back to plain text", () => {
  assert.deepEqual(normalizePages(null, "  hello   world "), [{ page: 1, text: "hello world" }]);
  assert.deepEqual(normalizePages([{ page: 4, text: " a " }, { page: 5, text: "" }]), [{ page: 4, text: "a" }]);
});

await test("basic: TextRank favors the sentence the rest of the text is about", () => {
  const text = [
    "Loop diuretics block the NKCC2 cotransporter in the thick ascending limb.",
    "Blocking NKCC2 in the thick ascending limb causes loss of sodium and potassium.",
    "The weather in the lecture hall was cold.",
    "Furosemide is a loop diuretic that acts on NKCC2 in the ascending limb.",
    "Parking near campus is expensive.",
  ].join(" ");
  const top = rankSentences(text, 2);
  assert.equal(top.length, 2);
  assert.ok(top.every((s) => /NKCC2/.test(s)), `unexpected picks: ${top.join(" | ")}`);
  const scores = textRankScores(["alpha beta gamma", "alpha beta delta", "zeta eta theta"]);
  assert.ok(scores[0] > scores[2] && scores[1] > scores[2]);
  const long = Array.from({ length: 900 }, (_, i) => `Sentence ${i} mentions kidney tubule sodium handling number ${i}.`).join(" ");
  const t0 = Date.now();
  assert.equal(rankSentences(long, 5).length, 5);
  assert.ok(Date.now() - t0 < 3000, "long documents stay fast (node cap)");
});

await test("builtin: manifests list weights, common files and optional extras", () => {
  for (const model of Object.values(BUILTIN_MODELS)) {
    for (const variant of ["webgpu", "wasm"]) {
      const m = builtinManifest(model, variant);
      const paths = m.files.map((f) => f.path);
      for (const need of ["config.json", "tokenizer.json", "tokenizer_config.json", "generation_config.json"]) {
        assert.ok(paths.includes(need), `${model.id}/${variant} missing ${need}`);
      }
      assert.ok(m.files.some((f) => f.path.startsWith("onnx/") && f.size > 1e8), "weights have a size");
      assert.equal(m.totalBytes, model.variants[variant].files.reduce((n, f) => n + f.size, 0));
      assert.ok(m.files.find((f) => f.path === "special_tokens_map.json").optional);
    }
  }
  assert.equal(getBuiltinModel("nope").id, "smart");
  assert.ok(builtinManifest(BUILTIN_MODELS.smarter, "webgpu").files.some((f) => f.path.endsWith(".onnx_data")));
});

await test("builtin: desktop download only accepts known repos and safe file paths", () => {
  const { checkFilePath, ALLOWED_REPOS } = requireCjs("../electron/aiModels.cjs");
  for (const model of Object.values(BUILTIN_MODELS)) assert.ok(ALLOWED_REPOS.has(model.repo), model.repo);
  assert.equal(checkFilePath("onnx/model_q4f16.onnx"), "onnx/model_q4f16.onnx");
  for (const bad of ["../secrets.json", "onnx/../../x", "/etc/passwd", "C:\\x.onnx", "a//b", ""]) {
    assert.throws(() => checkFilePath(bad), /Invalid/, bad);
  }
});

await test("transport: Android uses native HTTP only for plain-http addresses", () => {
  const prev = globalThis.window;
  try {
    globalThis.window = { Capacitor: { isNativePlatform: () => true, Plugins: { CapacitorHttp: { request() {} } } } };
    assert.ok(nativeHttpFor("http://192.168.1.20:11434/api/tags"));
    assert.equal(nativeHttpFor("https://api.openai.com/v1/chat/completions"), null);
    globalThis.window = { Capacitor: { isNativePlatform: () => false, Plugins: { CapacitorHttp: { request() {} } } } };
    assert.equal(nativeHttpFor("http://192.168.1.20:11434"), null);
  } finally {
    globalThis.window = prev;
  }
});

await test("transport: native HTTP feeds a whole Ollama reply through the line parser", async () => {
  const prev = globalThis.window;
  const calls = [];
  try {
    globalThis.window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          CapacitorHttp: {
            async request(opts) {
              calls.push(opts);
              if (opts.url.endsWith("/api/tags")) return { status: 200, data: '{"models":[{"name":"llama3.2:latest"}]}' };
              return { status: 200, data: '{"message":{"content":"Hel"}}\n{"message":{"content":"lo"}}\n{"done":true}' };
            },
          },
        },
      },
    };
    const tags = await aiJson({ target: "ollama", url: "http://10.0.0.5:11434/api/tags" });
    assert.equal(tags.models[0].name, "llama3.2:latest");
    const lines = [];
    await aiStreamLines({ target: "ollama", url: "http://10.0.0.5:11434/api/chat", body: { stream: true } }, (l) => lines.push(l));
    assert.equal(lines.length, 3);
    assert.equal(calls[1].method, "POST");
    assert.equal(calls[1].headers["Content-Type"], "application/json");
    globalThis.window.Capacitor.Plugins.CapacitorHttp.request = async () => ({ status: 404, data: '{"error":"model not found"}' });
    await assert.rejects(() => aiJson({ target: "ollama", url: "http://10.0.0.5:11434/api/show", label: "Ollama" }), /HTTP 404.*model not found/);
  } finally {
    globalThis.window = prev;
  }
});

const SLIDE_RAAS = `Renin–Angiotensin–Aldosterone System
• Renin: enzyme released by juxtaglomerular cells when renal perfusion falls
• Angiotensin II – potent vasoconstrictor that also stimulates aldosterone release
• Aldosterone is a mineralocorticoid that increases sodium reabsorption in the collecting duct
• Angiotensin-converting enzyme (ACE) is found mainly in the pulmonary endothelium
Clinical effects
• ACE inhibitors lower blood pressure
• They can cause a dry cough
• Hyperkalemia is a common side effect`;
const SLIDE_DIURETICS = `Diuretics
• Loop diuretics: block the Na-K-2Cl cotransporter in the thick ascending limb
• Thiazides – inhibit the NaCl cotransporter in the distal convoluted tubule
• Spironolactone is an aldosterone receptor antagonist that spares potassium
• Acetazolamide: carbonic anhydrase inhibitor acting in the proximal tubule`;
const SLIDE_PAGES = [
  { page: 1, text: SLIDE_RAAS },
  { page: 2, text: SLIDE_DIURETICS },
];

await test("text: bullets split into separate sentences, not one run-on", () => {
  const sentences = splitSentences(SLIDE_RAAS);
  assert.ok(sentences.length >= 6, `got ${sentences.length}`);
  assert.ok(sentences.every((s) => !s.includes("•")), "bullet markers stripped");
  assert.ok(sentences.some((s) => s.startsWith("Renin: enzyme")));
});

await test("basic: Quick Mixed on bullet slides gives 8 questions including MCQ and flashcards", () => {
  const res = generateQuestions("", { pages: SLIDE_PAGES, count: 8, types: "mixed" });
  assert.equal(res.questions.length, 8);
  const types = new Set(res.questions.map((q) => q.type));
  assert.ok(types.has("mcq") && types.has("flashcard"), [...types].join(","));
  for (const q of res.questions.filter((x) => x.type === "mcq")) {
    assert.equal(q.choices.length, 4);
    assert.equal(new Set(q.choices).size, 4, "distinct choices");
    assert.ok(q.choices.includes(q.answer), "answer is one of the choices");
  }
  for (const q of res.questions.filter((x) => x.type === "flashcard")) assert.ok(q.answer, "flashcard has a back");
});

await test("basic: Mixed type plan adds up and favors MCQ and flashcards", () => {
  for (const n of [1, 3, 5, 8, 10, 30]) {
    const plan = typePlan(n, "mixed");
    assert.equal(Object.values(plan).reduce((a, b) => a + b, 0), n, `plan for ${n}`);
  }
  const ten = typePlan(10, "mixed");
  assert.equal(ten.mcq, 4);
  assert.equal(ten.flashcard, 4);
  assert.deepEqual(typePlan(5, "mcq"), { mcq: 5, flashcard: 0, truefalse: 0, short: 0 });
});

await test("prompts: a cut-off JSON reply keeps its complete questions", () => {
  const whole = (i) =>
    JSON.stringify({ type: "flashcard", prompt: `Front ${i}?`, answer: `Back ${i}`, choices: [], sourcePage: 1, sourceText: "" });
  const raw = `{"questions":[${whole(1)},${whole(2)},{"type":"mcq","prompt":"Which one","choices":["A","B`;
  assert.equal(salvageQuestionObjects(raw).length, 2);
  const parsed = parseQuestionsReply(raw, { order: 1, count: 5, pages: SLIDE_PAGES });
  assert.equal(parsed.questions.length, 2);
  assert.ok(parsed.salvaged);
});

await test("prompts: MCQ without 4 distinct choices or a matching answer is rejected", () => {
  const raw = JSON.stringify({
    questions: [
      { type: "mcq", prompt: "Good?", answer: "B", choices: ["Alpha", "Beta", "Gamma", "Delta"] },
      { type: "mcq", prompt: "Three choices?", answer: "Alpha", choices: ["Alpha", "Beta", "Gamma"] },
      { type: "mcq", prompt: "Answer missing?", answer: "Omega", choices: ["Alpha", "Beta", "Gamma", "Delta"] },
    ],
  });
  const parsed = parseQuestionsReply(raw, { order: 1, count: 5, pages: SLIDE_PAGES });
  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.questions[0].answer, "Beta", "letter answer resolved to the choice text");
  assert.equal(parsed.rejected, 2);
});

await test("run: 8 Mixed questions arrive across batches with exact counts requested", async () => {
  const topics = ["renin", "angiotensin", "aldosterone", "furosemide", "thiazide", "spironolactone", "acetazolamide", "mannitol", "amiloride", "captopril"];
  let n = 0;
  const fake = fakeEngine({
    contextTokens: 4096,
    reply: (req) => {
      const want = req.schema.properties.questions.minItems;
      const qs = Array.from({ length: want }, () => {
        const t = topics[n % topics.length];
        n += 1;
        return n % 2
          ? { type: "mcq", prompt: `Where does ${t} act?`, answer: `${t} site`, choices: [`${t} site`, "Liver", "Lung", "Heart"], sourcePage: 2, sourceText: "" }
          : { type: "flashcard", prompt: `${t}: mechanism`, answer: `${t} works this way`, choices: [], sourcePage: 2, sourceText: "" };
      });
      return JSON.stringify({ questions: qs });
    },
  });
  const progress = [];
  const res = await runAiAction({
    action: "questions",
    engine: "auto",
    pages: SLIDE_PAGES,
    order: 1,
    count: 8,
    types: "mixed",
    onProgress: (p) => progress.push(p),
    deps: deps({ engine: fake.engine }),
  });
  assert.equal(res.questions.length, 8);
  assert.ok(fake.calls.length >= 2, "batched");
  assert.ok(fake.calls.every((c) => c.schema.properties.questions.minItems <= 4));
  assert.ok(fake.calls.every((c) => c.maxTokens > 0), "reply length capped per batch");
  assert.ok(/already asked/i.test(fake.calls[1].system), "later batches list earlier questions");
  assert.ok(progress.some((p) => p.total === 8 && p.step > 0), "progress reports X of 8");
});

await test("run: batching stops after two batches that add nothing new", async () => {
  const fake = fakeEngine({
    reply: () => JSON.stringify({ questions: [{ type: "flashcard", prompt: "Same card every time?", answer: "Yes", choices: [] }] }),
  });
  const res = await runAiAction({ action: "questions", engine: "auto", pages: SLIDE_PAGES, count: 8, types: "flashcard", deps: deps({ engine: fake.engine }) });
  assert.equal(res.questions.length, 1);
  assert.equal(fake.calls.length, 3);
  assert.ok(/Got 1 of 8/.test(res.note));
});

await test("recommend: Ollama model sized to the graphics card", () => {
  assert.equal(recommendOllamaModel({ memoryGB: 32, vramGB: 16, gpuName: "RTX 4080" }).model, "gemma3:12b");
  assert.equal(recommendOllamaModel({ memoryGB: 16, vramGB: 7.99, gpuName: "RTX 3070" }).model, "qwen3:8b");
  assert.equal(recommendOllamaModel({ memoryGB: 16, vramGB: 4, gpuName: "GTX 1650 Ti" }).model, "qwen3:4b");
  assert.equal(recommendOllamaModel({ memoryGB: 16 }).model, "qwen3:4b");
  assert.equal(recommendOllamaModel({ memoryGB: 4, vramGB: 2 }), null, "small PCs stay on the built-in AI");
});

console.log(`\nai-engines: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
