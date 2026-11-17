#!/usr/bin/env node
/**
 * Build the offline dictionary (libs/dictionary/*.json) from WordNet 3.1.
 *
 *   npm pack wordnet-db@3.1.14 && tar -xzf wordnet-db-3.1.14.tgz
 *   node scripts/build-dictionary.cjs <path to package/dict>
 *
 * Output: one JSON shard per first two letters of the headword ("ce.json" holds "cell",
 * "cell membrane", …), so a lookup loads ~100 KB instead of the whole dictionary.
 * Each shard is { headword: [[pos, definition, example, [synonyms]], …] } with senses in
 * WordNet's frequency order, at most MAX_SENSES per part of speech.
 */
const fs = require("node:fs");
const path = require("node:path");

const SRC = process.argv[2];
if (!SRC || !fs.existsSync(path.join(SRC, "index.noun"))) {
  console.error("Usage: node scripts/build-dictionary.cjs <wordnet-db package/dict folder>");
  process.exit(1);
}
const OUT = path.join(__dirname, "..", "libs", "dictionary");
const MAX_SENSES = 6;
const POS = [
  ["noun", "n"],
  ["verb", "v"],
  ["adj", "a"],
  ["adv", "r"],
];

const lines = (file) =>
  fs
    .readFileSync(path.join(SRC, file), "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("  "));

/** synset offset -> { def, ex, words } for one part of speech. */
function readData(file) {
  const out = new Map();
  for (const line of lines(file)) {
    const bar = line.indexOf(" | ");
    const head = (bar >= 0 ? line.slice(0, bar) : line).split(" ");
    const gloss = bar >= 0 ? line.slice(bar + 3).trim() : "";
    const count = parseInt(head[3], 16);
    const words = [];
    for (let i = 0; i < count; i++) words.push(head[4 + i * 2].replace(/\(.*\)$/, "").replace(/_/g, " "));
    // Gloss: "definition; \"example one\"; \"example two\""
    const parts = gloss.split(/;\s*(?=")/);
    const def = parts[0].replace(/;\s*$/, "").trim();
    const ex = (parts[1] || "").replace(/^"|"\s*;?\s*$/g, "").trim();
    out.set(head[0], { def, ex, words });
  }
  return out;
}

const shards = new Map();
let headwords = 0;
let senses = 0;
for (const [suffix, pos] of POS) {
  const data = readData(`data.${suffix}`);
  for (const line of lines(`index.${suffix}`)) {
    const f = line.trim().split(" ");
    const lemma = f[0].replace(/_/g, " ");
    const synsetCnt = Number(f[2]);
    const offsets = f.slice(f.length - synsetCnt);
    const key = lemma.toLowerCase();
    const shard = shardKey(key);
    if (!shards.has(shard)) shards.set(shard, Object.create(null));
    const bucket = shards.get(shard);
    if (!Object.hasOwn(bucket, key)) {
      bucket[key] = [];
      headwords++;
    }
    for (const off of offsets.slice(0, MAX_SENSES)) {
      const s = data.get(off);
      if (!s) continue;
      const syn = s.words.filter((w) => w.toLowerCase() !== key).slice(0, 5);
      const sense = [pos, s.def];
      if (s.ex || syn.length) sense.push(s.ex);
      if (syn.length) sense.push(syn);
      bucket[key].push(sense);
      senses++;
    }
  }
}

function shardKey(word) {
  const k = word.replace(/[^a-z]/g, "").slice(0, 2);
  return k.length === 2 ? k : k ? `${k}_` : "__";
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
let bytes = 0;
for (const [name, bucket] of [...shards].sort((a, b) => a[0].localeCompare(b[0]))) {
  const json = JSON.stringify(bucket);
  bytes += json.length;
  fs.writeFileSync(path.join(OUT, `${name}.json`), json);
}
fs.writeFileSync(
  path.join(OUT, "LICENSE.txt"),
  `${fs.readFileSync(path.join(SRC, "..", "LICENSE"), "utf8")}\n\nData: Princeton WordNet 3.1 via the wordnet-db npm package (3.1.14).\n`,
);
console.log(`${headwords} headwords, ${senses} senses, ${shards.size} shards, ${(bytes / 1e6).toFixed(1)} MB → ${OUT}`);
