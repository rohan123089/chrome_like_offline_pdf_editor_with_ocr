import { abortError } from "../aiPrompts.js";

/**
 * HTTP for AI engines. In the Electron app requests go through the main process: pages loaded
 * from disk send `Origin: null`, which Ollama rejects with 403, and online keys stay out of the page.
 * In the browser / Android app they use fetch directly.
 */

export const STREAM_IDLE_MS = 180000;

export function desktopAiApi() {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  return api?.aiStream && api?.aiHttp ? api : null;
}

/**
 * A Capacitor wrapper's page is https://localhost, so fetch to a PC's http:// Ollama is blocked as
 * mixed content. Capacitor's native HTTP has no such rule when the wrapper allows cleartext. It
 * can't stream, so answers arrive in one piece. Returns null everywhere else.
 */
export function nativeHttpFor(url) {
  const cap = typeof window !== "undefined" ? window.Capacitor : null;
  const http = cap?.isNativePlatform?.() ? cap.Plugins?.CapacitorHttp : null;
  return http?.request && /^http:\/\//i.test(String(url || "")) ? http : null;
}

async function nativeRequest(http, req, { label, stream }) {
  if (req.signal?.aborted) throw abortError();
  const headers = { ...(req.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(req.headers || {}) };
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  const timeout = req.timeoutMs || (stream ? 600000 : 30000);
  let aborted;
  const abortPromise = new Promise((_, reject) => {
    aborted = () => reject(abortError());
    req.signal?.addEventListener?.("abort", aborted, { once: true });
  });
  try {
    const res = await Promise.race([
      http.request({
        url: req.url,
        method: req.method || (stream ? "POST" : "GET"),
        headers,
        data: req.body,
        responseType: "text",
        connectTimeout: Math.min(timeout, 15000),
        readTimeout: timeout,
      }),
      abortPromise,
    ]);
    const text = typeof res?.data === "string" ? res.data : JSON.stringify(res?.data ?? null);
    if (!res || res.status < 200 || res.status >= 300) throw httpError(res?.status || 0, text, label);
    return text;
  } catch (err) {
    if (req.signal?.aborted) throw abortError();
    if (err?.status !== undefined) throw err;
    throw new Error(`${label}: ${err?.message || "network error"}`);
  } finally {
    req.signal?.removeEventListener?.("abort", aborted);
  }
}

function requestId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function withTimeout(signal, timeoutMs) {
  if (!timeoutMs) return { signal, cancel: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener?.("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    },
  };
}

function httpError(status, detail, fallback) {
  const trimmed = String(detail || "").trim().slice(0, 300);
  let message = trimmed;
  try {
    const parsed = JSON.parse(trimmed);
    message = parsed?.error?.message || parsed?.error || parsed?.message || trimmed;
  } catch {
    /* plain text */
  }
  const err = new Error(`${fallback} (HTTP ${status})${message ? `: ${message}` : ""}`);
  err.status = status;
  return err;
}

/** A 200 that isn't JSON (a proxy's HTML page, a captive portal) gets a readable error. */
function parseJsonReply(text, label) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const peek = String(text).trim().slice(0, 80).replace(/\s+/g, " ");
    throw new Error(`${label}: the server's reply wasn't JSON (${peek}${String(text).trim().length > 80 ? "…" : ""})`);
  }
}

/**
 * JSON request.
 * @param {{ target: "ollama"|"online", url: string, method?: string, body?: any, headers?: object,
 *   provider?: string, token?: string, timeoutMs?: number, signal?: AbortSignal, label?: string }} req
 */
