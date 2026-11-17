import {
  blankNoteText,
  listNoteTemplates,
  mergeVaultTemplates,
  noteFilenameStem,
  parseTemplateFile,
  planNoteText,
  templateBody,
} from "../js/home/newNote.js";

let tests = 0;
function assertEq(actual, expected, message) {
  tests += 1;
  if (actual !== expected) throw new Error(`${message}: ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
}

function assert(condition, message) {
  tests += 1;
  if (!condition) throw new Error(message);
}

assertEq(noteFilenameStem("  Renal: review?.md  "), "Renal review", "sanitizes a prompted title");
assertEq(noteFilenameStem("CON"), "_CON", "avoids a Windows reserved filename");
assertEq(noteFilenameStem("...  "), "", "rejects an empty filename after sanitizing");
assertEq(
  blankNoteText(new Date(2026, 10, 14, 23, 59)),
  "---\ntype: note\ndate: 2026-11-14\ntags: [type/note]\n---\n",
  "builds Vault-Schema minimal frontmatter using the local date",
);

const templateIds = listNoteTemplates().map(({ id }) => id);
assertEq(
  templateIds.join(","),
  "capture,class-note,project-note,goal,rule,log,transcript,plan,document,resume,bibliography",
  "lists the shipped templates in picker order (printable kinds last)",
);

const now = new Date(2026, 10, 14, 23, 59);
for (const id of templateIds) {
  const body = templateBody(id, { title: "Renal Review", now });
  assert(body.startsWith(`---\ntype: ${id}\ndate: 2026-11-14\n`), `${id} has typed, locally dated frontmatter`);
  assert(body.includes(`tags: [type/${id}]\n---`), `${id} has its matching type tag`);
  // A resume prints your name on top and a bibliography "References", whatever the file is called.
  const heading = { resume: "# Your Name", bibliography: "# References" }[id] || "# Renal Review";
  assert(body.includes(heading), `${id} starts with ${heading}`);
}

const plan = planNoteText({ title: "Studio v1", project: "Kula: editor", now });
assert(plan.includes('project: "Kula: editor"'), "quotes a supplied plan project safely");
assert(plan.includes("status: draft"), "starts a plan in draft");
assert(plan.includes("## Goal\n\n## Status\n\n## Build order\n\n## Open\n"), "builds the plan skeleton");

assert(templateBody("class-note", { title: "Lecture", now }).includes("course:\n"), "class-note includes its schema field");
assert(
  templateBody("rule", { title: "Local first", now }).includes("scope:\napplies_to: []\nstatus: proposed\nsource: human\n"),
  "rule includes its schema fields",
);
assert(templateBody("transcript", { title: "Interview", now }).includes("status: draft\nsource:\n"), "transcript includes status and source");

let unknownFailed = false;
try {
  templateBody("not-a-template", { title: "No", now });
} catch {
  unknownFailed = true;
}
assert(unknownFailed, "rejects non-note templates");

const parsed = parseTemplateFile("class-note.md", "---\ntitle: Renal block\n---\n\n# Body\n");
assertEq(parsed.id, "class-note", "template id uses filename stem");
assertEq(parsed.label, "Renal block", "label from frontmatter title");
assertEq(parsed.body, "# Body\n", "body omits frontmatter");
assertEq(parseTemplateFile("soap.md", "# SOAP\n").label, "Soap", "label from filename when no title");

const merged = mergeVaultTemplates(listNoteTemplates(), [
  { id: "class-note", label: "Vault class", body: "---\nvault\n---\n" },
  { id: "soap", label: "SOAP", body: "## Subjective\n" },
]);
assertEq(merged.length, templateIds.length + 1, "keeps all shipped templates and adds vault-only");
assertEq(merged.find((t) => t.id === "class-note")?.label, "Vault class", "vault overlays matching id");
assert(merged.find((t) => t.id === "class-note")?.body?.includes("vault"), "vault body attached");
assert(merged.filter((t) => t.id === "plan").length, "shipped templates remain");
assertEq(merged[merged.length - 1]?.id, "soap", "vault-only id appended");

console.log(`new-note tests passed (${tests})`);
