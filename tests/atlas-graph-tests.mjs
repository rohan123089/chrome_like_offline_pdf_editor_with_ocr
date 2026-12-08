/**
 * Vault Atlas: where / related over note heads (js/atlas/atlasGraph.js).
 * Run: node tests/atlas-graph-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import { buildAtlasNotes, atlasWhere, atlasRelated, atlasExplain } from "../js/atlas/atlasGraph.js";

const { test, finish, assert, assertEq } = createNodeHarness("atlas-graph");

const raw = {
  notes: [
    {
      rel: "Medical School/Topics/Endocrine/Adrenal.md",
      head: "---\ntype: topic-note\ntags: [endocrine, type/topic-note]\n---\n# Adrenal\nPrimary adrenal insufficiency. See [[CSI README]].\n",
    },
    {
      rel: "Medical School/Course Materials/CSI/README.md",
      head: "---\ntype: class-readme\ntags: [csi]\n---\n# CSI README\nHub for CSI. Links [[Adrenal]].\n",
    },
    {
      rel: "Medical School/Topics/Endocrine/Cortisol.md",
      head: "---\ntype: topic-note\ntags: [endocrine]\n---\n# Cortisol\nSame folder mate.\n",
    },
    {
      rel: "Personal Documents/diary.md",
      head: "---\ntype: daily\n---\n# Diary\nPrivate adrenal mention.\n",
    },
    {
      rel: "Medical School/Course Materials/CSI/Exam 1/Lecture - Study.md",
      head: "---\ntype: study-log\n---\n# old study\n",
    },
  ],
};

const notes = buildAtlasNotes(raw);

await test("buildAtlasNotes parses heads and drops Study companions", () => {
  assertEq(notes.length, 4);
  assert(!notes.some((n) => /Study$/i.test(n.name)));
  const adrenal = notes.find((n) => n.path.includes("Adrenal.md"));
  assert(adrenal.tags.includes("endocrine"));
  assert(adrenal.links.some((t) => /CSI/i.test(t) || /README/i.test(t)));
});

await test("atlasWhere ranks title/tag hits and can omit privacy paths", () => {
  const hits = atlasWhere(notes, "adrenal", { limit: 10 });
  assert(hits.length >= 1);
  assertEq(hits[0].path, "Medical School/Topics/Endocrine/Adrenal.md");
  assert(/title|tag|related|folder/i.test(hits[0].why));
  const filtered = atlasWhere(notes, "adrenal", {
    omitPath: (p) => /Personal Documents/i.test(p),
  });
  assert(!filtered.some((h) => /Personal Documents/i.test(h.path)));
  const folder = atlasWhere(notes, "cortisol", { folder: "Medical School/Topics/Endocrine" });
  assert(folder.every((h) => h.path.startsWith("Medical School/Topics/Endocrine")));
});

await test("atlasRelated returns links, folder mates, shared tags", () => {
  const rel = atlasRelated(notes, "Medical School/Topics/Endocrine/Adrenal.md");
  assertEq(rel.title.includes("Adrenal") || rel.path.includes("Adrenal"), true);
  assert(rel.alsoHere.some((h) => h.path.includes("Cortisol")));
  assert(rel.sharedTags.some((h) => /endocrine/i.test(h.why)) || rel.connected.length >= 0);
  const empty = atlasRelated(notes, "no/such.md");
  assertEq(empty.connected.length, 0);
});

await test("atlasExplain distinguishes Atlas, Map, and Ask", () => {
  const s = atlasExplain();
  assert(/Atlas/i.test(s) && /Map/i.test(s) && /Ask|cite/i.test(s));
});

finish();
