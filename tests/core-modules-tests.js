import { createHarness } from "./harness.js";
import { summarizeText, explainSelection, translateSelection, answerQuestionLocal, generateQuestions } from "../js/core/ai.js";
import { setFeatureFlag, isFeatureEnabled } from "../js/core/featureFlags.js";
import { signInMock, getCurrentAccount, signOut } from "../js/core/accountSync.js";

const out = document.getElementById("out");
const { test, finish, assert } = createHarness(out);

try {
  Object.defineProperty(window, "Translator", { value: undefined, configurable: true });
} catch {
  window.Translator = undefined;
}

await test("ai helpers return structured results", async () => {
  const summary = summarizeText("One complete sentence here. Two complete sentence here. Three complete sentence here.", 2);
  assert(summary && typeof summary.text === "string", "summary.text should be a string");
  assert(/One|Summary|Key/i.test(summary.text), "summary should mention content");
  const explained = explainSelection("selected text about invoices and due dates");
  assert(explained.text.includes("selected text") || explained.text.includes("invoice"), "explain should include selection");
  const translated = await translateSelection("the and of", "es");
  assert(translated && typeof translated.text === "string", "translate should return text");
  const qa = answerQuestionLocal("invoices?", "This document mentions invoices and payments due.");
  assert(qa && typeof qa.text === "string");
  const generated = generateQuestions(
    "Osmosis moves water across membranes. Active transport moves ions against gradients. Both keep cells in balance.",
    { order: 2, count: 2 },
  );
  assert(!generated.empty, "generateQuestions should produce output");
  assert(generated.questions.length >= 1, "should return at least one question");
  assert(/Explain|Compare|mechanism|connect/i.test(generated.text), "2nd-order stems expected");
});

await test("AI engine layer: Quick engine answers with page citations in the browser", async () => {
  const { runAiAction, legacyAiMigration } = await import("../js/core/ai.js");
  const pages = [
    { page: 1, text: "The glomerulus filters plasma into Bowman's space." },
    { page: 2, text: "Loop diuretics such as furosemide block NKCC2 in the thick ascending limb." },
  ];
  const tokens = [];
  const res = await runAiAction({ action: "ask", engine: "basic", config: {}, pages, question: "What blocks NKCC2?", onToken: (t) => tokens.push(t) });
  assert(res.engine === "basic", `expected basic engine, got ${res.engine}`);
  assert(/furosemide|NKCC2/i.test(res.text), "answer should quote the matching page");
  const migrated = legacyAiMigration({ aiApiUrl: "https://example.com/v1/chat/completions", enableOnlineModules: false });
  assert(migrated?.aiEngine === "online" && migrated.aiOnlineAllowed === false, "old custom endpoint migrates without enabling online");
});

await test("AI device check and built-in availability report sane values", async () => {
  const { getDeviceProfile, recommendEngine } = await import("../js/core/aiRecommend.js");
  const { builtinSupported, detectVariant } = await import("../js/core/aiEngines/builtin.js");
  const profile = await getDeviceProfile(window);
  assert(typeof profile.tablet === "boolean" && typeof profile.hasWebGpu === "boolean", "profile flags are booleans");
  assert(profile.memoryGB === null || profile.memoryGB > 0, "memoryGB is null or positive");
  const variant = await detectVariant();
  assert(variant === "webgpu" || variant === "wasm", `unexpected variant ${variant}`);
  assert(typeof builtinSupported() === "boolean");
  const rec = recommendEngine({ ollamaAvailable: false, builtinAvailable: builtinSupported(), profile });
  assert(["builtin-smarter", "builtin-smart", "online", "basic"].includes(rec.recommended), `recommended ${rec.recommended}`);
  assert(rec.preselect !== "online", "online is never preselected");
});

