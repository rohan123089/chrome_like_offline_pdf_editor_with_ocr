/**
 * Note bundles: a Markdown note plus everything it links (other notes, PDFs, images), zipped with a
 * manifest so it opens complete in Obsidian, in this app, or in a browser via index.html.
 *
 * Layout inside the zip (format "ope-note-bundle" v1):
 *   <name>-bundle/manifest.json, index.html, <note>.md (all notes at the top level),
 *   pdfs/, images/, files/, html/<note>.html
 * Notes sit at the top level so every rewritten link is `pdfs/x.pdf#page=3`, never `../`.
 *
 * The main process collects and hashes the files (bundle-preview) and keeps the plan; the renderer
 * only sends back the rendered HTML pages by plan id (bundle-write), never file paths.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { crc32Update, writeZipStream, checkZipLimits } = require("./zipStore.cjs");
const { resolveNoteLink } = require("./noteFiles.cjs");
const { findVaultRoot } = require("./studyFiles.cjs");

const BUNDLE_FORMAT = "ope-note-bundle";
const BUNDLE_VERSION = 1;
const DEFAULT_DEPTH = 2;
const MAX_DEPTH = 5;
const NOTE_MAX_BYTES = 20 * 1024 * 1024;
const PAGE_MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 5000;
const PLAN_TTL_MS = 30 * 60 * 1000;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const URL_SCHEME = /^[a-z][\w+.-]*:/i;
const FOLDER_FOR = { note: "", pdf: "pdfs/", image: "images/", file: "files/" };

// ---------- link parsing (pure) ----------

const blank = (s) => s.replace(/[^\n]/g, " ");

/** Same-length copy of the note with frontmatter, code and comments blanked, so offsets still line up. */
function maskHidden(text) {
  return String(text || "")
    .replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, blank)
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|$(?![\s\S]))/gm, blank)
    .replace(/%%[\s\S]*?(?:%%|$(?![\s\S]))/g, blank)
    .replace(/<!--[\s\S]*?(?:-->|$(?![\s\S]))/g, blank)
    .replace(/(`+)[^`\n][\s\S]*?\1/g, blank);
}

