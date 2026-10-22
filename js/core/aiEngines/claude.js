/**
 * "Claude (Claude Code)" engine: the desktop app runs the Claude Code CLI with the user's own
 * Claude sign-in (electron/claudeCodeHost.cjs). Text leaves the PC for Anthropic, like Online AI,
 * but needs no API key. Offered only in the desktop app, once Claude Desktop is connected
 * through AI Access, and with Claude Code installed to run it.
 */

export const CLAUDE_MODELS = [
  { id: "", label: "Claude Code's default" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
  { id: "haiku", label: "Haiku (fastest)" },
];

function claudeApi() {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  return api?.aiClaudeRun ? api : null;
}

let detected = null;

/** { found, version } — cached; `refresh` asks again (after installing Claude Code). */
export async function detectClaudeCode({ refresh = false } = {}) {
  const api = claudeApi();
  if (!api) return { found: false, version: "" };
  if (!detected || refresh) detected = api.aiClaudeDetect().catch(() => ({ found: false, version: "" }));
  return detected;
}

/** Older connections have no `app`; Claude Desktop signs in to MCP as "claude-ai". */
function isClaudeDesktop(conn) {
  return conn?.app === "claude-desktop" || (!conn?.app && /^Claude Desktop\b/i.test(conn?.name || "")) || /^claude-ai$/i.test(conn?.clientName || "");
}

/** AI Access is on and a Claude Desktop connection has signed in at least once and hasn't expired. */
export function claudeDesktopConnected(settings) {
  if (!settings?.enabled) return false;
  return (settings.connections || []).some((c) => isClaudeDesktop(c) && !c.expired && Number(c.lastUsedAt) > 0);
}

const UNAVAILABLE = {
  desktop: "Claude runs in the desktop app only.",
  connect: "Claude Desktop isn't connected in AI Access.",
  install: "Claude Code isn't installed on this computer.",
  unknown: "Couldn't check whether Claude Desktop is connected.",
};

export function claudeUnavailableText(reason) {
  return UNAVAILABLE[reason] || UNAVAILABLE.connect;
}

/**
 * Whether to offer Claude: `{ available, version }` or `{ available: false, reason }` with reason
 * "desktop" (browser build), "connect" (no live Claude Desktop connection in AI Access),
 * "install" (no Claude Code CLI) or "unknown" (AI Access couldn't be asked).
 */
export async function claudeAvailability({ refresh = false, api = claudeApi(), detect = detectClaudeCode } = {}) {
  if (!api?.mcpSettings) return { available: false, reason: "desktop" };
  let settings;
  try {
    settings = await api.mcpSettings();
  } catch {
    return { available: false, reason: "unknown" };
  }
  if (!claudeDesktopConnected(settings)) return { available: false, reason: "connect" };
  const found = await detect({ refresh }).catch(() => ({ found: false }));
  return found?.found ? { available: true, version: found.version || "" } : { available: false, reason: "install" };
}

function abortError() {
  const err = new Error("Stopped.");
  err.name = "AbortError";
  return err;
}

/** @param {{ model?: string, api?: any }} opts */
export function makeClaudeEngine({ model = "", api = claudeApi() } = {}) {
  return {
    id: "claude",
    label: "Claude",
    company: "Anthropic",
    provider: "claude-code",
    model,
    contextTokens: 150000,
    local: false,
    async chat({ system, user, onToken, signal, json }) {
      if (!api) throw new Error("Claude runs in the desktop app only.");
      if (signal?.aborted) throw abortError();
      const requestId = `claude-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const onAbort = () => api.aiClaudeCancel(requestId);
      signal?.addEventListener?.("abort", onAbort, { once: true });
      let full = "";
      try {
        const res = await api.aiClaudeRun(
          {
            requestId,
            model,
            system: json ? `${system || ""}\n\nReply with only the JSON object: no code fences, no text before or after it.`.trim() : system || "",
            user,
          },
          (delta) => {
            full += delta;
            onToken?.(delta, full);
          },
        );
        if (res?.aborted || signal?.aborted) throw abortError();
        if (!res?.ok) throw new Error(res?.error || "Claude Code failed.");
        const text = String(res.text || full);
        if (!text.trim()) throw new Error("Claude returned an empty response.");
        return text;
      } finally {
        signal?.removeEventListener?.("abort", onAbort);
      }
    },
  };
}