export async function aiJson(req) {
  const label = req.label || "Request failed";
  const api = desktopAiApi();
  if (api) {
    const res = await api.aiHttp({
      target: req.target,
      url: req.url,
      method: req.method || "GET",
      body: req.body,
      headers: req.headers,
      provider: req.provider,
      token: req.token,
      timeoutMs: req.timeoutMs,
    });
    if (!res?.ok) {
      if (res?.status) throw httpError(res.status, res.text, label);
      throw new Error(`${label}: ${res?.error || "no response"}`);
    }
    return res.json ?? parseJsonReply(res.text, label);
  }
  const native = nativeHttpFor(req.url);
  if (native) {
    return parseJsonReply(await nativeRequest(native, req, { label, stream: false }), label);
  }
  const { signal, cancel } = withTimeout(req.signal, req.timeoutMs);
  try {
    const headers = { ...(req.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(req.headers || {}) };
    if (req.token) headers.Authorization = `Bearer ${req.token}`;
    const res = await fetch(req.url, {
      method: req.method || "GET",
      headers,
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      signal,
    });
    if (!res.ok) throw httpError(res.status, await res.text().catch(() => ""), label);
    return parseJsonReply(await res.text(), label);
  } catch (err) {
    if (req.signal?.aborted) throw abortError();
    if (err?.name === "AbortError") throw new Error(`${label}: timed out`);
    throw err;
  } finally {
    cancel();
  }
}

/**
 * Streaming POST. Calls `onLine` for every complete line of the response body
 * (NDJSON for Ollama, `data: …` server-sent events for OpenAI-style APIs).
 */
export async function aiStreamLines(req, onLine) {
  const label = req.label || "Request failed";
  let buffer = "";
  const feed = (text) => {
    buffer += text;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line.trim()) onLine(line);
    }
  };
  const flush = () => {
    if (buffer.trim()) onLine(buffer.trim());
    buffer = "";
  };

  if (req.signal?.aborted) throw abortError();
  const api = desktopAiApi();
  if (api) {
    const id = requestId();
    const onAbort = () => api.aiStreamAbort(id);
    req.signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const end = await api.aiStream(
        {
          requestId: id,
          target: req.target,
          url: req.url,
          method: req.method || "POST",
          body: req.body,
          headers: req.headers,
          provider: req.provider,
          token: req.token,
          idleTimeoutMs: req.idleTimeoutMs,
        },
        (text) => feed(text),
      );
      if (req.signal?.aborted || end?.aborted) throw abortError();
      if (!end?.ok) {
        if (end?.status) throw httpError(end.status, end.errorText, label);
        throw new Error(`${label}: ${end?.errorText || "connection failed"}`);
      }
      flush();
      return;
    } finally {
      req.signal?.removeEventListener?.("abort", onAbort);
    }
  }

  const native = nativeHttpFor(req.url);
  if (native) {
    feed(await nativeRequest(native, req, { label, stream: true }));
    flush();
    return;
  }

  // Nothing for this long = stalled; a cold model load sends nothing for a while, so it's generous.
  const idleMs = req.idleTimeoutMs || STREAM_IDLE_MS;
  const watchdog = new AbortController();
  let stalled = false;
  let idleTimer = null;
  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      stalled = true;
      watchdog.abort();
    }, idleMs);
  };
  const onAbort = () => watchdog.abort();
  req.signal?.addEventListener?.("abort", onAbort, { once: true });
  const stalledError = () => new Error(`${label}: stopped responding (nothing for ${Math.round(idleMs / 1000)}s)`);
  touch();
  try {
    let res;
    try {
      const headers = { "Content-Type": "application/json", ...(req.headers || {}) };
      if (req.token) headers.Authorization = `Bearer ${req.token}`;
      res = await fetch(req.url, {
        method: req.method || "POST",
        headers,
        body: JSON.stringify(req.body),
        signal: watchdog.signal,
      });
    } catch (err) {
      if (req.signal?.aborted) throw abortError();
      if (stalled) throw stalledError();
      throw new Error(`${label}: ${err?.message || "network error"}`);
    }
    touch();
    if (!res.ok) throw httpError(res.status, await res.text().catch(() => ""), label);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        touch();
        feed(decoder.decode(value, { stream: true }));
      }
    } catch (err) {
      if (req.signal?.aborted) throw abortError();
      if (stalled) throw stalledError();
      throw err;
    }
    flush();
  } finally {
    clearTimeout(idleTimer);
    req.signal?.removeEventListener?.("abort", onAbort);
  }
}
