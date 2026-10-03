/**
 * Bring-your-own Google Drive sync (no server database).
 * Uses Google Identity Services OAuth token client + Drive API from the browser.
 * Scope: drive.file — only files this app creates/opens.
 *
 * Access tokens (~1h) are persisted in localStorage and silently refreshed before
 * expiry / on 401 so the Drive connection does not “expire” for normal use.
 */

import { getRuntimeConfig } from "./runtimeConfig.js";
import { sourceTagProperties, propertiesMatch } from "./driveSourceTag.js";

const TOKEN_KEY = "chromeLikePdf.drive.token";
const FOLDER_KEY = "chromeLikePdf.drive.folderId";
const ACCOUNT_KEY = "chromeLikePdf.account";
const LINK_MAP_KEY = "chromeLikePdf.drive.links";
const APP_FOLDER_NAME = "Offline PDF Editor";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
const REFRESH_SKEW_MS = 5 * 60 * 1000;

let memoryToken = null;
let keepAliveTimer = null;
let refreshInFlight = null;

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function getDriveAccount() {
  return readJson(ACCOUNT_KEY, null);
}

function stopTokenKeepAlive() {
  if (keepAliveTimer) {
    clearTimeout(keepAliveTimer);
    keepAliveTimer = null;
  }
}

/** Clear only the OAuth access token (keep account so we can silent-refresh). */
export function clearDriveToken() {
  memoryToken = null;
  stopTokenKeepAlive();
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/** Full disconnect — token + account. */
export function clearDriveSession() {
  clearDriveToken();
  localStorage.removeItem(ACCOUNT_KEY);
  if (typeof window !== "undefined" && window.electronAPI?.clearGoogleOAuth) {
    window.electronAPI.clearGoogleOAuth({ clientId: getRuntimeConfig().googleClientId || "" }).catch(() => {});
  }
}

function getStoredToken() {
  if (memoryToken?.access_token && memoryToken.expires_at > Date.now() + 30_000) {
    return memoryToken;
  }
  let stored = readJson(TOKEN_KEY, null);
  // Migrate older sessionStorage tokens (bug: written to session, read from local).
  if (!stored?.access_token) {
    try {
      const legacy = sessionStorage.getItem(TOKEN_KEY);
      if (legacy) {
        stored = JSON.parse(legacy);
        if (stored?.access_token) {
          writeJson(TOKEN_KEY, stored);
          sessionStorage.removeItem(TOKEN_KEY);
        }
      }
    } catch {
      /* ignore */
    }
  }
  if (stored?.access_token && stored.expires_at > Date.now() + 30_000) {
    memoryToken = stored;
    return stored;
  }
  return null;
}

function setStoredToken(tokenResponse) {
  const expiresIn = Number(tokenResponse.expires_in || 3600) * 1000;
  memoryToken = {
    access_token: tokenResponse.access_token,
    expires_at: Date.now() + expiresIn,
    scope: tokenResponse.scope || DRIVE_SCOPE,
  };
  writeJson(TOKEN_KEY, memoryToken);
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export function isDriveConnected() {
  const account = getDriveAccount();
  if (!account || account.provider !== "google-drive") return false;
  // Account means “linked”; token may be refreshed on demand.
  return true;
}

/** True when a non-expired access token is available locally. */
export function hasLiveDriveToken() {
  return Boolean(getStoredToken()?.access_token);
}

export function canUseGoogleDrive() {
  if (typeof window !== "undefined" && window.electronAPI) return true;
  return location.protocol === "http:" || location.protocol === "https:";
}

export async function ensureGisScript() {
  if (window.google?.accounts?.oauth2) return;
  await new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-gis="1"]');
    if (existing) {
      if (window.google?.accounts?.oauth2) return resolve();
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Identity script")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.gis = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Google Identity script"));
    document.head.append(script);
  });
}

async function requestAccessToken(clientId, { interactive = true, forceConsent = false } = {}) {
  if (typeof window !== "undefined" && window.electronAPI?.startGoogleOAuth) {
    let response;
    try {
      response = await window.electronAPI.startGoogleOAuth({
        clientId,
        clientSecret: getRuntimeConfig().googleClientSecret || "",
        scope: DRIVE_SCOPE,
        interactive,
        forceConsent,
      });
    } catch (err) {
      const message = String(err?.message || err).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "");
      throw new Error(message);
    }
    if (!response?.access_token) {
      throw new Error("Google Drive authorization returned no access token.");
    }
    setStoredToken(response);
    return response;
  }
  await ensureGisScript();
  if (!window.google?.accounts?.oauth2) {
    throw new Error("Google Identity Services is not available.");
  }
  return new Promise((resolve, reject) => {
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response?.error) {
          reject(new Error(response.error_description || response.error));
          return;
        }
        if (!response?.access_token) {
          reject(new Error("Google Drive authorization returned no access token."));
          return;
        }
        setStoredToken(response);
        resolve(response);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || "Google Drive authorization cancelled."));
      },
    });
    // Silent: ""; reconnect: ""; first link / missing scopes: "consent".
    let prompt = "";
    if (interactive && forceConsent) prompt = "consent";
    tokenClient.requestAccessToken({ prompt });
  });
}

function scheduleTokenKeepAlive(clientId) {
  stopTokenKeepAlive();
  if (!clientId) return;
  const token = getStoredToken();
  if (!token?.expires_at) return;
  const delay = Math.max(60_000, token.expires_at - Date.now() - REFRESH_SKEW_MS);
  keepAliveTimer = setTimeout(() => {
    refreshAccessToken(clientId, { interactiveFallback: false })
      .then(() => scheduleTokenKeepAlive(clientId))
      .catch(() => {
        /* Next Drive call will refresh interactively if needed. */
      });
  }, delay);
}

