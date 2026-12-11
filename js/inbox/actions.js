/**
 * The five triage actions (Inbox → Keep it, Add to a note, Make to-dos, File in a folder, Throw away)
 * and the undo stack. Pure logic over a vault-ops adapter, so a fake journal can test it.
 *
 * Adapter (`ops`), all paths relative to the vault:
 *   readText(rel) → string
 *   writeText(rel, text, { reason }) → void            edit an existing note (journaled)
 *   createFile(rel, text, { reason }) → void           new note, never overwrites (journaled)
 *   exists(rel) → boolean
 *   move(rel, destDirRel, { reason, companions }) → { toRel, companions }   never overwrites
 *   quarantine(rel, { reason, companions }) → { toRel, companions }         nothing is deleted
 *   keepRanks() → string[]                              `rank` of every card already in Keep/
 *
 * Rules: the original capture is never rewritten except for its frontmatter (`status`, `routed:`,
 * and for Keep the card fields); every action appends one `routed:` entry; every action takes the capture out of Inbox/ (Make to-dos and Add to a note file it in Sorted/); if a step fails the
 * earlier ones are put back.
 */
import { parseCaptureItem, parseHints, extractUrl } from "../capture/captureFormat.js";
import { appendRouted, readFrontmatter, setFields } from "../capture/frontmatter.js";
import { nextRank } from "./rank.js";
import { routedEntry } from "./trail.js";

export const KEEP_DIR = "Keep";
/** Where a capture goes once its to-dos or note section are made: out of the Inbox, still findable and linked. */
export const SORTED_DIR = "Sorted";
const KEEP_KINDS = new Set(["note", "list", "link", "photo", "file", "voice"]);
const INBOX_ATT = /^Inbox\/_attachments\/([^/]+)\/([^/]+)$/i;

const dirOf = (rel) => rel.slice(0, rel.lastIndexOf("/"));
const baseOf = (rel) => rel.slice(rel.lastIndexOf("/") + 1);
const stemOf = (rel) => baseOf(rel).replace(/\.md$/i, "");

/** What this capture can offer a Keep card as its `kind`. */
export function keepKindFor(kind) {
  return KEEP_KINDS.has(kind) ? kind : "note";
}

