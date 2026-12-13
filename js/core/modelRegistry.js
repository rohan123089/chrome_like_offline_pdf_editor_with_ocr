/**
 * Per-task model registry: for each job the harness does, which local model to try first
 * and which server model to escalate to. One small table, easy to review and update.
 *
 * Local picks are sized for a 4 GB graphics card (4-bit models of about 4B parameters or less).
 * `verified` is the date a pick last passed the harness eval set; a stale date means "re-check me".
 */

export const MODEL_TASKS = ["answer", "questions", "json", "embed", "vision"];

/** @type {Record<string, { local: Array<{ model: string, sizeGB: number, minVramGB: number }>, server: string, verified: string, note: string }>} */
export const MODEL_REGISTRY = {
  answer: {
    local: [
      { model: "qwen3:4b", sizeGB: 2.6, minVramGB: 3 },
      { model: "llama3.2:3b", sizeGB: 2.0, minVramGB: 2.5 },
    ],
    server: "claude",
    verified: "2026-12-13",
    note: "Answers with citations; Kula search supplies the passages.",
  },
  questions: {
    local: [
      { model: "gemma3:4b", sizeGB: 3.3, minVramGB: 3.5 },
      { model: "qwen3:4b", sizeGB: 2.6, minVramGB: 3 },
    ],
    server: "claude",
    verified: "2026-12-13",
    note: "Practice-question writing.",
  },
  json: {
    local: [{ model: "qwen3:4b", sizeGB: 2.6, minVramGB: 3 }],
    server: "claude",
    verified: "2026-12-13",
    note: "Structured output and tool calls; use thinking off plus a JSON schema.",
  },
  embed: {
    local: [{ model: "qwen3-embedding:0.6b", sizeGB: 0.64, minVramGB: 0 }],
    server: "",
    verified: "2026-12-13",
    note: "Retrieval embeddings; runs on the CPU.",
  },
  vision: {
    local: [],
    server: "claude",
    verified: "2026-12-13",
    note: "Kula's Tesseract OCR path stays the default; a vision model is a fallback only.",
  },
};

/** Why a task left the local model, for logs and the escalation badge. */
export const ESCALATION_REASONS = ["json-invalid", "citation-missing", "low-confidence", "no-local-model"];

/**
 * Pick the engine for a task.
 * @param {string} task one of MODEL_TASKS
 * @param {{ installed?: string[], vramGB?: number|null, memoryGB?: number|null, serverAllowed?: boolean,
 *   overrides?: Record<string, string>, registry?: typeof MODEL_REGISTRY }} ctx
 * @returns {{ where: "local"|"server"|"none", model: string, reason: string }}
 */
export function resolveModel(task, ctx = {}) {
  const registry = ctx.registry || MODEL_REGISTRY;
  const entry = registry[task];
  if (!entry) return { where: "none", model: "", reason: "unknown-task" };
  const installed = ctx.installed || [];
  const vram = ctx.vramGB ?? 0;
  const has = (name) => installed.some((n) => n === name || n === `${name}:latest` || n.startsWith(`${name}:`) && !name.includes(":"));

  const forced = ctx.overrides?.[task];
  if (forced) return { where: "local", model: forced, reason: "user-override" };

  for (const c of entry.local) {
    if (vram >= c.minVramGB && has(c.model)) return { where: "local", model: c.model, reason: "registry" };
  }
  if (entry.server && ctx.serverAllowed) return { where: "server", model: entry.server, reason: "no-local-model" };
  const missing = entry.local.find((c) => vram >= c.minVramGB);
  return { where: "none", model: missing?.model || "", reason: missing ? "not-installed" : "no-fit" };
}

/** True when a pick has gone longer than `days` without passing the eval set. */
export function isStale(task, now = new Date(), days = 60, registry = MODEL_REGISTRY) {
  const v = registry[task]?.verified;
  if (!v) return true;
  return (now - new Date(v)) / 864e5 > days;
}

/**
 * Should a new model replace the current pick? It must beat it on the eval set and fit this PC.
 * @param {{ score: number, tokensPerSec: number, vramGB: number }} current
 * @param {{ score: number, tokensPerSec: number, vramGB: number }} candidate
 */
export function shouldSwap(current, candidate, { vramBudgetGB = 4, minGain = 0.03, minSpeed = 10 } = {}) {
  if (candidate.vramGB > vramBudgetGB) return false;
  if (candidate.tokensPerSec < minSpeed) return false;
  return candidate.score >= current.score + minGain;
}
