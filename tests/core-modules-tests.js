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

finish("core-modules");
