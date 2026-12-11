// md_validate's checks: Mermaid slips and question sets Study mode would parse badly.
const assert = require("node:assert/strict");
const { validateNote, mermaidBlocks, checkMermaid } = require("../electron/noteValidate.cjs");

const good = "---\ntags: [a]\n---\n# T\n```mermaid\nflowchart TD\n  A[Start] --> B{Ok?}\n  subgraph S\n    B --> C(Done)\n  end\n```\n";
assert.equal(validateNote(good).ok, true, JSON.stringify(validateNote(good)));
assert.equal(mermaidBlocks(good).length, 1);
const m = (b) => checkMermaid({ line: 1, body: b.split("\n"), closed: true }).map((p) => p.message).join(" | ");
assert.match(m("flowcharts TD\nA-->B"), /not a known diagram type/);
assert.match(m("flowchart TD\nsubgraph S\nA-->B"), /never closed/);
assert.match(m("flowchart TD\nA-->B\nend"), /no matching/);
assert.match(m("flowchart TD\nA[Label (x] --> B"), /unbalanced/);
assert.match(m('flowchart TD\nA["oops] --> B'), /unclosed double quote/);
assert.equal(m('flowchart TD\nA["fine (parens)"] --> B'), "", "brackets inside quotes are fine");
assert.equal(m("---\ntitle: x\n---\nsequenceDiagram\nA->>B: hi"), "", "front matter before the type is allowed");
assert.match(checkMermaid({ line: 5, body: ["flowchart TD"], closed: false }).map((p) => p.message).join(), /never closed/);

const okSet = "---\ntags: [q]\n---\n# Set\n## Questions\n1. First stem?\n2. Second stem?\n## Answer key\n1. **B.** because\n2. **C.** because\n";
const rs = validateNote(okSet);
assert.equal(rs.questionSet.questions, 2, JSON.stringify(rs.questionSet)); assert.equal(rs.ok, true, JSON.stringify(rs));
const lopsided = "---\nx: 1\n---\n# S\n## Questions\n" + Array.from({ length: 9 }, (_, i) => `${i + 1}. Stem ${i + 1}?`).join("\n") + "\n## Answer key\n" + Array.from({ length: 9 }, (_, i) => `${i + 1}. **A.** x`).join("\n") + "\n";
assert.match(validateNote(lopsided).questionSet.problems.map((p) => p.message).join(), /one answer letter is correct for 9 of 9/);
const mismatch = "---\nx: 1\n---\n# S\n## Questions\n1. A?\n2. B?\n3. C?\n## Answer key\n1. **A.** x\n2. **B.** y\n";
assert.match(validateNote(mismatch).questionSet.problems.map((p) => p.message).join(), /3 questions but 2 answers/);
const bad = validateNote("# No frontmatter\n## Questions\n1. Only a stem?\n");
assert.equal(bad.ok, false); assert.ok(bad.questionSet.problems.length >= 1); assert.equal(bad.structure.length, 1);
assert.equal(validateNote("# Plain note\nnothing here\n").questionSet, undefined, "non-question notes are not judged as sets");
// structure: required headings, size limit, advisory sourcing
const st = validateNote("---\nsource: First Aid\n---\n# T\n## One screen\ntext\n", { requireHeadings: ["Picture it", "One screen"], maxChars: 10 });
assert.deepEqual(st.structure.map((x) => x.message), ['missing the "Picture it" section', "note is 49 characters, over the 10 limit"]);
assert.equal(st.advice.length, 0, "a source: key counts as naming a source");
assert.equal(validateNote("---\ntags: [a]\n---\n# T\n").advice.length, 1, "no source -> advice");
assert.equal(validateNote("---\ntags: [a]\n---\n# T\n## Sources\nx\n").advice.length, 0);
assert.equal(validateNote("---\ntags: [a]\n---\n# T\nSource: lecture 3\n").advice.length, 0);
assert.equal(validateNote("---\ntags: [a]\n---\n# T\n").ok, true, "missing source is advice, not a failure");
console.log("note validate ok");
