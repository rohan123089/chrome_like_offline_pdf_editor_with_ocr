/**
 * Local share workspaces (W1): folders of copied files, separate from the vault / Syncthing.
 * Registry: userData/workspaces.json. Metadata: <workspace>/.ope-workspace/workspace.json.
 * Home pins them as kind:"electron" roots with workspaceId. Cloud share is W2+.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { hashFile, collectBundle } = require("./exportBundle.cjs");
const { isSafeBundlePath, safeFolderName } = require("./importBundle.cjs");

const SETTINGS_FILE = "workspaces.json";
const META_DIR = ".ope-workspace";
const META_FILE = "workspace.json";
const FORMAT = "ope-workspace";
const VERSION = 1;
const PARENT_DIR_NAME = "PDF Editor Workspaces";

class WorkspaceError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function normPath(p) {
  return path.resolve(String(p || "")).replace(/[\\/]+$/, "").toLowerCase();
}

function toPosix(p) {
  return String(p || "").split(path.sep).join("/");
}

function isInside(child, parent) {
  const c = normPath(child);
  const p = normPath(parent);
  return c === p || c.startsWith(`${p}${path.sep}`);
}

function makeId() {
  return crypto.randomUUID();
}

function kindOf(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".md") return "note";
  if (ext === ".pdf") return "pdf";
  if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(ext)) return "image";
  return "file";
}

function emptyMeta({ id, name }) {
  return {
    format: FORMAT,
    version: VERSION,
    id,
    name,
    createdAt: new Date().toISOString(),
    files: [],
  };
}

function validateMeta(raw) {
  if (!raw || typeof raw !== "object" || raw.format !== FORMAT) {
    throw new WorkspaceError("That folder is not a Kula workspace.", "not-workspace");
  }
  if (!Number.isInteger(raw.version) || raw.version < 1) {
    throw new WorkspaceError("The workspace metadata has no valid version.", "bad-meta");
  }
  if (raw.version > VERSION) {
    throw new WorkspaceError("This workspace was made by a newer app. Update Kula to open it.", "newer");
  }
  if (typeof raw.id !== "string" || !raw.id) throw new WorkspaceError("Workspace id missing.", "bad-meta");
  if (typeof raw.name !== "string" || !raw.name.trim()) throw new WorkspaceError("Workspace name missing.", "bad-meta");
  if (!Array.isArray(raw.files)) throw new WorkspaceError("Workspace file list missing.", "bad-meta");
  return raw;
}

async function readJson(filePath) {
  return JSON.parse(await fs.promises.readFile(filePath, "utf8"));
}

async function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.tmp-${crypto.randomBytes(4).toString("hex")}`);
  await fs.promises.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await fs.promises.rename(tmp, filePath);
}

function metaPath(workspacePath) {
  return path.join(workspacePath, META_DIR, META_FILE);
}

async function loadMeta(workspacePath) {
  return validateMeta(await readJson(metaPath(workspacePath)));
}

async function saveMeta(workspacePath, meta) {
  await writeJsonAtomic(metaPath(workspacePath), validateMeta(meta));
}

/** True when this folder or an ancestor is a Syncthing folder (has .stfolder). */
async function hasStfolderMarker(absPath) {
  let cur = path.resolve(absPath);
  for (;;) {
    try {
      const st = await fs.promises.stat(path.join(cur, ".stfolder"));
      if (st.isFile() || st.isDirectory()) return true;
    } catch {
      /* missing */
    }
    const parent = path.dirname(cur);
    if (parent === cur) return false;
    cur = parent;
  }
}

/**
 * Refuse creating a workspace inside a pinned Home root, a Syncthing folder, or another workspace.
 * Paths under `designatedParent` (Documents/PDF Editor Workspaces) are allowed even when an ancestor
 * like Documents is pinned — that folder is the intentional default location.
 * @param {string} folderPath absolute path that will become (or already is) the workspace root
 * @param {{ pinnedRoots?: string[], syncthingPaths?: string[], workspacePaths?: string[], allowSelf?: string, designatedParent?: string }} opts
 */
