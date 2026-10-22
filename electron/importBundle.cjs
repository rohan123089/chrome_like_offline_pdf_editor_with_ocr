/**
 * Importing a note bundle (see exportBundle.cjs) from its zip or its extracted folder into
 * <imports folder>/<bundle name>/, keeping the layout so every relative link works unchanged.
 *
 * Everything in the manifest is checked first: the format and version, that every path stays inside
 * the bundle, and each file's size and SHA-256 while it's copied. Files not in the manifest are
 * ignored. Importing the same bundle again changes nothing; a bundle with different contents goes
 * into "<name> 2", "<name> 3"… so nothing already imported is overwritten.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { readZipDirectory, entryReadStream } = require("./zipStore.cjs");
const { BUNDLE_FORMAT, BUNDLE_VERSION, hashFile } = require("./exportBundle.cjs");

const MANIFEST_MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 10000;
const SETTINGS_FILE = "bundle-import.json";
const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

class BundleError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** A path inside the bundle that can't escape it or alias another name on Windows. */
function isSafeBundlePath(p) {
  if (typeof p !== "string" || !p || p.length > 400) return false;
  if (p.includes("\\") || p.startsWith("/") || /^[a-z]:/i.test(p)) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f<>:"|?*]/.test(p)) return false;
  return p.split("/").every((seg) => seg && !/^[.\s]*\.\.?[.\s]*$/.test(seg) && !/[.\s]$/.test(seg) && !WIN_RESERVED.test(seg));
}

function safeFolderName(name) {
  const clean = String(name || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.\s]+$/, "")
    .slice(0, 120);
  return clean && !WIN_RESERVED.test(clean) && !/^\.+$/.test(clean) ? clean : "Imported bundle";
}

/** Checks a parsed manifest.json; returns the files to import and the main note. */
function validateManifest(m) {
  if (!m || typeof m !== "object" || m.format !== BUNDLE_FORMAT) throw new BundleError("That isn't a note bundle (its manifest.json is missing or from something else).", "not-bundle");
  if (!Number.isInteger(m.version) || m.version < 1) throw new BundleError("The bundle's manifest has no valid version.", "bad-manifest");
  if (m.version > BUNDLE_VERSION) throw new BundleError("This bundle was made by a newer version of the app. Update the app to import it.", "newer");
  if (!Array.isArray(m.files) || !m.files.length) throw new BundleError("The bundle's manifest lists no files.", "bad-manifest");
  if (m.files.length > MAX_FILES) throw new BundleError(`The bundle lists more than ${MAX_FILES} files.`, "bad-manifest");
  const seen = new Set();
  const files = m.files.map((f) => {
    const bundlePath = f?.bundlePath;
    if (!isSafeBundlePath(bundlePath) || bundlePath.toLowerCase() === "manifest.json") throw new BundleError(`The bundle has an unsafe file path: ${String(bundlePath).slice(0, 120)}`, "unsafe-path");
    const key = bundlePath.toLowerCase();
    if (seen.has(key)) throw new BundleError(`The bundle lists ${bundlePath} twice.`, "bad-manifest");
    seen.add(key);
    if (!/^[0-9a-f]{64}$/.test(String(f.sha256 || ""))) throw new BundleError(`The bundle has no valid checksum for ${bundlePath}.`, "bad-manifest");
    if (!Number.isSafeInteger(f.size) || f.size < 0) throw new BundleError(`The bundle has no valid size for ${bundlePath}.`, "bad-manifest");
    return { bundlePath, sha256: f.sha256, size: f.size, kind: String(f.kind || "") };
  });
  const root = files.find((f) => f.bundlePath === m.root);
  if (!root || !/\.md$/i.test(root.bundlePath)) throw new BundleError("The bundle's main note is missing from its file list.", "bad-manifest");
  return { files, root: root.bundlePath };
}