async function refreshAccessToken(clientId, { interactiveFallback = true } = {}) {
  if (!clientId) throw new Error("googleClientId is not configured.");
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      await requestAccessToken(clientId, { interactive: false });
      return getStoredToken();
    } catch (silentError) {
      if (!interactiveFallback) throw silentError;
      await requestAccessToken(clientId, { interactive: true });
      return getStoredToken();
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function driveFetch(path, { method = "GET", headers = {}, body, raw = false, _retried = false } = {}) {
  let token = getStoredToken();
  if (!token?.access_token) {
    const clientId = getRuntimeConfig().googleClientId || "";
    if (clientId && getDriveAccount()?.provider === "google-drive") {
      await ensureAccessToken(clientId);
      token = getStoredToken();
    }
  }
  if (!token?.access_token) throw new Error("Not connected to Google Drive.");
  const res = await fetch(path.startsWith("http") ? path : `https://www.googleapis.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      ...headers,
    },
    body,
  });
  if (res.status === 401) {
    clearDriveToken();
    if (!_retried) {
      const clientId = getRuntimeConfig().googleClientId || "";
      if (clientId && getDriveAccount()?.provider === "google-drive") {
        try {
          await refreshAccessToken(clientId, { interactiveFallback: true });
          return driveFetch(path, { method, headers, body, raw, _retried: true });
        } catch {
          /* fall through */
        }
      }
    }
    throw new Error("Google Drive session expired. Connect again.");
  }
  if (res.status === 403) {
    let detail = "";
    try {
      const err = await res.json();
      detail = err?.error?.message || JSON.stringify(err);
    } catch {
      detail = await res.text().catch(() => "");
    }
    if (/insufficient.*(scope|authentication)/i.test(detail)) {
      clearDriveSession();
      throw new Error(
        "Google signed you in without Drive permission. In Account click Disconnect, then Connect Google Drive again and accept Drive access. If it still fails: Google Account → Security → Third-party access → remove this app, then Connect again."
      );
    }
    throw new Error(`Drive API 403: ${detail || res.statusText}`);
  }
  if (!res.ok) {
    let detail = "";
    try {
      const err = await res.json();
      detail = err?.error?.message || JSON.stringify(err);
    } catch {
      detail = await res.text().catch(() => "");
    }
    throw new Error(`Drive API ${res.status}: ${detail || res.statusText}`);
  }
  if (raw) return res;
  if (res.status === 204) return null;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return res.json();
  return res.arrayBuffer();
}

async function fetchUserEmail() {
  const data = await driveFetch("https://www.googleapis.com/oauth2/v3/userinfo");
  return data?.email || "google-user";
}

export async function connectGoogleDrive(clientId) {
  if (!clientId) throw new Error("Paste a Google OAuth Client ID first, then Save.");
  if (!canUseGoogleDrive()) {
    throw new Error("Google Drive needs http(s) (Start-Web.bat / hosted URL) or the desktop app with loopback OAuth.");
  }

  const existingAccount = getDriveAccount();
  const existingToken = getStoredToken();
  const granted = String(existingToken?.scope || "");
  const hasDriveScope = !granted || /drive\.file|auth\/drive\b/i.test(granted);

  // Already linked with a live token — refresh silently and reuse (do not re-launch consent).
  if (existingAccount?.provider === "google-drive" && existingToken?.access_token && hasDriveScope) {
    try {
      scheduleTokenKeepAlive(clientId);
      await ensureAppFolder();
      return existingAccount;
    } catch {
      /* fall through to interactive connect */
    }
  }

  // Re-auth: keep account email when possible; only force consent if scopes were missing.
  const needConsent = !existingAccount || !hasDriveScope;
  if (!existingToken) clearDriveToken();
  await requestAccessToken(clientId, { interactive: true, forceConsent: needConsent });
  const token = getStoredToken();
  const newGranted = String(token?.scope || "");
  if (newGranted && !/drive\.file|auth\/drive\b/i.test(newGranted)) {
    clearDriveSession();
    throw new Error(
      "Google did not grant Drive access. On the Google permission screen, make sure Drive / file access is checked, then try Connect again."
    );
  }
  const email = await fetchUserEmail();
  const account = {
    id: `drive-${email}`,
    email,
    provider: "google-drive",
    signedInAt: new Date().toISOString(),
  };
  writeJson(ACCOUNT_KEY, account);
  await ensureAppFolder();
  scheduleTokenKeepAlive(clientId);
  return account;
}

export async function ensureAccessToken(clientId, { interactive = false } = {}) {
  const existing = getStoredToken();
  if (existing) {
    scheduleTokenKeepAlive(clientId);
    return existing;
  }
  if (!clientId) throw new Error("googleClientId is not configured.");
  const hasAccount = getDriveAccount()?.provider === "google-drive";
  // Default silent — never popup from background refresh / library load.
  // Pass interactive:true from Connect / user-driven Drive actions.
  await refreshAccessToken(clientId, { interactiveFallback: Boolean(interactive && hasAccount) });
  if (!getStoredToken()) {
    throw new Error(
      hasAccount
        ? "Drive access expired. Open Account and click Connect Google Drive."
        : "Not connected to Google Drive."
    );
  }
  scheduleTokenKeepAlive(clientId);
  return getStoredToken();
}

/** On app boot: restore Drive session without opening a browser unless token is still valid. */
export async function resumeDriveSession() {
  const account = getDriveAccount();
  if (!account || account.provider !== "google-drive") return null;
  const clientId = getRuntimeConfig().googleClientId || "";
  if (!clientId) return account;
  try {
    const existing = getStoredToken();
    if (existing) {
      scheduleTokenKeepAlive(clientId);
      return account;
    }
    // Silent only — never auto-launch Google UI on boot.
    await refreshAccessToken(clientId, { interactiveFallback: false });
  } catch {
    /* Keep account linked; Account UI shows Reconnect / Connect again. */
  }
  return account;
}

async function ensureAppFolder() {
  const cached = localStorage.getItem(FOLDER_KEY);
  if (cached) {
    try {
      const meta = await driveFetch(`/drive/v3/files/${cached}?fields=id,name,trashed`);
      if (meta?.trashed) {
        localStorage.removeItem(FOLDER_KEY);
      } else if (meta?.id) {
        return meta.id;
      } else {
        localStorage.removeItem(FOLDER_KEY);
      }
    } catch {
      localStorage.removeItem(FOLDER_KEY);
    }
  }
  const q = encodeURIComponent(
    `name='${APP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listed = await driveFetch(`/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name)`);
  const existing = listed?.files?.[0];
  if (existing?.id) {
    localStorage.setItem(FOLDER_KEY, existing.id);
    return existing.id;
  }
  const created = await driveFetch("/drive/v3/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: APP_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
    }),
  });
  localStorage.setItem(FOLDER_KEY, created.id);
  return created.id;
}

