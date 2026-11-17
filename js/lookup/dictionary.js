/**
 * Offline dictionary: Princeton WordNet 3.1, built into libs/dictionary/<shard>.json by
 * scripts/build-dictionary.cjs. A lookup loads one ~40 KB shard (first two letters).
 *
 * Shard entry: headword -> [[pos, definition, example?, synonyms?], …]
 */

const POS_LABEL = { n: "noun", v: "verb", a: "adjective", r: "adverb" };

/** Same rule as the build script — keep in sync. */
export function shardKey(word) {
  const k = String(word).toLowerCase().replace(/[^a-z]/g, "").slice(0, 2);
  return k.length === 2 ? k : k ? `${k}_` : "__";
}

/** Tidy a selection into a headword: trim punctuation, collapse spaces, lower-case. */
export function normalizeTerm(text) {
  return String(text || "")
    .replace(/[‘’]/g, "'")
    .replace(/[­​]/g, "")
    .replace(/[-‐-—]\s*\n\s*/g, "") // re-join "mito-\nchondria" from PDFs
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/'s$/i, "")
    .toLowerCase();
}

const IRREGULAR = {
  ran: "run", went: "go", gone: "go", was: "be", were: "be", been: "be", is: "be", are: "be", am: "be",
  had: "have", has: "have", did: "do", does: "do", done: "do", made: "make", took: "take", taken: "take",
  saw: "see", seen: "see", gave: "give", given: "give", got: "get", gotten: "get", found: "find",
  thought: "think", brought: "bring", bought: "buy", caught: "catch", taught: "teach", left: "leave",
  felt: "feel", kept: "keep", held: "hold", told: "tell", said: "say", began: "begin", begun: "begin",
  wrote: "write", written: "write", grew: "grow", grown: "grow", knew: "know", known: "know",
  children: "child", men: "man", women: "woman", feet: "foot", teeth: "tooth", mice: "mouse",
  geese: "goose", people: "person", better: "good", best: "good", worse: "bad", worst: "bad",
  mitochondria: "mitochondrion", phenomena: "phenomenon", criteria: "criterion", bacteria: "bacterium",
  data: "datum", media: "medium", nuclei: "nucleus", stimuli: "stimulus", fungi: "fungus", alveoli: "alveolus",
  bronchi: "bronchus", villi: "villus", cilia: "cilium", ova: "ovum", foci: "focus", loci: "locus",
  vertebrae: "vertebra", larvae: "larva", algae: "alga", analyses: "analysis", diagnoses: "diagnosis",
  theses: "thesis", hypotheses: "hypothesis", crises: "crisis", axes: "axis", indices: "index",
  matrices: "matrix", appendices: "appendix", vertices: "vertex", genera: "genus", corpora: "corpus",
};

const IRREGULAR_VERBS = new Set(
  "ran went gone was were been is are am had has did does done made took taken saw seen gave given got gotten found thought brought bought caught taught left felt kept held told said began begun wrote written grew grown knew known".split(" "),
);

/** Part of speech the asked form points at, when it's clearly inflected ("dividing" is a verb). */
function posHint(asked, word) {
  if (asked === word) return "";
  if (IRREGULAR_VERBS.has(asked) || /(ing|ed)$/.test(asked)) return "verb";
  if (/(er|est)$/.test(asked)) return "adjective";
  return "";
}

// WordNet's "morphy" detachment rules, all parts of speech together.
const SUFFIX_RULES = [
  ["ses", "s"], ["xes", "x"], ["zes", "z"], ["ches", "ch"], ["shes", "sh"], ["men", "man"], ["ies", "y"],
  ["es", "e"], ["es", ""], ["s", ""], ["ed", "e"], ["ed", ""], ["ing", "e"], ["ing", ""],
  ["er", ""], ["est", ""], ["er", "e"], ["est", "e"], ["ied", "y"], ["ier", "y"], ["iest", "y"],
  ["ly", ""], ["ally", "al"],
];

/** Headwords to try, best first: the word itself, irregular base, suffix-stripped bases. */
export function candidates(term) {
  const word = normalizeTerm(term);
  if (!word) return [];
  const out = [word];
  const add = (w) => {
    if (w && w.length > 1 && !out.includes(w)) out.push(w);
  };
  if (word.includes(" ")) {
    // Phrase: try the last word's base form ("cell membranes" -> "cell membrane").
    const parts = word.split(" ");
    const last = parts.pop();
    for (const base of candidates(last).slice(1)) add([...parts, base].join(" "));
    add(word.replace(/ /g, "-"));
    return out;
  }
  if (IRREGULAR[word]) add(IRREGULAR[word]);
  add(word.replace(/-/g, " "));
  for (const [suffix, repl] of SUFFIX_RULES) {
    if (word.length > suffix.length + 1 && word.endsWith(suffix)) {
      const stem = word.slice(0, -suffix.length);
      add(stem + repl);
      // running -> run, stopped -> stop
      if (!repl && /([b-df-hj-np-tv-z])\1$/.test(stem)) add(stem.slice(0, -1));
    }
  }
  return out;
}

/**
 * @param {(shard: string) => Promise<Record<string, any[]> | null>} loadShard
 */
export function createDictionary(loadShard) {
  const shards = new Map();
  const shard = (key) => {
    if (!shards.has(key)) {
      shards.set(
        key,
        Promise.resolve()
          .then(() => loadShard(key))
          .catch(() => null)
          .then((d) => d || {}),
      );
    }
    return shards.get(key);
  };

  /**
   * @returns {Promise<null | { word: string, asked: string, senses: { pos: string, def: string, example: string, synonyms: string[] }[] }>}
   */
  async function define(term) {
    const asked = normalizeTerm(term);
    for (const word of candidates(term)) {
      const data = await shard(shardKey(word));
      const entry = Object.hasOwn(data, word) ? data[word] : null;
      if (!entry?.length) continue;
      const senses = entry.map(([pos, def, example = "", synonyms = []]) => ({
        pos: POS_LABEL[pos] || pos,
        def,
        example,
        synonyms,
      }));
      const hint = posHint(asked, word);
      if (hint) senses.sort((a, b) => (b.pos === hint) - (a.pos === hint));
      return { word, asked, senses };
    }
    return null;
  }

  return { define };
}

let defaultDictionary = null;

/** The app's dictionary, reading shards from libs/dictionary next to this file's app root. */
export function appDictionary() {
  if (!defaultDictionary) {
    defaultDictionary = createDictionary(async (key) => {
      const res = await fetch(new URL(`../../libs/dictionary/${key}.json`, import.meta.url).href);
      return res.ok ? res.json() : null;
    });
  }
  return defaultDictionary;
}
