/**
 * Where a recording is anchored (pure functions, no DOM):
 * - the one line the recorder adds to the note it was started from ("Recording: [[…]]");
 * - the typed-notes timeline: when each line of that note first appeared during the recording,
 *   so "Enhance my notes" can line the user's own notes up with what was being said;
 * - the course a note or PDF belongs to, from a "Medical School/<course>/" path.
 */

/** "Recording: [[Meeting - Recording 2026-10-09 2215]]" for the transcript file `fileName`. */
export function recordingLinkLine(fileName) {
  const base = String(fileName || "").replace(/\.md$/i, "");
  return base ? `Recording: [[${base}]]` : "";
}

function frontmatterEnd(lines) {
  if (lines[0]?.trim() !== "---") return 0;
  for (let i = 1; i < lines.length; i++) if (/^(---|\.\.\.)\s*$/.test(lines[i])) return i + 1;
  return 0;
}

/**
 * `md` with `line` under its first heading, or at the top after any frontmatter when it has none.
 * Unchanged when the line is already there. Nothing else in the note moves.
 */
export function insertLineAfterHeading(md, line) {
  const add = String(line || "").trim();
  const text = String(md ?? "").replace(/\r\n?/g, "\n");
  if (!add) return text;
  const lines = text.split("\n");
  if (lines.some((l) => l.trim() === add)) return text;
  const start = frontmatterEnd(lines);
  let fence = false;
  let heading = -1;
  for (let i = start; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    if (!fence && /^#{1,6}\s+\S/.test(lines[i])) {
      heading = i;
      break;
    }
  }
  if (heading >= 0) {
    const after = lines.slice(heading + 1);
    const rest = after[0]?.trim() === "" ? after.slice(1) : after;
    return [...lines.slice(0, heading + 1), "", add, ...(rest.length ? ["", ...rest] : [""])].join("\n");
  }
  const body = lines.slice(start);
  while (body.length && body[0].trim() === "") body.shift();
  const head = lines.slice(0, start);
  return [...head, ...(head.length ? [""] : []), add, ...(body.length ? ["", ...body] : [""])].join("\n");
}

const SKIP_LINE = /^(---|\.\.\.)$|^Recording: \[\[/;

function noteLines(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const body = lines.slice(frontmatterEnd(lines));
  return body.map((l) => l.trim()).filter((l) => l && !SKIP_LINE.test(l));
}

/**
 * The note's final lines, each with the recording time (seconds) it first appeared at.
 * Lines already there in the first snapshot (an agenda written before recording) have `pre: true`.
 * A line edited later counts from when its final wording first appeared.
 * @param {{ t: number, text: string }[]} snapshots in time order; the first is taken at the start
 * @returns {{ text: string, t: number, pre: boolean, heading: boolean }[]}
 */
export function typedNotesTimeline(snapshots) {
  const snaps = (snapshots || []).filter((s) => s && typeof s.text === "string");
  if (!snaps.length) return [];
  const firstSeen = new Map();
  snaps.forEach((snap, i) => {
    for (const line of noteLines(snap.text)) {
      if (!firstSeen.has(line)) firstSeen.set(line, { t: Number(snap.t) || 0, pre: i === 0 });
    }
  });
  const out = [];
  for (const line of noteLines(snaps[snaps.length - 1].text)) {
    const seen = firstSeen.get(line) || { t: Number(snaps[snaps.length - 1].t) || 0, pre: false };
    out.push({ text: line, t: seen.t, pre: seen.pre, heading: /^#{1,6}\s/.test(line) });
  }
  return out;
}

/** "Medical School/Endocrine/Lecture 4.pdf" → "Endocrine"; "" when the path isn't under a course. */
export function courseFromPath(p) {
  const m = /(?:^|[\\/])Medical School[\\/]([^\\/]+)[\\/]/i.exec(String(p || ""));
  return m ? m[1].trim() : "";
}

/** Same file, ignoring case and slash direction (Windows paths). */
export function samePath(a, b) {
  const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return Boolean(a) && norm(a) === norm(b);
}

/** True for the recorder's own notes (frontmatter `type: transcript`): never an anchor. */
export function isTranscriptNote(text) {
  return /^---\n(?:[^\n]*\n)*?type:\s*transcript\s*\n/.test(String(text || "").replace(/\r\n?/g, "\n").slice(0, 2000));
}