/** Inside of [[...]] → target, subpath ("Heading" / "^block" / "page=3") and alias (as in obsidianMarkdown.js). */
function splitLinkInner(inner) {
  const raw = String(inner || "").replace(/\\\|/g, "|");
  const bar = raw.indexOf("|");
  const main = bar >= 0 ? raw.slice(0, bar) : raw;
  const alias = bar >= 0 ? raw.slice(bar + 1).trim() : "";
  const hash = main.indexOf("#");
  return {
    target: (hash >= 0 ? main.slice(0, hash) : main).trim(),
    sub: hash >= 0 ? main.slice(hash + 1).trim() : "",
    alias,
  };
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Every file link in a note with its position: [[t#sub|alias]], ![[...]], [label](t#sub "title"),
 * ![alt](t). Web links, in-note #anchors and anything in frontmatter, code or comments are left out.
 */
function linkSpans(text) {
  const src = String(text || "");
  const masked = maskHidden(src);
  const out = [];
  const part = (m, i) => (m.indices[i] ? src.slice(m.indices[i][0], m.indices[i][1]) : "");
  const wiki = /(!?)\[\[([^\]\n]+?)\]\]/dg;
  let m;
  while ((m = wiki.exec(masked))) {
    const parts = splitLinkInner(part(m, 2));
    if (!parts.target && !parts.sub) continue;
    out.push({ kind: "wiki", start: m.index, end: m.index + m[0].length, raw: part(m, 0), embed: m[1] === "!", ...parts });
  }
  const inWiki = (i) => out.some((l) => i >= l.start && i < l.end);
  const md = /(!?)\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(\s*(<[^>\n]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/dg;
  while ((m = md.exec(masked))) {
    if (inWiki(m.index)) continue;
    let href = part(m, 3);
    if (href.startsWith("<")) href = href.slice(1, -1);
    if (!href || href.startsWith("#") || URL_SCHEME.test(href)) continue;
    const hash = href.indexOf("#");
    out.push({
      kind: "md",
      start: m.index,
      end: m.index + m[0].length,
      raw: part(m, 0),
      embed: m[1] === "!",
      label: part(m, 2),
      target: safeDecode(hash >= 0 ? href.slice(0, hash) : href).trim(),
      sub: hash >= 0 ? safeDecode(href.slice(hash + 1)) : "",
      title: part(m, 4),
      alias: "",
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ---------- link text ----------

function encodeSegment(seg) {
  return encodeURIComponent(seg).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** `#page=3`, `#Heading%20Text`, `#^block`: readable, and safe inside a Markdown link. */
function encodeAnchor(sub) {
  return encodeURI(sub)
    .replace(/%5E/gi, "^")
    .replace(/[()#]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function bundleHref(bundlePath, sub = "") {
  const href = bundlePath.split("/").map(encodeSegment).join("/");
  return sub ? `${href}#${encodeAnchor(sub)}` : href;
}

function escapeLabel(s) {
  return String(s).replace(/([[\]\\])/g, "\\$1");
}

function wikiLabel(link) {
  if (link.alias) return link.alias;
  const sub = link.sub.replace(/^\^/, "");
  if (link.target && sub) return `${link.target} › ${sub}`;
  return link.target || sub;
}

/** The standard Markdown that replaces one link, given where its target sits in the bundle. */
function rewriteLink(link, targetPath, targetKind) {
  const href = bundleHref(targetPath, link.sub);
  if (link.kind === "md") return `${link.embed ? "!" : ""}[${link.label}](${href}${link.title || ""})`;
  if (link.embed && targetKind === "image") {
    // Obsidian sizes images with ![alt|300](…); keep a width alias that way.
    const name = path.basename(link.target);
    const alt = /^\d+(x\d+)?$/.test(link.alias) ? `${name}|${link.alias}` : link.alias || name;
    return `![${escapeLabel(alt)}](${href})`;
  }
  return `[${escapeLabel(wikiLabel(link))}](${href})`;
}

/** `[[#Heading]]` (a heading in the same note) as a standard in-page link. */
function rewriteSelfLink(link) {
  return `[${escapeLabel(wikiLabel(link))}](#${encodeAnchor(link.sub)})`;
}

// ---------- collecting ----------

function kindOf(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".md") return "note";
  if (ext === ".pdf") return "pdf";
  if (IMAGE_EXT.test(ext)) return "image";
  return "file";
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function isFile(p) {
  const st = await fs.promises.stat(p).catch(() => null);
  return Boolean(st?.isFile());
}

/** Where a link points: { path } | { self: true } | { reason: "missing" | "outside-vault" }. */
async function resolveTarget(fromPath, link, baseRoot) {
  const target = link.target;
  if (!target) return link.kind === "wiki" ? { self: true } : { reason: "missing" };
  const norm = target.replace(/\\/g, "/");
  if (/^[a-z]:/i.test(norm) || norm.startsWith("//")) return { reason: "outside-vault" };
  const parts = norm.split("/");
  if (parts.some((p) => /^[.\s]*\.\.[.\s]*$/.test(p))) {
    // Relative links like ../pdfs/x.pdf are fine while they stay inside the vault.
    if (parts.some((p) => p !== ".." && /^[.\s]*\.\.[.\s]*$/.test(p))) return { reason: "outside-vault" };
    const abs = path.resolve(path.dirname(fromPath), ...parts);
    if (!isInside(abs, baseRoot)) return { reason: "outside-vault" };
    return (await isFile(abs)) ? { path: abs } : { reason: "missing" };
  }
  let hit = await resolveNoteLink(fromPath, target, { quick: true });
  if (!hit && link.kind === "wiki" && !/\.md$/i.test(target)) hit = await resolveNoteLink(fromPath, `${target}.md`, { quick: true });
  return hit ? { path: hit.path } : { reason: "missing" };
}

function hashBuffer(buf) {
  return { sha256: crypto.createHash("sha256").update(buf).digest("hex"), crc: crc32Update(0, buf), size: buf.length };
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  let crc = 0;
  let size = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
    crc = crc32Update(crc, chunk);
    size += chunk.length;
  }
  return { sha256: hash.digest("hex"), crc, size };
}

function toPosix(p) {
  return p.split(path.sep).join("/");
}

/**
 * Walks the note's links (notes up to `depth` hops; PDFs, images and other files from any included
 * note unless `includeFiles` is false), hashes everything once, names files inside the bundle and
 * rewrites each note's links.
 */
async function collectBundle(notePath, { depth = DEFAULT_DEPTH, includeFiles = true } = {}) {
  if (!notePath || !/\.md$/i.test(String(notePath))) throw new Error("Only Markdown notes can be exported as a bundle.");
  const rootAbs = path.resolve(notePath);
  if (!(await isFile(rootAbs))) throw new Error("That note no longer exists.");
  const maxDepth = Math.max(0, Math.min(MAX_DEPTH, Number.isFinite(Number(depth)) ? Math.floor(Number(depth)) : DEFAULT_DEPTH));
  const vaultRoot = await findVaultRoot(rootAbs);
  const baseRoot = vaultRoot || path.dirname(rootAbs);

  /** key (lower-case abs path) → { abs, kind, depth?, text?, links? } in discovery order. */
  const files = new Map();
  const keyOf = (p) => path.resolve(p).toLowerCase();
  const add = (abs, kind, extra = {}) => {
    const key = keyOf(abs);
    if (files.has(key)) return files.get(key);
    if (files.size >= MAX_FILES) throw new Error(`This note links more than ${MAX_FILES} files; export a smaller set.`);
    const rec = { abs: path.resolve(abs), kind, ...extra };
    files.set(key, rec);
    return rec;
  };
  // A missing link searches the whole vault by name, so each distinct link is resolved once per folder.
  const resolved = new Map();
  const resolveOnce = (fromPath, link) => {
    const key = `${path.dirname(fromPath).toLowerCase()}\n${link.kind}\n${link.target}`;
    if (!resolved.has(key)) resolved.set(key, resolveTarget(fromPath, link, baseRoot));
    return resolved.get(key);
  };
  const queue = [add(rootAbs, "note", { depth: 0 })];
  while (queue.length) {
    const note = queue.shift();
    const st = await fs.promises.stat(note.abs);
    if (st.size > NOTE_MAX_BYTES) throw new Error(`“${path.basename(note.abs)}” is over 20 MB, too large to export as a note.`);
    note.text = await fs.promises.readFile(note.abs, "utf8");
    note.links = linkSpans(note.text);
    await Promise.all(note.links.map(async (link) => { link.res = await resolveOnce(note.abs, link); }));
    for (const link of note.links) {
      if (!link.res.path) continue;
      const kind = kindOf(link.res.path);
      const known = files.get(keyOf(link.res.path));
      if (known) continue;
      if (kind === "note") {
        if (note.depth + 1 <= maxDepth) queue.push(add(link.res.path, "note", { depth: note.depth + 1 }));
      } else if (includeFiles) {
        add(link.res.path, kind);
      }
    }
  }

  const records = [...files.values()];
  for (const rec of records) Object.assign(rec, { original: rec.kind === "note" ? hashBuffer(Buffer.from(rec.text, "utf8")) : await hashFile(rec.abs) });

  // Names inside the bundle: the original name, or name-<4 hex of its sha256> when that's taken.
  const taken = new Set();
  const renamed = [];
  for (const rec of records) {
    const folder = FOLDER_FOR[rec.kind];
    const ext = path.extname(rec.abs);
    const stem = path.basename(rec.abs, ext);
    let name = `${stem}${ext}`;
    if (taken.has(`${folder}${name}`.toLowerCase())) name = `${stem}-${rec.original.sha256.slice(0, 4)}${ext}`;
    for (let n = 2; taken.has(`${folder}${name}`.toLowerCase()); n += 1) name = `${stem}-${rec.original.sha256.slice(0, 4)}-${n}${ext}`;
    taken.add(`${folder}${name}`.toLowerCase());
    rec.bundlePath = `${folder}${name}`;
    rec.originalPath = toPosix(path.relative(baseRoot, rec.abs));
    if (name !== path.basename(rec.abs)) renamed.push({ originalPath: rec.originalPath, bundlePath: rec.bundlePath });
  }

  const links = [];
  const skipped = [];
  const seenSkip = new Set();
  for (const note of records.filter((r) => r.kind === "note")) {
    let out = "";
    let at = 0;
    for (const link of note.links) {
      let replacement = null;
      let href = null;
      let reason = link.res.reason || null;
      if (link.res.self) {
        replacement = rewriteSelfLink(link);
        href = `#${encodeAnchor(link.sub)}`;
      } else if (link.res.path) {
        const target = files.get(keyOf(link.res.path));
        if (target) {
          replacement = rewriteLink(link, target.bundlePath, target.kind);
          href = bundleHref(target.bundlePath, link.sub);
        } else reason = kindOf(link.res.path) === "note" ? "too-deep" : "notes-only";
      }
      out += note.text.slice(at, link.start) + (replacement ?? link.raw);
      at = link.end;
      links.push({ from: note.bundlePath, raw: link.raw, bundleHref: href });
      if (reason) {
        const key = `${note.bundlePath}\n${link.raw}`;
        if (!seenSkip.has(key)) {
          seenSkip.add(key);
          skipped.push({ from: note.bundlePath, raw: link.raw, reason });
        }
      }
    }
    note.data = Buffer.from(out + note.text.slice(at), "utf8");
    Object.assign(note, hashBuffer(note.data));
  }
  for (const rec of records.filter((r) => r.kind !== "note")) Object.assign(rec, rec.original);

  const rootStem = path.basename(rootAbs, path.extname(rootAbs));
  return {
    rootAbs,
    rootName: rootStem,
    bundleName: `${rootStem}-bundle`,
    root: records[0].bundlePath,
    depth: maxDepth,
    includeFiles: Boolean(includeFiles),
    vaultRoot,
    files: records.map((r) => ({
      bundlePath: r.bundlePath,
      originalPath: r.originalPath,
      kind: r.kind,
      size: r.size,
      sha256: r.sha256,
      crc: r.crc,
      abs: r.abs,
      data: r.kind === "note" ? r.data : null,
      htmlPath: r.kind === "note" ? htmlPathFor(r.bundlePath) : null,
    })),
    links,
    skipped,
    renamed,
    totalBytes: records.reduce((n, r) => n + r.size, 0),
  };
}

function htmlPathFor(noteBundlePath) {
  return `html/${noteBundlePath.replace(/\.md$/i, "")}.html`;
}

// ---------- writing ----------

/**
 * Zips a collected plan. `pages`: { "html/<note>.html": html } for notes in the plan, `indexHtml`:
 * the top-level page. Both are optional (Obsidian-only bundle without them).
 */
async function writeBundle(plan, destZip, { pages = {}, indexHtml = "", appVersion = "" } = {}) {
  const allowedPages = new Map(plan.files.filter((f) => f.htmlPath).map((f) => [f.htmlPath, f]));
  const generated = [];
  for (const [name, html] of Object.entries(pages || {})) {
    if (!allowedPages.has(name)) throw new Error(`Unexpected page in the bundle: ${name}`);
    if (typeof html !== "string") throw new Error("Bundle pages must be text.");
    const data = Buffer.from(html, "utf8");
    if (data.length > PAGE_MAX_BYTES) throw new Error(`The page for ${name} is too large.`);
    generated.push({ bundlePath: name, originalPath: null, kind: "page", data, ...hashBuffer(data) });
  }
  if (indexHtml) {
    if (typeof indexHtml !== "string") throw new Error("Bundle pages must be text.");
    const data = Buffer.from(indexHtml, "utf8");
    if (data.length > PAGE_MAX_BYTES) throw new Error("The bundle's index page is too large.");
    generated.unshift({ bundlePath: "index.html", originalPath: null, kind: "page", data, ...hashBuffer(data) });
  }
  const all = [...plan.files, ...generated];
  const manifest = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    createdAt: new Date().toISOString(),
    app: { name: "Kula", version: appVersion || "" },
    root: plan.root,
    depth: plan.depth,
    files: all.map((f) => ({ bundlePath: f.bundlePath, originalPath: f.originalPath, kind: f.kind, size: f.size, sha256: f.sha256 })),
    links: plan.links,
    skipped: plan.skipped,
    renamed: plan.renamed,
  };
  const prefix = `${plan.bundleName}/`;
  const entries = [
    { name: `${prefix}manifest.json`, data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
    ...all.map((f) => (f.data ? { name: prefix + f.bundlePath, data: f.data } : { name: prefix + f.bundlePath, filePath: f.abs, size: f.size, crc: f.crc })),
  ];
  checkZipLimits(entries.map((e) => ({ name: e.name, size: e.data ? e.data.length : e.size })));
  const written = await writeZipStream(destZip, entries);
  return { path: written.path, bytes: written.bytes, manifest };
}

// ---------- IPC ----------

/** What the renderer needs to confirm and render: counts, sizes, skipped links and note texts. */
function previewOf(planId, plan) {
  const counts = { notes: 0, pdfs: 0, images: 0, files: 0 };
  for (const f of plan.files) counts[{ note: "notes", pdf: "pdfs", image: "images", file: "files" }[f.kind]] += 1;
  return {
    planId,
    name: plan.rootName,
    bundleName: plan.bundleName,
    root: plan.root,
    depth: plan.depth,
    includeFiles: plan.includeFiles,
    inVault: Boolean(plan.vaultRoot),
    counts,
    totalBytes: plan.totalBytes,
    files: plan.files.map((f) => ({ bundlePath: f.bundlePath, kind: f.kind, size: f.size })),
    notes: plan.files.filter((f) => f.kind === "note").map((f) => ({ bundlePath: f.bundlePath, htmlPath: f.htmlPath, text: f.data.toString("utf8") })),
    skipped: plan.skipped,
    renamed: plan.renamed,
  };
}

/** Live preview plans (shared so Nook send can reuse the same inclusion set). */
const plans = new Map();

function prunePlans() {
  const now = Date.now();
  for (const [id, p] of plans) if (now - p.at > PLAN_TTL_MS) plans.delete(id);
}

function getPlan(planId) {
  prunePlans();
  const entry = plans.get(String(planId || ""));
  return entry ? entry.plan : null;
}

function releasePlan(planId) {
  return plans.delete(String(planId || ""));
}

function registerExportBundle({ getWindow } = {}) {
  const { app, dialog, ipcMain } = require("electron");

  ipcMain.handle("bundle-preview", async (_event, { notePath, depth, includeFiles = true } = {}) => {
    prunePlans();
    const plan = await collectBundle(notePath, { depth, includeFiles: includeFiles !== false });
    const planId = crypto.randomUUID();
    plans.set(planId, { at: Date.now(), plan });
    return previewOf(planId, plan);
  });

  ipcMain.handle("bundle-write", async (_event, { planId, pages, indexHtml } = {}) => {
    prunePlans();
    const entry = plans.get(String(planId || ""));
    if (!entry) throw new Error("This export expired. Start it again.");
    const { plan } = entry;
    const win = getWindow?.();
    const opts = {
      title: "Save note bundle",
      defaultPath: path.join(app.getPath("downloads"), `${plan.bundleName}.zip`),
      filters: [{ name: "Zip archive", extensions: ["zip"] }],
    };
    const pick = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (pick.canceled || !pick.filePath) return null;
    const dest = /\.zip$/i.test(pick.filePath) ? pick.filePath : `${pick.filePath}.zip`;
    const written = await writeBundle(plan, dest, { pages, indexHtml, appVersion: app.getVersion() });
    plans.delete(planId);
    return {
      path: written.path,
      bytes: written.bytes,
      fileCount: written.manifest.files.length,
      skipped: plan.skipped,
      renamed: plan.renamed,
    };
  });

  ipcMain.handle("bundle-cancel", (_event, planId) => plans.delete(String(planId || "")));
}

module.exports = {
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  maskHidden,
  linkSpans,
  bundleHref,
  encodeAnchor,
  rewriteLink,
  resolveTarget,
  collectBundle,
  writeBundle,
  previewOf,
  htmlPathFor,
  hashFile,
  getPlan,
  releasePlan,
  registerExportBundle,
};
