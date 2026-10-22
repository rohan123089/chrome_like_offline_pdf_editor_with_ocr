/**
 * Vault dictionary: the words Rohan's own notes use (note titles, aliases, tags, headings, bold
 * terms, wikilink targets), so the recorder can spell them right and link to those notes.
 *
 * - Only folders picked in a dialog here are read; the renderer never passes a path to scan.
 * - The scan is cached in userData/vocab.json by file mtime and size, so a rescan only re-reads
 *   notes that changed. "My words" are typed in by hand and kept in userData/vocab-settings.json.
 */
const fs = require("node:fs");
const path = require("node:path");
const { app, dialog, ipcMain } = require("electron");

const MAX_FILES = 20000;
const MAX_FILE_BYTES = 1.5 * 1024 * 1024;
const MAX_TERMS_PER_FILE = 300;
const MAX_TERMS_OUT = 6000;
const STALE_MS = 10 * 60 * 1000;
const SKIP_DIRS = new Set([".obsidian", ".trash", ".git", "node_modules", ".stfolder", ".stversions", ".sync", "dist"]);

const settingsPath = () => path.join(app.getPath("userData"), "vocab-settings.json");
const cachePath = () => path.join(app.getPath("userData"), "vocab.json");

const COMMON = new Set(
  "the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who boy did its let put say she too use that with have this will your from they know want been good much some time very when come here just like long make many more only over such take than them well were what about after again also back because before being below between both could does doing down during each even every first from further give going great having into itself last least little most must myself never next note notes often other ourselves own part people place point right same says should since small something still such their then there these thing things think those through today under until upon used using where which while whom whose why within without would year years yes yet page pages slide slides lecture lectures chapter section summary overview introduction review questions question answer answers example examples table figure objectives learning key points important general other misc todo done untitled".split(
    " ",
  ),
);
const GENERIC_HEADINGS = /^(notes?|summary|transcript|related|overview|introduction|intro|objectives?|learning objectives|key points|high-yield points|questions?|answers?|todo|to do|references?|sources?|links?|misc|other|tasks?|action items|decisions|discussion|agenda|attendees|next steps|contents?|table of contents)$/i;
const FACET_TAG = /^(type|source|status|flavor|topic-flavor|course|project)\//i;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) || fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

function readSettings() {
  const s = readJson(settingsPath(), {});
  return {
    folders: Array.isArray(s.folders) ? s.folders.filter((f) => typeof f === "string" && path.isAbsolute(f)) : [],
    myWords: Array.isArray(s.myWords) ? s.myWords.filter((w) => typeof w === "string") : [],
  };
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  writeJson(settingsPath(), next);
  return next;
}

/** A term as written in a note, without Markdown, or "" when it isn't worth keeping. */
function cleanTerm(raw) {
  const t = String(raw || "")
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_m, a, b) => b || a)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~=]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—:;,.(\s]+|[-–—:;,.\s]+$/g, "")
    .replace(/^\((.*)\)$/, "$1");
  if (t.length < 3 || t.length > 60) return "";
  if (!/[A-Za-z]/.test(t)) return "";
  if (/^[\d\s./:-]+$/.test(t)) return "";
  if (!t.includes(" ") && COMMON.has(t.toLowerCase())) return "";
  if (GENERIC_HEADINGS.test(t)) return "";
  return t;
}