async function readAll(stream, max) {
  const chunks = [];
  let size = 0;
  for await (const c of stream) {
    size += c.length;
    if (size > max) throw new BundleError("The bundle's manifest is too large.", "bad-manifest");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/** A zip: the manifest at the top or inside one top folder ("<name>-bundle/manifest.json"). */
async function zipSource(zipPath) {
  const dir = await readZipDirectory(zipPath);
  const entries = dir.map((e) => ({ ...e, name: e.name.replace(/\\/g, "/") })).filter((e) => !e.name.endsWith("/"));
  const manifests = entries.filter((e) => /^(?:[^/]+\/)?manifest\.json$/i.test(e.name));
  if (!manifests.length) throw new BundleError("That zip isn't a note bundle (it has no manifest.json).", "not-bundle");
  if (manifests.length > 1) throw new BundleError("That zip holds more than one bundle. Extract it and import each folder.", "not-bundle");
  const prefix = manifests[0].name.slice(0, -"manifest.json".length);
  const byPath = new Map();
  for (const e of entries) if (e.name.startsWith(prefix)) byPath.set(e.name.slice(prefix.length).toLowerCase(), e);
  return {
    folderName: prefix ? prefix.slice(0, -1) : path.basename(zipPath, path.extname(zipPath)),
    readManifest: async () => readAll(await entryReadStream(zipPath, manifests[0]), MANIFEST_MAX_BYTES),
    has: (p) => byPath.has(p.toLowerCase()),
    open: (p) => entryReadStream(zipPath, byPath.get(p.toLowerCase())),
  };
}

/** An extracted bundle folder (manifest.json directly inside it). */
async function folderSource(dirPath) {
  const dir = path.resolve(dirPath);
  const manifest = path.join(dir, "manifest.json");
  const st = await fs.promises.stat(manifest).catch(() => null);
  if (!st?.isFile()) throw new BundleError("That folder isn't an extracted note bundle (it has no manifest.json).", "not-bundle");
  const fileFor = (p) => path.join(dir, ...p.split("/"));
  return {
    folderName: path.basename(dir),
    readManifest: async () => {
      if (st.size > MANIFEST_MAX_BYTES) throw new BundleError("The bundle's manifest is too large.", "bad-manifest");
      return fs.promises.readFile(manifest);
    },
    has: (p) => fs.existsSync(fileFor(p)) && fs.statSync(fileFor(p)).isFile(),
    open: async (p) => fs.createReadStream(fileFor(p)),
  };
}

/**
 * Opens and checks a bundle without writing anything.
 * @param {{ kind: "zip" | "folder", path: string }} source
 */
async function openBundle(source) {
  const src = source.kind === "folder" ? await folderSource(source.path) : await zipSource(source.path);
  let manifest;
  const raw = await src.readManifest();
  try {
    manifest = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new BundleError("The bundle's manifest.json can't be read.", "bad-manifest");
  }
  const checked = validateManifest(manifest);
  const missing = checked.files.find((f) => !src.has(f.bundlePath));
  if (missing) throw new BundleError(`The bundle is incomplete: ${missing.bundlePath} is missing.`, "incomplete");
  return { src, manifestBytes: raw, ...checked, folderName: safeFolderName(src.folderName) };
}

async function sameFiles(dir, files) {
  for (const f of files) {
    const p = path.join(dir, ...f.bundlePath.split("/"));
    const st = await fs.promises.stat(p).catch(() => null);
    if (!st?.isFile() || st.size !== f.size) return false;
    if ((await hashFile(p)).sha256 !== f.sha256) return false;
  }
  return true;
}

/** Copies one file while checking it against the manifest (and never past its stated size). */
async function copyChecked(readable, dest, f) {
  const hash = crypto.createHash("sha256");
  let size = 0;
  const check = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > f.size) return done(new BundleError(`${f.bundlePath} is larger than the manifest says. The bundle may be damaged.`, "damaged"));
      hash.update(chunk);
      return done(null, chunk);
    },
  });
  await pipeline(readable, check, fs.createWriteStream(dest, { flags: "wx" }));
  if (size !== f.size || hash.digest("hex") !== f.sha256) throw new BundleError(`${f.bundlePath} doesn't match its checksum. The bundle may be damaged.`, "damaged");
}

