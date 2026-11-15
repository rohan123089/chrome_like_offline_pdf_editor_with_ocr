/**
 * Home Ask mode: question → vault evidence → cited answer (S5 / AI Dock Phase 2).
 */

import { getRuntimeConfig, setRuntimeConfig } from "../core/runtimeConfig.js";
import { preferredEngine, resolveEngine, describeEngine, sendsTextOnline } from "../core/ai.js";
import { askWithSearch } from "../core/askSearch.js";

export function isHomeAskMode() {
  return Boolean(getRuntimeConfig().homeAskMode);
}

export function setHomeAskMode(on) {
  setRuntimeConfig({ homeAskMode: Boolean(on) });
  return isHomeAskMode();
}

/**
 * @param {{
 *   question: string,
 *   folder?: string|null,
 *   ai: { config: Function, saveConsent?: Function, confirmOnline: Function, openSettings?: Function },
 *   onStep?: Function,
 *   onToken?: Function,
 *   signal?: AbortSignal,
 * }} opts
 */
export async function runHomeAsk(opts) {
  const question = String(opts.question || "").trim();
  if (!question) return { ok: false, error: "Type a question first." };
  const c = opts.ai.config() || {};
  if (!c.aiConsent) {
    opts.ai.saveConsent?.();
  }
  const pref = preferredEngine({ engine: c.aiEngine, config: c });
  if (sendsTextOnline(pref) && !(await opts.ai.confirmOnline(c, { once: true }))) {
    return { ok: false, error: "Cancelled: nothing was sent online." };
  }
  const resolved = await resolveEngine(pref, c, undefined, (p) => opts.onStep?.({ step: "engine", detail: p.message }));
  if (!resolved.engine) {
    return { ok: false, error: resolved.note || "No AI engine available. Pick one in AI settings." };
  }
  const { vaultRetrieve } = await import("../study/librarian/indexBridge.js");
  const askResult = await askWithSearch({
    question,
    engine: resolved.engine,
    signal: opts.signal,
    onStep: opts.onStep,
    onToken: opts.onToken,
    search: async (q) => {
      const pack = await vaultRetrieve(q, {
        mode: "evidence",
        limit: 8,
        folder: opts.folder || null,
        aiFacing: true,
      });
      return pack.blocks || [];
    },
  });
  return {
    ok: true,
    found: askResult.found,
    answer: askResult.answer || "",
    citations: askResult.citations || [],
    rounds: askResult.rounds,
    tried: askResult.tried,
    engineLabel: describeEngine(resolved.engine),
    note: askResult.note || resolved.note || "",
  };
}

/** Build citation chips data for the answer card. */
export function citationActions(citations) {
  return (citations || [])
    .filter((c) => c.path || c.page)
    .map((c) => ({
      label: [c.path && String(c.path).split(/[/\\]/).pop(), c.page != null ? `p. ${c.page}` : null].filter(Boolean).join(" · ") || c.id,
      path: c.path || "",
      page: Number(c.page) || 0,
      quote: c.quote || "",
    }));
}
