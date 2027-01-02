/**
 * Sync Kit W2 host: share a workspace (encrypt + upload to relay) and join via invite.
 * Workspace keys require OS safeStorage (no plaintext fallback).
 * Default relay = local LAN HTTP server with a Bearer token embedded in the invite.
 */

const fs = require("node:fs");
const path = require("node:path");
const { safeFolderName } = require("./importBundle.cjs");
const { META_DIR, PARENT_DIR_NAME } = require("./workspaces.cjs");
const { randomKey, keyToB64url, keyFromB64url, verificationCode, deriveWorkspaceToken } = require("./syncKit/crypto.cjs");
const { encodeInvite, decodeInvite } = require("./syncKit/invite.cjs");
const { packWorkspace, unpackWorkspace } = require("./syncKit/pack.cjs");
const {
  buildLocalPack,
  writeLocalPackFile,
  readLocalPackFile,
  unpackLocalPack,
  EXT: LOCAL_PACK_EXT,
} = require("./syncKit/localPack.cjs");
const { createRelayClient } = require("./syncKit/relayClient.cjs");
const { createLocalRelay } = require("./syncKit/localRelay.cjs");
const { assertSafeRelayUrl, isLoopbackHost } = require("./syncKit/relayUrl.cjs");
const { deployCloudflareRelay, findSourceRelayDir } = require("./syncKit/deployCloudflare.cjs");
const vaultPersonal = require("./vaultPersonal.cjs");
const liveLocks = require("./liveLocks.cjs");
const crypto = require("node:crypto");

const OFFLINE_RELAY_PLACEHOLDER = "http://127.0.0.1:9";
const YDOC_DIR = "docs";

const KEYS_FILE = "sync-kit-keys.json";
const SETTINGS_FILE = "sync-kit.json";

/** Bundled default cloud relay (Cloudflare or any host). Empty url → LAN localRelay. */
function readDefaultRelay() {
  try {
    return require("./syncKit/defaultRelay.json") || {};
  } catch {
    return {};
  }
}