function getLinkMap() {
  return readJson(LINK_MAP_KEY, {});
}

function setLink(fingerprint, link) {
  const map = getLinkMap();
  map[fingerprint] = { ...map[fingerprint], ...link, updatedAt: new Date().toISOString() };
  writeJson(LINK_MAP_KEY, map);
}

export function getLinkForFingerprint(fingerprint) {
  if (!fingerprint) return null;
  return getLinkMap()[fingerprint] || null;
}

/** Move a Drive link from an old content-hash key to the stable document id. */
export function migrateDriveLink(fromKey, toKey) {
  if (!fromKey || !toKey || fromKey === toKey) return false;
  const map = getLinkMap();
  if (!map[fromKey]) return false;
  map[toKey] = { ...map[fromKey], ...(map[toKey] || {}) };
  delete map[fromKey];
  writeJson(LINK_MAP_KEY, map);
  return true;
}

function safeFileName(name) {
  return String(name || "document.pdf").replace(/[\\/:*?"<>|]/g, "_");
}

function projectSidecarName(pdfName) {
  const base = safeFileName(pdfName).replace(/\.pdf$/i, "");
  return `${base}.edit.json`;
}

async function findChildByName(folderId, name) {
  const q = encodeURIComponent(`'${folderId}' in parents and name='${name.replace(/'/g, "\\'")}' and trashed=false`);
  const listed = await driveFetch(
    `/drive/v3/files?q=${q}&fields=files(id,name,mimeType,modifiedTime,size,appProperties)`
  );
  return listed?.files?.[0] || null;
}

/** Disambiguate same-name uploads when fingerprint does not match. */
function uniqueDriveFileName(name, fingerprint) {
  const safe = safeFileName(name);
  const short = String(fingerprint || "").replace(/[^a-f0-9]/gi, "").slice(0, 8) || String(Date.now());
  const dot = safe.lastIndexOf(".");
  if (dot > 0) return `${safe.slice(0, dot)}-${short}${safe.slice(dot)}`;
  return `${safe}-${short}`;
}

/**
 * Reuse an existing Drive file by name only when fingerprints match.
 * @returns {{ fileId: string|null, name: string }}
 */
function resolveNamedFileReuse(found, desiredName, fingerprint) {
  if (!found?.id) return { fileId: null, name: desiredName };
  const foundFp = String(found.appProperties?.fingerprint || "");
  const wantFp = String(fingerprint || "");
  if (wantFp && foundFp && wantFp === foundFp) {
    return { fileId: found.id, name: desiredName };
  }
  if (wantFp && foundFp && wantFp !== foundFp) {
    return { fileId: null, name: uniqueDriveFileName(desiredName, wantFp) };
  }
  if (wantFp && !foundFp) {
    // Unknown prior file — avoid clobbering; upload under a unique name.
    return { fileId: null, name: uniqueDriveFileName(desiredName, wantFp) };
  }
  return { fileId: found.id, name: desiredName };
}

async function uploadOrUpdateBinary({ folderId, fileId, name, mimeType, bytes, appProperties }) {
  const dataBlob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mimeType });

  // Content-only update when the file already exists
  if (fileId) {
    await driveFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
      {
        method: "PATCH",
        headers: { "Content-Type": mimeType },
        body: dataBlob,
        raw: true,
      }
    );
    if (appProperties || name) {
      return driveFetch(`/drive/v3/files/${fileId}?fields=id,name,modifiedTime,size`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(name ? { name } : {}),
          ...(appProperties ? { appProperties } : {}),
        }),
      });
    }
    return driveFetch(`/drive/v3/files/${fileId}?fields=id,name,modifiedTime,size`);
  }

  const metadata = {
    name,
    mimeType,
    parents: [folderId],
    ...(appProperties ? { appProperties } : {}),
  };
  const metaBlob = new Blob([JSON.stringify(metadata)], { type: "application/json" });
  const form = new FormData();
  form.append("metadata", metaBlob);
  form.append("file", dataBlob);
  return driveFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size",
    { method: "POST", body: form }
  );
}

const LIST_PAGE_SIZE = 1000;
const LIST_MAX_PAGES = 50;

