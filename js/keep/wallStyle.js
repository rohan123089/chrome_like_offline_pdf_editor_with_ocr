/**
 * How the wall looks, kept in the vault note Keep/_wall.md (type: keep-page) so the phone and Claude see the same.
 * Pure: no DOM, no files. Light or dark and the accent colour stay with the app's own look (Settings).
 */
import { splitFile, parseProps, setProps } from "./cardModel.js";

export const BACKGROUNDS = ["plain", "dots", "grid"];
export const SIZES = ["compact", "comfortable", "large"];
export const WALL_REL = "Keep/_wall.md";
export const DEFAULT_STYLE = { background: "plain", size: "comfortable" };
/** Narrowest a column gets before the wall drops a column, per size. */
export const MIN_COL_BY_SIZE = { compact: 200, comfortable: 240, large: 300 };

/** Is this path the wall's own note (and not a card)? */
export const isWallPath = (p) => /(?:^|[\\/])Keep[\\/]_wall\.md$/i.test(String(p || ""));

export function parseStyle(text) {
  const props = parseProps(splitFile(text).lines);
  return {
    background: BACKGROUNDS.includes(props.background) ? props.background : DEFAULT_STYLE.background,
    size: SIZES.includes(props.size) ? props.size : DEFAULT_STYLE.size,
  };
}

/** The note's new text. A missing note starts as `type: keep-page`. Other lines are left as they were. */
export function styleText(prev, changes) {
  const base = prev && String(prev).trim() ? String(prev) : "---\ntype: keep-page\n---\n";
  const clean = {};
  if (changes.background !== undefined && BACKGROUNDS.includes(changes.background)) clean.background = changes.background;
  if (changes.size !== undefined && SIZES.includes(changes.size)) clean.size = changes.size;
  return setProps(base, clean);
}

// ---- pages: named walls, each with its own note (Keep/_page-<id>.md) and its own style ----
// The first page ("Keep wall", id "") keeps its style in Keep/_wall.md. A card says which page it is on with
// `page: <id>`; a card with no page, or one whose page note is gone, is on the first page.
export const PAGE_PREFIX = "_page-";
export const DEFAULT_PAGE_NAME = "Keep wall";
export const PAGE_COLORS = ["butter", "blush", "sage", "sky", "lilac", "teal", "rose"];

/** "" for _wall.md, the page id for _page-<id>.md, null for any other path. */
export function pageIdOfPath(p) {
  const base = String(p || "").split(/[\\/]/).pop() || "";
  const inKeep = /(?:^|[\\/])Keep[\\/][^\\/]+$/i.test(String(p || ""));
  if (!inKeep) return null;
  if (base.toLowerCase() === "_wall.md") return "";
  const m = /^_page-([a-z0-9][a-z0-9-]*)\.md$/i.exec(base);
  return m ? m[1].toLowerCase() : null;
}

/** A short file-safe id from a page name ("Renal study" -> "renal-study"). */
export function pageSlug(name) {
  const s = String(name || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "page";
}

export const pageRel = (id) => (id ? `Keep/${PAGE_PREFIX}${id}.md` : WALL_REL);

export function parsePage(text, id = "") {
  const props = parseProps(splitFile(text).lines);
  const name = typeof props.name === "string" && props.name.trim() ? props.name.trim().slice(0, 60) : id ? id : DEFAULT_PAGE_NAME;
  return {
    id,
    name,
    color: PAGE_COLORS.includes(props.color) ? props.color : "",
    created: typeof props.created === "string" ? props.created : props.created ? String(props.created) : "",
    ...parseStyle(text),
  };
}

/** The page note's new text. A missing note starts as `type: keep-page`. */
export function pageText(prev, changes) {
  let text = styleText(prev, changes);
  const more = {};
  if (changes.name !== undefined) more.name = String(changes.name).replace(/\s+/g, " ").trim().slice(0, 60);
  if (changes.color !== undefined) more.color = PAGE_COLORS.includes(changes.color) ? changes.color : undefined;
  if (changes.created !== undefined) more.created = changes.created;
  if (Object.keys(more).length) text = setProps(text, more);
  return text;
}
