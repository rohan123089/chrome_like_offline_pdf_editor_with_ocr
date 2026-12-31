#!/usr/bin/env node
// Files Claude artifacts into a Kula vault as plain .md notes. No AI, no network calls, no dependencies.
//
//   (no arguments)       Claude Code hook: reads the PostToolUse payload on stdin
//   import <list.json>   file a list of artifacts
//   tidy                 sort whatever is sitting in Artifacts/Unsorted
//
// The link matching, title order and "never fail a turn" rule are adapted from
// chrismessina/raycast-claude-artifacts @ 3f5dd71 (MIT, see THIRD-PARTY.md).
// Changed: Node instead of bash/jq/perl, one note per artifact instead of a JSON
// index, sorting rules, and matching of old and new link formats.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const CONFIG = path.join(CLAUDE_DIR, 'artifacts-to-kula.json');
const LOG = path.join(CLAUDE_DIR, 'artifacts-to-kula.log');
const FOLDER = 'Artifacts', UNSORTED = 'Unsorted', DUPLICATES = 'Duplicates';
const INDEX = 'All artifacts.md', RULES = 'Sorting rules.md';

// Loose on purpose: Claude has changed the ID format before.
const LINK = /https:\/\/claude\.ai\/(?:code\/)?artifact\/([A-Za-z0-9_-]{16,64})/;

const log = (m) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch {} };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// A link ends in either the UUID or the same UUID in base58. Return one ID for both.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function artifactId(url) {
  const tail = LINK.exec(url || '')?.[1];
  if (!tail) return null;
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tail)) return tail.toLowerCase();
  let n = 0n;
  for (const c of tail) { const i = B58.indexOf(c); if (i < 0) return tail; n = n * 58n + BigInt(i); }
  const h = n.toString(16).padStart(32, '0');
  return h.length === 32 ? h.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : tail;
}