function driveQueryValue(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * Every PDF in the app folder (all pages), each with its notes sidecar id, plus
 * usage totals: { docs, usage: { pdfBytes, pdfCount, notesBytes, notesCount } }.
 */
export async function listDriveLibrary() {
  const folderId = await ensureAppFolder();
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const fields = encodeURIComponent("nextPageToken,files(id,name,mimeType,modifiedTime,viewedByMeTime,size,appProperties,thumbnailLink)");
  const files = [];
  let pageToken = "";
  for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
    const listed = await driveFetch(
      `/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=${LIST_PAGE_SIZE}&fields=${fields}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
    );
    files.push(...(listed?.files || []));
    pageToken = listed?.nextPageToken || "";
    if (!pageToken) break;
  }
  const pdfs = files.filter((f) => f.mimeType === "application/pdf" || /\.pdf$/i.test(f.name));
  const sidecarFiles = files.filter((f) => /\.edit\.json$/i.test(f.name));
  const sidecars = new Map(sidecarFiles.map((f) => [f.name.toLowerCase(), f]));
  const sidecarsByPdf = new Map(sidecarFiles.filter((f) => f.appProperties?.pdfFileId).map((f) => [f.appProperties.pdfFileId, f]));
  const docs = pdfs.map((pdf) => ({
    ...pdf,
    projectFileId:
      sidecarsByPdf.get(pdf.id)?.id || sidecars.get(projectSidecarName(pdf.name).toLowerCase())?.id || pdf.appProperties?.projectFileId || null,
  }));
  const sum = (list) => list.reduce((n, f) => n + (Number(f.size) || 0), 0);
  return {
    docs,
    usage: { pdfBytes: sum(pdfs), pdfCount: pdfs.length, notesBytes: sum(sidecarFiles), notesCount: sidecarFiles.length },
  };
}

export async function listDriveDocuments() {
  return (await listDriveLibrary()).docs;
}

/** Move Drive files to the Drive trash (recoverable there for 30 days). */
export async function trashDriveFiles(fileIds) {
  const done = [];
  for (const id of fileIds || []) {
    if (!id) continue;
    await driveFetch(`/drive/v3/files/${id}?fields=id`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    });
    done.push(id);
  }
  const map = getLinkMap();
  let changed = false;
  for (const [fp, link] of Object.entries(map)) {
    if (done.includes(link?.pdfFileId)) {
      map[fp] = { ...link, pdfFileId: null };
      changed = true;
    }
  }
  if (changed) writeJson(LINK_MAP_KEY, map);
  return done;
}

/* ---------- notes sidecars (gzip) ---------- */

/** Sidecar bytes for upload: gzipped JSON when the runtime can compress, else plain JSON. */
async function encodeSidecar(payload) {
  const json = JSON.stringify(payload);
  if (typeof CompressionStream === "function") {
    try {
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
      const gz = await new Response(stream).blob();
      return { blob: new Blob([gz], { type: "application/gzip" }), mimeType: "application/gzip", enc: "gzip" };
    } catch {
      /* fall through to plain JSON */
    }
  }
  return { blob: new Blob([json], { type: "application/json" }), mimeType: "application/json", enc: "" };
}

/** Parse a sidecar download, gzipped (new) or plain JSON (older uploads). */
export async function decodeSidecar(bytes) {
  const u8 = new Uint8Array(bytes);
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    if (typeof DecompressionStream !== "function") throw new Error("This device can't read compressed notes.");
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(await new Response(stream).text());
  }
  return JSON.parse(new TextDecoder().decode(u8));
}

/** Download and parse a notes sidecar; null when it's missing or unreadable. */
export async function fetchDriveNotes(projectFileId) {
  if (!projectFileId) return null;
  try {
    return await decodeSidecar(await downloadDriveFile(projectFileId));
  } catch {
    return null;
  }
}

/* ---------- finding an existing copy ---------- */

async function findOne(folderId, clauses, fields = "id,name,mimeType,modifiedTime,size,trashed,appProperties") {
  const q = encodeURIComponent([`'${folderId}' in parents`, "trashed=false", ...clauses].join(" and "));
  const listed = await driveFetch(`/drive/v3/files?q=${q}&pageSize=5&fields=files(${fields})`);
  return listed?.files?.[0] || null;
}

function appPropClause(key, value) {
  return `appProperties has { key='${driveQueryValue(key)}' and value='${driveQueryValue(value)}' }`;
}

/** A PDF already on Drive with exactly these bytes (stored once, whatever its name). */
function findPdfByFingerprint(folderId, fingerprint) {
  if (!fingerprint) return Promise.resolve(null);
  return findOne(folderId, ["mimeType='application/pdf'", appPropClause("fingerprint", fingerprint)]);
}

/** The Drive copy of the file at this pinned-folder path, even if its bytes changed since. */
function findPdfBySourceTag(folderId, tag) {
  const props = sourceTagProperties(tag);
  const n = Number(props.pn);
  if (!props.r || !n) return Promise.resolve(null);
  const clauses = ["mimeType='application/pdf'", appPropClause("r", props.r), appPropClause("pn", props.pn)];
  for (let i = 0; i < n; i += 1) clauses.push(appPropClause(`p${i}`, props[`p${i}`]));
  return findOne(folderId, clauses);
}

function findSidecarForPdf(folderId, pdfFileId) {
  return findOne(folderId, [appPropClause("pdfFileId", pdfFileId)]);
}

/* ---------- pinned folders known to every device (roots.json) ---------- */

const ROOTS_FILE = "roots.json";

export async function readDriveRoots() {
  const folderId = await ensureAppFolder();
  const file = await findChildByName(folderId, ROOTS_FILE);
  if (!file?.id) return { roots: [], fileId: null };
  try {
    const parsed = JSON.parse(new TextDecoder().decode(await downloadDriveFile(file.id)));
    return { roots: Array.isArray(parsed?.roots) ? parsed.roots : [], fileId: file.id };
  } catch {
    return { roots: [], fileId: file.id };
  }
}

export async function writeDriveRoots(roots, fileId = null) {
  const folderId = await ensureAppFolder();
  const bytes = new Blob([JSON.stringify({ version: 1, roots }, null, 2)], { type: "application/json" });
  return uploadOrUpdateBinary({ folderId, fileId, name: ROOTS_FILE, mimeType: "application/json", bytes, appProperties: { app: "offline-pdf-editor" } });
}

/**
 * Existing Drive PDF whose bytes already match `fingerprint`, or null. A file
 * that is gone or trashed clears the id so the caller re-resolves by name.
 */
async function fetchUnchangedPdf(fileId, fingerprint) {
  let meta;
  try {
    meta = await driveFetch(`/drive/v3/files/${fileId}?fields=id,name,modifiedTime,size,trashed,appProperties`);
  } catch (error) {
    if (/\b404\b|not ?found/i.test(String(error?.message || ""))) return { missing: true };
    throw error;
  }
  if (!meta?.id || meta.trashed) return { missing: true };
  if (fingerprint && meta.appProperties?.fingerprint === fingerprint) return { unchanged: meta };
  return {};
}

export async function savePdfBundleToDrive({
  pdfName,
  pdfBytes,
  projectData,
  fingerprint,
  existingPdfFileId,
  existingProjectFileId,
  sourceTag = null,
}) {
  const folderId = await ensureAppFolder();
  let name = safeFileName(pdfName.endsWith(".pdf") ? pdfName : `${pdfName}.pdf`);
  let sideName = projectSidecarName(name);

  let pdfFileId = existingPdfFileId || getLinkForFingerprint(fingerprint)?.pdfFileId || null;
  let projectFileId = existingProjectFileId || getLinkForFingerprint(fingerprint)?.projectFileId || null;

  let unchangedPdf = null;
  if (pdfFileId) {
    const check = await fetchUnchangedPdf(pdfFileId, fingerprint);
    if (check.missing) {
      pdfFileId = null;
      projectFileId = null;
    } else if (check.unchanged) {
      unchangedPdf = check.unchanged;
      name = unchangedPdf.name || name;
      sideName = projectSidecarName(name);
    }
  }

  if (!pdfFileId) {
    const sameBytes = await findPdfByFingerprint(folderId, fingerprint).catch(() => null);
    if (sameBytes?.id) {
      pdfFileId = sameBytes.id;
      unchangedPdf = sameBytes;
      name = sameBytes.name || name;
      sideName = projectSidecarName(name);
      projectFileId = null;
    }
  }
  if (!pdfFileId && sourceTag) {
    const samePath = await findPdfBySourceTag(folderId, sourceTag).catch(() => null);
    if (samePath?.id) {
      pdfFileId = samePath.id;
      name = samePath.name || name;
      sideName = projectSidecarName(name);
      projectFileId = null;
    }
  }
  if (!pdfFileId) {
    const found = await findChildByName(folderId, name);
    const resolved = resolveNamedFileReuse(found, name, fingerprint);
    pdfFileId = resolved.fileId;
    if (resolved.name !== name) {
      name = resolved.name;
      sideName = projectSidecarName(name);
      projectFileId = null;
    }
  }
  if (!projectFileId && pdfFileId) {
    const side = await findSidecarForPdf(folderId, pdfFileId).catch(() => null);
    if (side?.id) {
      projectFileId = side.id;
      sideName = side.name || sideName;
    }
  }
  if (!projectFileId) {
    const found = await findChildByName(folderId, sideName);
    const resolved = resolveNamedFileReuse(found, sideName, fingerprint);
    projectFileId = resolved.fileId;
    if (!projectFileId && resolved.name !== sideName) {
      sideName = resolved.name;
    }
  }

  const pdfProps = {
    fingerprint: fingerprint || "",
    app: "offline-pdf-editor",
    ...sourceTagProperties(sourceTag, { clearUnused: Boolean(pdfFileId) }),
  };
  let pdfResult;
  if (unchangedPdf) {
    // Same bytes already on Drive: only refresh the path tag if it moved.
    pdfResult = propertiesMatch(unchangedPdf.appProperties, pdfProps)
      ? unchangedPdf
      : await driveFetch(`/drive/v3/files/${unchangedPdf.id}?fields=id,name,modifiedTime,size`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appProperties: pdfProps }),
        });
  } else {
    pdfResult = await uploadOrUpdateBinary({
      folderId,
      fileId: pdfFileId,
      name,
      mimeType: "application/pdf",
      bytes: pdfBytes,
      appProperties: pdfProps,
    });
  }

  const projectPayload = {
    ...projectData,
    ...(sourceTag?.rootId && sourceTag.rel ? { source: { rootId: sourceTag.rootId, rootName: sourceTag.rootName || "", rel: sourceTag.rel } } : {}),
    drive: {
      pdfFileId: pdfResult.id,
      pdfName: name,
      savedAt: new Date().toISOString(),
    },
  };
  const sidecar = await encodeSidecar(projectPayload);
  const projectResult = await uploadOrUpdateBinary({
    folderId,
    fileId: projectFileId,
    name: sideName,
    mimeType: sidecar.mimeType,
    bytes: sidecar.blob,
    appProperties: {
      fingerprint: fingerprint || "",
      pdfFileId: pdfResult.id,
      app: "offline-pdf-editor",
      enc: sidecar.enc,
    },
  });

  if (fingerprint) {
    setLink(fingerprint, {
      pdfFileId: pdfResult.id,
      projectFileId: projectResult.id,
      pdfName: name,
    });
  }

  return {
    pdfFileId: pdfResult.id,
    projectFileId: projectResult.id,
    pdfName: name,
    modifiedTime: pdfResult.modifiedTime,
  };
}

export async function downloadDriveFile(fileId) {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    { raw: true }
  );
  return res.arrayBuffer();
}

/**
 * Create an "anyone with the link" permission and return webViewLink.
 * Works for files this app owns (drive.file scope).
 */
export async function shareDriveFile(fileId, { role = "reader" } = {}) {
  if (!fileId) throw new Error("No Drive file id to share. Save to Drive first.");
  await ensureAccessToken(getRuntimeConfig().googleClientId || "");
  try {
    await driveFetch(`/drive/v3/files/${fileId}/permissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "anyone", role: role === "writer" ? "writer" : "reader" }),
    });
  } catch (error) {
    // Permission may already exist
    if (!/already|exists|403/i.test(String(error?.message || error))) throw error;
  }
  const meta = await driveFetch(
    `/drive/v3/files/${fileId}?fields=id,name,webViewLink,webContentLink,shared`
  );
  if (!meta?.webViewLink) {
    throw new Error("Share created but Drive did not return a link. Open the file in Drive to copy the link.");
  }
  return meta;
}