/** Preview (and other) files under `Inbox/_attachments/<id>/` named in the capture. */
export function previewAttachmentRels(text) {
  const { fm, body } = readFrontmatter(text);
  const found = new Set();
  const add = (p) => {
    const rel = String(p || "").replace(/\\/g, "/");
    if (INBOX_ATT.test(rel)) found.add(rel);
  };
  if (fm.image) add(fm.image);
  for (const m of String(body || "").matchAll(/!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) add(m[1]);
  return [...found];
}

/** Point every `Inbox/_attachments/…` path at `Keep/_attachments/…` (frontmatter and body). */
export function rewriteInboxAttachmentsToKeep(text) {
  return String(text || "").replace(/Inbox\/_attachments\//gi, "Keep/_attachments/");
}

/** The Keep card text for a capture: contract fields set, trail appended, body untouched. */
export function keepCardText(text, { ranks = [], now = new Date(), by = "human" } = {}) {
  const item = parseCaptureItem(text);
  const rank = nextRank(ranks);
  let out = setFields(text, {
    type: "keep-card",
    keep: true,
    kind: keepKindFor(item.kind),
    color: "plain",
    pinned: false,
    archived: false,
    labels: item.labels,
    rank,
    tags: null, // drop capture-only `tags: [type/capture]`; Keep cards do not use it
    privacy: null, // capture-only; Keep cards do not carry privacy
    date: null, // Keep cards use created / routed trail, not a calendar date field
  });
  // Contracts spell rank as a quoted fractional-index string (`rank: "a0"`).
  out = out.replace(/^rank:\s*.*$/m, `rank: ${JSON.stringify(rank)}`);
  out = appendRouted(out, routedEntry({ to: "Keep", as: "keep", by, now }));
  return out;
}

/** The body of a capture as a short Markdown block (for "Add to a note"). */
export function captureBlock(text, rel) {
  const item = parseCaptureItem(text, rel);
  const url = item.url || extractUrl(item.body.split("\n")[0] || "");
  const lines = [];
  lines.push(`## ${item.title.replace(/\n/g, " ")}`, "");
  if (url) lines.push(`[${item.title === url ? url : item.title}](${url})`, "");
  if (item.description && url) lines.push(`> ${item.description}`, "");
  if (item.why) lines.push(item.why, "");
  const body = item.body.split("\n").filter((l) => l.trim() && !(url && l.trim() === url)).join("\n");
  const own = item.why && body.trim() === item.why.trim() ? "" : body;
  if (own && own.trim() !== item.title) lines.push(own, "");
  lines.push(`Source: [[${rel.replace(/\.md$/i, "")}]]`);
  return lines.join("\n");
}

/** One `- [ ]` line per to-do in a capture: its unticked checklist lines, else its title. */
export function todoLinesFor(text, rel, { listId = "st", now = new Date(), lists = [] } = {}) {
  const item = parseCaptureItem(text, rel);
  const back = `[[${rel.replace(/\.md$/i, "")}]]`; // wherever the capture is now: Inbox/, or Keep/ after "Keep it"
  const raw = [];
  for (const line of item.body.split("\n")) {
    const m = /^\s*[-*]\s\[ \]\s+(.*\S)\s*$/.exec(line);
    if (m) raw.push(m[1]);
  }
  if (!raw.length) raw.push(item.title);
  const tagList = item.labels;
  return raw.map((t) => {
    const hints = parseHints(t, now, lists);
    // Shared parseQuickAdd (via parseHints) strips the day word; keep #tags that were not list ids.
    const title = (hints.title || t).trim() || t;
    const tags = [...new Set([...hints.labels, ...tagList])].filter((x) => !title.includes(`#${x}`));
    const day = hints.day ? ` 📅 ${hints.day}` : "";
    const tagText = tags.length ? ` ${tags.map((x) => `#${x}`).join(" ")}` : "";
    return `- [ ] ${title} (${back})${day}${tagText} [list:: ${listId}]`;
  });
}

function appendToNote(text, block) {
  const t = String(text || "").replace(/\s+$/, "");
  return `${t}${t ? "\n\n" : ""}${block}\n`;
}

async function rollback(steps) {
  for (const undo of steps.reverse()) {
    try {
      await undo();
    } catch {
      /* best effort: the journal still has the earlier text */
    }
  }
}

/**
 * Edit a capture's frontmatter (trail), then run `after`. A failure puts the text back.
 * @returns the original text for undo
 */
async function editCapture(ops, rel, mutate, reason) {
  const original = await ops.readText(rel);
  const next = mutate(original);
  await ops.writeText(rel, next, { reason });
  return { original, next };
}

function result(label, undo, extra = {}) {
  return { ok: true, label, undo, ...extra };
}

/** Keep it: edit into a Keep card, move preview pictures to Keep/_attachments/, then move the note into Keep/. */
export async function keepIt(ops, rel, { now = new Date(), by = "human" } = {}) {
  const reason = "inbox triage: keep it";
  const ranks = await ops.keepRanks();
  const beforeEdit = await ops.readText(rel);
  const attachments = previewAttachmentRels(beforeEdit);
  const { original } = await editCapture(
    ops,
    rel,
    (t) => rewriteInboxAttachmentsToKeep(keepCardText(t, { ranks, now, by })),
    reason,
  );
  const attMoved = [];
  let moved;
  try {
    for (const from of attachments) {
      if (!(await ops.exists(from))) continue;
      const destDir = dirOf(from.replace(/^Inbox\//i, "Keep/"));
      const one = await ops.move(from, destDir, { reason });
      attMoved.push({ from, to: one.toRel });
    }
    moved = await ops.move(rel, KEEP_DIR, { reason, companions: await companionsOf(ops, rel) });
  } catch (error) {
    await rollback([
      ...attMoved.map(({ from, to }) => () => ops.move(to, dirOf(from), { reason: `${reason} (put back)` })),
      () => ops.writeText(rel, original, { reason: `${reason} (put back)` }),
    ]);
    throw error;
  }
  return result(
    "Kept it",
    async () => {
      for (const a of [...attMoved].reverse()) {
        await ops.move(a.to, dirOf(a.from), { reason: `${reason} (undo)` });
      }
      return undoMove(ops, rel, moved, original, reason);
    },
    { to: moved.toRel, attachments: attMoved },
  );
}

/** File in a folder: record the trail, then move the capture there. */
export async function fileInFolder(ops, rel, destDirRel, { now = new Date(), by = "human" } = {}) {
  const reason = `inbox triage: file in ${destDirRel || "the vault root"}`;
  const { original } = await editCapture(ops, rel, (t) => appendRouted(t, routedEntry({ to: destDirRel || "/", as: "file", by, now })), reason);
  let moved;
  try {
    moved = await ops.move(rel, destDirRel, { reason, companions: await companionsOf(ops, rel) });
  } catch (error) {
    await rollback([() => ops.writeText(rel, original, { reason: `${reason} (put back)` })]);
    throw error;
  }
  return result(`Filed in ${destDirRel || "the vault root"}`, () => undoMove(ops, rel, moved, original, reason), { to: moved.toRel });
}

/** Throw away: record the trail (status archived), then move it to quarantine. Nothing is deleted. */
export async function throwAway(ops, rel, { now = new Date(), by = "human" } = {}) {
  const reason = "inbox triage: throw away";
  const { original } = await editCapture(
    ops,
    rel,
    (t) => appendRouted(t, routedEntry({ to: "Quarantine", as: "discard", by, now }), "archived"),
    reason,
  );
  let moved;
  try {
    moved = await ops.quarantine(rel, { reason, companions: await companionsOf(ops, rel) });
  } catch (error) {
    await rollback([() => ops.writeText(rel, original, { reason: `${reason} (put back)` })]);
    throw error;
  }
  return result("Thrown away (kept 30 days)", () => undoMove(ops, rel, moved, original, reason), { to: moved.toRel });
}

/** Add to a note: append the capture as a section (with a link back), record the trail, then move the capture out of the Inbox. */
export async function addToNote(ops, rel, noteRel, { now = new Date(), by = "human" } = {}) {
  const reason = `inbox triage: add to ${noteRel}`;
  const capture = await ops.readText(rel);
  const noteBefore = await ops.readText(noteRel);
  let original;
  try {
    ({ original } = await editCapture(ops, rel, (t) => appendRouted(t, routedEntry({ to: noteRel, as: "note", by, now })), reason));
  } catch (error) {
    await rollback([() => ops.writeText(rel, capture, { reason: `${reason} (put back)` })]);
    throw error;
  }
  let moved;
  try {
    moved = await ops.move(rel, SORTED_DIR, { reason, companions: await companionsOf(ops, rel) });
  } catch (error) {
    await rollback([() => ops.writeText(rel, original, { reason: `${reason} (put back)` })]);
    throw error;
  }
  // The link back points at where the capture lives now.
  const noteAfter = appendToNote(noteBefore, captureBlock(capture, moved.toRel));
  try {
    await ops.writeText(noteRel, noteAfter, { reason });
  } catch (error) {
    await rollback([() => undoMove(ops, rel, moved, original, `${reason} (put back)`)]);
    throw error;
  }
  return result(`Added to ${noteRel.replace(/\.md$/i, "")}`, async () => {
    const note = await ops.readText(noteRel);
    if (note !== noteAfter) return { ok: false, error: "The note changed since, so nothing was taken out of it." };
    await ops.writeText(noteRel, noteBefore, { reason: `${reason} (undo)` });
    return undoMove(ops, rel, moved, original, reason);
  }, { to: noteRel, movedTo: moved.toRel });
}

/**
 * Make to-dos: record the trail, move the capture out of the Inbox, then add `- [ ]` lines to a to-do note
 * (created when missing), each linking to where the capture now lives.
 * @param {{ noteRel: string, listId?: string, listName?: string }} dest
 */
export async function makeTodos(ops, rel, dest, { now = new Date(), by = "human" } = {}) {
  const reason = `inbox triage: make to-dos in ${dest.noteRel}`;
  const capture = await ops.readText(rel);
  const existed = await ops.exists(dest.noteRel);
  const before = existed ? await ops.readText(dest.noteRel) : "";
  let original;
  try {
    ({ original } = await editCapture(ops, rel, (t) => appendRouted(t, routedEntry({ to: dest.noteRel, as: "task", by, now })), reason));
  } catch (error) {
    await rollback([() => ops.writeText(rel, capture, { reason: `${reason} (put back)` })]);
    throw error;
  }
  let moved;
  try {
    moved = await ops.move(rel, SORTED_DIR, { reason, companions: await companionsOf(ops, rel) });
  } catch (error) {
    await rollback([() => ops.writeText(rel, original, { reason: `${reason} (put back)` })]);
    throw error;
  }
  const lines = todoLinesFor(capture, moved.toRel, { listId: dest.listId || "st", now });
  const after = existed ? appendToNote(before, lines.join("\n")) : `${lines.join("\n")}\n`;
  try {
    if (existed) await ops.writeText(dest.noteRel, after, { reason });
    else await ops.createFile(dest.noteRel, after, { reason });
  } catch (error) {
    await rollback([() => undoMove(ops, rel, moved, original, `${reason} (put back)`)]);
    throw error;
  }
  const count = lines.length;
  return result(`${count} to-do${count === 1 ? "" : "s"} added`, async () => {
    if (existed) {
      const note = await ops.readText(dest.noteRel);
      if (note !== after) return { ok: false, error: "The to-do note changed since, so nothing was taken out of it." };
      await ops.writeText(dest.noteRel, before, { reason: `${reason} (undo)` });
    } else {
      await ops.quarantine(dest.noteRel, { reason: `${reason} (undo)` });
    }
    return undoMove(ops, rel, moved, original, reason);
  }, { to: dest.noteRel, lines, movedTo: moved.toRel });
}

/** Same-stem files that travel with a capture (a PDF beside its note). */
async function companionsOf(ops, rel) {
  if (!ops.companions) return [];
  return (await ops.companions(rel)) || [];
}

/** Move a capture back where it was, then put its text back. */
async function undoMove(ops, fromRel, moved, original, reason) {
  const back = await ops.move(moved.toRel, dirOf(fromRel), {
    reason: `${reason} (undo)`,
    companions: (moved.companions || []).map((c) => c.toRel),
  });
  const landed = back.toRel;
  if (landed !== fromRel) {
    // The old name was taken in the meantime: the capture is back in the folder under a new name.
    await ops.writeText(landed, original, { reason: `${reason} (undo)` });
    return { ok: true, note: `Back in ${dirOf(fromRel)} as ${baseOf(landed)}.` };
  }
  await ops.writeText(fromRel, original, { reason: `${reason} (undo)` });
  return { ok: true };
}

/** The Z key: last action first. */
export function createUndoStack(limit = 50) {
  const stack = [];
  return {
    push(label, undo, meta = null) {
      stack.push({ label, undo, meta });
      if (stack.length > limit) stack.shift();
    },
    get size() {
      return stack.length;
    },
    peek() {
      return stack.length ? stack[stack.length - 1].label : "";
    },
    async undo() {
      const top = stack.pop();
      if (!top) return { ok: false, error: "Nothing to undo." };
      try {
        const res = await top.undo();
        if (res && res.ok === false) {
          stack.push(top);
          return res;
        }
        return { ok: true, label: top.label, note: res?.note || "", meta: top.meta };
      } catch (error) {
        stack.push(top);
        return { ok: false, error: error?.message || "Couldn't undo that." };
      }
    },
  };
}