function createSyncKitHost({
  userDataDir,
  documentsDir,
  workspaceApi,
  encryptString,
  decryptString,
  encryptionAvailable = () => false,
  allowLoopbackJoin = false,
  getPinnedRoots = () => [],
  /** Override baked defaultRelay.json (tests pass `() => ({})`). */
  getDefaultRelay = readDefaultRelay,
} = {}) {
  if (!userDataDir || !workspaceApi) throw new Error("syncKitHost: userDataDir and workspaceApi required");

  let localRelay = null;
  let localRelayInfo = null;
  let inflight = 0;
  let stopAfterInflight = null;
  /** In-memory Live path locks (also mirrored to vault `.kula/live-locks.json`). */
  const liveLocksMem = new Map(); // relPath -> { since, workspaceId, fileId }

  const keysPath = () => path.join(userDataDir, KEYS_FILE);
  const settingsPath = () => path.join(userDataDir, SETTINGS_FILE);
  const relayStoreDir = () => path.join(userDataDir, "sync-kit-relay");
  const bakedDefault = () => {
    try {
      return getDefaultRelay() || {};
    } catch {
      return {};
    }
  };

  function requireKeyStore() {
    if (!encryptionAvailable()) {
      throw new Error(process.platform === "darwin"
          ? "Sharing needs the macOS Keychain. Unlock your login keychain (or allow the Keychain prompt for Kula), then try again."
          : "Sharing needs OS key storage (Windows Credential / safeStorage). Sign in to Windows with a password, then try again.");
    }
  }

  function readSettings() {
    try {
      return JSON.parse(fs.readFileSync(settingsPath(), "utf8")) || {};
    } catch {
      return {};
    }
  }

  function writeSettings(patch) {
    const next = { ...readSettings(), ...patch };
    fs.writeFileSync(settingsPath(), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  function readKeysStore() {
    try {
      return JSON.parse(fs.readFileSync(keysPath(), "utf8")) || { workspaces: {} };
    } catch {
      return { workspaces: {} };
    }
  }

  function writeKeysStore(store) {
    fs.writeFileSync(keysPath(), `${JSON.stringify(store, null, 2)}\n`);
  }

  function saveWorkspaceKey(workspaceId, keyBuf) {
    requireKeyStore();
    const store = readKeysStore();
    const b64 = keyToB64url(keyBuf);
    store.workspaces[workspaceId] = {
      encrypted: true,
      data: Buffer.from(encryptString(b64)).toString("base64"),
    };
    writeKeysStore(store);
  }

  function loadWorkspaceKey(workspaceId) {
    requireKeyStore();
    const entry = readKeysStore().workspaces?.[workspaceId];
    if (!entry?.data) return null;
    if (!entry.encrypted) throw new Error("Old plaintext share keys were found. Create a new share.");
    try {
      const raw = decryptString(Buffer.from(entry.data, "base64"));
      return keyFromB64url(raw);
    } catch {
      return null;
    }
  }

  async function ensureLocalRelay() {
    if (localRelayInfo?.primaryUrl && localRelayInfo?.token) return localRelayInfo;
    const settings = readSettings();
    const preferredPort = Number(settings.localRelayPort);
    const port = Number.isInteger(preferredPort) && preferredPort > 0 ? preferredPort : 0;
    const token = String(settings.localRelayToken || "") || undefined;
    const preferredHost = String(settings.localRelayHost || "").trim();
    localRelay = createLocalRelay({ rootDir: relayStoreDir(), host: "0.0.0.0", port, token });
    try {
      localRelayInfo = await localRelay.start();
    } catch (err) {
      const busy = err && (err.code === "EADDRINUSE" || /EADDRINUSE/i.test(String(err?.message || err)));
      if (!busy || !port) throw err;
      // Preferred port taken (another app, or a stale listener): pick a free one and remember it.
      localRelay = createLocalRelay({ rootDir: relayStoreDir(), host: "0.0.0.0", port: 0, token });
      localRelayInfo = await localRelay.start();
    }
    // Prefer the same LAN host as last share so invites survive a restart when the IP is unchanged.
    if (preferredHost && Array.isArray(localRelayInfo.urls)) {
      const match = localRelayInfo.urls.find((u) => {
        try {
          return new URL(u).hostname === preferredHost;
        } catch {
          return false;
        }
      });
      if (match) localRelayInfo.primaryUrl = match;
    }
    let hostName = "";
    try {
      hostName = new URL(localRelayInfo.primaryUrl).hostname;
    } catch {
      hostName = "";
    }
    writeSettings({
      localRelayPort: localRelayInfo.port,
      localRelayToken: localRelayInfo.token,
      localRelayHost: hostName,
    });
    return localRelayInfo;
  }

  /**
   * Resolve the active relay. Cloud settings/default never bind a port.
   * LAN local relay: reuse one already running; only start it when `startLocal` is true
   * (Share…, Settings probe / ensure) — not when merely opening a workspace file.
   * @param {{ startLocal?: boolean }} [opts]
   * @returns {Promise<{ relayUrl: string, local: boolean, token: string, urls: string[], source: string }|null>}
   */
  async function resolveRelay({ startLocal = true } = {}) {
    const settings = readSettings();
    const configured = String(settings.relayUrl || "").trim();
    if (configured) {
      const relayUrl = assertSafeRelayUrl(configured, { allowLoopback: loopbackAllowed() });
      const token = String(settings.relayToken || "");
      return { relayUrl, local: false, token, urls: [relayUrl], source: "settings" };
    }
    const baked = bakedDefault();
    const defaultUrl = String(baked.url || "").trim();
    if (defaultUrl) {
      const relayUrl = assertSafeRelayUrl(defaultUrl, { allowLoopback: false });
      const token = String(settings.relayToken || baked.token || "");
      if (!token) {
        throw new Error(
          "Sharing needs a free Cloudflare account of your own to carry what you share. Open Settings → Sync & devices → Online copy and press Set up with Cloudflare (one press, a few minutes). Joining someone else's invite needs no account.",
        );
      }
      return { relayUrl, local: false, token, urls: [relayUrl], source: "default" };
    }
    if (localRelayInfo?.primaryUrl && localRelayInfo?.token) {
      return {
        relayUrl: localRelayInfo.primaryUrl,
        local: true,
        token: localRelayInfo.token,
        urls: localRelayInfo.urls || [localRelayInfo.primaryUrl],
        source: "local",
      };
    }
    if (!startLocal) return null;
    const info = await ensureLocalRelay();
    return {
      relayUrl: info.primaryUrl,
      local: true,
      token: info.token,
      urls: info.urls,
      source: "local",
    };
  }

  function loopbackAllowed() {
    return Boolean(allowLoopbackJoin || readSettings().allowLoopbackJoin);
  }

  async function keyForWorkspace(workspaceId, workspacePath) {
    let key = loadWorkspaceKey(workspaceId);
    if (key) return key;
    key = randomKey();
    saveWorkspaceKey(workspaceId, key);
    try {
      const meta = await workspaceApi.loadMeta(workspacePath);
      meta.share = {
        ...(meta.share || {}),
        verification: verificationCode(key),
        preparedAt: new Date().toISOString(),
      };
      await fs.promises.writeFile(
        path.join(workspacePath, META_DIR, "workspace.json"),
        `${JSON.stringify(meta, null, 2)}\n`,
      );
    } catch {
      /* meta optional */
    }
    return key;
  }

  async function withInflight(fn) {
    inflight += 1;
    try {
      return await fn();
    } finally {
      inflight -= 1;
      if (inflight === 0 && stopAfterInflight) {
        const done = stopAfterInflight;
        stopAfterInflight = null;
        done();
      }
    }
  }

  async function shareWorkspace(workspaceId) {
    requireKeyStore();
    return withInflight(async () => {
      const ws = workspaceApi.getWorkspace(workspaceId);
      if (!ws) throw new Error("That workspace is not registered.");
      const meta = await workspaceApi.loadMeta(ws.path);
      if (ws.id !== meta.id) {
        throw new Error("This workspace’s folder id doesn’t match Home. Remove it from Home and open it again.");
      }
      const key = await keyForWorkspace(meta.id, ws.path);
      const { relayUrl, local, token, urls } = await resolveRelay();
      const packed = await packWorkspace(ws.path, meta, key);
      const client = createRelayClient(relayUrl, { token });
      for (const blob of packed.blobs) {
        await client.putBlob(meta.id, blob.blobId, { nonceB64: blob.nonceB64, cipherB64: blob.cipherB64 });
      }
      await client.putMeta(meta.id, packed.manifestBox);
      const invite = encodeInvite({
        workspaceId: meta.id,
        relayUrl,
        name: meta.name || ws.name,
        key,
        // Cloud relays get a token that opens only this workspace; the password stays with the host.
        token: !local && token ? deriveWorkspaceToken(token, String(meta.id).replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120)) : token,
      });
      return {
        invite,
        verification: verificationCode(key),
        relayUrl,
        localRelay: Boolean(local),
        relayUrls: urls || [relayUrl],
        fileCount: packed.blobs.length,
        workspaceId: meta.id,
        name: meta.name || ws.name,
      };
    });
  }

  async function joinInvite(inviteText, { pinnedRoots = [] } = {}) {
    requireKeyStore();
    return withInflight(async () => {
      const decoded = decodeInvite(inviteText, { allowLoopback: loopbackAllowed() });
      if (!decoded.token && isLoopbackHost(new URL(decoded.relayUrl).hostname)) {
        throw new Error("This invite is missing a relay token.");
      }
      const client = createRelayClient(decoded.relayUrl, { token: decoded.token });
      const manifestBox = await client.getMeta(decoded.workspaceId);
      const parent = path.join(documentsDir || path.join(userDataDir, "Documents"), PARENT_DIR_NAME);
      await fs.promises.mkdir(parent, { recursive: true });
      const folderName = safeFolderName(decoded.name);
      let dest = path.join(parent, folderName);
      for (let n = 2; fs.existsSync(dest); n += 1) dest = path.join(parent, `${folderName} ${n}`);
      await workspaceApi.assertAllowedWorkspacePath(dest, { pinnedRoots });
      await fs.promises.mkdir(dest, { recursive: true });
      let meta;
      let fileCount;
      try {
        ({ meta, fileCount } = await unpackWorkspace(dest, decoded.key, {
          manifestBox,
          getBlob: (blobId) => client.getBlob(decoded.workspaceId, blobId),
        }));
      } catch (err) {
        await fs.promises.rm(dest, { recursive: true, force: true }).catch(() => {});
        throw err;
      }
      const registry = await workspaceApi.registerExisting({
        id: meta.id,
        name: meta.name,
        path: dest,
        createdAt: meta.createdAt,
      });
      saveWorkspaceKey(meta.id, decoded.key);
      saveWorkspaceKey(decoded.workspaceId, decoded.key);
      return {
        workspace: registry,
        meta,
        fileCount,
        verification: decoded.verification,
        remoteWorkspaceId: decoded.workspaceId,
        name: meta.name,
      };
    });
  }

  function ydocDiskPath(workspacePath, fileId) {
    const id = String(fileId || "").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
    if (!id) throw new Error("Invalid file id.");
    return path.join(workspacePath, META_DIR, YDOC_DIR, `${id}.yjs`);
  }

  async function loadYdocBytes(workspacePath, fileId) {
    const p = ydocDiskPath(workspacePath, fileId);
    try {
      return await fs.promises.readFile(p);
    } catch {
      return null;
    }
  }

  async function saveYdocBytes(workspacePath, fileId, bytes) {
    const p = ydocDiskPath(workspacePath, fileId);
    await fs.promises.mkdir(path.dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}`;
    await fs.promises.writeFile(tmp, Buffer.from(bytes));
    await fs.promises.rename(tmp, p);
    return p;
  }

  function httpToWs(httpUrl, workspaceId, fileId, token) {
    const u = new URL(httpUrl);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.pathname = `/v1/workspaces/${encodeURIComponent(workspaceId)}/ydocs/${encodeURIComponent(fileId)}/ws`;
    u.search = "";
    if (token) u.searchParams.set("token", token);
    return u.toString();
  }

  async function keyForPersonalVault(collabId, vaultRoot) {
    let key = loadWorkspaceKey(collabId);
    if (key) return key;
    key = randomKey();
    saveWorkspaceKey(collabId, key);
    await vaultPersonal.patchPersonalShare(vaultRoot, {
      verification: verificationCode(key),
      preparedAt: new Date().toISOString(),
      remoteWorkspaceId: collabId,
    });
    vaultPersonal.registerPersonalIndex(userDataDir, collabId, vaultRoot);
    return key;
  }

  /**
   * Live collab session for a workspace OR vault (personal) note/PDF.
   * @param {string} filePath
   * @param {{ kind?: "note"|"pdf"|"any" }} [opts]
   */
  async function collabSessionForFile(filePath, { kind = "any" } = {}) {
    requireKeyStore();
    if (!filePath) return null;

    let mode = "workspace";
    let workspace = null;
    let meta = null;
    let file = null;
    let storageRoot = null;

    const wsResolved =
      workspaceApi.resolveWorkspaceFile && (await workspaceApi.resolveWorkspaceFile(filePath));
    if (wsResolved) {
      ({ workspace, meta, file } = wsResolved);
      storageRoot = workspace.path;
    } else {
      const vault = await vaultPersonal.resolveVaultCollab(filePath, {
        getPinnedRoots,
        userDataDir,
        kind,
      });
      if (!vault) return null;
      mode = "personal";
      meta = vault.meta;
      file = vault.file;
      storageRoot = vault.vaultRoot;
      workspace = { id: meta.id, path: vault.vaultRoot };
    }

    const isNote =
      file.kind === "note" || /\.md$/i.test(file.path || "") || /\.md$/i.test(filePath);
    const isPdf = file.kind === "pdf" || /\.pdf$/i.test(file.path || "") || /\.pdf$/i.test(filePath);
    if (kind === "note" && !isNote) return null;
    if (kind === "pdf" && !isPdf) return null;
    if (kind === "any" && !isNote && !isPdf) return null;

    let key =
      loadWorkspaceKey(workspace.id) || loadWorkspaceKey(meta.share?.remoteWorkspaceId);
    if (!key) {
      key =
        mode === "personal"
          ? await keyForPersonalVault(meta.id, storageRoot)
          : await keyForWorkspace(workspace.id, workspace.path);
    }
    const remoteId = meta.share?.remoteWorkspaceId || meta.id;
    let relay = null;
    let relayError = "";
    try {
      relay = await resolveRelay({ startLocal: false });
    } catch (err) {
      relayError = String(err?.message || err);
    }
    const displayName = String(readSettings().displayName || "").trim() || osUserName();
    const ydocFileId = isPdf ? `pdf:${file.fileId}` : file.fileId;
    const localUpdate =
      mode === "personal"
        ? await vaultPersonal.loadPersonalYdoc(storageRoot, ydocFileId)
        : await loadYdocBytes(storageRoot, ydocFileId);
    return {
      workspaceId: workspace.id,
      remoteWorkspaceId: remoteId,
      workspacePath: storageRoot,
      collabMode: mode,
      fileId: ydocFileId,
      sourceFileId: file.fileId,
      kind: isPdf ? "pdf" : "note",
      relPath: file.path,
      keyB64: keyToB64url(key),
      verification: verificationCode(key),
      displayName,
      relayUrl: relay?.relayUrl || "",
      relayToken: relay?.token || "",
      relayWsUrl: relay ? httpToWs(relay.relayUrl, remoteId, ydocFileId, relay.token) : "",
      relayHttpUrl: relay?.relayUrl || "",
      localRelay: Boolean(relay?.local),
      relaySource: relay?.source || "",
      offline: !relay,
      relayError,
      hasLocalYdoc: Boolean(localUpdate),
      localYdocB64: localUpdate ? Buffer.from(localUpdate).toString("base64") : "",
    };
  }

  /** @deprecated use collabSessionForFile — kept for existing note UI / IPC name */
  async function collabSessionForNote(notePath) {
    return collabSessionForFile(notePath, { kind: "note" });
  }

  function osUserName() {
    try {
      return require("node:os").userInfo().username || "You";
    } catch {
      return "You";
    }
  }

  async function persistYdoc({ workspaceId, fileId, updateB64, workspacePath } = {}) {
    if (!fileId || !updateB64) throw new Error("Missing ydoc payload.");
    const bytes = Buffer.from(String(updateB64), "base64");
    if (bytes.length > 8 * 1024 * 1024) throw new Error("Yjs update too large.");
    const ws = workspaceApi.getWorkspace(workspaceId);
    const root =
      ws?.path ||
      workspacePath ||
      vaultPersonal.lookupVaultRootByCollabId(userDataDir, workspaceId);
    if (!root) throw new Error("That workspace is not registered.");
    if (ws) await saveYdocBytes(root, fileId, bytes);
    else await vaultPersonal.savePersonalYdoc(root, fileId, bytes);
    return { ok: true, bytes: bytes.length, collabMode: ws ? "workspace" : "personal" };
  }

  function vaultRootForRel(relPath) {
    const key = String(relPath || "").replace(/\\/g, "/");
    const roots = (typeof getPinnedRoots === "function" ? getPinnedRoots() : []) || [];
    const { findVaultRootSync } = require("./kulaIgnore.cjs");
    let fallback = null;
    for (const root of roots.map((r) => path.resolve(r))) {
      try {
        if (!fs.existsSync(root)) continue;
        const vr = findVaultRootSync(root);
        if (!vr) continue;
        if (!fallback) fallback = vr;
        if (key && fs.existsSync(path.join(vr, key))) return vr;
      } catch {
        /* */
      }
    }
    return fallback;
  }

  function setLiveLock({ relPath, workspaceId, fileId, on } = {}) {
    const key = String(relPath || "").replace(/\\/g, "/");
    if (!key) return { ok: false };
    if (on) liveLocksMem.set(key, { since: Date.now(), workspaceId, fileId });
    else liveLocksMem.delete(key);
    const vaultRoot = vaultRootForRel(key);
    if (vaultRoot) liveLocks.setLock(vaultRoot, key, { workspaceId, fileId, on: Boolean(on) });
    return { ok: true, locked: liveLocksMem.has(key) || (vaultRoot ? liveLocks.isLocked(vaultRoot, key) : false) };
  }

  function isLiveLocked(relPath) {
    const key = String(relPath || "").replace(/\\/g, "/");
    if (!key) return false;
    if (liveLocksMem.has(key)) return true;
    for (const k of liveLocksMem.keys()) {
      if (k === key || k.endsWith("/" + key) || key.endsWith("/" + k)) return true;
    }
    const vaultRoot = vaultRootForRel(key);
    if (vaultRoot && liveLocks.isLocked(vaultRoot, key)) return true;
    return false;
  }

  function listLiveLocks() {
    const out = [...liveLocksMem.entries()].map(([relPath, v]) => ({ relPath, ...v }));
    const vaultRoot = vaultRootForRel("Keep");
    if (vaultRoot) {
      const disk = liveLocks.prune(liveLocks.readLocks(vaultRoot));
      for (const [relPath, v] of Object.entries(disk.locks || {})) {
        if (!out.some((x) => x.relPath === relPath)) out.push({ relPath, ...v });
      }
    }
    return out;
  }

  function quarantineLiveConflicts(absPath) {
    const vaultRoot = vaultRootForRel("Keep") || (absPath ? require("./kulaIgnore.cjs").findVaultRootSync(absPath) : null);
    if (!vaultRoot) return { moved: [] };
    return liveLocks.quarantineLiveConflicts(vaultRoot, absPath || vaultRoot);
  }

  /** Personal-vault credentials shared by Live pairing and the clipboard channel. */
  async function personalCreds() {
    requireKeyStore();
    const roots = (typeof getPinnedRoots === "function" ? getPinnedRoots() : []) || [];
    const root = roots.map((r) => path.resolve(r)).find((r) => fs.existsSync(r));
    if (!root) throw new Error("Pin a vault folder on Home first.");
    const vaultRoot = require("./kulaIgnore.cjs").findVaultRootSync(root);
    const meta = await vaultPersonal.ensurePersonalMeta(vaultRoot, { userDataDir });
    let key = loadWorkspaceKey(meta.id);
    if (!key) key = await keyForPersonalVault(meta.id, vaultRoot);
    const relay = await resolveRelay({ startLocal: false });
    return {
      workspaceId: meta.id,
      keyB64: keyToB64url(key),
      relayUrl: relay?.relayUrl || "",
      relayToken: relay?.token || "",
      deviceLabel: String(readSettings().displayName || "").trim() || osUserName(),
    };
  }

  async function personalLivePairingPayload() {
    const c = await personalCreds();
    // An empty relay line would be dropped by the phone's parser and shift the token and label up a line.
    if (!c.relayUrl) throw new Error("Live editing needs the online relay. Set up Cloudflare first (Settings, Sync & devices, Online copy).");
    return vaultPersonal.livePairingPayload({
      collabId: c.workspaceId,
      keyB64: c.keyB64,
      relayUrl: c.relayUrl,
      relayToken: c.relayToken,
      deviceLabel: c.deviceLabel,
    });
  }

  function acceptLivePairingPayload(payload) {
    requireKeyStore();
    const lines = String(payload || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) throw new Error("Empty pairing payload");
    if (lines[0].toLowerCase() !== "kula-live-v1") {
      if (lines[0].toLowerCase().startsWith("kula-live-v")) {
        throw new Error(`Unknown Live pairing version "${lines[0]}".`);
      }
      throw new Error("Need a kula-live-v1 pairing code.");
    }
    const collabId = lines[1];
    const keyB64 = lines[2];
    const relayUrl = lines[3] || "";
    const relayToken = lines[4] || "";
    if (!collabId || !keyB64) throw new Error("Live pairing is missing workspace id or key.");
    const key = keyFromB64url(keyB64);
    saveWorkspaceKey(collabId, key);
    if (relayUrl) writeSettings({ relayUrl, relayToken: relayToken || readSettings().relayToken || "" });
    return { ok: true, collabId, verification: verificationCode(key) };
  }

  /** W4: write encrypted pack to disk (no relay). */
  async function exportLocalPack(workspaceId, destPath) {
    requireKeyStore();
    return withInflight(async () => {
      const ws = workspaceApi.getWorkspace(workspaceId);
      if (!ws) throw new Error("That workspace is not registered.");
      const meta = await workspaceApi.loadMeta(ws.path);
      const key = await keyForWorkspace(meta.id, ws.path);
      const packObj = await buildLocalPack({
        workspacePath: ws.path,
        meta,
        key,
        relayUrl: OFFLINE_RELAY_PLACEHOLDER,
        token: "",
      });
      let out = destPath;
      if (!out) {
        const parent = path.join(documentsDir || path.join(userDataDir, "Documents"), PARENT_DIR_NAME);
        await fs.promises.mkdir(parent, { recursive: true });
        out = path.join(parent, `${safeFolderName(meta.name || "workspace")}${LOCAL_PACK_EXT}`);
      }
      if (!String(out).toLowerCase().endsWith(LOCAL_PACK_EXT)) out = `${out}${LOCAL_PACK_EXT}`;
      const written = await writeLocalPackFile(out, packObj);
      return {
        path: written,
        invite: packObj.invite,
        verification: packObj.verification,
        fileCount: packObj.fileCount,
        workspaceId: meta.id,
        name: meta.name,
        offline: true,
      };
    });
  }

  /** W4: join from a .kula-share file (no relay). */
  async function importLocalPack(packPath, { pinnedRoots = [] } = {}) {
    requireKeyStore();
    return withInflight(async () => {
      const packObj = await readLocalPackFile(packPath);
      const parent = path.join(documentsDir || path.join(userDataDir, "Documents"), PARENT_DIR_NAME);
      await fs.promises.mkdir(parent, { recursive: true });
      const folderName = safeFolderName(packObj.name || "Shared workspace");
      let dest = path.join(parent, folderName);
      for (let n = 2; fs.existsSync(dest); n += 1) dest = path.join(parent, `${folderName} ${n}`);
      await workspaceApi.assertAllowedWorkspacePath(dest, { pinnedRoots });
      await fs.promises.mkdir(dest, { recursive: true });
      let unpacked;
      try {
        unpacked = await unpackLocalPack(dest, packObj, { allowLoopback: true });
      } catch (err) {
        await fs.promises.rm(dest, { recursive: true, force: true }).catch(() => {});
        throw err;
      }
      const registry = await workspaceApi.registerExisting({
        id: unpacked.meta.id,
        name: unpacked.meta.name,
        path: dest,
        createdAt: unpacked.meta.createdAt,
      });
      saveWorkspaceKey(unpacked.meta.id, unpacked.key);
      saveWorkspaceKey(unpacked.remoteWorkspaceId, unpacked.key);
      return {
        workspace: registry,
        meta: unpacked.meta,
        fileCount: unpacked.fileCount,
        verification: unpacked.verification,
        remoteWorkspaceId: unpacked.remoteWorkspaceId,
        name: unpacked.name,
        offline: true,
        path: dest,
      };
    });
  }

  /**
   * Share via relay; on relay failure optionally fall through is left to the UI.
   * Helper used when UI asks "is relay reachable?".
   */
  async function probeRelay() {
    try {
      const relay = await resolveRelay();
      const { request } = require("./syncKit/relayClient.cjs");
      const base = String(relay.relayUrl || "").replace(/\/+$/, "");
      const health = await request("GET", `${base}/health`);
      let open = false;
      try {
        open = Boolean(JSON.parse(health.buf.toString("utf8"))?.open);
      } catch {
        /* older relays have no flag */
      }
      return {
        ok: true,
        relayUrl: relay.relayUrl,
        local: Boolean(relay.local),
        token: Boolean(relay.token),
        open,
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }

  function busy() {
    return inflight > 0;
  }

  async function stop({ force = false } = {}) {
    if (!force && inflight > 0) {
      await new Promise((resolve) => {
        stopAfterInflight = resolve;
      });
    }
    if (localRelay) {
      await localRelay.stop().catch(() => {});
      localRelay = null;
      localRelayInfo = null;
    }
  }

  return {
    shareWorkspace,
    joinInvite,
    exportLocalPack,
    importLocalPack,
    collabSessionForNote,
    collabSessionForFile,
    persistYdoc,
    setLiveLock,
    isLiveLocked,
    listLiveLocks,
    quarantineLiveConflicts,
    personalLivePairingPayload,
    personalCreds,
    acceptLivePairingPayload,
    probeRelay,
    decodeInvite: (raw) => decodeInvite(raw, { allowLoopback: loopbackAllowed() }),
    resolveRelayUrl: async () => (await resolveRelay())?.relayUrl || "",
    resolveRelay,
    getDefaultRelay: bakedDefault,
    ensureLocalRelay,
    stop,
    busy,
    getSettings: () => {
      const s = readSettings();
      const baked = bakedDefault();
      return {
        ...s,
        defaultRelayUrl: String(baked.url || "").trim(),
        effectiveRelayHint: s.relayUrl || baked.url || "(LAN local relay)",
      };
    },
    setRelayUrl: (relayUrl) => {
      const cleaned = String(relayUrl || "").trim();
      if (cleaned) assertSafeRelayUrl(cleaned, { allowLoopback: loopbackAllowed() });
      return writeSettings({ relayUrl: cleaned });
    },
    setRelayToken: (relayToken) => writeSettings({ relayToken: String(relayToken || "").trim() }),
    setDisplayName: (name) => writeSettings({ displayName: String(name || "").trim().slice(0, 80) }),
    canDeployCloudflare: () => Boolean(findSourceRelayDir()),
    /**
     * Guided Cloudflare deploy. Stores relay URL (+ optional bearer) in settings.
     * @param {{ apiToken: string, accountId?: string, useBearerToken?: boolean, onProgress?: (s: string) => void }} opts
     */
    async deployCloudflare(opts = {}) {
      const bearer =
        opts.useBearerToken === false
          ? ""
          : String(opts.relayBearerToken || readSettings().relayToken || "").trim() ||
            crypto.randomBytes(24).toString("base64url");
      const result = await deployCloudflareRelay({
        userDataDir,
        apiToken: opts.apiToken,
        accountId: opts.accountId,
        relayBearerToken: bearer || undefined,
        onProgress: opts.onProgress,
      });
      writeSettings({
        relayUrl: result.relayUrl,
        relayToken: bearer,
        cloudflareDeployedAt: new Date().toISOString(),
      });
      return { ...result, relayToken: bearer };
    },
  };
}

function registerSyncKit({ app, ipcMain, workspaceApi, safeStorage, getPinnedRoots } = {}) {
  const encryptionAvailable = () => Boolean(safeStorage?.isEncryptionAvailable?.());
  const pinned = getPinnedRoots || (() => []);
  const host = createSyncKitHost({
    userDataDir: app.getPath("userData"),
    documentsDir: app.getPath("documents"),
    workspaceApi,
    encryptString: (s) => safeStorage.encryptString(s),
    decryptString: (b) => safeStorage.decryptString(b),
    encryptionAvailable,
    getPinnedRoots: pinned,
  });

  // textFiles / journal writers ask the gate without importing this host (no cycles).
  const { configureLiveLockGate } = require("./liveLockGate.cjs");
  configureLiveLockGate({
    getPinnedRoots: pinned,
    memIsLocked: (absPath) => {
      const hit = liveLocks.relForAbs(absPath, pinned);
      return Boolean(hit && host.isLiveLocked(hit.rel));
    },
  });

  ipcMain.handle("sync-kit-share", async (_e, { workspaceId } = {}) => host.shareWorkspace(workspaceId));
  ipcMain.handle("sync-kit-join", async (_e, { invite, pinnedRoots } = {}) => host.joinInvite(invite, { pinnedRoots }));
  ipcMain.handle("sync-kit-decode", (_e, { invite } = {}) => {
    const d = host.decodeInvite(invite);
    return {
      workspaceId: d.workspaceId,
      relayUrl: d.relayUrl,
      name: d.name,
      verification: d.verification,
    };
  });
  ipcMain.handle("sync-kit-settings-get", () => host.getSettings());
  ipcMain.handle("sync-kit-settings-set", (_e, patch = {}) => {
    if (patch.relayUrl != null) host.setRelayUrl(patch.relayUrl);
    if (patch.relayToken != null) host.setRelayToken(patch.relayToken);
    if (patch.displayName != null) host.setDisplayName(patch.displayName);
    return host.getSettings();
  });
  ipcMain.handle("sync-kit-relay-ensure", () => host.ensureLocalRelay());
  ipcMain.handle("sync-kit-busy", () => host.busy());
  ipcMain.handle("sync-kit-collab-session", (_e, { notePath, filePath, kind } = {}) => {
    if (filePath) return host.collabSessionForFile(filePath, { kind: kind || "any" });
    return host.collabSessionForNote(notePath);
  });
  ipcMain.handle("sync-kit-ydoc-save", (_e, payload = {}) => host.persistYdoc(payload));
  ipcMain.handle("sync-kit-live-lock", (_e, payload = {}) => host.setLiveLock(payload));
  ipcMain.handle("sync-kit-live-locked", (_e, { relPath } = {}) => host.isLiveLocked(relPath));
  ipcMain.handle("sync-kit-live-locks", () => host.listLiveLocks());
  ipcMain.handle("sync-kit-quarantine-live-conflicts", (_e, { absPath } = {}) =>
    host.quarantineLiveConflicts(absPath),
  );
  ipcMain.handle("sync-kit-live-pairing-payload", () => host.personalLivePairingPayload());
  ipcMain.handle("sync-kit-live-pairing-accept", (_e, { payload } = {}) =>
    host.acceptLivePairingPayload(payload),
  );
  ipcMain.handle("sync-kit-export-pack", (_e, { workspaceId, destPath } = {}) =>
    host.exportLocalPack(workspaceId, destPath),
  );
  ipcMain.handle("sync-kit-import-pack", (_e, { packPath, pinnedRoots } = {}) =>
    host.importLocalPack(packPath, { pinnedRoots }),
  );
  ipcMain.handle("sync-kit-relay-probe", () => host.probeRelay());
  ipcMain.handle("sync-kit-can-deploy-cloudflare", () => host.canDeployCloudflare());
  ipcMain.handle("sync-kit-deploy-cloudflare", async (event, payload = {}) => {
    const sender = event.sender;
    return host.deployCloudflare({
      apiToken: payload.apiToken,
      accountId: payload.accountId,
      useBearerToken: payload.useBearerToken,
      relayBearerToken: payload.relayBearerToken,
      onProgress: (line) => {
        try {
          if (!sender.isDestroyed()) sender.send("sync-kit-deploy-progress", line);
        } catch {
          /* ignore */
        }
      },
    });
  });

  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    if (!host.busy()) {
      host.stop({ force: true }).catch(() => {});
      return;
    }
    event.preventDefault();
    quitting = true;
    host
      .stop({ force: false })
      .catch(() => {})
      .finally(() => app.exit(0));
  });

  return host;
}

module.exports = { createSyncKitHost, registerSyncKit };
