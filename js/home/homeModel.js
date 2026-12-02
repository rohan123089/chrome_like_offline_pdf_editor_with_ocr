/**
 * Pure Home browser logic (no DOM): folder trees from a scan, path bar
 * collapsing, file grouping and filtering. Unit-tested in tests/home-model-tests.mjs.
 *
 * Scan shape: { name, rel, dirs: Node[], files: { name, rel, size, mtime }[] }
 * `rel` is "/"-separated and relative to the pinned folder ("" for the root).
 */

export const LETTER_GROUP_MIN = 40;
export const DENSE_FOLDER_MIN = 12;

const SKIP_DIRS = new Set(["node_modules", "$recycle.bin", "system volume information"]);

/** Default .kulaignore backup folders (mirrored from electron/kulaIgnore.cjs for the renderer). */
function isDefaultBackupDir(name) {
  const n = String(name || "");
  return n === "_Backups" || /^_backups/i.test(n);
}

export function isPdfName(name) {
  return /\.pdf$/i.test(String(name || ""));
}

export function isMdName(name) {
  return /\.md$/i.test(String(name || ""));
}

export function isTextName(name) {
  return /\.txt$/i.test(String(name || ""));
}

export function isJsonName(name) {
  return /\.json$/i.test(String(name || ""));
}

export function isYamlName(name) {
  return /\.ya?ml$/i.test(String(name || ""));
}

export function isTomlName(name) {
  return /\.toml$/i.test(String(name || ""));
}

export function isCsvName(name) {
  return /\.csv$/i.test(String(name || ""));
}

export function isHtmlName(name) {
  return /\.html?$/i.test(String(name || ""));
}

/** A note on Home: Markdown, plain text, JSON, YAML, TOML, or HTML (opens in the note viewer). Obsidian-only behavior keys off isMdName instead. */
export function isNoteName(name) {
  return isMdName(name) || isTextName(name) || isJsonName(name) || isYamlName(name) || isTomlName(name) || isCsvName(name) || isHtmlName(name);
}

export function isSyncthingTemp(name) {
  const n = String(name || "");
  return /^~syncthing~.*\.tmp$/i.test(n) || /^\.syncthing\..*\.tmp$/i.test(n);
}

/** Hidden, system and temp files Home never lists. */
export function isJunkFileName(name) {
  const n = String(name || "");
  return n.startsWith(".") || /^(desktop\.ini|thumbs\.db)$/i.test(n) || n.startsWith("~$") || /\.(tmp|crdownload|part|ope-tmp|swp)$/i.test(n) || isSyncthingTemp(n);
}

/** Anything that is neither a PDF nor a note: shown on Home, opened in its default app, never indexed or thumbnailed. */
export function isOtherName(name) {
  return !isPdfName(name) && !isNoteName(name) && !isJunkFileName(name);
}

export function isScanFileName(name) {
  return !isJunkFileName(name);
}

/** Short extension label for icon tiles: "DOCX", "PNG". */
export function extLabel(name) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ""));
  return m ? m[1].toUpperCase() : "FILE";
}

export function isHomeDocName(name) {
  return (isPdfName(name) || isNoteName(name)) && !isSyncthingTemp(name);
}

export function shouldSkipDir(name) {
  const n = String(name || "");
  return n.startsWith(".") || SKIP_DIRS.has(n.toLowerCase()) || isDefaultBackupDir(n);
}

const collator = typeof Intl !== "undefined"
  ? new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
  : null;

export function naturalCompare(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  return collator ? collator.compare(x, y) : x.localeCompare(y);
}

export function parentRel(rel) {
  const r = String(rel || "");
  const i = r.lastIndexOf("/");
  return i < 0 ? "" : r.slice(0, i);
}

export function baseName(rel) {
  const r = String(rel || "");
  const i = r.lastIndexOf("/");
  return i < 0 ? r : r.slice(i + 1);
}

/**
 * Sort and count a raw scan. Empty folders are kept so they stay visible. Adds `pdfCount` / `mdCount` (deep) to every folder.
 * @param {{ kinds?: ("pdf"|"md"|"other")[] }} [opts] which file kinds are shown
 */
export function prepareTree(raw, { kinds = ["pdf"] } = {}) {
  const wantPdf = kinds.includes("pdf");
  const wantMd = kinds.includes("md");
  const wantOther = kinds.includes("other");
  function visit(node) {
    const files = (node.files || [])
      .filter((f) => (wantPdf && isPdfName(f.name)) || (wantMd && isNoteName(f.name)) || (wantOther && isOtherName(f.name)))
      .slice()
      .sort((a, b) => naturalCompare(a.name, b.name));
    const dirs = (node.dirs || [])
      .map(visit)
      .sort((a, b) => naturalCompare(a.name, b.name));
    let pdfCount = 0;
    let mdCount = 0;
    let otherCount = 0;
    for (const f of files) {
      if (isPdfName(f.name)) pdfCount += 1;
      else if (isNoteName(f.name)) mdCount += 1;
      else otherCount += 1;
    }
    for (const d of dirs) {
      pdfCount += d.pdfCount;
      mdCount += d.mdCount;
      otherCount += d.otherCount;
    }
    return { name: node.name, rel: node.rel || "", dirs, files, pdfCount, mdCount, otherCount };
  }
  return visit(raw || { name: "", rel: "", dirs: [], files: [] });
}

/** Map of rel → folder node for O(1) navigation. */
export function indexTree(tree) {
  const map = new Map();
  (function walk(node) {
    map.set(node.rel, node);
    for (const d of node.dirs) walk(d);
  })(tree);
  return map;
}

/**
 * Follow a chain of folders that hold nothing but a single subfolder, so
 * "Year 2" → "Block 3" collapses into one tile "Year 2 / Block 3".
 */
export function compactChain(node) {
  const names = [node.name];
  let cur = node;
  while (cur.files.length === 0 && cur.dirs.length === 1) {
    cur = cur.dirs[0];
    names.push(cur.name);
  }
  return { node: cur, label: names.join(" / "), depth: names.length };
}

/**
 * Nearest folder that still exists for a remembered location. Falls back up
 * the path when a folder was renamed or removed since the last visit.
 */
