/** Pure helpers for Home and palette-created Markdown notes. */

import { parseFrontmatter, splitFrontmatter } from "./homeModel.js";

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const NOTE_TEMPLATES = Object.freeze([
  { id: "capture", label: "Capture", description: "Quick inbox item" },
  { id: "class-note", label: "Class note", description: "Lecture or class notes" },
  { id: "project-note", label: "Project note", description: "Project context and next actions" },
  { id: "goal", label: "Goal", description: "Outcome and next steps" },
  { id: "rule", label: "Rule", description: "A proposed reusable rule" },
  { id: "log", label: "Log", description: "Dated entries and follow-up" },
  { id: "transcript", label: "Transcript", description: "Transcript with notes and actions" },
  { id: "plan", label: "Plan", description: "Goal, build order, and open items" },
  { id: "document", label: "Printable document", description: "A page to print or export as PDF" },
  { id: "resume", label: "Resume / CV", description: "Prints as a one-page resume" },
  { id: "bibliography", label: "Bibliography", description: "References with hanging indents" },
]);

const TEMPLATE_DETAILS = Object.freeze({
  capture: {
    frontmatter: [],
    headings: ["Capture", "Context", "Next"],
  },
  "class-note": {
    frontmatter: ["course:"],
    headings: ["Summary", "Key ideas", "Questions"],
  },
  "project-note": {
    frontmatter: ["project:"],
    headings: ["Summary", "Decisions", "Next actions"],
  },
  goal: {
    frontmatter: ["status: draft"],
    headings: ["Outcome", "Why", "Next steps"],
  },
  rule: {
    frontmatter: ["scope:", "applies_to: []", "status: proposed", "source: human"],
    headings: ["Rule", "Reason", "Examples"],
  },
  log: {
    frontmatter: [],
    headings: ["Entries", "Follow-up"],
  },
  transcript: {
    frontmatter: ["status: draft", "source:"],
    headings: ["Transcript", "Notes", "Actions"],
  },
  plan: {
    frontmatter: ["project:", "status: draft"],
    headings: ["Goal", "Status", "Build order", "Open"],
  },
  // Printable kinds: open Print (note header) to see them as paper and export a PDF.
  document: {
    frontmatter: ["layout: document"],
    headings: [],
    body: "Write here. Headings, lists, tables and **bold** all print.\n\nA line with just \\pagebreak starts a new page.\n",
  },
  resume: {
    frontmatter: ["layout: resume"],
    headings: [],
    title: "Your Name",
    body: [
      "City, ST · you@example.com · (555) 555-0100 · linkedin.com/in/you",
      "",
      "## Education",
      "",
      "**Doctor of Osteopathic Medicine**, College name | 2025 – 2029",
      "",
      "**B.S. in Biology**, University name | 2019 – 2023",
      "- Honors, GPA or relevant coursework",
      "",
      "## Experience",
      "",
      "**Research Assistant**, Lab or department | 2023 – 2025",
      "- What you did, and what came of it (numbers help)",
      "- A second accomplishment",
      "",
      "## Leadership & Service",
      "",
      "**Role**, Organization | 2024 – Present",
      "- The difference you made",
      "",
      "## Skills",
      "",
      "Languages · Lab techniques · Software",
      "",
      '<!-- The part after " | " prints on the right. Keep it to one page: Print shows where pages end. -->',
      "",
    ].join("\n"),
  },
  bibliography: {
    frontmatter: ["layout: bibliography", "citation-style: APA 7"],
    headings: [],
    title: "References",
    body: [
      "Author, A. A., & Author, B. B. (2024). Title of the article. *Journal Name, 12*(3), 45–67. https://doi.org/10.0000/example",
      "",
      "Author, C. C. (2023). *Title of the book* (2nd ed.). Publisher.",
      "",
      "Organization Name. (2022). *Title of the report*. https://example.org/report",
      "",
      "<!-- One reference per paragraph, A–Z by first author. They print with hanging indents, double spaced. -->",
      "",
    ].join("\n"),
  },
});