// ---- notes ----
const unquote = (v) => { v = v.trim(); if (v.startsWith('"')) { try { return JSON.parse(v); } catch {} } return v.replace(/^(['"])(.*)\1$/, '$2'); };
function readNote(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) { const f = /^([\w-]+):\s*(.*)$/.exec(line); if (f) fields[f[1]] = unquote(f[2]); }
  return { file, fields, head: m[1], body: text.slice(m[0].length) };
}
// Change only the named frontmatter lines; everything else in the note stays as it was.
function setFields(note, changes) {
  let lines = note.head.split(/\r?\n/);
  for (const [k, v] of Object.entries(changes)) {
    if (v == null || v === '') continue;
    const line = `${k}: ${k === 'title' ? JSON.stringify(v) : v}`;
    const i = lines.findIndex((l) => l.startsWith(`${k}:`));
    if (i < 0) lines.push(line); else lines[i] = line;
    note.fields[k] = v;
  }
  const head = lines.join('\n');
  if (head === note.head.replace(/\r\n/g, '\n')) return;
  note.head = head;
  write(note.file, `---\n${head}\n---\n${note.body}`);
}
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${process.pid}-${Date.now()}.tmp`);
  fs.writeFileSync(tmp, text);
  try { fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
function allNotes(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { recursive: true }).map(String)
    .filter((f) => f.endsWith('.md') && f !== INDEX && f !== RULES && !f.startsWith(DUPLICATES))
    .map((f) => { try { return readNote(path.join(root, f)); } catch { return null; } })
    .filter((n) => n && artifactId(n.fields.url));
}
const idOf = (note) => artifactId(note.fields.url);
export const cleanTitle = (t) => (t || '').replace(/\s+[|\-–—]\s+Claude\s*$/i, '').replace(/\s+/g, ' ').trim();
const fileName = (t) => (t.replace(/\s*:\s*/g, ' - ').replace(/[<>"/\\|?*#^[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/[. ]+$/, '') || 'Untitled artifact');
function freePath(dir, title) {
  const base = fileName(title);
  for (let i = 1; ; i++) { const p = path.join(dir, `${base}${i > 1 ? ` ${i}` : ''}.md`); if (!fs.existsSync(p)) return p; }
}

// ---- sorting rules: a table in Artifacts/Sorting rules.md, first match wins ----
export function loadRules(root) {
  const file = path.join(root, RULES);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => /^\s*\|/.test(l))
    .map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
    .filter((c) => c[0] && c[1] && !/^:?-+:?$/.test(c[0]) && c[0].toLowerCase() !== 'words in the title')
    .map(([words, folder, note]) => ({
      words: words.split(',').map((w) => w.trim()).filter(Boolean)
        .map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu')),
      folder: folder.split(/[\\/]/).map((p) => p.replace(/[<>:"|?*]/g, '').trim()).filter((p) => p && !/^\.+$/.test(p)).join('/'),
      note: note || '',
    })).filter((r) => r.folder);
}
const sortOut = (title, rules) => rules.find((r) => r.words.some((w) => w.test(title))) || { folder: UNSORTED, note: '' };

// ---- the one operation everything uses ----
export function save(root, item, { rules = loadRules(root), notes = allNotes(root) } = {}) {
  const id = artifactId(item.url);
  if (!id) return null;
  const old = notes.find((n) => idOf(n) === id);
  if (old && item.updated === null) return { status: 'seen', file: old.file };
  if (old) { // never move or rename a note that is already filed
    const newer = !old.fields.updated || (item.updated || '') > old.fields.updated;
    setFields(old, { artifact_id: id, updated: newer ? item.updated : null, title: item.titleIsReal && newer ? cleanTitle(item.title) : null });
    return { status: 'updated', file: old.file };
  }
  const title = cleanTitle(item.title) || `Artifact ${id.slice(0, 8)}`;
  const { folder, note } = sortOut(title, rules);
  const head = ['type: claude-artifact', `title: ${JSON.stringify(title)}`, `artifact_id: ${id}`, `url: ${LINK.exec(item.url)[0]}`,
    ...(item.kind ? [`kind: ${item.kind}`] : []), item.updated === null ? `added: ${today()}` : `updated: ${item.updated || today()}`, 'tags: [claude-artifact]'].join('\n');
  const body = `\n# ${title}\n\n[Open in Claude](${LINK.exec(item.url)[0]})\n${note ? `\nProject: ${note}\n` : ''}`;
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  let file;
  for (;;) { // 'wx' refuses to overwrite, so two saves at once can't clobber each other
    file = freePath(dir, title);
    try { fs.writeFileSync(file, `---\n${head}\n---\n${body}`, { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  notes.push({ file, fields: { title, url: item.url, artifact_id: id, kind: item.kind, updated: item.updated || today() }, head, body });
  return { status: 'added', file };
}

// Sort notes in Unsorted, including ones the browser button dropped there.
export function tidy(root) {
  const rules = loadRules(root), notes = allNotes(root), inbox = path.join(root, UNSORTED) + path.sep;
  let moved = 0;
  for (const n of notes.filter((x) => x.file.startsWith(inbox))) {
    try {
      const twin = notes.find((x) => x !== n && !x.gone && idOf(x) === idOf(n));
      const title = cleanTitle(n.fields.title) || path.basename(n.file, '.md');
      const { folder, note } = sortOut(title, rules);
      if (!twin) setFields(n, { artifact_id: idOf(n), title });
      if (!twin && folder === UNSORTED) continue;
      const to = freePath(path.join(root, twin ? DUPLICATES : folder), title);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(n.file, to);
      n.file = to; n.gone = !!twin; moved++;
      if (!twin && note && !n.body.includes(note)) write(to, `---\n${n.head}\n---\n${n.body.trimEnd()}\n\nProject: ${note}\n`);
    } catch (e) { log(`tidy skipped ${n.file}: ${e.message}`); }
  }
  return moved;
}

export function writeIndex(root) {
  const notes = allNotes(root), groups = {};
  for (const n of notes) (groups[path.relative(root, path.dirname(n.file)).split(path.sep).join('/') || 'Artifacts'] ??= []).push(n);
  const latest = notes.map((n) => n.fields.updated || n.fields.added || '').sort().at(-1) || 'none yet';
  const cell = (s) => String(s || '').replace(/\|/g, '\\|');
  let out = `# All artifacts\n\n${notes.length} artifacts. Newest one is dated **${latest}**. If that looks old, the automatic saving may have stopped.\n\nThis page is rebuilt automatically, so edits here are lost. Change the folders in [[Sorting rules]].\n`;
  for (const g of Object.keys(groups).sort((a, b) => (a === UNSORTED) - (b === UNSORTED) || a.localeCompare(b))) {
    out += `\n## ${g}\n\n| Artifact | Kind | Updated | Open |\n|---|---|---|---|\n`;
    for (const n of groups[g].sort((a, b) => (b.fields.updated || '').localeCompare(a.fields.updated || ''))) {
      const link = path.relative(path.dirname(root), n.file).split(path.sep).join('/').replace(/\.md$/, '');
      out += `| [[${link}\\|${cell(n.fields.title || path.basename(link)).replace(/[[\]]/g, '')}]] | ${cell(n.fields.kind)} | ${cell(n.fields.updated)} | [Claude](${n.fields.url}) |\n`;
    }
  }
  const file = path.join(root, INDEX);
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== out) write(file, out);
}

// ---- Claude Code hook ----
const strings = (v) => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
export function fromHook(p) {
  const tool = p.tool_name || '', input = p.tool_input || {}, res = p.tool_response;
  const mcp = /^mcp__.*artifacts__(\w+)$/i.exec(tool)?.[1];
  const docsNew = /^mcp__.*Claude_Docs__batch$/i.test(tool) && input.container?.create?.name;
  if (tool === 'Artifact') { if (!['publish', 'create', 'update', ''].includes(input.action ?? 'publish')) return null; }
  else if (!docsNew && !['publish_version', 'publish_files', 'edit_version', 'create_from_type', 'copy_library_asset'].includes(mcp)) return null;
  // Look in the tool's answer only: the request may mention other artifacts.
  const found = strings(res).map((s) => LINK.exec(s)).find(Boolean);
  if (!found) { log(`no artifact link in the answer from ${tool}`); return null; }
  const real = docsNew || input.title;
  const fallback = input.description || (res && typeof res === 'object' && !Array.isArray(res) ? res.title || res.name : '') || '';
  return { url: found[0], title: (real || fallback).slice(0, 160), titleIsReal: !!real, updated: today() };
}

function rootFolder() {
  const { vault } = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  if (!vault || !fs.existsSync(vault)) throw new Error(`vault folder not found: ${vault}`);
  return path.join(vault, FOLDER);
}
export function importList(root, list) {
  const rules = loadRules(root), notes = allNotes(root), count = { added: 0, updated: 0 };
  for (const a of list) { const r = save(root, { ...a, titleIsReal: true }, { rules, notes }); if (r) count[r.status]++; }
  writeIndex(root);
  return count;
}

const isMain = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [cmd, arg] = process.argv.slice(2);
  if (!cmd) { // hook mode: always exit 0 and print nothing, so Claude Code is never interrupted
    try {
      const item = fromHook(JSON.parse(fs.readFileSync(0, 'utf8')));
      if (item) {
        const root = rootFolder(), r = save(root, item);
        log(`${r.status} ${r.file}`);
        tidy(root); writeIndex(root);
      }
    } catch (e) { log(`error: ${e.message}`); }
    process.exitCode = 0;
  } else try {
    const root = rootFolder();
    if (cmd === 'tidy') { const n = tidy(root); writeIndex(root); console.log(`Sorted ${n} note(s).`); }
    else if (cmd === 'import') { const c = importList(root, JSON.parse(fs.readFileSync(arg, 'utf8'))); console.log(`Added ${c.added}, already there ${c.updated}.`); }
    else throw new Error(`unknown command: ${cmd}`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