export async function openDriveDocument(doc) {
  const pdfBytes = await downloadDriveFile(doc.id);
  const project = await fetchDriveNotes(doc.projectFileId);
  return { pdfBytes, pdfName: doc.name, project, pdfFileId: doc.id, projectFileId: doc.projectFileId || null };
}

/** Phone Draw companion — sync a live PNG + meta JSON through the app Drive folder. */
const PHONE_DRAW_FILE_KEY = "chromeLikePdf.drive.phoneDrawFiles";

function safePhoneDrawSession(sessionId) {
  return String(sessionId || "default").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "default";
}

function phoneDrawNames(sessionId) {
  const safe = safePhoneDrawSession(sessionId);
  return {
    png: `phone-draw-${safe}.png`,
    meta: `phone-draw-${safe}-meta.json`,
  };
}

function getPhoneDrawFileIds() {
  return readJson(PHONE_DRAW_FILE_KEY, {});
}

function setPhoneDrawFileIds(sessionId, patch) {
  const key = safePhoneDrawSession(sessionId);
  const all = getPhoneDrawFileIds();
  const prev = all[key] && typeof all[key] === "object" ? all[key] : {};
  // Migrate legacy flat { pngFileId, metaFileId } once into "default"
  if (all.pngFileId || all.metaFileId) {
    all.default = {
      pngFileId: all.pngFileId || all.default?.pngFileId || null,
      metaFileId: all.metaFileId || all.default?.metaFileId || null,
    };
    delete all.pngFileId;
    delete all.metaFileId;
  }
  all[key] = { ...prev, ...patch };
  writeJson(PHONE_DRAW_FILE_KEY, all);
}

