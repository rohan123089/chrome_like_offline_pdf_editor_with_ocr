/**
 * User dictionary layer and expanded AUTO_FIX map.
 * Run: node tests/proof-dict-tests.mjs
 */

import {
  AUTO_FIX,
  addUserDictionaryWord,
  chooseAutocorrect,
  getAutoFixMap,
  listUserDictionary,
  loadUserDictionary,
  userDictFromStorage,
  writingIssues,
} from "../js/editor/proof.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

function assertEq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg || "eq"}:\n${JSON.stringify(a)}\n!==\n${JSON.stringify(b)}`);
  }
}

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`FAIL - ${name}\n${error.stack || error}`);
    process.exitCode = 1;
  }
}

test("getAutoFixMap includes shipped typos without mutating AUTO_FIX", () => {
  loadUserDictionary([]);
  const before = { ...AUTO_FIX };
  const map = getAutoFixMap();
  assert(map.teh === "the", "shipped typo present");
  assert(map.paitent === "patient", "new medical-adjacent typo present");
  map.teh = "mutated";
  assertEq(AUTO_FIX.teh, before.teh, "AUTO_FIX constant untouched");
  loadUserDictionary([]);
});

test("loadUserDictionary merges preferred words over shipped fixes", () => {
  loadUserDictionary(["Klebsiella", "the"]);
  const map = getAutoFixMap();
  assertEq(map.klebsiella, "Klebsiella");
  assertEq(map.the, "the", "user entry wins over shipped teh→the key collision on 'the'");
  assertEq(chooseAutocorrect("klebsiella"), "Klebsiella");
  loadUserDictionary([]);
});

test("userDictFromStorage parses JSON string arrays", () => {
  assertEq(userDictFromStorage('["TNF-α", "IL-6"]'), ["TNF-α", "IL-6"]);
  assertEq(userDictFromStorage("not json"), []);
  assertEq(userDictFromStorage('{"a":1}'), []);
});

test("writingIssues uses merged map for new typos", () => {
  loadUserDictionary([]);
  const issues = writingIssues("The paitent has inflamation.", { isMisspelled: () => false });
  const words = issues.filter((i) => i.kind === "spell").map((i) => i.suggestions[0]);
  assert(words.includes("patient"), "flags paitent");
  assert(words.includes("inflammation"), "flags inflamation");
});

test("preferred form already typed is not underlined; Add word persists in memory", () => {
  loadUserDictionary([]);
  addUserDictionaryWord("Klebsiella");
  assert(listUserDictionary().includes("Klebsiella"));
  const ok = writingIssues("Klebsiella grows fast.", { isMisspelled: () => true });
  assert(!ok.some((i) => i.kind === "spell" && i.from === 0), "exact preferred form skipped");
  const typo = writingIssues("klebsiella grows.", { isMisspelled: () => false });
  assert(typo.some((i) => i.suggestions?.[0] === "Klebsiella"), "wrong case still suggests preferred");
  loadUserDictionary([]);
});

console.log("proof-dict tests done");