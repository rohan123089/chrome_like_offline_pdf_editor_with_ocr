/**
 * Google Keep (Takeout) to Keep cards. Pure: takes the parsed JSON of each note, returns what to write.
 *
 * UNVERIFIED: the field names below come from Google's help page and open importers, not from a real export of
 * this account. Before this is trusted on his notes, run the dry run against a real Takeout folder (see
 * docs/keep-import-notes.md) and compare. Unknown fields are ignored, never guessed at.
 */
import { captureSlug, extractUrl, localCreatedIso } from "../../capture/captureFormat.js";
import { newCardText } from "../cardModel.js";
import { evenRanks } from "../rank.js";

/** Keep's colour names to the nearest tint (by hue; "nearest" is a judgement, see the doc). */
export const COLOR_MAP = {
  DEFAULT: "plain",
  WHITE: "plain",
  GRAY: "plain",
  GREY: "plain",
  RED: "rose",
  ORANGE: "blush",
  YELLOW: "butter",
  BROWN: "butter",
  GREEN: "sage",
  TEAL: "teal",
  BLUE: "sky",
  CERULEAN: "sky",
  DARK_BLUE: "sky",
  PURPLE: "lilac",
  PINK: "rose",
};

export function mapColor(name) {
  const key = String(name || "DEFAULT").toUpperCase().replace(/[\s-]+/g, "_");
  return COLOR_MAP[key] || "plain";
}

/** The notes the person treats as lists, by name (and any long checklist is offered too). */
const LIST_NAMES = [/^to\s*-?do(?:\s+list)?s?$/i, /^long\s*term\s+to\s*-?do(?:\s+list)?s?$/i, /^future\s+ideas$/i, /^app\s*[/\\-]?\s*tools?\s+ideas$/i];
const LONG_LIST = 40;

/** @returns {boolean} true when a note looks like one of his to-do lists, so the importer asks about it. */
export function guessTodoList(note) {
  const items = Array.isArray(note?.listContent) ? note.listContent.length : 0;
  if (!items) return false;
  const title = String(note.title || "").trim();
  return LIST_NAMES.some((re) => re.test(title)) || items >= LONG_LIST;
}

/** Does the note appear to carry a reminder? The export format is not documented for these, so any field that says so counts. */
export function hasReminder(note) {
  return Object.keys(note || {}).some((k) => /remind|alarm/i.test(k) && note[k] != null && !(Array.isArray(note[k]) && !note[k].length));
}

const usec = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The id a note keeps in `imported_from`, so a second import skips it. */
export function importedFrom(note, stem = "") {
  const created = usec(note?.createdTimestampUsec);
  if (created) return `keep:${created}`;
  const edited = usec(note?.userEditedTimestampUsec);
  if (edited) return `keep:e${edited}`;
  return `keep:f-${captureSlug(stem || note?.title || "note", 60)}`;
}

const isTrashed = (n) => n?.isTrashed === true;