/**
 * Imports an opened bundle into `destParent`.
 * @returns {Promise<{ destParent: string, folderName: string, path: string, rootNote: string, already: boolean, fileCount: number }>}
 */
async function extractBundle(opened, destParent) {
  const parent = path.resolve(destParent);
  await fs.promises.mkdir(parent, { recursive: true });
  let folderName = null;
  for (let n = 1; n < 1000; n += 1) {
    const name = n === 1 ? opened.folderName : `${opened.folderName} ${n}`;
    const dest = path.join(parent, name);
    if (!fs.existsSync(dest)) {
      folderName = name;
      break;
    }
    if (await sameFiles(dest, opened.files)) {
      return { destParent: parent, folderName: name, path: dest, rootNote: opened.root, already: true, fileCount: opened.files.length };
    }
  }
  if (!folderName) throw new BundleError("There are already too many copies of this bundle in the imports folder.", "too-many");
  const dest = path.join(parent, folderName);
  const tmp = path.join(parent, `.${folderName}.importing-${crypto.randomBytes(4).toString("hex")}`);
  try {
    await fs.promises.mkdir(tmp);
    await fs.promises.writeFile(path.join(tmp, "manifest.json"), opened.manifestBytes, { flag: "wx" });
    for (const f of opened.files) {
      const out = path.join(tmp, ...f.bundlePath.split("/"));
      await fs.promises.mkdir(path.dirname(out), { recursive: true });
      await copyChecked(await opened.src.open(f.bundlePath), out, f);
    }
    await fs.promises.rename(tmp, dest);
  } catch (error) {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { destParent: parent, folderName, path: dest, rootNote: opened.root, already: false, fileCount: opened.files.length };
}

async function importBundle(source, destParent) {
  return extractBundle(await openBundle(source), destParent);
}

function registerImportBundle({ getWindow } = {}) {
  const { app, dialog, ipcMain } = require("electron");
  const settingsPath = () => path.join(app.getPath("userData"), SETTINGS_FILE);
  const readSettings = () => {
    try {
      return JSON.parse(fs.readFileSync(settingsPath(), "utf8")) || {};
    } catch {
      return {};
    }
  };
  const ask = (opts) => {
    const win = getWindow?.();
    return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
  };

  /** Where imports go: chosen once, then remembered (asked again if that folder is gone). */
  async function importsFolder() {
    const saved = readSettings().destParent;
    if (saved && fs.existsSync(saved) && fs.statSync(saved).isDirectory()) return saved;
    const pick = await ask({
      title: "Choose where imported note bundles go",
      buttonLabel: "Use this folder",
      defaultPath: app.getPath("documents"),
      properties: ["openDirectory", "createDirectory"],
    });
    if (pick.canceled || !pick.filePaths?.length) return null;
    fs.writeFileSync(settingsPath(), JSON.stringify({ destParent: pick.filePaths[0] }, null, 2));
    return pick.filePaths[0];
  }

  ipcMain.handle("bundle-import", async (_event, { source } = {}) => {
    const kind = source === "folder" ? "folder" : "zip";
    const pick = await ask(
      kind === "folder"
        ? { title: "Choose the extracted bundle folder (the one with manifest.json)", properties: ["openDirectory"] }
        : { title: "Import a note bundle", properties: ["openFile"], filters: [{ name: "Note bundle", extensions: ["zip"] }] },
    );
    if (pick.canceled || !pick.filePaths?.length) return null;
    const opened = await openBundle({ kind, path: pick.filePaths[0] });
    const parent = await importsFolder();
    if (!parent) return null;
    if (kind === "folder" && path.resolve(pick.filePaths[0]).toLowerCase().startsWith(`${path.resolve(parent).toLowerCase()}${path.sep}`)) {
      throw new BundleError("That bundle folder is already inside the imports folder.", "already-there");
    }
    return extractBundle(opened, parent);
  });
}

module.exports = { isSafeBundlePath, safeFolderName, validateManifest, openBundle, extractBundle, importBundle, registerImportBundle, BundleError };
