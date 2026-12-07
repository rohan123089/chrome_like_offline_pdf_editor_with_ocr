/**
 * Vault-root `.kulaignore` (gitignore-style). Used by Home scan, MCP walks, link rewrite,
 * and broken-link checks so ignored folders stay out of the index/search/relink — but
 * folder watchers still see them for existence/delete detection.
 */

const fs = require("node:fs");
const path = require("node:path");

/** Always skipped (system / app internals), even with no .kulaignore. */
const HARD_SKIP_DIRS = new Set([
  ".git",
  ".obsidian",
  ".trash",
  ".journal",
  ".versions",
  ".claude",
  ".stfolder",
  ".stversions",
  ".sync",
  "node_modules",
  "$recycle.bin",
  "system volume information",
  "dist",
  "win-unpacked",
  "_quarantine",
]);

/** Used when no `.kulaignore` file exists at the vault root. */
const DEFAULT_PATTERNS = ["**/_Backups/", "**/_backups*/", "**/.kula/collab-docs/"];

const cache = new Map(); // vaultRoot → { mtimeMs, rules, checkedAt }
const IGNORE_RECHECK_MS = 2000;

function toPosix(p) {
  return String(p || "").replace(/\\/g, "/");
}

function findVaultRootSync(start) {
  let dir = path.resolve(start || "");
  for (let i = 0; i < 16; i += 1) {
    if (fs.existsSync(path.join(dir, ".obsidian")) || fs.existsSync(path.join(dir, ".kulaignore"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.resolve(start || "");
}

/**
 * Compile one gitignore-style pattern into a matcher.
 * Supports *, **, ?, trailing / (dirs only), leading !, and leading /.
 */
function compilePattern(rawLine) {
  let line = String(rawLine || "").trim();
  if (!line || line.startsWith("#")) return null;
  let neg = false;
  if (line.startsWith("!")) {
    neg = true;
    line = line.slice(1);
  }
  let dirOnly = false;
  if (line.endsWith("/")) {
    dirOnly = true;
    line = line.slice(0, -1);
  }
  const anchored = line.startsWith("/");
  if (anchored) line = line.slice(1);

  // Escape regex, then restore glob tokens.
  let reSrc = "";
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === "*" && line[i + 1] === "*") {
      if (line[i + 2] === "/") {
        reSrc += "(?:.*/)?";
        i += 2;
      } else {
        reSrc += ".*";
        i += 1;
      }
    } else if (c === "*") {
      reSrc += "[^/]*";
    } else if (c === "?") {
      reSrc += "[^/]";
    } else if ("\\.[]{}()+-^$|".includes(c)) {
      reSrc += `\\${c}`;
    } else {
      reSrc += c;
    }
  }

  const body = anchored || line.includes("/") ? `^${reSrc}(?:/|$)` : `(?:^|/)${reSrc}(?:/|$)`;
  let re;
  try {
    re = new RegExp(body, "i");
  } catch {
    return null;
  }
  return { neg, dirOnly, re, raw: rawLine };
}

function parseRules(text) {
  const rules = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const rule = compilePattern(line);
    if (rule) rules.push(rule);
  }
  return rules;
}

function loadIgnore(vaultRoot) {
  const root = path.resolve(vaultRoot || "");
  if (!root) {
    return { root: "", rules: parseRules(DEFAULT_PATTERNS.join("\n")), fromFile: false };
  }
  // Scans call this for every entry; re-stat'ing the file each time blocks the main process.
  const recent = cache.get(root);
  if (recent && Date.now() - recent.checkedAt < IGNORE_RECHECK_MS) return recent;
  const file = path.join(root, ".kulaignore");
  let st = null;
  try {
    st = fs.statSync(file);
  } catch {
    st = null;
  }
  const mtimeMs = st?.mtimeMs || 0;
  const hit = cache.get(root);
  if (hit && hit.mtimeMs === mtimeMs && hit.hasFile === Boolean(st)) {
    hit.checkedAt = Date.now();
    return hit;
  }

  let rules;
  let fromFile = false;
  if (st?.isFile()) {
    const text = fs.readFileSync(file, "utf8");
    rules = parseRules(text);
    fromFile = true;
  } else {
    rules = parseRules(DEFAULT_PATTERNS.join("\n"));
  }
  const entry = { root, rules, mtimeMs, hasFile: Boolean(st), fromFile, checkedAt: Date.now() };
  cache.set(root, entry);
  return entry;
}

/** Clear cache (tests). */
function resetIgnoreCache() {
  cache.clear();
}

/**
 * Whether `rel` (posix, relative to vault) matches the compiled rules.
 * Directory-only rules also apply to every path under that directory (gitignore semantics).
 */
function matchRules(rules, rel, isDir) {
  const segments = String(rel || "")
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  let ignored = false;
  // Check the path and each parent directory prefix so `secret/` ignores `secret/a.md`.
  const candidates = [];
  for (let i = 1; i <= segments.length; i += 1) {
    const prefix = segments.slice(0, i).join("/");
    const prefixIsDir = i < segments.length || isDir;
    candidates.push({ rel: prefix, isDir: prefixIsDir });
  }
  if (!candidates.length) return false;

  for (const cand of candidates) {
    const withSlash = `${cand.rel}/`;
    for (const rule of rules) {
      if (rule.dirOnly && !cand.isDir) continue;
      const sample = rule.dirOnly ? withSlash : cand.rel;
      if (rule.re.test(sample) || rule.re.test(cand.rel) || (rule.dirOnly && rule.re.test(withSlash))) {
        ignored = !rule.neg;
      }
    }
  }
  return ignored;
}

/**
 * @param {string} abs absolute path
 * @param {string} [vaultRoot] vault or scan root; discovered from abs when omitted
 * @param {{ isDir?: boolean }} [opts]
 */
function isIgnored(abs, vaultRoot, opts = {}) {
  if (!abs) return false;
  const resolved = path.resolve(abs);
  const name = path.basename(resolved);
  if (HARD_SKIP_DIRS.has(name.toLowerCase())) return true;
  if (name.startsWith(".") && name !== "." && name !== "..") {
    // Dotdirs always hard-skipped for index/search (watchers still see them via separate path).
    if (opts.isDir !== false && !path.extname(name)) return true;
  }

  const root = path.resolve(vaultRoot || findVaultRootSync(resolved));
  const rel = toPosix(path.relative(root, resolved));
  if (!rel || rel.startsWith("..")) {
    // Outside the vault root: still apply hard name defaults for _Backups.
    return isDefaultBackupName(name) || rel.split("/").some((seg) => isDefaultBackupName(seg));
  }

  // Any hard-skip segment in the relative path.
  if (rel.split("/").some((seg) => HARD_SKIP_DIRS.has(seg.toLowerCase()) || (seg.startsWith(".") && seg !== "."))) {
    return true;
  }

  const { rules } = loadIgnore(root);
  const isDir = opts.isDir === true || (opts.isDir !== false && tryIsDir(resolved));
  return matchRules(rules, rel, isDir);
}

function tryIsDir(abs) {
  try {
    return fs.statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

function isDefaultBackupName(name) {
  const n = String(name || "");
  return n === "_Backups" || /^_backups/i.test(n);
}

/** Directory-name quick check for Home scanners that only see a segment. */
function shouldSkipDirName(name, vaultRoot = "") {
  const n = String(name || "");
  if (!n || n === "." || n === "..") return true;
  if (n.startsWith(".")) return true;
  if (HARD_SKIP_DIRS.has(n.toLowerCase())) return true;
  if (vaultRoot) {
    return isIgnored(path.join(path.resolve(vaultRoot), n), vaultRoot, { isDir: true });
  }
  // No vault context: apply default backup names only.
  return isDefaultBackupName(n);
}

/** Whether a path segment list (relative) is ignored under vaultRoot. */
function isRelIgnored(relPosix, vaultRoot, opts = {}) {
  if (!relPosix) return false;
  const abs = path.join(path.resolve(vaultRoot || ""), ...String(relPosix).split("/").filter(Boolean));
  return isIgnored(abs, vaultRoot, opts);
}

module.exports = {
  HARD_SKIP_DIRS,
  DEFAULT_PATTERNS,
  findVaultRootSync,
  loadIgnore,
  resetIgnoreCache,
  isIgnored,
  shouldSkipDirName,
  isRelIgnored,
  isDefaultBackupName,
  parseRules,
  compilePattern,
};