await test("feature flags toggle", () => {
  setFeatureFlag("aiEnabled", false);
  assert(!isFeatureEnabled("aiEnabled"), "aiEnabled should be false after update");
  setFeatureFlag("aiEnabled", true);
  assert(isFeatureEnabled("aiEnabled"));
});

await test("account mock sign-in/out", () => {
  signInMock("test@example.com");
  const account = getCurrentAccount();
  assert(account && account.email === "test@example.com", "account should be stored");
  signOut();
  assert(getCurrentAccount() === null, "sign out should clear account");
});

await test("fileAccess helpers expose save capability checks", async () => {
  const {
    canUseFileSystemAccess,
    canUseSaveFilePicker,
    canSaveInPlace,
    ensureReadWritePermission,
    fileFromDataTransfer,
  } = await import("../js/core/fileAccess.js");
  assert(typeof canUseFileSystemAccess() === "boolean");
  assert(typeof canUseSaveFilePicker() === "boolean");
  assert(canSaveInPlace({}) === (canUseSaveFilePicker() || Boolean(window.electronAPI?.savePdfFile)));
  assert(canSaveInPlace({ fileHandle: { createWritable: () => {} } }) === true);
  assert((await ensureReadWritePermission(null)) === false);
  assert((await ensureReadWritePermission({ createWritable: () => {} })) === true);
  assert((await fileFromDataTransfer(null)) === null);
});

await test("writeToFileHandle: big files go in chunks; Android's transient InvalidStateError gets one fresh retry", async () => {
  const { writeToFileHandle, WRITE_CHUNK_BYTES } = await import("../js/core/fileAccess.js");
  const fakeHandle = ({ failTimes = 0, errorName = "InvalidStateError" } = {}) => {
    const log = { opened: 0, closed: 0, aborted: 0, sizes: [] };
    return {
      log,
      async createWritable() {
        const n = ++log.opened;
        const parts = [];
        return {
          async write(p) {
            parts.push(p instanceof Blob ? p.size : p.byteLength);
          },
          async close() {
            if (n <= failTimes) throw new DOMException("An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.", errorName);
            log.closed += 1;
            log.sizes = parts;
          },
          async abort() {
            log.aborted += 1;
          },
        };
      },
    };
  };
  const big = new Uint8Array(WRITE_CHUNK_BYTES * 2 + 1234);
  const h1 = fakeHandle();
  await writeToFileHandle(h1, big);
  assert(JSON.stringify(h1.log.sizes) === JSON.stringify([WRITE_CHUNK_BYTES, WRITE_CHUNK_BYTES, 1234]), `chunks ${h1.log.sizes}`);
  const h2 = fakeHandle();
  await writeToFileHandle(h2, new Blob(["small"]));
  assert(JSON.stringify(h2.log.sizes) === "[5]", "a small file is one write");
  const h3 = fakeHandle();
  await writeToFileHandle(h3, big.buffer);
  assert(h3.log.sizes.reduce((a, b) => a + b, 0) === big.byteLength, "an ArrayBuffer writes every byte");
  const h4 = fakeHandle({ failTimes: 1 });
  await writeToFileHandle(h4, big, { retryDelayMs: 1 });
  assert(h4.log.opened === 2 && h4.log.aborted === 1 && h4.log.closed === 1, `retry ${JSON.stringify(h4.log)}`);
  const h5 = fakeHandle({ failTimes: 9 });
  let err5 = null;
  await writeToFileHandle(h5, big, { retryDelayMs: 1 }).catch((e) => (err5 = e));
  assert(err5?.name === "InvalidStateError" && h5.log.opened === 2, "gives up after one retry with the real error");
  const h6 = fakeHandle({ failTimes: 1, errorName: "QuotaExceededError" });
  let err6 = null;
  await writeToFileHandle(h6, big, { retryDelayMs: 1 }).catch((e) => (err6 = e));
  assert(err6?.name === "QuotaExceededError" && h6.log.opened === 1, "a full disk isn't retried");
});

finish("core-modules");