export function resolveLocation(index, rel) {
  let r = String(rel || "");
  while (r && !index.has(r)) r = parentRel(r);
  return index.has(r) ? r : "";
}

/** Breadcrumb segments for a location, root first. */
export function pathSegments(rootName, rel) {
  const segs = [{ name: rootName, rel: "" }];
  const r = String(rel || "");
  if (!r) return segs;
  const parts = r.split("/");
  let acc = "";
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p;
    segs.push({ name: p, rel: acc });
  }
  return segs;
}

/**
 * Collapse the middle of a breadcrumb so at most `keep` segments stay visible.
 * The root and the last (keep - 1) segments are kept; the rest fold into an
 * ellipsis item that lists them.
 */
export function collapseSegments(segments, keep) {
  const k = Math.max(1, Math.floor(keep));
  if (segments.length <= k) return segments.map((s) => ({ type: "seg", ...s }));
  if (k === 1) {
    return [
      { type: "ellipsis", hidden: segments.slice(0, -1) },
      { type: "seg", ...segments[segments.length - 1] },
    ];
  }
  const tail = segments.slice(segments.length - (k - 1));
  const hidden = segments.slice(1, segments.length - (k - 1));
  return [
    { type: "seg", ...segments[0] },
    { type: "ellipsis", hidden },
    ...tail.map((s) => ({ type: "seg", ...s })),
  ];
}

/** Sibling folders of a location (the parent's subfolders), for the chip menu. */
export function siblingsOf(index, rel) {
  if (!rel) return [];
  const parent = index.get(parentRel(rel));
  return parent ? parent.dirs : [];
}

/** Every file at or below a folder, each tagged with its folder relative to `node`. */
export function collectDeep(node) {
  const out = [];
  const baseLen = node.rel ? node.rel.length + 1 : 0;
  (function walk(n) {
    const dirRel = n.rel.length >= baseLen ? n.rel.slice(baseLen) : "";
    for (const f of n.files) out.push({ ...f, dirRel });
    for (const d of n.dirs) walk(d);
  })(node);
  return out;
}

function queryTokens(q) {
  return String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
}

