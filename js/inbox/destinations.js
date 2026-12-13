/**
 * Destinations ([[Capture]] "a destination is just a note that says what it accepts").
 * A destination is `Destinations/<Name>.md` with `type: destination`, `accepts`, `entry`.
 * A few starters are offered before their note exists; the note is made the first time something is sent.
 * Pure helpers plus `routeToDestination`, which follows the same rules as actions.js: the capture leaves
 * Inbox/ (into Sorted/), the trail gets one entry, every step is journaled through `ops`, undo puts it all back.
 */
import { localDate, parseCaptureItem } from "../capture/captureFormat.js";
import { appendRouted, readFrontmatter, yamlValue } from "../capture/frontmatter.js";
import { SORTED_DIR, captureBlock } from "./actions.js";
import { routedEntry } from "./trail.js";

export const DEST_DIR = "Destinations";

/** What a destination may accept. `any` takes everything. */
export const DEST_KINDS = ["note", "list", "link", "photo", "file", "voice", "remember", "any"];

export const STARTER_DESTINATIONS = [
  { name: "Things to remember", accepts: ["note", "remember"], entry: "append-line", as: "remember" },
  { name: "Reading list", accepts: ["link"], entry: "append-line", as: "reading" },
  { name: "Liked", accepts: ["link"], entry: "append-section", as: "liked" },
  { name: "Study questions", accepts: ["note", "link", "file"], entry: "append-line", as: "study" },
];

const dirOf = (rel) => rel.slice(0, rel.lastIndexOf("/"));
const safeName = (name) => String(name || "").replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export const destRel = (name) => `${DEST_DIR}/${safeName(name)}.md`;

/** Read one destination note. Returns null when it is not one. */
export function parseDestination(rel, text) {
  const { fm } = readFrontmatter(text);
  if (String(fm.type || "").toLowerCase() !== "destination") return null;
  const name = rel.split("/").pop().replace(/\.md$/i, "");
  const accepts = Array.isArray(fm.accepts) ? fm.accepts.map(String) : fm.accepts ? [String(fm.accepts)] : ["any"];
  const entry = ["append-line", "append-section"].includes(String(fm.entry)) ? String(fm.entry) : "append-line";
  return { name, rel, accepts, entry, as: String(fm.as || "") || accepts.find((a) => a !== "any") || "remember", exists: true };
}

/** Saved destinations plus any starter whose note does not exist yet. Saved ones win by name. */
export function mergeDestinations(saved) {
  const have = new Set(saved.map((d) => d.name.toLowerCase()));
  const starters = STARTER_DESTINATIONS.filter((s) => !have.has(s.name.toLowerCase())).map((s) => ({ ...s, rel: destRel(s.name), exists: false }));
  return [...saved, ...starters];
}

/** The note made for a new destination. */
export function destinationNoteText(dest, now = new Date()) {
  return [
    "---",
    "type: destination",
    "tags: [type/destination]",
    `accepts: ${yamlValue(dest.accepts || ["any"])}`,
    `entry: ${dest.entry || "append-line"}`,
    `as: ${yamlValue(dest.as || "remember")}`,
    `created: ${localDate(now)}`,
    "---",
    "",
    `# ${dest.name}`,
    "",
  ].join("\n");
}

export function acceptsKind(dest, kind) {
  return dest.accepts.includes("any") || dest.accepts.includes(kind) || (kind === "note" && dest.accepts.includes("remember"));
}

/** What gets added to the destination note for a capture. */
export function entryTextFor(dest, captureText, capturedRel, now = new Date()) {
  if (dest.entry === "append-section") return captureBlock(captureText, capturedRel);
  const item = parseCaptureItem(captureText, capturedRel);
  const link = `[[${capturedRel.replace(/\.md$/i, "")}]]`;
  const url = item.url ? ` ${item.url}` : "";
  const why = item.why ? ` — ${item.why.replace(/\s+/g, " ").trim()}` : "";
  return `- ${localDate(now)} ${item.title.replace(/\n/g, " ")}${url}${why} (${link})`;
}

function append(text, block) {
  const t = String(text || "").replace(/\s+$/, "");
  return `${t}${t ? "\n" : ""}${block}\n`;
}

async function undoMove(ops, fromRel, moved, original, reason) {
  const back = await ops.move(moved.toRel, dirOf(fromRel), { reason: `${reason} (undo)`, companions: (moved.companions || []).map((c) => c.toRel) });
  await ops.writeText(back.toRel, original, { reason: `${reason} (undo)` });
  return back.toRel === fromRel ? { ok: true } : { ok: true, note: `Back in ${dirOf(fromRel)} as ${back.toRel.split("/").pop()}.` };
}

/**
 * Send a capture to a destination: trail, move out of Inbox, then add the entry (making the destination note if needed).
 * @param {{ name: string, rel: string, accepts: string[], entry: string, as?: string }} dest
 */
export async function routeToDestination(ops, rel, dest, { now = new Date(), by = "human" } = {}) {
  const reason = `inbox triage: send to ${dest.name}`;
  const capture = await ops.readText(rel);
  const existed = await ops.exists(dest.rel);
  const before = existed ? await ops.readText(dest.rel) : destinationNoteText(dest, now);
  const withTrail = appendRouted(capture, routedEntry({ to: dest.name, as: dest.as || "remember", by, now }));
  await ops.writeText(rel, withTrail, { reason });
  let moved;
  try {
    moved = await ops.move(rel, SORTED_DIR, { reason, companions: ops.companions ? (await ops.companions(rel)) || [] : [] });
  } catch (error) {
    await ops.writeText(rel, capture, { reason: `${reason} (put back)` }).catch(() => {});
    throw error;
  }
  const after = append(before, entryTextFor(dest, capture, moved.toRel, now));
  try {
    if (existed) await ops.writeText(dest.rel, after, { reason });
    else await ops.createFile(dest.rel, after, { reason });
  } catch (error) {
    await undoMove(ops, rel, moved, capture, `${reason} (put back)`).catch(() => {});
    throw error;
  }
  return {
    ok: true,
    label: `Sent to ${dest.name}`,
    to: dest.rel,
    movedTo: moved.toRel,
    async undo() {
      if (existed) {
        const now2 = await ops.readText(dest.rel);
        if (now2 !== after) return { ok: false, error: `${dest.name} changed since, so nothing was taken out of it.` };
        await ops.writeText(dest.rel, before, { reason: `${reason} (undo)` });
      } else {
        await ops.quarantine(dest.rel, { reason: `${reason} (undo)` });
      }
      return undoMove(ops, rel, moved, capture, reason);
    },
  };
}