function localDate(now) {
  const date = now instanceof Date ? now : new Date(now);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function oneLineTitle(title, fallback) {
  return String(title || fallback)
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || fallback;
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

/** Turn a prompted note title into a safe cross-platform filename stem. */
export function noteFilenameStem(title) {
  let stem = String(title || "")
    .trim()
    .replace(/\.md$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/g, "");
  if (WINDOWS_RESERVED_NAME.test(stem)) stem = `_${stem}`;
  return stem;
}

/** Minimal frontmatter required by Vault-Schema for a generic note. */
export function blankNoteText(now = new Date()) {
  return `---\ntype: note\ndate: ${localDate(now)}\ntags: [type/note]\n---\n`;
}

/** App-shipped Markdown templates, in picker order. Returns fresh metadata objects. */
export function listNoteTemplates() {
  return NOTE_TEMPLATES.map((template) => ({ ...template }));
}

function templateStem(name) {
  return String(name || "")
    .trim()
    .replace(/\.md$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function labelFromFilename(name) {
  const stem = templateStem(name);
  if (!stem) return "Untitled";
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Parse a vault `_templates/*.md` file into picker metadata.
 * `body` is the insertable Markdown (content after optional frontmatter).
 * @param {string} name filename (e.g. `class-note.md`)
 * @param {string} text file contents
 * @returns {{ id: string, label: string, body: string }}
 */
export function parseTemplateFile(name, text) {
  const id = templateStem(name) || "template";
  const src = String(text || "").replace(/^\uFEFF/, "");
  const { fm, body } = splitFrontmatter(src);
  const title = parseFrontmatter(fm).title;
  const label =
    (typeof title === "string" && title.trim()) ||
    (Array.isArray(title) && title[0] && String(title[0]).trim()) ||
    labelFromFilename(name);
  return { id, label: String(label).trim(), body: body.replace(/^\n+/, "") };
}

/**
 * Overlay vault templates onto app defaults. Same `id` keeps the app slot but vault `label`/`body` win.
 * Vault-only ids are appended after the shipped list. Shipped template ids are never removed.
 * @param {readonly { id: string, label: string, description?: string }[]} appTemplates
 * @param {{ id: string, label: string, body: string }[]} vaultTemplates
 */
export function mergeVaultTemplates(appTemplates, vaultTemplates) {
  const byId = new Map();
  const order = [];
  for (const template of appTemplates || []) {
    if (!template?.id || byId.has(template.id)) continue;
    byId.set(template.id, { ...template });
    order.push(template.id);
  }
  const extra = [];
  for (const vault of vaultTemplates || []) {
    const id = vault?.id;
    if (!id) continue;
    const merged = { ...(byId.get(id) || { id }), ...vault, id, label: vault.label || byId.get(id)?.label || labelFromFilename(id) };
    if (!byId.has(id)) {
      extra.push(id);
    }
    byId.set(id, merged);
  }
  return [...order.map((id) => ({ ...byId.get(id) })), ...extra.map((id) => ({ ...byId.get(id) }))];
}

// Integrator (homeController): list the vault `_templates` folder, `parseTemplateFile` each `.md`,
// then pass `mergeVaultTemplates(listNoteTemplates(), vaultTemplates)` into the new-note picker.
// When a merged entry has `body`, insert that text; otherwise call `templateBody(id, …)` for shipped templates.

/** Build one app-shipped template. The filename remains the canonical note title. */
export function templateBody(id, { title = "", now = new Date(), project = "" } = {}) {
  const details = TEMPLATE_DETAILS[id];
  if (!details) throw new Error(`Unknown note template: ${id}`);
  const label = NOTE_TEMPLATES.find((template) => template.id === id)?.label || "Untitled";
  const frontmatter = details.frontmatter.map((line) => {
    if (line === "project:" && project) return `project: ${yamlString(project)}`;
    return line;
  });
  const fields = [`type: ${id}`, `date: ${localDate(now)}`, ...frontmatter, `tags: [type/${id}]`];
  if (details.body != null) {
    // The file name ("Resume 2026") isn't what prints on top: a resume starts with your name,
    // a bibliography with "References". A plain document uses the note's title.
    const heading = details.title || oneLineTitle(title, label);
    return `---\n${fields.join("\n")}\n---\n\n# ${heading}\n\n${details.body}`;
  }
  const headings = details.headings.map((heading) => `## ${heading}`).join("\n\n");
  return `---\n${fields.join("\n")}\n---\n\n# ${oneLineTitle(title, label)}\n\n${headings}\n`;
}

/** Convenience wrapper for the dedicated New plan command. */
export function planNoteText(options = {}) {
  return templateBody("plan", options);
}