/** Case-insensitive match of every whitespace-separated token against name + folder. */
export function filterFiles(files, query) {
  const tokens = queryTokens(query);
  if (!tokens.length) return files;
  return files.filter((f) => {
    const hay = `${f.dirRel || ""} ${f.name}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

export function filterDirs(dirs, query) {
  const tokens = queryTokens(query);
  if (!tokens.length) return dirs;
  return dirs.filter((d) => {
    const hay = String(d.name).toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

export function letterOf(name) {
  const ch = String(name || "").trim().charAt(0).toUpperCase();
  return ch >= "A" && ch <= "Z" ? ch : "#";
}

const DAY = 86_400_000;

function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function timeBucket(mtime, now = Date.now()) {
  const today = startOfDay(now);
  if (mtime >= today) return "Today";
  if (mtime >= today - 6 * DAY) return "This week";
  if (mtime >= today - 30 * DAY) return "This month";
  return "Earlier";
}

const TIME_ORDER = ["Today", "This week", "This month", "Earlier"];

function sortFiles(files, sort) {
  const list = files.slice();
  if (sort === "time") list.sort((a, b) => (b.mtime || 0) - (a.mtime || 0) || naturalCompare(a.name, b.name));
  else list.sort((a, b) => naturalCompare(a.name, b.name));
  return list;
}

/**
 * Group files for display.
 * - deep: one group per subfolder (relative path), "In this folder" first.
 * - sort "time": Today / This week / This month / Earlier.
 * - sort "az": letter groups once there are at least LETTER_GROUP_MIN files.
 * @returns {{ key: string, label: string|null, letter?: string, files: object[] }[]}
 */
export function groupFiles(files, { sort = "az", deep = false, now = Date.now() } = {}) {
  if (!files.length) return [];
  if (deep) {
    const byDir = new Map();
    for (const f of files) {
      const k = f.dirRel || "";
      if (!byDir.has(k)) byDir.set(k, []);
      byDir.get(k).push(f);
    }
    const keys = [...byDir.keys()].sort((a, b) => {
      if (!a) return -1;
      if (!b) return 1;
      return naturalCompare(a, b);
    });
    return keys.map((k) => ({
      key: `dir:${k}`,
      label: k ? k.split("/").join(" / ") : "In this folder",
      files: sortFiles(byDir.get(k), sort),
    }));
  }
  if (sort === "time") {
    const buckets = new Map();
    for (const f of sortFiles(files, "time")) {
      const b = timeBucket(f.mtime || 0, now);
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(f);
    }
    return TIME_ORDER.filter((b) => buckets.has(b)).map((b) => ({ key: `time:${b}`, label: b, files: buckets.get(b) }));
  }
  const sorted = sortFiles(files, "az");
  if (sorted.length < LETTER_GROUP_MIN) return [{ key: "all", label: null, files: sorted }];
  const letters = new Map();
  for (const f of sorted) {
    const l = letterOf(f.name);
    if (!letters.has(l)) letters.set(l, []);
    letters.get(l).push(f);
  }
  const order = [...letters.keys()].sort((a, b) => (a === "#" ? -1 : b === "#" ? 1 : a.localeCompare(b)));
  return order.map((l) => ({ key: `letter:${l}`, label: l, letter: l, files: letters.get(l) }));
}

/** Stable hue (0-359) for a folder name, used for its tint. */
export function folderHue(name) {
  let h = 2166136261;
  const s = String(name || "").toLowerCase();
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

export function displayName(fileName) {
  return String(fileName || "").replace(/\.(pdf|md)$/i, "");
}

export function formatFileSize(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function formatWhen(ms, now = Date.now()) {
  const t = Number(ms) || 0;
  if (!t) return "";
  const diff = now - t;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (t >= startOfDay(now)) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * DAY) return `${Math.max(1, Math.round(diff / DAY))}d ago`;
  return new Date(t).toLocaleDateString();
}

export function countLabel(pdfCount, mdCount = 0, otherCount = 0) {
  const parts = [];
  if (pdfCount || (!mdCount && !otherCount)) parts.push(`${pdfCount} PDF${pdfCount === 1 ? "" : "s"}`);
  if (mdCount) parts.push(`${mdCount} note${mdCount === 1 ? "" : "s"}`);
  if (otherCount) parts.push(`${otherCount} other`);
  return parts.join(" · ");
}

/** @param {"all"|"pdf"|"md"|"other"} kind */
export function filterByKind(files, kind) {
  if (kind === "pdf") return files.filter((f) => isPdfName(f.name));
  if (kind === "md") return files.filter((f) => isNoteName(f.name));
  if (kind === "other") return files.filter((f) => isOtherName(f.name));
  return files;
}

/** Deep counts for a folder under the active kind filter. */
export function kindCounts(node, kind) {
  return {
    pdfCount: kind === "md" || kind === "other" ? 0 : node.pdfCount,
    mdCount: kind === "pdf" || kind === "other" ? 0 : node.mdCount,
    otherCount: kind === "pdf" || kind === "md" ? 0 : node.otherCount || 0,
  };
}

/* ---------- Quick-open fuzzy ranking ---------- */

function isBoundary(s, i) {
  if (i <= 0) return true;
  const prev = s[i - 1];
  const cur = s[i];
  if (/[\s/_\-.()[\],]/.test(prev)) return true;
  return /\d/.test(prev) !== /\d/.test(cur);
}

/** Chars of `token` in order inside one path segment ("b3" → "block 3"); 0 when absent. */
function subsequenceScore(token, path) {
  let best = 0;
  for (const seg of path.split("/")) {
    let si = 0;
    let first = -1;
    let gaps = 0;
    let boundaryHits = 0;
    for (const ch of token) {
      const at = seg.indexOf(ch, si);
      if (at < 0) {
        first = -2;
        break;
      }
      if (first === -1) first = at;
      else gaps += at - si;
      if (isBoundary(seg, at)) boundaryHits += 1;
      si = at + 1;
    }
    if (first < 0) continue;
    const score = Math.max(4, 30 + boundaryHits * 6 - gaps * 2 - (first > 0 && !isBoundary(seg, first) ? 10 : 0));
    best = Math.max(best, score);
  }
  return best;
}

/**
 * Optimal-string-alignment distance (insert, delete, substitute, swap two neighbours) between
 * `a` and `b`, or `max + 1` as soon as it can't be within `max`.
 */
export function editDistance(a, b, max = 2) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

/** Typos allowed for a typed token: none under 4 letters, 1 up to 6, then 2. */
function typoBudget(token) {
  return token.length < 4 ? 0 : token.length <= 6 ? 1 : 2;
}

/**
 * Misspelled token ("pharmocology", "cardoi") against the start of each word in `text`:
 * compares with the word's prefix of about the token's length. 0 when nothing is close.
 */
export function typoScore(token, text) {
  const max = typoBudget(token);
  if (!max) return 0;
  let best = 0;
  for (const word of String(text || "").toLowerCase().split(/[\s/_\-.()[\],]+/)) {
    if (word.length < token.length - max) continue;
    let d = max + 1;
    for (let len = token.length - max; len <= token.length + max; len += 1) {
      if (len < 1 || len > word.length) continue;
      d = Math.min(d, editDistance(token, word.slice(0, len), max));
      if (!d) break;
    }
    if (d <= max) best = Math.max(best, 24 - d * 8);
  }
  return best;
}

function tokenScore(token, name, path) {
  let i = name.indexOf(token);
  if (i >= 0) return 100 + (i === 0 ? 40 : isBoundary(name, i) ? 25 : 0);
  i = path.indexOf(token);
  if (i >= 0) return 55 + (isBoundary(path, i) ? 20 : 0);
  return subsequenceScore(token, path) || typoScore(token, path);
}

/**
 * Score an item for a quick-open query. Every whitespace-separated token must
 * hit the name or some folder on the path (substring, or in-order letters
 * within one folder name). Returns 0 for no match; higher is better.
 */
export function fuzzyScore(query, name, path = "") {
  const tokens = queryTokens(query);
  if (!tokens.length) return 1;
  const n = String(name || "").toLowerCase();
  const p = `${String(path || "").toLowerCase()}/${n}`;
  let total = 0;
  for (const t of tokens) {
    const s = tokenScore(t, n, p);
    if (!s) return 0;
    total += s;
  }
  // Every token matched: rank long paths lower, but never drop a real (if weak) match.
  return Math.max(1, total - Math.min(30, p.length / 8));
}

/**
 * Rank items `{ name, path, boost? }` for a query, best first.
 * `boost` (e.g. recency) breaks near-ties without overriding a better text match.
 */
export function rankFuzzy(items, query, limit = 50) {
  const scored = [];
  for (const item of items) {
    const s = fuzzyScore(query, item.name, item.path);
    if (s > 0) scored.push({ item, s: s + (item.boost || 0) });
  }
  scored.sort((a, b) => b.s - a.s || naturalCompare(a.item.name, b.item.name));
  return scored.slice(0, limit).map((x) => x.item);
}

/* ---------- Type-to-jump ---------- */

/**
 * Index of the item to jump to for a typed prefix. Repeating one letter
 * ("ccc") cycles through items starting with it; otherwise the first match at
 * or after `from` wins, wrapping around. -1 when nothing matches.
 */
export function jumpIndex(labels, buffer, from = 0) {
  const b = String(buffer || "").toLowerCase();
  if (!b || !labels.length) return -1;
  const n = labels.length;
  const start = Math.max(0, Math.min(n - 1, from));
  const repeated = b.length > 1 && [...b].every((c) => c === b[0]);
  const prefix = repeated ? b[0] : b;
  const offset = repeated || b.length === 1 ? 1 : 0;
  for (let k = 0; k < n; k += 1) {
    const i = (start + offset + k) % n;
    if (String(labels[i] || "").toLowerCase().startsWith(prefix)) return i;
  }
  return -1;
}

/* ---------- Markdown notes ---------- */

/** Split YAML frontmatter from the body. `fm` is the raw block ("" when absent). */
export function splitFrontmatter(text) {
  const s = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(s);
  if (!m) return { fm: "", body: s };
  return { fm: m[1] || "", body: s.slice(m[0].length) };
}

function unquote(v) {
  const t = String(v || "").trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

/** Just enough YAML for note metadata: scalars, inline [a, b] lists and "- item" lists. */
export function parseFrontmatter(fm) {
  const out = {};
  let listKey = null;
  for (const line of String(fm || "").split("\n")) {
    const item = /^\s+-\s+(.*)$/.exec(line) || (listKey && /^-\s+(.*)$/.exec(line));
    if (item && listKey) {
      out[listKey].push(unquote(item[1]));
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim();
    listKey = null;
    if (!val) {
      out[key] = [];
      listKey = key;
    } else if (val.startsWith("[") && val.endsWith("]")) {
      out[key] = val.slice(1, -1).split(",").map(unquote).filter(Boolean);
    } else {
      out[key] = unquote(val);
    }
  }
  return out;
}

/** Lowercased `type:` from a note's frontmatter, or "" (a `type:` line in the body doesn't count). */
export function frontmatterType(text) {
  const type = parseFrontmatter(splitFrontmatter(text).fm).type;
  return typeof type === "string" ? type.trim().toLowerCase() : "";
}

function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
  const seen = new Set();
  const tags = [];
  for (const t of list) {
    const tag = String(t || "").trim().replace(/^#/, "");
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      tags.push(tag);
    }
  }
  return tags;
}

/** Markdown inline syntax → plain text, for card excerpts. */
export function stripInlineMarkdown(line) {
  return String(line || "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]#|]+)(?:#[^\]]*)?\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)+/, "")
    .trim();
}

/**
 * Card metadata for a note: title (frontmatter `title`, else the first
 * "# heading", else the file name), the first two lines of text, and tags.
 */
export function parseMarkdownMeta(text, fileName) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const lines = body.split("\n");
  let title = typeof meta.title === "string" ? meta.title.trim() : "";
  let titleLine = -1;
  if (!title) {
    titleLine = lines.findIndex((l) => /^#\s+\S/.test(l));
    if (titleLine >= 0) title = stripInlineMarkdown(lines[titleLine].replace(/^#\s+/, "").replace(/\s+#+\s*$/, ""));
  }
  const excerpt = [];
  let inFence = false;
  for (let i = 0; i < lines.length && excerpt.length < 2; i += 1) {
    const raw = lines[i];
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || i === titleLine) continue;
    if (/^\s*(#{1,6}\s|\||-{3,}\s*$|\*{3,}\s*$|<!--|%%)/.test(raw)) continue;
    const plain = stripInlineMarkdown(raw);
    if (plain) excerpt.push(plain.length > 140 ? `${plain.slice(0, 139)}…` : plain);
  }
  return {
    title: title || displayName(fileName),
    excerpt,
    tags: normalizeTags(meta.tags ?? meta.tag),
    type: typeof meta.type === "string" ? meta.type.trim().toLowerCase().slice(0, 40) : "",
  };
}

/** "[[Note#Heading|Alias]]" inner text → { target, heading, alias }. */
export function parseWikilink(inner) {
  const s = String(inner || "");
  const bar = s.indexOf("|");
  const main = bar >= 0 ? s.slice(0, bar) : s;
  const alias = bar >= 0 ? s.slice(bar + 1).trim() : "";
  const hash = main.indexOf("#");
  const target = (hash >= 0 ? main.slice(0, hash) : main).trim();
  const heading = hash >= 0 ? main.slice(hash + 1).trim() : "";
  return { target, heading, alias };
}

/**
 * Resolve a wikilink target: path → id → unique name.
 * Path/suffix matching first; then `ids` map (id → rel); then unique basename.
 * Among several path matches the one closest to `fromRel` wins. Ambiguous bare
 * names return null unless `allowAmbiguous` is set (then the closest is used and
 * `ambiguous` is set on the result object form — see resolveWikilinkDetailed).
 * @param {{ name: string, rel: string }[]} files every file in the pinned folder
 * @param {{ aliases?: Map<string, string>, ids?: Map<string, string> }} [opts]
 * @returns {string|null} rel of the linked file
 */
export function resolveWikilink(target, files, fromRel = "", opts = {}) {
  const detailed = resolveWikilinkDetailed(target, files, fromRel, opts);
  return detailed?.rel || null;
}

/**
 * Same as resolveWikilink but surfaces ambiguity and id hits.
 * Bare-name ties: prefers the file closest to `fromRel` (Obsidian) and sets `ambiguous`
 * so the UI can warn / offer a picker — never silently invent a path without a candidate.
 * @returns {{ rel: string, via: "path"|"id"|"name"|"alias", ambiguous?: boolean, candidates?: string[] } | null}
 */
export function resolveWikilinkDetailed(target, files, fromRel = "", { aliases, ids } = {}) {
  const raw = String(target || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const t = raw.toLowerCase();
  if (!t) return null;
  if (ids?.has(raw) || ids?.has(t)) {
    const rel = ids.get(raw) || ids.get(t);
    if (rel) return { rel, via: "id" };
  }
  const hasExt = /\.[a-z0-9]{1,5}$/i.test(t) && (isPdfName(t) || isMdName(t));
  const full = hasExt ? t : `${t}.md`;
  const findFor = (want) =>
    files.filter((f) => {
      const rel = f.rel.toLowerCase();
      return want.includes("/") ? rel === want || rel.endsWith(`/${want}`) : f.name.toLowerCase() === want;
    });
  let matches = findFor(full);
  const segs = full.split("/");
  for (let drop = 1; !matches.length && drop < segs.length; drop++) matches = findFor(segs.slice(drop).join("/"));
  if (!matches.length) {
    const viaAlias = aliases?.get(t);
    return viaAlias ? { rel: viaAlias, via: "alias" } : null;
  }
  const fromDir = parentRel(fromRel).toLowerCase();
  const closeness = (rel) => {
    const dir = parentRel(rel).toLowerCase();
    if (dir === fromDir) return 0;
    const a = dir ? dir.split("/") : [];
    const b = fromDir ? fromDir.split("/") : [];
    let shared = 0;
    while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared += 1;
    return a.length + b.length - 2 * shared;
  };
  matches.sort((x, y) => closeness(x.rel) - closeness(y.rel) || x.rel.length - y.rel.length);
  const ambiguous = !full.includes("/") && matches.length > 1;
  return {
    rel: matches[0].rel,
    via: full.includes("/") ? "path" : "name",
    ...(ambiguous ? { ambiguous: true, candidates: matches.map((m) => m.rel) } : {}),
  };
}

/* ---------- Frecency ---------- */

const FRECENCY_BUCKETS = [
  [DAY, 100],
  [7 * DAY, 70],
  [30 * DAY, 40],
  [90 * DAY, 20],
];
const FRECENCY_OLD = 8;

/** Sum of per-open weights: today 100, this week 70, this month 40, 3 months 20, older 8. */
export function frecencyScore(opens, now = Date.now()) {
  let score = 0;
  for (const t of opens || []) {
    const age = now - t;
    const bucket = FRECENCY_BUCKETS.find(([max]) => age < max);
    score += bucket ? bucket[1] : FRECENCY_OLD;
  }
  return score;
}

/**
 * "Jump back in" for a folder: the most-used files anywhere below it, and its
 * busiest direct subfolders with how many files were opened this week.
 * @param {(file: object) => ({ opens?: number[], lastOpenedAt?: number }|null)} statsOf
 * @returns {{ files: { file, score, lastOpenedAt }[], folders: { dir, score, week, files }[] }}
 */
export function jumpBackIn(node, statsOf, { now = Date.now(), maxFiles = 6, maxFolders = 3 } = {}) {
  const weekAgo = now - 7 * DAY;
  const baseLen = node.rel ? node.rel.length + 1 : 0;
  const files = [];
  const folders = new Map();
  (function walk(n, top) {
    for (const f of n.files) {
      const s = statsOf(f);
      const score = frecencyScore(s?.opens, now);
      if (!score) continue;
      const lastOpenedAt = s.lastOpenedAt || Math.max(...s.opens);
      files.push({ file: { ...f, dirRel: n.rel.length >= baseLen ? n.rel.slice(baseLen) : "" }, score, lastOpenedAt });
      if (!top) continue;
      if (!folders.has(top.rel)) folders.set(top.rel, { dir: top, score: 0, week: 0, files: 0 });
      const agg = folders.get(top.rel);
      agg.score += score;
      agg.files += 1;
      if (s.opens.some((t) => t >= weekAgo)) agg.week += 1;
    }
    for (const d of n.dirs) walk(d, top || d);
  })(node, null);
  files.sort((a, b) => b.score - a.score || b.lastOpenedAt - a.lastOpenedAt);
  const folderList = [...folders.values()].sort((a, b) => b.score - a.score || naturalCompare(a.dir.name, b.dir.name));
  return { files: files.slice(0, maxFiles), folders: folderList.slice(0, maxFolders) };
}

/** Fraction read (0–1) from last page ÷ page count, or null when unknown. */
export function readingProgress(stats) {
  const pages = Number(stats?.pageCount) || 0;
  const last = Number(stats?.lastPage) || 0;
  if (!pages || !last) return null;
  return Math.max(0, Math.min(1, last / pages));
}

/* ---------- Drive copies in the tree ---------- */

/** "a\\b/c/" → "a/b/c"; null for empty paths or ones that climb out with "..". */
export function normalizeRel(rel) {
  const parts = String(rel || "").replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  if (!parts.length || parts.includes("..")) return null;
  return parts.join("/");
}

/**
 * Merge Drive copies into a prepared tree. A copy at the same path as a local
 * file marks that file `drive`; the rest become cloud-only files (`cloud`),
 * creating any folders they need. A copy whose fingerprint matches a local
 * file elsewhere is the same document, so it's left out.
 * @param {{ rel: string, size?: number, mtime?: number, fingerprint?: string, doc: object }[]} copies
 * @returns {{ tree: object, cloudCount: number, onDriveCount: number }}
 */
export function mergeDriveCopies(tree, copies, { localFps = new Set(), kinds = ["pdf", "md"] } = {}) {
  if (!copies?.length) return { tree, cloudCount: 0, onDriveCount: 0 };
  const clone = (n) => ({ name: n.name, rel: n.rel, files: n.files.slice(), dirs: n.dirs.map(clone) });
  const root = clone(tree);
  const dirs = new Map();
  (function walk(n) {
    dirs.set(n.rel, n);
    for (const d of n.dirs) walk(d);
  })(root);
  const ensureDir = (rel) => {
    if (dirs.has(rel)) return dirs.get(rel);
    const parent = ensureDir(parentRel(rel));
    const dir = { name: baseName(rel), rel, files: [], dirs: [] };
    parent.dirs.push(dir);
    dirs.set(rel, dir);
    return dir;
  };
  let cloudCount = 0;
  let onDriveCount = 0;
  const seen = new Set();
  for (const copy of copies) {
    const rel = normalizeRel(copy.rel);
    if (!rel || seen.has(rel.toLowerCase())) continue;
    seen.add(rel.toLowerCase());
    const name = baseName(rel);
    if (!((kinds.includes("pdf") && isPdfName(name)) || (kinds.includes("md") && isNoteName(name)))) continue;
    const dir = dirs.get(parentRel(rel));
    const i = dir ? dir.files.findIndex((f) => f.rel.toLowerCase() === rel.toLowerCase()) : -1;
    if (i >= 0) {
      dir.files[i] = { ...dir.files[i], drive: copy.doc };
      onDriveCount += 1;
      continue;
    }
    if (copy.fingerprint && localFps.has(copy.fingerprint)) continue;
    ensureDir(parentRel(rel)).files.push({ name, rel, size: Number(copy.size) || 0, mtime: Number(copy.mtime) || 0, cloud: copy.doc });
    cloudCount += 1;
  }
  return { tree: prepareTree(root, { kinds: [...new Set([...kinds, "other"])] }), cloudCount, onDriveCount };
}

/**
 * Quick-open rows for identical files (same fingerprint) fold into one, with
 * `copies` counting them. A local copy is preferred over a cloud-only one.
 */
export function collapseCopies(items) {
  const byFp = new Map();
  const out = [];
  for (const item of items) {
    if (!item.fingerprint) {
      out.push(item);
      continue;
    }
    const kept = byFp.get(item.fingerprint);
    if (!kept) {
      const row = { ...item, copies: 1 };
      byFp.set(item.fingerprint, row);
      out.push(row);
      continue;
    }
    const copies = kept.copies + 1;
    const better = kept.cloud ? !item.cloud : !item.cloud && (item.boost || 0) > (kept.boost || 0);
    if (better) {
      for (const k of Object.keys(kept)) delete kept[k];
      Object.assign(kept, item);
    }
    kept.copies = copies;
  }
  return out;
}

/* ---------- Keeping Drive small ---------- */

/**
 * Which Drive PDFs to move to the Drive trash. Only copies that also exist
 * locally on this device qualify, oldest use first; notes are never listed.
 * - "auto": just enough to get back under the cap.
 * - "manual": everything unused for `maxAgeDays`, then more if still over the cap.
 * @param {{ id: string, size?: number, lastUsed?: number, hasLocal: boolean }[]} docs
 */
export function planDriveEviction(docs, { capBytes, maxAgeDays = 60, now = Date.now(), mode = "auto" } = {}) {
  const sizeOf = (d) => Number(d.size) || 0;
  const totalBytes = docs.reduce((sum, d) => sum + sizeOf(d), 0);
  const candidates = docs.filter((d) => d.hasLocal).sort((a, b) => (a.lastUsed || 0) - (b.lastUsed || 0));
  const evict = new Set();
  let afterBytes = totalBytes;
  if (mode === "manual") {
    for (const d of candidates) {
      if (now - (d.lastUsed || 0) <= maxAgeDays * DAY) continue;
      evict.add(d);
      afterBytes -= sizeOf(d);
    }
  }
  for (const d of candidates) {
    if (afterBytes <= capBytes) break;
    if (evict.has(d)) continue;
    evict.add(d);
    afterBytes -= sizeOf(d);
  }
  return { evict: [...evict], totalBytes, afterBytes };
}

/* ---------- One pinned folder across devices ---------- */

/**
 * Pair unlinked local pinned folders with folders another device listed in
 * Drive's roots.json, by name (case-insensitive). A remote id already used by
 * a local folder is never claimed twice.
 * @param {{ id: string, name: string, linkId?: string }[]} localRoots
 * @param {{ id: string, name: string }[]} remoteRoots
 * @returns {{ localId: string, remoteId: string, name: string }[]}
 */
export function matchRootLinks(localRoots, remoteRoots) {
  const claimed = new Set(localRoots.map((r) => r.linkId || r.id));
  const out = [];
  for (const local of localRoots) {
    if (local.linkId) continue;
    const name = String(local.name || "").trim().toLowerCase();
    const remote = remoteRoots.find((r) => r.id !== local.id && !claimed.has(r.id) && String(r.name || "").trim().toLowerCase() === name);
    if (!remote) continue;
    claimed.add(remote.id);
    out.push({ localId: local.id, remoteId: remote.id, name: remote.name });
  }
  return out;
}

/** roots.json after this device adds its folders (by canonical id); newest name wins. */
export function mergeRootLists(remoteRoots, localRoots, { device = "", now = new Date().toISOString() } = {}) {
  const byId = new Map((remoteRoots || []).filter((r) => r?.id).map((r) => [r.id, { ...r }]));
  let changed = false;
  for (const local of localRoots) {
    const id = local.linkId || local.id;
    const prev = byId.get(id);
    const devices = new Set(prev?.devices || []);
    if (device) devices.add(device);
    if (prev && prev.name === local.name && devices.size === (prev.devices || []).length) continue;
    byId.set(id, { id, name: local.name, devices: [...devices], updatedAt: now });
    changed = true;
  }
  return { roots: [...byId.values()], changed };
}

/* ---------- Text search inside files ---------- */

/** Bump when extraction or tokenizing changes so every file gets re-indexed. */
export const TEXT_INDEX_VERSION = 1;
const WORD_RE = /[\p{L}\p{N}]+/gu;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const MAX_TERM_LEN = 40;

/** Lowercase word tokens of a query ("IL-6 receptor" → ["il", "6", "receptor"]). */
export function searchTokens(query) {
  return [...new Set(String(query || "").toLowerCase().match(WORD_RE) || [])];
}

/** Every distinct word in some texts as " w1 w2 … ", so a word-prefix test is one `includes(" " + token)`. */
export function termsOf(texts, maxTerms = 40000) {
  const seen = new Set();
  outer: for (const text of texts) {
    for (const w of String(text || "").toLowerCase().match(WORD_RE) || []) {
      seen.add(w.length > MAX_TERM_LEN ? w.slice(0, MAX_TERM_LEN) : w);
      if (seen.size >= maxTerms) break outer;
    }
  }
  return seen.size ? ` ${[...seen].join(" ")} ` : " ";
}

/** True when every token starts some word of the document. */
export function docMatchesTerms(terms, tokens) {
  return tokens.length > 0 && tokens.every((t) => terms.includes(` ${t}`));
}

/** Lowercase without shifting character positions (a few characters lengthen when lowercased). */
function lowerSameLength(text) {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let out = "";
  for (const c of text) {
    const l = c.toLowerCase();
    out += l.length === c.length ? l : c;
  }
  return out;
}

function isWordStart(lower, i) {
  return i === 0 || !WORD_CHAR_RE.test(lower[i - 1]);
}

/** Positions where `token` starts a word. */
function wordStarts(lower, token, from = 0, to = lower.length, max = Infinity) {
  const out = [];
  let i = lower.indexOf(token, from);
  while (i >= 0 && i < to && out.length < max) {
    if (isWordStart(lower, i)) out.push(i);
    i = lower.indexOf(token, i + 1);
  }
  return out;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Snippet around [at, at+len) as segments, marking every query-word hit inside it. */
function snippetSegments(text, lower, tokens, at, len, context) {
  let start = Math.max(0, at - context);
  let end = Math.min(text.length, at + len + Math.round(context * 1.4));
  if (start > 0) {
    const sp = text.indexOf(" ", start);
    if (sp >= 0 && sp < at) start = sp + 1;
  }
  if (end < text.length) {
    const sp = text.lastIndexOf(" ", end);
    if (sp > at + len) end = sp;
  }
  const marks = [[at, at + len]];
  for (const t of tokens) for (const i of wordStarts(lower, t, start, end, 20)) marks.push([i, Math.min(end, i + t.length)]);
  marks.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const m of marks) {
    const last = merged[merged.length - 1];
    if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
    else merged.push([...m]);
  }
  const segments = [];
  let pos = start;
  for (const [a, b] of merged) {
    if (a > pos) segments.push({ text: text.slice(pos, a), hit: false });
    segments.push({ text: text.slice(a, b), hit: true });
    pos = b;
  }
  if (pos < end) segments.push({ text: text.slice(pos, end), hit: false });
  if (start > 0) segments.unshift({ text: "…", hit: false });
  if (end < text.length) segments.push({ text: "…", hit: false });
  return segments;
}

/**
 * Best pages of a document for a query. Pages holding every word rank first,
 * the exact phrase ranks higher still. Each hit carries snippet segments
 * `{ text, hit }` for highlighting. `pages[i]` is page i + 1 (or line i + 1 of a note).
 */
export function findPageHits(pages, query, { limit = 3, context = 60 } = {}) {
  const tokens = searchTokens(query);
  if (!tokens.length) return { hits: [], pageCount: 0, phrase: false };
  const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
  const phraseRe = tokens.length > 1 ? new RegExp(`(?<![\\p{L}\\p{N}])${tokens.map(escapeRegExp).join("[^\\p{L}\\p{N}]+")}`, "u") : null;
  const scored = [];
  let fullPages = 0;
  pages.forEach((raw, i) => {
    if (!raw) return;
    const text = String(raw).replace(/\s+/g, " ");
    const lower = lowerSameLength(text);
    let found = 0;
    let anchorToken = null;
    let anchorAt = -1;
    let first = Infinity;
    let last = -1;
    for (const t of tokens) {
      const at = wordStarts(lower, t, 0, lower.length, 1)[0];
      if (at == null) continue;
      found += 1;
      first = Math.min(first, at);
      last = Math.max(last, at);
      if (anchorToken == null || t.length > anchorToken.length) {
        anchorToken = t;
        anchorAt = at;
      }
    }
    if (!found) return;
    const all = found === tokens.length;
    if (all) fullPages += 1;
    const phrase = phraseRe && all ? phraseRe.exec(lower) : null;
    const repeats = wordStarts(lower, longest, 0, lower.length, 10).length;
    const near = all && tokens.length > 1 ? Math.max(0, 20 - Math.floor((last - first) / 10)) : 0;
    const score = found * 10 + (all ? 50 : 0) + (phrase ? 40 : 0) + near + repeats;
    const at = phrase ? phrase.index : anchorAt;
    const len = phrase ? phrase[0].length : anchorToken.length;
    scored.push({ page: i + 1, score, all, phrase: Boolean(phrase), text, lower, at, len });
  });
  scored.sort((a, b) => b.score - a.score || a.page - b.page);
  const hits = scored.slice(0, limit).map((s) => ({
    page: s.page,
    score: s.score,
    all: s.all,
    phrase: s.phrase,
    segments: snippetSegments(s.text, s.lower, tokens, s.at, s.len, context),
  }));
  return { hits, pageCount: fullPages || scored.length, phrase: scored.some((s) => s.phrase) };
}

/** Pages (1-based) with almost no selectable text — scanned images, usually. */
export function sparsePages(pages, minChars = 25) {
  const out = [];
  pages.forEach((t, i) => {
    if (String(t || "").replace(/\s+/g, "").length < minChars) out.push(i + 1);
  });
  return out;
}

/** A PDF where at least half the pages have no real text layer. */
export function looksScanned(pages) {
  return pages.length > 0 && sparsePages(pages).length / pages.length >= 0.5;
}

/* ---------- Native Map mode (treemap) ---------- */

/**
 * Bytes + last touch + open-score for a folder node (deep). `statsOf(file)` may
 * return `{ opens?, lastOpenedAt? }` or null.
 */
export function rollupNode(node, statsOf, now = Date.now()) {
  let bytes = 0;
  let lastTouch = 0;
  let score = 0;
  for (const f of node.files || []) {
    bytes += Number(f.size) || 0;
    const s = typeof statsOf === "function" ? statsOf(f) : null;
    const opened = Number(s?.lastOpenedAt) || (s?.opens?.length ? Math.max(...s.opens) : 0) || 0;
    const mtime = Number(f.mtime) || 0;
    lastTouch = Math.max(lastTouch, opened, mtime);
    score += frecencyScore(s?.opens, now);
  }
  for (const d of node.dirs || []) {
    const child = rollupNode(d, statsOf, now);
    bytes += child.bytes;
    lastTouch = Math.max(lastTouch, child.lastTouch);
    score += child.score;
  }
  return { bytes, lastTouch, score };
}

/**
 * Direct children of a folder as Map cells. Empty folders still get a tiny
 * weight so they stay visible. `metric`: "size" (default) or "recency".
 */
export function mapChildren(node, statsOf, { now = Date.now(), kind = "all", query = "", metric = "size" } = {}) {
  const q = String(query || "").trim();
  const dirs = (q ? filterDirs(node.dirs || [], q) : node.dirs || []).map((d) => {
    const roll = rollupNode(d, statsOf, now);
    return {
      kind: "dir",
      name: d.name,
      rel: d.rel,
      bytes: roll.bytes,
      lastTouch: roll.lastTouch,
      score: roll.score,
      pdfCount: d.pdfCount || 0,
      mdCount: d.mdCount || 0,
      otherCount: d.otherCount || 0,
    };
  });
  let files = (node.files || []).map((f) => ({ ...f, dirRel: "" }));
  files = filterByKind(files, kind);
  if (q) files = filterFiles(files, q);
  const fileItems = files.map((f) => {
    const s = typeof statsOf === "function" ? statsOf(f) : null;
    const opened = Number(s?.lastOpenedAt) || (s?.opens?.length ? Math.max(...s.opens) : 0) || 0;
    const mtime = Number(f.mtime) || 0;
    return {
      kind: "file",
      name: f.name,
      rel: f.rel,
      bytes: Number(f.size) || 0,
      lastTouch: Math.max(opened, mtime),
      score: frecencyScore(s?.opens, now),
      file: f,
    };
  });
  const items = [...dirs, ...fileItems];
  for (const it of items) {
    const sizeW = Math.max(it.bytes, 1);
    const recencyW = Math.max(it.score, 1) + Math.max(0, it.lastTouch ? Math.round((it.lastTouch - (now - 90 * DAY)) / DAY) : 0);
    it.weight = metric === "recency" ? Math.max(recencyW, 1) : sizeW;
  }
  return items;
}

/** Distinct hues so neighboring Map boxes stay readable (not name-hash pastels). */
export const MAP_HUES = [12, 32, 48, 72, 98, 128, 158, 178, 198, 218, 248, 278, 308, 328, 348, 8];

export function mapHue(index) {
  return MAP_HUES[Math.abs(Number(index) || 0) % MAP_HUES.length];
}

/** 0–1 brightness from lastTouch among siblings (recent = bright). */
export function mapBrightness(lastTouch, minTouch, maxTouch) {
  const t = Number(lastTouch) || 0;
  if (!(maxTouch > minTouch)) return t ? 0.88 : 0.55;
  const n = (t - minTouch) / (maxTouch - minTouch);
  return Math.max(0.48, Math.min(1, 0.48 + 0.52 * n));
}

/**
 * Folder mosaic for Map: every box is a real folder. Softens size so one huge
 * folder doesn’t erase the rest; floors tiny folders so they stay clickable.
 */
export function prepareMapItems(items) {
  const list = (items || [])
    .filter((it) => it.kind === "dir")
    .map((it) => ({ ...it, weight: Math.max(Number(it.weight) || 0, 1) }))
    .sort((a, b) => b.weight - a.weight || naturalCompare(a.name, b.name));
  if (!list.length) return [];
  const softened = list.map((it, i) => ({
    ...it,
    colorIndex: i,
    layoutWeight: Math.pow(it.weight, 0.65),
  }));
  const peak = Math.max(...softened.map((it) => it.layoutWeight), 1);
  const floor = peak * 0.045;
  return softened.map((it) => ({ ...it, layoutWeight: Math.max(it.layoutWeight, floor) }));
}

/**
 * Files for the Map strip under the folder mosaic — equal square tiles, sorted
 * by the same metric (size / recent), with distinct colors. No “Other” bucket.
 */
export function prepareMapFiles(items) {
  return (items || [])
    .filter((it) => it.kind === "file")
    .map((it) => ({ ...it, weight: Math.max(Number(it.weight) || 0, 1) }))
    .sort((a, b) => b.weight - a.weight || naturalCompare(a.name, b.name))
    .map((it, i) => ({ ...it, colorIndex: i }));
}

/** Abstract map board height grows with folder count so many folders can stack. */
export function mapBoardHeight(folderCount, baseH = 640) {
  const n = Math.max(0, Number(folderCount) || 0);
  if (n <= 8) return baseH;
  return Math.min(1600, baseH + Math.ceil((n - 8) / 3) * 120);
}

/**
 * Squarified treemap (Bruls): lay each row against the *short* side of the
 * remaining rectangle. On a wide board that means the biggest box sits on the
 * left and the rest stack beside it — not full-width horizontal bands.
 */
export function layoutTreemap(items, width, height) {
  const boxW = Number(width) || 0;
  const boxH = Number(height) || 0;
  if (!items?.length || !(boxW > 0) || !(boxH > 0)) return [];
  const prepared = items
    .map((it) => {
      const layoutWeight = Math.max(Number(it.layoutWeight ?? it.weight) || 0, 0);
      return { ...it, layoutWeight };
    })
    .filter((it) => it.layoutWeight > 0)
    .sort((a, b) => b.layoutWeight - a.layoutWeight);
  if (!prepared.length) return [];
  const total = prepared.reduce((s, n) => s + n.layoutWeight, 0);
  const area = boxW * boxH;
  const nodes = prepared.map((n) => ({ ...n, _a: (n.layoutWeight / total) * area }));
  const out = [];

  function worst(row, len) {
    if (!row.length || !(len > 0)) return Infinity;
    const s = row.reduce((sum, n) => sum + n._a, 0);
    let min = Infinity;
    let max = 0;
    for (const n of row) {
      min = Math.min(min, n._a);
      max = Math.max(max, n._a);
    }
    const s2 = s * s;
    const len2 = len * len;
    return Math.max((len2 * max) / s2, s2 / (len2 * min));
  }

  /** Place a row against the short side of the remaining rect. */
  function flush(row, x, y, w, h) {
    const s = row.reduce((sum, n) => sum + n._a, 0);
    if (w >= h) {
      // Wide remaining → vertical strip on the left (items stack top→bottom).
      const rowW = s / h;
      let cy = y;
      for (const n of row) {
        const ch = n._a / rowW;
        out.push({ ...n, x, y: cy, w: rowW, h: ch });
        cy += ch;
      }
      return { x: x + rowW, y, w: w - rowW, h };
    }
    // Tall remaining → horizontal band on top (items sit left→right).
    const rowH = s / w;
    let cx = x;
    for (const n of row) {
      const cw = n._a / rowH;
      out.push({ ...n, x: cx, y, w: cw, h: rowH });
      cx += cw;
    }
    return { x, y: y + rowH, w, h: h - rowH };
  }

  function squarify(list, x, y, w, h) {
    if (!list.length || !(w > 1) || !(h > 1)) return;
    const side = Math.min(w, h);
    const row = [list[0]];
    let i = 1;
    while (i < list.length) {
      const next = list[i];
      if (worst(row, side) >= worst([...row, next], side)) {
        row.push(next);
        i += 1;
      } else break;
    }
    const rem = flush(row, x, y, w, h);
    const rest = list.slice(i);
    if (rest.length) squarify(rest, rem.x, rem.y, rem.w, rem.h);
  }

  squarify(nodes, 0, 0, boxW, boxH);
  return out;
}