function getPhoneDrawIdsForSession(sessionId) {
  const all = getPhoneDrawFileIds();
  const key = safePhoneDrawSession(sessionId);
  if (all[key] && typeof all[key] === "object") return all[key];
  if (key === "default" && (all.pngFileId || all.metaFileId)) {
    return { pngFileId: all.pngFileId || null, metaFileId: all.metaFileId || null };
  }
  return {};
}

export async function uploadPhoneDrawing({ pngBlob, status = "drawing", sessionId = "" }) {
  const folderId = await ensureAppFolder();
  const names = phoneDrawNames(sessionId);
  const ids = getPhoneDrawIdsForSession(sessionId);
  let pngFileId = ids.pngFileId || null;
  let metaFileId = ids.metaFileId || null;

  if (!pngFileId) {
    const found = await findChildByName(folderId, names.png);
    if (found) pngFileId = found.id;
  }
  if (!metaFileId) {
    const found = await findChildByName(folderId, names.meta);
    if (found) metaFileId = found.id;
  }

  const pngResult = await uploadOrUpdateBinary({
    folderId,
    fileId: pngFileId,
    name: names.png,
    mimeType: "image/png",
    bytes: pngBlob,
    appProperties: { app: "offline-pdf-editor", kind: "phone-draw", session: safePhoneDrawSession(sessionId) },
  });

  const meta = {
    status,
    sessionId: sessionId || "",
    updatedAt: new Date().toISOString(),
    app: "offline-pdf-editor",
  };
  const metaBlob = new Blob([JSON.stringify(meta)], { type: "application/json" });
  const metaResult = await uploadOrUpdateBinary({
    folderId,
    fileId: metaFileId,
    name: names.meta,
    mimeType: "application/json",
    bytes: metaBlob,
    appProperties: { app: "offline-pdf-editor", kind: "phone-draw-meta", session: safePhoneDrawSession(sessionId) },
  });

  setPhoneDrawFileIds(sessionId, { pngFileId: pngResult.id, metaFileId: metaResult.id });
  return { pngFileId: pngResult.id, metaFileId: metaResult.id, meta, modifiedTime: pngResult.modifiedTime };
}

export async function pullPhoneDrawing(sessionId = "") {
  const folderId = await ensureAppFolder();
  const names = phoneDrawNames(sessionId);
  const ids = getPhoneDrawIdsForSession(sessionId);
  let pngFileId = ids.pngFileId || null;
  let metaFileId = ids.metaFileId || null;

  if (!pngFileId) {
    const found = await findChildByName(folderId, names.png);
    if (found) pngFileId = found.id;
  }
  if (!metaFileId) {
    const found = await findChildByName(folderId, names.meta);
    if (found) metaFileId = found.id;
  }
  if (!pngFileId) return null;

  setPhoneDrawFileIds(sessionId, {
    ...(pngFileId ? { pngFileId } : {}),
    ...(metaFileId ? { metaFileId } : {}),
  });

  let meta = { status: "drawing", updatedAt: "", sessionId: sessionId || "" };
  let metaModified = "";
  if (metaFileId) {
    try {
      const metaInfo = await driveFetch(`/drive/v3/files/${metaFileId}?fields=id,modifiedTime`);
      metaModified = metaInfo?.modifiedTime || "";
      const raw = await downloadDriveFile(metaFileId);
      meta = { ...meta, ...JSON.parse(new TextDecoder().decode(raw)) };
    } catch {
      /* keep defaults */
    }
  }

  const pngInfo = await driveFetch(`/drive/v3/files/${pngFileId}?fields=id,modifiedTime,size`);
  const pngBytes = await downloadDriveFile(pngFileId);
  const pngModified = pngInfo?.modifiedTime || "";
  return {
    pngBytes,
    meta,
    pngFileId,
    metaFileId,
    metaModified,
    modifiedTime: pngModified || metaModified || "",
  };
}