async function assertAllowedWorkspacePath(folderPath, opts = {}) {
  const abs = path.resolve(folderPath);
  const pinned = opts.pinnedRoots || [];
  const syncPaths = opts.syncthingPaths || [];
  const workspaces = opts.workspacePaths || [];
  const self = opts.allowSelf ? normPath(opts.allowSelf) : "";
  const designated = opts.designatedParent ? normPath(opts.designatedParent) : "";
  const underDesignated = designated && isInside(abs, designated);

  for (const root of pinned) {
    if (!root) continue;
    if (self && normPath(root) === self) continue;
    // Documents (or similar) may be pinned; workspaces still live under Documents/PDF Editor Workspaces.
    if (underDesignated && isInside(designated, root)) continue;
    if (isInside(abs, root)) {
      throw new WorkspaceError("A workspace can't live inside a pinned Home folder. Pick a folder outside your vault.", "inside-pinned");
    }
  }
  for (const sync of syncPaths) {
    if (!sync) continue;
    if (isInside(abs, sync) || isInside(sync, abs)) {
      throw new WorkspaceError("A workspace can't live inside (or contain) a Syncthing folder.", "inside-syncthing");
    }
  }
  if (await hasStfolderMarker(abs)) {
    throw new WorkspaceError("A workspace can't live inside a Syncthing folder.", "inside-syncthing");
  }
  for (const other of workspaces) {
    if (!other) continue;
    if (self && normPath(other) === self) continue;
    if (isInside(abs, other) || isInside(other, abs)) {
      throw new WorkspaceError("That path overlaps another workspace.", "overlap-workspace");
    }
  }
  return abs;
}

