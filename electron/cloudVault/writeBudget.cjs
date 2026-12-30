/**
 * Kula's side of the daily write budget (see relay/kula-mcp/src/budget.js, keep the numbers in step).
 * Cloudflare's free plan stops all Durable Object writes after 100,000 rows a day, so Kula keeps its own
 * running count and stops early, even when the Worker online is an older one that doesn't count.
 */
const DAILY_ROWS = 70_000;
const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

function createBudget(saved, now = Date.now) {
  let led = saved && saved.day === dayKey(now()) ? { ...saved } : { day: dayKey(now()), used: 0 };
  let limit = DAILY_ROWS, counted = false; // counted: the Worker reports its own number, so trust that instead
  const roll = () => { const d = dayKey(now()); if (led.day !== d) led = { day: d, used: 0 }; };
  return {
    /** Rows a record costs. An older Worker rewrites every folder entry on an edit, so assume that until told otherwise. */
    cost: (rec, isNew) => (isNew || counted ? (isNew ? 4 + 3 * rec.dirs.length : 3) : 3 + 4 * rec.dirs.length) + 4 + Math.ceil((rec.toks.length + rec.ptoks.length) / 4000),
    removeCost: (rel) => 6 + rel.split("/").length,
    fits: (n) => { roll(); return led.used + n <= limit; },
    spend: (n) => { roll(); led.used += n; },
    /** The Worker's answer to a push: { writes: { day, used, budget } } on a current one, nothing on an older one. */
    learn: (res) => {
      const w = res && res.writes; if (!w) return;
      counted = true; roll();
      if (Number(w.budget) > 0) limit = Number(w.budget);
      if (w.day === led.day) led.used = Math.max(0, Number(w.used) || 0);
    },
    saved: () => ({ ...led }),
  };
}

/**
 * Text that programs write and nobody searches for: Android build output, bundled licence files, editor
 * plug-ins. It is still backed up; it just isn't put in the copy Claude searches.
 */
const isMachineText = (rel) => /(^|\/)build\/(intermediates|outputs|generated|tmp|reports|kotlin)\//i.test(rel)
  || /\.LICENSE\.txt$/i.test(rel) || /\/extensions\/[^/]+-\d+\.\d+[^/]*\//i.test(rel);

module.exports = { DAILY_ROWS, dayKey, createBudget, isMachineText };