export async function clearPhoneDrawingInbox(sessionId = "") {
  const folderId = await ensureAppFolder();
  const names = phoneDrawNames(sessionId);
  const ids = getPhoneDrawIdsForSession(sessionId);
  let metaFileId = ids.metaFileId || null;
  if (!metaFileId) {
    const found = await findChildByName(folderId, names.meta);
    if (found) metaFileId = found.id;
  }
  if (!metaFileId) return;
  const meta = {
    status: "waiting",
    sessionId: sessionId || "",
    updatedAt: new Date().toISOString(),
    app: "offline-pdf-editor",
  };
  const metaBlob = new Blob([JSON.stringify(meta)], { type: "application/json" });
  await uploadOrUpdateBinary({
    folderId,
    fileId: metaFileId,
    name: names.meta,
    mimeType: "application/json",
    bytes: metaBlob,
  });
}

const BOARDS_FOLDER_NAME = "Boards";

async function ensureChildFolder(parentId, name) {
  const existing = await findChildByName(parentId, name);
  if (existing?.id && existing.mimeType === "application/vnd.google-apps.folder") {
    return existing.id;
  }
  const created = await driveFetch("/drive/v3/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    }),
  });
  return created.id;
}

function dataUrlToBlob(dataUrl) {
  const m = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  const binary = atob(m[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: m[1] || "image/jpeg" });
}

/**
 * List board folders (those containing board.json) under Offline PDF Editor/Boards.
 */