function bodyFor(note, kind, attachmentLines) {
  const title = String(note.title || "").trim();
  const text = String(note.textContent || "").replace(/\r\n/g, "\n").trim();
  const lines = [];
  if (title) lines.push(title, "");
  if (kind === "list" || Array.isArray(note.listContent)) {
    const items = (note.listContent || []).filter((i) => i && String(i.text ?? "").trim() !== "");
    const open = items.filter((i) => !i.isChecked);
    const done = items.filter((i) => i.isChecked);
    for (const i of [...open, ...done]) lines.push(`- [${i.isChecked ? "x" : " "}] ${String(i.text).replace(/\s*\n\s*/g, " ").trim()}`);
    if (text) lines.push("", text);
  } else if (text) lines.push(text);
  for (const a of note.annotations || []) {
    if (a?.url && !text.includes(a.url)) lines.push("", [a.title, a.url].filter(Boolean).join(" "));
  }
  if (attachmentLines.length) lines.push("", ...attachmentLines);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function kindOf(note, files) {
  if (Array.isArray(note.listContent) && note.listContent.length) return "list";
  if (files.some((f) => /^image\//i.test(f.mime))) return "photo";
  if (files.some((f) => /^audio\//i.test(f.mime))) return "voice";
  if (files.length) return "file";
  const url = (note.annotations || []).find((a) => a?.url)?.url || extractUrl(note.textContent || "");
  return url ? "link" : "note";
}

const safeName = (name) => String(name || "file").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 120) || "file";

/**
 * One Takeout note to a card.
 * @param {object} note   the parsed JSON
 * @param {{ stem?: string, dir?: string, slug: string, rank?: string, todoList?: string|null }} opts
 *        slug: the file name (without .md) already chosen to be unique; todoList: a list id to put on each task, or null
 */
export function mapNote(note, opts = {}) {
  const { stem = "", slug, rank = "", todoList = null } = opts;
  const files = (note.attachments || [])
    .filter((a) => a && (a.filePath || a.filename))
    .map((a) => ({ from: String(a.filePath || a.filename), name: safeName(a.filePath || a.filename), mime: String(a.mimetype || a.mimeType || "") }));
  const kind = kindOf(note, files);
  const dir = `_attachments/${slug}`;
  const base = opts.dir ? `${opts.dir}/` : "";
  // vault-relative embeds, so the card still works after it moves to Keep/_archive/
  const attachmentLines = files.map((f) => (/^image\//i.test(f.mime) ? `![[Keep/${dir}/${f.name}]]` : `[[Keep/${dir}/${f.name}]]`));
  let body = bodyFor(note, kind, attachmentLines);
  if (todoList && kind === "list") body = body.replace(/^(\s*- \[[ xX]\] .*?)\s*$/gm, (_m, line) => `${line} [list:: ${todoList}]`);
  const created = usec(note.createdTimestampUsec) || usec(note.userEditedTimestampUsec);
  const extra = { imported_from: importedFrom(note, stem) };
  const url = (note.annotations || []).find((a) => a?.url);
  if (kind === "link") {
    const u = url?.url || extractUrl(note.textContent || "");
    if (u) extra.url = u;
    if (url?.title) extra.title = url.title;
    if (url?.description) extra.description = url.description;
  }
  const firstImage = files.find((f) => /^image\//i.test(f.mime));
  if (firstImage) extra.image = `Keep/${dir}/${firstImage.name}`;
  const firstOther = files.find((f) => !/^image\//i.test(f.mime));
  if (firstOther && kind === "file") extra.file = `Keep/${dir}/${firstOther.name}`;
  if (firstOther && kind === "voice") extra.audio = `Keep/${dir}/${firstOther.name}`;
  let text = newCardText({
    kind,
    color: mapColor(note.color),
    labels: (note.labels || []).map((l) => String(l?.name ?? l).trim()).filter(Boolean),
    rank,
    created: created ? localCreatedIso(new Date(created / 1000)) : "",
    source: "import",
    body: body || "",
    extra,
  });
  if (note.isPinned) text = text.replace("pinned: false", "pinned: true");
  if (note.isArchived) text = text.replace("archived: false", "archived: true");
  return {
    slug,
    kind,
    text,
    relPath: `Keep/${note.isArchived ? "_archive/" : ""}${slug}.md`,
    attachments: files.map((f) => ({ from: base + f.from, toRel: `Keep/${dir}/${f.name}` })),
    importedFrom: extra.imported_from,
  };
}

const orderKey = (n) => [n.isPinned ? 0 : 1, -usec(n.userEditedTimestampUsec || n.createdTimestampUsec)];

/**
 * What an import would do. Nothing is written here, so the same call serves the dry run.
 *
 * @param {{ stem: string, dir?: string, note: object }[]} sources   every note JSON found in the export
 * @param {{
 *   existingFrom?: Set<string>,      `imported_from` values already in the vault
 *   existingSlugs?: Set<string>,     file names already used in Keep/ (lower case, without .md)
 *   lists?: Record<string, { keep: boolean, listId?: string|null }>, answers per to-do list, keyed by importedFrom
 *   limit?: number,                  dry run: only the first N (after skips)
 *   rankAfter?: string,              highest rank already on the wall
 * }} opts
 */
export function planImport(sources, { existingFrom = new Set(), existingSlugs = new Set(), lists = {}, limit = 0, rankAfter = "" } = {}) {
  const summary = { total: sources.length, trashed: 0, duplicates: 0, empty: 0, reminders: [], todoLists: [], attachments: 0 };
  const live = [];
  const seen = new Set();
  for (const s of sources) {
    const note = s.note;
    if (!note || typeof note !== "object") continue;
    if (isTrashed(note)) {
      summary.trashed++;
      continue;
    }
    let from = importedFrom(note, s.stem);
    if (seen.has(from)) from = `${from}-${captureSlug(s.stem, 30)}`; // two notes with one timestamp: keep both
    const hasContent = String(note.title || "").trim() || String(note.textContent || "").trim() || (note.listContent || []).length || (note.attachments || []).length;
    if (!hasContent) {
      summary.empty++;
      continue;
    }
    if (existingFrom.has(from)) {
      summary.duplicates++;
      continue;
    }
    seen.add(from);
    live.push({ ...s, from });
  }
  live.sort((a, b) => {
    const [pa, ta] = orderKey(a.note);
    const [pb, tb] = orderKey(b.note);
    return pa - pb || ta - tb || (a.stem < b.stem ? -1 : 1);
  });
  const chosen = limit > 0 ? live.slice(0, limit) : live;
  const ranks = evenRanks(chosen.length, rankAfter);
  const taken = new Set(existingSlugs);
  const cards = chosen.map((s, i) => {
    const base = captureSlug(s.note.title || s.note.textContent || s.stem || "note", 50);
    let slug = base;
    for (let n = 2; taken.has(slug.toLowerCase()); n++) slug = `${base}-${n}`;
    taken.add(slug.toLowerCase());
    const isList = guessTodoList(s.note);
    const answer = lists[s.from];
    if (isList) summary.todoLists.push({ from: s.from, title: String(s.note.title || s.stem), items: s.note.listContent.length, answer: answer ? Boolean(answer.keep) : null });
    if (hasReminder(s.note)) summary.reminders.push(String(s.note.title || s.stem || slug));
    const card = mapNote(s.note, { stem: s.stem, dir: s.dir || "", slug, rank: ranks[i], todoList: answer?.keep ? answer.listId || null : null });
    card.importedFrom = s.from;
    card.text = card.text.replace(/^imported_from: .*$/m, `imported_from: ${s.from}`);
    summary.attachments += card.attachments.length;
    return card;
  });
  return { cards, summary };
}