function yamlList(fm, key) {
  const inline = new RegExp(`^${key}:\\s*\\[(.*)\\]\\s*$`, "mi").exec(fm);
  if (inline) return inline[1].split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  const single = new RegExp(`^${key}:[ \\t]*(\\S.*)$`, "mi").exec(fm);
  if (single && !single[1].startsWith("[")) return [single[1].trim().replace(/^["']|["']$/g, "")];
  const block = new RegExp(`^${key}:\\s*\\n((?:[ \\t]*-[^\\n]*\\n?)+)`, "mi").exec(fm);
  if (!block) return [];
  return block[1]
    .split("\n")
    .map((l) => l.replace(/^[ \t]*-\s*/, "").trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

/**
 * What one note contributes. Pure, for tests.
 * @returns {{ title: string, aliases: string[], tags: string[], headings: string[], bold: string[], links: string[] }}
 */
function extractNoteTerms(text, fileName) {
  const src = String(text || "").replace(/\r\n?/g, "\n");
  const fmMatch = /^---\n([\s\S]*?)\n(?:---|\.\.\.)\s*(?:\n|$)/.exec(src);
  const fm = fmMatch ? fmMatch[1] : "";
  const body = fmMatch ? src.slice(fmMatch[0].length) : src;
  const title = String(fileName || "").replace(/\.(md|markdown)$/i, "");
  const aliases = yamlList(fm, "aliases").map(cleanTerm).filter(Boolean);
  const tags = [...yamlList(fm, "tags"), ...[...body.matchAll(/(?:^|\s)#([A-Za-z][\w/-]{2,})/g)].map((m) => m[1])]
    .filter((t) => !FACET_TAG.test(t))
    .map((t) => cleanTerm(t.split("/").pop().replace(/[-_]+/g, " ")))
    .filter(Boolean);
  const headings = [];
  const bold = [];
  const links = [];
  let fence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const hm = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (hm) {
      const t = cleanTerm(hm[1]);
      if (t && t.split(" ").length <= 8) headings.push(t);
    }
    for (const m of line.matchAll(/\*\*([^*\n]{3,60})\*\*|__([^_\n]{3,60})__/g)) {
      const t = cleanTerm(m[1] || m[2]);
      if (t && t.split(" ").length <= 6) bold.push(t);
    }
    for (const m of line.matchAll(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
      const target = m[1].trim().split(/[\\/]/).pop();
      if (/\.(?!md$)[a-z0-9]{2,5}$/i.test(target)) continue;
      const t = cleanTerm(target.replace(/\.md$/i, ""));
      if (t) links.push(t);
    }
  }
  const uniq = (list) => [...new Set(list)].slice(0, MAX_TERMS_PER_FILE);
  return { title: cleanTerm(title) || title, aliases: uniq(aliases), tags: uniq(tags), headings: uniq(headings), bold: uniq(bold), links: uniq(links) };
}

const KIND_RANK = { mine: 0, title: 1, alias: 2, heading: 3, bold: 4, link: 5, tag: 6 };

/** Cached notes → { titles, terms } (each term once, its strongest kind and how many notes use it). */
function aggregate(files, myWords = []) {
  const titles = [];
  const terms = new Map();
  const add = (term, kind, notePath) => {
    const key = term.toLowerCase();
    const e = terms.get(key) || { term, kind, count: 0, path: notePath || "" };
    e.count += 1;
    if (KIND_RANK[kind] < KIND_RANK[e.kind]) {
      e.kind = kind;
      e.term = term;
      if (notePath) e.path = notePath;
    }
    terms.set(key, e);
  };
  for (const [notePath, f] of Object.entries(files || {})) {
    if (!f?.title) continue;
    titles.push({ title: f.title, aliases: f.aliases || [], path: notePath });
    add(f.title, "title", notePath);
    for (const a of f.aliases || []) add(a, "alias", notePath);
    for (const t of f.headings || []) add(t, "heading");
    for (const t of f.bold || []) add(t, "bold");
    for (const t of f.links || []) add(t, "link");
    for (const t of f.tags || []) add(t, "tag");
  }
  for (const w of myWords) {
    const t = String(w || "").trim();
    if (t) add(t, "mine");
  }
  const list = [...terms.values()].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || b.count - a.count || a.term.localeCompare(b.term));
  return { titles, terms: list.slice(0, MAX_TERMS_OUT) };
}

async function walk(dir, out, depth = 0) {
  if (out.length >= MAX_FILES || depth > 12) return;
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    if (e.name.startsWith(".") && e.isDirectory()) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) await walk(abs, out, depth + 1);
    } else if (e.isFile() && /\.(md|markdown)$/i.test(e.name)) out.push(abs);
  }
}

let scanning = null;
let lastScanAt = 0;

/** Re-reads changed notes under the picked folders; unchanged ones come from the cache. */
function rebuild() {
  if (scanning) return scanning;
  scanning = (async () => {
    const { folders } = readSettings();
    const old = readJson(cachePath(), {}).files || {};
    const files = {};
    const list = [];
    for (const f of folders) await walk(f, list);
    for (const abs of list) {
      const st = await fs.promises.stat(abs).catch(() => null);
      if (!st || st.size > MAX_FILE_BYTES) continue;
      const prev = old[abs];
      if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
        files[abs] = prev;
        continue;
      }
      const text = await fs.promises.readFile(abs, "utf8").catch(() => null);
      if (text == null) continue;
      files[abs] = { mtimeMs: st.mtimeMs, size: st.size, ...extractNoteTerms(text, path.basename(abs)) };
    }
    writeJson(cachePath(), { v: 1, builtAt: Date.now(), folders, files });
    lastScanAt = Date.now();
    return files;
  })().finally(() => {
    scanning = null;
  });
  return scanning;
}

function status() {
  const { folders, myWords } = readSettings();
  const cache = readJson(cachePath(), {});
  const files = cache.files || {};
  return {
    folders,
    myWords,
    fileCount: Object.keys(files).length,
    termCount: aggregate(files, myWords).terms.length,
    builtAt: cache.builtAt || 0,
    scanning: Boolean(scanning),
  };
}

/** Cached terms right away; a rescan starts in the background when the cache is old. */
function terms() {
  const { folders, myWords } = readSettings();
  const cache = readJson(cachePath(), {});
  if (folders.length && Date.now() - Math.max(lastScanAt, cache.builtAt || 0) > STALE_MS) rebuild().catch(() => {});
  return { ...aggregate(cache.files || {}, myWords), myWords };
}

async function setFolders(win, payload = {}) {
  const { folders } = readSettings();
  if (payload.remove) {
    writeSettings({ folders: folders.filter((f) => f !== payload.remove) });
  } else if (payload.add) {
    const result = await dialog.showOpenDialog(win || undefined, {
      title: "Folder of notes for the recorder's dictionary (e.g. your Obsidian vault)",
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths?.length) return status();
    const picked = path.resolve(result.filePaths[0]);
    if (!folders.includes(picked)) writeSettings({ folders: [...folders, picked] });
  }
  await rebuild().catch(() => {});
  return status();
}

function setWords(payload = {}) {
  const words = Array.isArray(payload.words) ? payload.words : String(payload.words || "").split("\n");
  writeSettings({ myWords: [...new Set(words.map((w) => String(w).trim()).filter((w) => w && w.length <= 80))].slice(0, 2000) });
  return status();
}

function registerVocabIndex({ getWindow } = {}) {
  ipcMain.handle("vocab-status", () => status());
  ipcMain.handle("vocab-set-folders", (_event, payload) => setFolders(getWindow?.(), payload));
  ipcMain.handle("vocab-set-words", (_event, payload) => setWords(payload));
  ipcMain.handle("vocab-rebuild", async () => {
    await rebuild().catch(() => {});
    return status();
  });
  ipcMain.handle("vocab-terms", () => terms());
}

module.exports = { registerVocabIndex, extractNoteTerms, aggregate, cleanTerm };