export async function listDriveBoards() {
  const appFolder = await ensureAppFolder();
  const boardsRoot = await ensureChildFolder(appFolder, BOARDS_FOLDER_NAME);
  const q = encodeURIComponent(
    `'${boardsRoot}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listed = await driveFetch(
    `/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=50&fields=files(id,name,modifiedTime)`
  );
  const folders = listed?.files || [];
  const boards = [];
  for (const folder of folders) {
    const boardJson = await findChildByName(folder.id, "board.json");
    if (!boardJson) continue;
    boards.push({
      id: folder.id,
      name: folder.name,
      kind: "board",
      boardJsonId: boardJson.id,
      modifiedTime: boardJson.modifiedTime || folder.modifiedTime,
    });
  }
  return boards;
}

/**
 * Save full board bundle under Offline PDF Editor/Boards/<name>/.
 * @param {object} board — live board state (with pdfBytes / items)
 */
/** Board column → pdfBytes last uploaded, so autosave only re-sends PDFs that changed. */
const boardBytesUploaded = new WeakMap();

export async function saveBoardBundleToDrive(board) {
  if (!board) throw new Error("No board to save.");
  const appFolder = await ensureAppFolder();
  const boardsRoot = await ensureChildFolder(appFolder, BOARDS_FOLDER_NAME);
  const boardName = safeFileName(board.name || "Untitled board");

  let folderId = board.driveFolderId || null;
  if (folderId) {
    try {
      const meta = await driveFetch(`/drive/v3/files/${folderId}?fields=id,name,trashed`);
      if (meta?.trashed) folderId = null;
    } catch {
      folderId = null;
    }
  }
  if (!folderId) {
    const existing = await findChildByName(boardsRoot, boardName);
    if (existing?.mimeType === "application/vnd.google-apps.folder") folderId = existing.id;
    else folderId = await ensureChildFolder(boardsRoot, boardName);
  }
  board.driveFolderId = folderId;

  const columnMetas = [];
  for (const col of board.columns) {
    let pdfName = safeFileName(col.pdfName.endsWith(".pdf") ? col.pdfName : `${col.pdfName}.pdf`);
    let sideName = projectSidecarName(pdfName);
    let pdfFileId = col.drivePdfFileId || null;
    let projectFileId = col.driveProjectFileId || null;
    if (!pdfFileId) {
      const found = await findChildByName(folderId, pdfName);
      const resolved = resolveNamedFileReuse(found, pdfName, col.pdfFingerprint);
      pdfFileId = resolved.fileId;
      if (resolved.name !== pdfName) {
        pdfName = resolved.name;
        sideName = projectSidecarName(pdfName);
        projectFileId = null;
      }
    }
    if (!projectFileId) {
      const found = await findChildByName(folderId, sideName);
      const resolved = resolveNamedFileReuse(found, sideName, col.pdfFingerprint);
      projectFileId = resolved.fileId;
      if (!projectFileId && resolved.name !== sideName) {
        sideName = resolved.name;
      }
    }

    const unchanged = pdfFileId && boardBytesUploaded.get(col) === col.pdfBytes;
    const pdfResult = unchanged
      ? { id: pdfFileId }
      : await uploadOrUpdateBinary({
          folderId,
          fileId: pdfFileId,
          name: pdfName,
          mimeType: "application/pdf",
          bytes: col.pdfBytes,
          appProperties: {
            fingerprint: col.pdfFingerprint || "",
            app: "offline-pdf-editor",
            kind: "board-column",
          },
        });
    boardBytesUploaded.set(col, col.pdfBytes);

    const projectPayload = {
      version: 1,
      annotations: col.annotations || [],
      pdfName,
      fingerprint: col.pdfFingerprint || "",
      drive: {
        pdfFileId: pdfResult.id,
        pdfName,
        savedAt: new Date().toISOString(),
      },
    };
    const projectBytes = new Blob([JSON.stringify(projectPayload, null, 2)], { type: "application/json" });
    const projectResult = await uploadOrUpdateBinary({
      folderId,
      fileId: projectFileId,
      name: sideName,
      mimeType: "application/json",
      bytes: projectBytes,
      appProperties: {
        fingerprint: col.pdfFingerprint || "",
        pdfFileId: pdfResult.id,
        app: "offline-pdf-editor",
        kind: "board-column",
      },
    });

    col.drivePdfFileId = pdfResult.id;
    col.driveProjectFileId = projectResult.id;
    columnMetas.push({
      id: col.id,
      type: "pdf",
      pdfName,
      pdfFingerprint: col.pdfFingerprint || "",
      zoom: col.zoom,
      rotation: col.rotation,
      x: Number.isFinite(col.x) ? col.x : 80,
      y: Number.isFinite(col.y) ? col.y : 80,
      width: Number.isFinite(col.width) ? col.width : 520,
      widthFrac: col.widthFrac,
      scrollTop: 0,
      drivePdfFileId: pdfResult.id,
      driveProjectFileId: projectResult.id,
    });
  }

  const itemMetas = [];
  for (const item of board.items || []) {
    let driveFileId = item.driveFileId || null;
    let imageName = null;
    if (item.imageDataUrl) {
      imageName = `item-${item.id}.jpg`;
      const blob = dataUrlToBlob(item.imageDataUrl);
      if (blob) {
        if (!driveFileId) {
          const found = await findChildByName(folderId, imageName);
          if (found) driveFileId = found.id;
        }
        const uploaded = await uploadOrUpdateBinary({
          folderId,
          fileId: driveFileId,
          name: imageName,
          mimeType: blob.type || "image/jpeg",
          bytes: blob,
          appProperties: { app: "offline-pdf-editor", kind: "board-item" },
        });
        driveFileId = uploaded.id;
        item.driveFileId = driveFileId;
      }
    }
    const { imageDataUrl, ...rest } = item;
    itemMetas.push({
      ...rest,
      driveFileId,
      hasImage: Boolean(imageDataUrl || driveFileId),
    });
  }

  const boardJson = {
    version: 2,
    boardVersion: 2,
    kind: "board",
    name: boardName,
    camera: board.camera || { x: 0, y: 0, scale: 1 },
    world: board.world || null,
    boardSourcePath: board.boardSourcePath || "",
    activeColumnId: board.activeColumnId,
    columns: columnMetas,
    items: itemMetas,
    savedAt: new Date().toISOString(),
  };

  let boardJsonId = board.driveBoardJsonId || null;
  if (!boardJsonId) {
    const found = await findChildByName(folderId, "board.json");
    if (found) boardJsonId = found.id;
  }
  const boardBlob = new Blob([JSON.stringify(boardJson, null, 2)], { type: "application/json" });
  const boardResult = await uploadOrUpdateBinary({
    folderId,
    fileId: boardJsonId,
    name: "board.json",
    mimeType: "application/json",
    bytes: boardBlob,
    appProperties: { app: "offline-pdf-editor", kind: "board" },
  });
  board.driveBoardJsonId = boardResult.id;

  return {
    folderId,
    boardJsonId: boardResult.id,
    name: boardName,
    modifiedTime: boardResult.modifiedTime,
  };
}

/**
 * Open a board folder from Drive into a restore payload (bytes filled).
 */
export async function openBoardFromDrive(folderId) {
  if (!folderId) throw new Error("No board folder id.");
  const boardJsonFile = await findChildByName(folderId, "board.json");
  if (!boardJsonFile) throw new Error("board.json not found in Drive folder.");
  const raw = await downloadDriveFile(boardJsonFile.id);
  const text = new TextDecoder().decode(raw);
  const meta = JSON.parse(text);

  const columns = [];
  for (const col of meta.columns || []) {
    if (!col.drivePdfFileId) continue;
    const pdfBytes = await downloadDriveFile(col.drivePdfFileId);
    let annotations = [];
    if (col.driveProjectFileId) {
      try {
        const side = await decodeSidecar(await downloadDriveFile(col.driveProjectFileId));
        annotations = side.annotations || [];
      } catch {
        annotations = [];
      }
    }
    columns.push({
      id: col.id,
      type: "pdf",
      pdfName: col.pdfName,
      pdfFingerprint: col.pdfFingerprint || "",
      pdfBytes,
      pdfDoc: null,
      annotations,
      zoom: col.zoom || 1.25,
      rotation: col.rotation || 0,
      x: Number.isFinite(col.x) ? col.x : undefined,
      y: Number.isFinite(col.y) ? col.y : undefined,
      width: Number.isFinite(col.width) ? col.width : undefined,
      widthFrac: col.widthFrac,
      scrollTop: 0,
      pageInfo: [],
      drivePdfFileId: col.drivePdfFileId,
      driveProjectFileId: col.driveProjectFileId || null,
    });
  }

  const items = [];
  for (const item of meta.items || []) {
    const next = { ...item };
    if (item.driveFileId) {
      try {
        const imgBytes = await downloadDriveFile(item.driveFileId);
        const blob = new Blob([imgBytes]);
        next.imageDataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      } catch {
        /* keep without image */
      }
    }
    items.push(next);
  }

  return {
    boardVersion: meta.boardVersion || meta.version || 1,
    name: meta.name || "Untitled board",
    driveFolderId: folderId,
    driveBoardJsonId: boardJsonFile.id,
    boardSourcePath: meta.boardSourcePath || "",
    camera: meta.camera || null,
    world: meta.world || null,
    activeColumnId: meta.activeColumnId || null,
    columns,
    items,
  };
}

