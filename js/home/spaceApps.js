/**
 * Folder apps (space.md): parse/write the marker note, fingerprint "looks like an app".
 */

import { baseName, parentRel } from "./homeModel.js";

const SPACE_NAME = "space.md";
const SUGGEST_DISMISS_KEY = "chromeLikePdf.home.spaceSuggestDismissed";

const ENTRY_NAMES = new Set(["dashboard.html", "index.html", "index.htm"]);

export function spaceMdRel(folderRel) {
  const folder = folderRel || "";
  return folder ? `${folder}/${SPACE_NAME}` : SPACE_NAME;
}

export function viewAbsRel(folderRel, view) {
  const v = String(view || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!v || v.split("/").some((p) => !p || p === "." || p === "..")) return "";
  const folder = folderRel || "";
  return folder ? `${folder}/${v}` : v;
}

/** Pull type/view from space.md frontmatter (minimal YAML). */
export function parseSpaceMd(text) {
  const raw = String(text || "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return null;
  const fm = m[1];
  const type = /(?:^|\n)type:\s*["']?([^\n"']+)/i.exec(fm)?.[1]?.trim() || "";
  const view = /(?:^|\n)view:\s*["']?([^\n"']+)/i.exec(fm)?.[1]?.trim() || "";
  if (type && type.toLowerCase() !== "space") return { type, view: view || "" };
  return { type: type || "space", view: view || "" };
}

export function buildSpaceMd(view, body = "") {
  const v = String(view || "").replace(/\\/g, "/");
  const note = String(body || "").trim();
  return `---\ntype: space\nview: ${v}\n---\n${note ? `\n${note}\n` : ""}`;
}

/** Patch or create space.md text with a new view (keeps body after frontmatter). */
export function patchSpaceMd(existing, view) {
  const raw = String(existing || "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)?$/.exec(raw);
  if (!m) return buildSpaceMd(view);
  let fm = m[1];
  if (/(?:^|\n)type:\s*/i.test(fm)) fm = fm.replace(/(^|\n)type:\s*[^\n]*/i, `$1type: space`);
  else fm = `type: space\n${fm}`;
  if (/(?:^|\n)view:\s*/i.test(fm)) fm = fm.replace(/(^|\n)view:\s*[^\n]*/i, `$1view: ${String(view || "").replace(/\\/g, "/")}`);
  else fm = `${fm.replace(/\s+$/, "")}\nview: ${String(view || "").replace(/\\/g, "/")}`;
  const rest = m[2] || "\n";
  return `---\n${fm.replace(/^\n+/, "").replace(/\n+$/, "")}\n---${rest.startsWith("\n") ? rest : `\n${rest}`}`;
}

export function clearSpaceView(existing) {
  const raw = String(existing || "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)?$/.exec(raw);
  if (!m) return "";
  let fm = m[1].replace(/(?:^|\n)view:\s*[^\n]*/gi, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!fm || !/(?:^|\n)type:\s*/i.test(fm)) return "";
  const rest = (m[2] || "").trim();
  if (!rest && /^type:\s*space$/i.test(fm.trim())) return "";
  return `---\n${fm}\n---${rest ? `\n\n${rest}\n` : "\n"}`;
}

function isEntryCandidate(name) {
  const n = String(name || "");
  const lower = n.toLowerCase();
  if (ENTRY_NAMES.has(lower)) return true;
  return /.+-dashboard\.html?$/i.test(n);
}

/**
 * Strong fingerprint at folder root only. files: { name, rel }[] for the whole tree or folder.
 */
export function fingerprintEntry(folderRel, files) {
  const folder = folderRel || "";
  const rootFiles = (files || []).filter((f) => parentRel(f.rel) === folder);
  const entries = rootFiles.filter((f) => isEntryCandidate(f.name));
  if (entries.length !== 1) return "";
  const names = new Set(rootFiles.map((f) => f.name.toLowerCase()));
  const hasState = names.has("state.json");
  const hasAppPair = names.has("app.js") && names.has("app.css");
  const hasHelper =
    (files || []).some((f) => {
      const rel = String(f.rel || "").replace(/\\/g, "/");
      const prefix = folder ? `${folder}/helper/` : "helper/";
      if (!rel.startsWith(prefix)) return false;
      const base = baseName(rel).toLowerCase();
      return /^launch-.*\.vbs$/.test(base) || /^start-.*\.bat$/.test(base);
    });
  if (!hasState && !hasAppPair && !hasHelper) return "";
  return entries[0].rel;
}

function dismissMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(SUGGEST_DISMISS_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

export function isSpaceSuggestDismissed(rootId, folderRel) {
  return Boolean(dismissMap()[`${rootId}:${folderRel || ""}`]);
}

export function dismissSpaceSuggest(rootId, folderRel) {
  const map = dismissMap();
  map[`${rootId}:${folderRel || ""}`] = true;
  try {
    localStorage.setItem(SUGGEST_DISMISS_KEY, JSON.stringify(map));
  } catch {
    /* best-effort */
  }
}

export { SPACE_NAME };