function createWorkspaceApi({
  userDataDir,
  documentsDir,
  getPinnedRoots = () => [],
  getSyncthingPaths = async () => [],
} = {}) {
  if (!userDataDir) throw new Error("workspaces: userDataDir required");

  const settingsPath = () => path.join(userDataDir, SETTINGS_FILE);
  const defaultParent = () => path.join(documentsDir || path.join(userDataDir, "Documents"), PARENT_DIR_NAME);

  function readRegistry() {
    try {
      const raw = JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
      const list = Array.isArray(raw?.workspaces) ? raw.workspaces : [];
      return list.filter((w) => w && w.id && w.path);
    } catch {
      return [];
    }
  }

  function writeRegistry(list) {
    const dest = settingsPath();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = path.join(path.dirname(dest), `.${SETTINGS_FILE}.tmp-${crypto.randomBytes(4).toString("hex")}`);
    fs.writeFileSync(tmp, `${JSON.stringify({ workspaces: list }, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, dest);
  }

  function listWorkspaces() {
    return readRegistry().map((w) => ({
      id: w.id,
      name: w.name,
      path: w.path,
      createdAt: w.createdAt || "",
    }));
  }

  function getWorkspace(id) {
    return listWorkspaces().find((w) => w.id === id) || null;
  }

  /** Workspace that contains this absolute file path, or null. */
  function findWorkspaceForPath(absPath) {
    const target = normPath(absPath);
    if (!target) return null;
    for (const w of listWorkspaces()) {
      if (isInside(absPath, w.path)) return w;
    }
    return null;
  }

  /**
   * Resolve a note/file inside a registered workspace → { workspace, meta, file }.
   * Creates a meta entry if the file is on disk but missing from workspace.json.
   */
  async function resolveWorkspaceFile(absPath) {
    const workspace = findWorkspaceForPath(absPath);
    if (!workspace) return null;
    const meta = await loadMeta(workspace.path);
    const rel = toPosix(path.relative(workspace.path, path.resolve(absPath)));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    let file = (meta.files || []).find((f) => String(f.path || "").replace(/\\/g, "/") === rel);
    if (!file) {
      const st = await fs.promises.stat(path.resolve(absPath)).catch(() => null);
      if (!st?.isFile()) return null;
      file = {
        fileId: makeId(),
        path: rel,
        kind: kindOf(absPath),
        sha256: await hashFile(absPath).catch(() => ""),
        addedAt: new Date().toISOString(),
        origin: { path: absPath, sha256: "" },
      };
      meta.files = [...(meta.files || []), file];
      await saveMeta(workspace.path, meta);
    }
    return { workspace, meta, file, rel };
  }

  function registryPaths() {
    return readRegistry().map((w) => w.path);
  }

  async function refuseOpts(allowSelf) {
    return {
      pinnedRoots: getPinnedRoots() || [],
      syncthingPaths: (await getSyncthingPaths()) || [],
      workspacePaths: registryPaths(),
      allowSelf,
      designatedParent: defaultParent(),
    };
  }

  /**
   * Create a new workspace folder + metadata and register it.
   * @param {{ name: string, parentPath?: string, pinnedRoots?: string[] }} opts
   */
  async function createWorkspace({ name, parentPath, pinnedRoots } = {}) {
    const cleanName = safeFolderName(name);
    if (!cleanName || cleanName === "Imported bundle") {
      throw new WorkspaceError("Give the workspace a name.", "bad-name");
    }
    const parent = path.resolve(parentPath || defaultParent());
    await fs.promises.mkdir(parent, { recursive: true });
    let folderName = cleanName;
    let dest = path.join(parent, folderName);
    for (let n = 2; fs.existsSync(dest); n += 1) {
      folderName = `${cleanName} ${n}`;
      dest = path.join(parent, folderName);
    }
    const refuse = await refuseOpts();
    if (Array.isArray(pinnedRoots) && pinnedRoots.length) refuse.pinnedRoots = pinnedRoots;
    await assertAllowedWorkspacePath(dest, refuse);
    const id = makeId();
    const meta = emptyMeta({ id, name: cleanName });
    await fs.promises.mkdir(path.join(dest, META_DIR), { recursive: true });
    await saveMeta(dest, meta);
    const entry = { id, name: cleanName, path: dest, createdAt: meta.createdAt };
    writeRegistry([...readRegistry(), entry]);
    return { ...entry, meta };
  }

  async function openWorkspaceMeta(workspaceId) {
    const ws = getWorkspace(workspaceId);
    if (!ws) throw new WorkspaceError("That workspace is not registered.", "missing");
    const meta = await loadMeta(ws.path);
    return { workspace: ws, meta };
  }

  /**
   * Copy one absolute file into the workspace; keep origin for later compare/update.
   * @returns {{ fileId, path, kind, sha256, destPath }}
   */
  async function addFile(workspaceId, sourceAbs, { destRel } = {}) {
    const { workspace, meta } = await openWorkspaceMeta(workspaceId);
    const src = path.resolve(sourceAbs);
    const st = await fs.promises.stat(src).catch(() => null);
    if (!st?.isFile()) throw new WorkspaceError("That file no longer exists.", "missing-file");
    if (isInside(src, workspace.path)) {
      throw new WorkspaceError("That file is already inside this workspace.", "already-inside");
    }
    const hash = await hashFile(src);
    const baseName = path.basename(src);
    let rel = destRel ? String(destRel).replace(/\\/g, "/") : baseName;
    if (!isSafeBundlePath(rel)) {
      throw new WorkspaceError("Unsafe destination path inside the workspace.", "unsafe-path");
    }
    let dest = path.join(workspace.path, ...rel.split("/"));
    {
      const relCheck = path.relative(workspace.path, dest);
      if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
        throw new WorkspaceError("Unsafe destination path inside the workspace.", "unsafe-path");
      }
    }
    if (fs.existsSync(dest)) {
      const ext = path.extname(baseName);
      const stem = path.basename(baseName, ext);
      const dirRel = path.dirname(rel) === "." ? "" : path.dirname(rel).replace(/\\/g, "/");
      for (let n = 2; ; n += 1) {
        const altName = `${stem} (${n})${ext}`;
        const altRel = dirRel ? `${dirRel}/${altName}` : altName;
        if (!isSafeBundlePath(altRel)) continue;
        const candidate = path.join(workspace.path, ...altRel.split("/"));
        if (!fs.existsSync(candidate)) {
          dest = candidate;
          rel = altRel;
          break;
        }
      }
    }
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(src, dest);
    const fileId = makeId();
    const rec = {
      fileId,
      path: rel,
      kind: kindOf(dest),
      sha256: hash.sha256,
      addedAt: new Date().toISOString(),
      origin: { path: src, sha256: hash.sha256 },
    };
    meta.files.push(rec);
    await saveMeta(workspace.path, meta);
    return { ...rec, destPath: dest, workspacePath: workspace.path };
  }

  /**
   * Collect a note + linked files (bundle rules) and copy into the workspace with rewritten links.
   */
  async function addWithLinkedFiles(workspaceId, notePath, { depth = 2, includeFiles = true } = {}) {
    const { workspace, meta } = await openWorkspaceMeta(workspaceId);
    const plan = await collectBundle(notePath, { depth, includeFiles });
    const added = [];
    for (const f of plan.files) {
      if (!isSafeBundlePath(f.bundlePath)) {
        throw new WorkspaceError(`Unsafe path in bundle plan: ${f.bundlePath}`, "unsafe-path");
      }
      let rel = f.bundlePath;
      let dest = path.join(workspace.path, ...rel.split("/"));
      const existing = meta.files.find((x) => x.path === rel);
      // Same as addFile: rename on collision unless we're updating an existing meta row.
      if (fs.existsSync(dest) && !existing) {
        const baseName = path.basename(rel);
        const ext = path.extname(baseName);
        const stem = path.basename(baseName, ext);
        const dirRel = path.dirname(rel) === "." ? "" : path.dirname(rel).replace(/\\/g, "/");
        for (let n = 2; ; n += 1) {
          const altName = `${stem} (${n})${ext}`;
          const altRel = dirRel ? `${dirRel}/${altName}` : altName;
          if (!isSafeBundlePath(altRel)) continue;
          const candidate = path.join(workspace.path, ...altRel.split("/"));
          if (!fs.existsSync(candidate)) {
            dest = candidate;
            rel = altRel;
            break;
          }
        }
      }
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      if (f.data) await fs.promises.writeFile(dest, f.data);
      else await fs.promises.copyFile(f.abs, dest);
      if (existing) {
        existing.sha256 = f.sha256;
        existing.origin = { path: f.abs, sha256: f.sha256 };
        existing.path = rel;
        added.push(existing);
      } else {
        const rec = {
          fileId: makeId(),
          path: rel,
          kind: f.kind === "note" ? "note" : f.kind === "pdf" ? "pdf" : f.kind === "image" ? "image" : "file",
          sha256: f.sha256,
          addedAt: new Date().toISOString(),
          origin: { path: f.abs, sha256: f.sha256 },
        };
        meta.files.push(rec);
        added.push(rec);
      }
    }
    await saveMeta(workspace.path, meta);
    return {
      workspacePath: workspace.path,
      root: plan.root,
      added,
      counts: {
        notes: plan.files.filter((f) => f.kind === "note").length,
        pdfs: plan.files.filter((f) => f.kind === "pdf").length,
        other: plan.files.filter((f) => f.kind !== "note" && f.kind !== "pdf").length,
      },
      skipped: plan.skipped || [],
    };
  }

  /**
   * After Home move/rename inside a workspace: update paths, keep fileIds.
   * @param {string} workspaceId
   * @param {{ oldRel: string, newRel: string }[]} moves  posix rels inside the workspace
   */
  async function applyPathMoves(workspaceId, moves) {
    const { workspace, meta } = await openWorkspaceMeta(workspaceId);
    let changed = 0;
    for (const m of moves || []) {
      const from = String(m.oldRel || "").replace(/\\/g, "/");
      const to = String(m.newRel || "").replace(/\\/g, "/");
      if (!from || !to || from === to) continue;
      for (const f of meta.files) {
        if (f.path === from) {
          f.path = to;
          changed += 1;
        } else if (f.path.startsWith(`${from}/`)) {
          f.path = `${to}${f.path.slice(from.length)}`;
          changed += 1;
        }
      }
    }
    if (changed) await saveMeta(workspace.path, meta);
    return { changed, meta };
  }

  /**
   * After a file leaves a workspace (moved to another Home root): drop its meta rows.
   * @param {string} workspaceId
   * @param {string[]} rels  posix rels (files or folders) that left
   */
  async function removePaths(workspaceId, rels) {
    const { workspace, meta } = await openWorkspaceMeta(workspaceId);
    const prefixes = (rels || []).map((r) => String(r || "").replace(/\\/g, "/")).filter(Boolean);
    if (!prefixes.length) return { removed: 0, meta };
    const before = meta.files.length;
    meta.files = meta.files.filter((f) => {
      const p = String(f.path || "");
      return !prefixes.some((rel) => p === rel || p.startsWith(`${rel}/`));
    });
    const removed = before - meta.files.length;
    if (removed) await saveMeta(workspace.path, meta);
    return { removed, meta };
  }

  /**
   * After a file is moved into a workspace from another Home root: register it (already on disk).
   * @param {string} workspaceId
   * @param {{ absPath: string, rel: string, originPath?: string }[]} entries
   */
  async function adoptPresentFiles(workspaceId, entries) {
    const { workspace, meta } = await openWorkspaceMeta(workspaceId);
    let added = 0;
    for (const entry of entries || []) {
      const rel = String(entry.rel || "").replace(/\\/g, "/");
      const abs = path.resolve(entry.absPath || path.join(workspace.path, ...rel.split("/")));
      if (!rel || !isSafeBundlePath(rel)) continue;
      const st = await fs.promises.stat(abs).catch(() => null);
      if (!st?.isFile()) continue;
      if (meta.files.some((f) => f.path === rel)) continue;
      const hash = await hashFile(abs);
      meta.files.push({
        fileId: makeId(),
        path: rel,
        kind: kindOf(abs),
        sha256: hash.sha256,
        addedAt: new Date().toISOString(),
        origin: { path: entry.originPath || abs, sha256: hash.sha256 },
      });
      added += 1;
    }
    if (added) await saveMeta(workspace.path, meta);
    return { added, meta };
  }

  async function removeFromRegistry(workspaceId) {
    writeRegistry(readRegistry().filter((w) => w.id !== workspaceId));
  }

  /** Register an on-disk workspace folder that already has .ope-workspace/workspace.json (e.g. after join). */
  async function registerExisting({ id, name, path: folderPath, createdAt } = {}) {
    const abs = path.resolve(folderPath);
    await assertAllowedWorkspacePath(abs, await refuseOpts());
    const meta = await loadMeta(abs);
    const entry = {
      id: id || meta.id,
      name: name || meta.name,
      path: abs,
      createdAt: createdAt || meta.createdAt || new Date().toISOString(),
    };
    const list = readRegistry().filter((w) => w.id !== entry.id && normPath(w.path) !== normPath(abs));
    writeRegistry([...list, entry]);
    return entry;
  }

  return {
    listWorkspaces,
    getWorkspace,
    findWorkspaceForPath,
    resolveWorkspaceFile,
    createWorkspace,
    addFile,
    addWithLinkedFiles,
    applyPathMoves,
    removePaths,
    adoptPresentFiles,
    loadMeta,
    removeFromRegistry,
    registerExisting,
    defaultParent,
    assertAllowedWorkspacePath: async (p, opts = {}) => {
      const refuse = await refuseOpts(opts.allowSelf);
      if (Array.isArray(opts.pinnedRoots) && opts.pinnedRoots.length) refuse.pinnedRoots = opts.pinnedRoots;
      if (Array.isArray(opts.syncthingPaths) && opts.syncthingPaths.length) refuse.syncthingPaths = opts.syncthingPaths;
      if (opts.designatedParent) refuse.designatedParent = opts.designatedParent;
      return assertAllowedWorkspacePath(p, refuse);
    },
  };
}

function registerWorkspaces({
  app,
  ipcMain,
  getPinnedRoots = () => [],
  getSyncthingPaths = async () => [],
} = {}) {
  const api = createWorkspaceApi({
    userDataDir: app.getPath("userData"),
    documentsDir: app.getPath("documents"),
    getPinnedRoots,
    getSyncthingPaths,
  });

  ipcMain.handle("workspace-list", () => api.listWorkspaces());
  ipcMain.handle("workspace-create", async (_e, { name, parentPath, pinnedRoots } = {}) =>
    api.createWorkspace({ name, parentPath, pinnedRoots }),
  );
  ipcMain.handle("workspace-add-file", async (_e, { workspaceId, sourcePath, destRel } = {}) =>
    api.addFile(workspaceId, sourcePath, { destRel }),
  );
  ipcMain.handle("workspace-add-with-links", async (_e, { workspaceId, notePath, depth, includeFiles } = {}) =>
    api.addWithLinkedFiles(workspaceId, notePath, { depth, includeFiles }),
  );
  ipcMain.handle("workspace-apply-moves", async (_e, { workspaceId, moves } = {}) => api.applyPathMoves(workspaceId, moves));
  ipcMain.handle("workspace-remove-paths", async (_e, { workspaceId, paths } = {}) => api.removePaths(workspaceId, paths));
  ipcMain.handle("workspace-adopt-files", async (_e, { workspaceId, entries } = {}) => api.adoptPresentFiles(workspaceId, entries));
  ipcMain.handle("workspace-meta", async (_e, { workspaceId } = {}) => {
    const workspace = api.getWorkspace(workspaceId);
    if (!workspace) throw new WorkspaceError("That workspace is not registered.", "missing");
    return { workspace, meta: await api.loadMeta(workspace.path) };
  });
  ipcMain.handle("workspace-default-parent", () => api.defaultParent());

  return api;
}

module.exports = {
  FORMAT,
  VERSION,
  META_DIR,
  PARENT_DIR_NAME,
  WorkspaceError,
  createWorkspaceApi,
  registerWorkspaces,
  assertAllowedWorkspacePath,
  hasStfolderMarker,
  kindOf,
  emptyMeta,
  validateMeta,
  isInside,
  normPath,
};
