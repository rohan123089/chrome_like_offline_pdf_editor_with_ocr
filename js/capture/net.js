/**
 * The one place Kula's renderer reaches the network for capture (rule 8: network calls go
 * through one logged function). Link previews use it and nothing else does.
 *
 * Every call is logged (time, host and path, purpose, outcome, how long) in memory and in
 * localStorage, so Settings can show what left the machine. The query string is never logged.
 * A call never throws: it returns { ok: false, error } and the caller falls back to a plain link.
 */

const LOG_KEY = "kula.net.log.v1";
const LOG_MAX = 200;
export const NET_TIMEOUT_MS = 6000;
export const NET_MAX_BYTES = 512 * 1024;

const memoryLog = [];

function safeUrlLabel(url) {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return "";
  }
}

function record(entry) {
  memoryLog.push(entry);
  if (memoryLog.length > LOG_MAX) memoryLog.shift();
  try {
    globalThis.localStorage?.setItem(LOG_KEY, JSON.stringify(memoryLog));
  } catch {
    /* the log is best effort */
  }
}

/** The recent calls, newest last. */
export function readNetLog() {
  if (memoryLog.length) return memoryLog.slice();
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(LOG_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function clearNetLog() {
  memoryLog.length = 0;
  try {
    globalThis.localStorage?.removeItem(LOG_KEY);
  } catch {
    /* ignore */
  }
}

async function readCapped(res, maxBytes, as) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return as === "bytes" ? buf.slice(0, maxBytes) : new TextDecoder().decode(buf.slice(0, maxBytes));
  }
  const chunks = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  reader.cancel?.().catch?.(() => {});
  const all = new Uint8Array(Math.min(total, maxBytes));
  let at = 0;
  for (const c of chunks) {
    const room = all.length - at;
    if (room <= 0) break;
    all.set(c.subarray(0, room), at);
    at += Math.min(c.length, room);
  }
  return as === "bytes" ? all : new TextDecoder().decode(all);
}

/**
 * @param {string} url http(s) only
 * @param {{ purpose: string, as?: "text"|"bytes", timeoutMs?: number, maxBytes?: number, fetchImpl?: typeof fetch, now?: () => number }} opts
 * @returns {Promise<{ ok: boolean, status: number, contentType: string, finalUrl: string, text?: string, bytes?: Uint8Array, error?: string }>}
 */
export async function netCall(url, opts = {}) {
  const { purpose = "unspecified", as = "text", timeoutMs = NET_TIMEOUT_MS, maxBytes = NET_MAX_BYTES } = opts;
  const now = opts.now || (() => Date.now());
  const started = now();
  const entry = { ts: new Date(started).toISOString(), what: safeUrlLabel(url), purpose, ok: false, status: 0, ms: 0, error: "" };
  const finish = (result) => {
    entry.ok = Boolean(result.ok);
    entry.status = result.status || 0;
    entry.error = result.error || "";
    entry.ms = Math.max(0, now() - started);
    record(entry);
    return result;
  };
  if (!/^https?:\/\//i.test(String(url || ""))) return finish({ ok: false, status: 0, contentType: "", finalUrl: "", error: "Only web links can be fetched." });
  const bridge = !opts.fetchImpl && globalThis.window?.electronAPI?.linkFetch;
  if (bridge) {
    // The desktop app fetches in its main process (the page itself cannot read other sites).
    try {
      const res = await bridge({ url, as, timeoutMs, maxBytes });
      return finish({ contentType: "", finalUrl: url, ...res, ok: Boolean(res?.ok), status: res?.status || 0 });
    } catch (error) {
      return finish({ ok: false, status: 0, contentType: "", finalUrl: "", error: error?.message || "Couldn't reach the site." });
    }
  }
  const doFetch = opts.fetchImpl || globalThis.fetch;
  if (typeof doFetch !== "function") return finish({ ok: false, status: 0, contentType: "", finalUrl: "", error: "No network available." });
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await doFetch(url, {
      signal: ctl?.signal,
      redirect: "follow",
      credentials: "omit",
      headers: { Accept: as === "bytes" ? "image/*" : "text/html,application/xhtml+xml" },
    });
    const contentType = res.headers?.get?.("content-type") || "";
    const base = { ok: res.ok, status: res.status, contentType, finalUrl: res.url || url };
    if (!res.ok) return finish({ ...base, error: `The site answered ${res.status}.` });
    const body = await readCapped(res, maxBytes, as);
    return finish(as === "bytes" ? { ...base, bytes: body } : { ...base, text: body });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return finish({ ok: false, status: 0, contentType: "", finalUrl: "", error: timedOut ? "The site took too long." : error?.message || "Couldn't reach the site." });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
