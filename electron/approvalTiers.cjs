/**
 * Approval tiers (Journal-and-Approvals-Plan). Pure Node, no Electron.
 *   0 human edit            -> apply
 *   1 AI create / own log   -> apply-undoable
 *   2 AI edit existing/PDF  -> approve-batch
 *   3 rename/move/quarantine/rules/permissions -> approve-item
 */

const BEHAVIOR = ["apply", "apply-undoable", "approve-batch", "approve-item"];
const OWN_LOG_PREFIXES = ["logs/", "claudecursor bridge/inbox/", ".journal/"];
const TIER3_OPS = new Set(["rename", "move", "quarantine", "delete", "permission", "rule"]);

const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.?\//, "");

function isHumanActor(actor) {
  if (!actor) return false;
  if (typeof actor === "string") return actor.toLowerCase() === "human";
  return String(actor.kind || "").toLowerCase() === "human";
}

function result(tier, reason) {
  return { tier, behavior: BEHAVIOR[tier], reason };
}

/**
 * @param {{ actor?: string|{kind:string,client?:string}, op?: string, path?: string,
 *           created?: boolean, isRule?: boolean, isPermission?: boolean }} w
 */
function classifyWrite({ actor, op = "", path = "", created = false, isRule = false, isPermission = false } = {}) {
  const p = norm(path).toLowerCase();
  const o = String(op || "").toLowerCase();
  if (isHumanActor(actor)) return result(0, "human edit");
  if (isRule || p.startsWith("rules/") || o === "rule") return result(3, "rule change always needs per-item approval");
  if (isPermission || o === "permission") return result(3, "permission change");
  if (TIER3_OPS.has(o)) return result(3, `${o} needs per-item approval`);
  const own = OWN_LOG_PREFIXES.some((x) => p.startsWith(x));
  if (created || o === "create") return result(1, "AI created a new file");
  if (own && (o === "append" || o === "edit" || o === "")) return result(1, "AI appended to its own log/inbox");
  if (p.endsWith(".pdf") || o.startsWith("pdf")) return result(2, "AI edited PDF annotations");
  return result(2, "AI edited an existing note");
}

/** Max tier across writes (empty -> 0). */
function batchTier(writes) {
  const list = Array.isArray(writes) ? writes : [];
  let best = null;
  for (const w of list) {
    const c = classifyWrite(w);
    if (!best || c.tier > best.tier) best = c;
  }
  return best || result(0, "no writes");
}

/** True when the tier waits for a human (2 and 3). */
const needsApproval = (tier) => Number(tier) >= 2;

/**
 * Approval policy (user setting `approvalPolicy`):
 *   "risky" (default) - only Tier 3 waits (rules, rename/move/quarantine, permissions);
 *   "edits"           - Tier 2 and 3 wait (AI edits to existing notes too).
 * Human writes (tier 0) and AI creates (tier 1) never wait.
 */
const POLICIES = ["risky", "edits"];
const DEFAULT_POLICY = "risky";
const normalizePolicy = (p) => (POLICIES.includes(String(p || "")) ? String(p) : DEFAULT_POLICY);

/** Does a write of this tier wait for the user under `policy`? */
function needsApprovalUnder(tier, policy = DEFAULT_POLICY) {
  const t = Number(tier) || 0;
  return normalizePolicy(policy) === "edits" ? t >= 2 : t >= 3;
}

module.exports = { classifyWrite, batchTier, needsApproval, needsApprovalUnder, normalizePolicy, isHumanActor, BEHAVIOR, POLICIES, DEFAULT_POLICY };
