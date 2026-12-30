/**
 * Daily write budget for the online copy. Cloudflare's free plan allows 100,000 Durable Object rows written
 * per day for the whole account (resets 00:00 UTC) and then every write fails. The Worker stops itself well
 * before that and hands the rest back as "deferred"; Kula sends it on a later run. The gap that is left
 * covers sign-in, Claude's proposals and the sync relay, which share the same allowance.
 * Pure helpers. Keep the numbers in step with electron/cloudVault/writeBudget.cjs.
 */
export const DAILY_ROWS = 70_000;
/** Taking a folder offline is a privacy action, so it may use some of the reserve too. */
export const PURGE_EXTRA = 15_000;

export const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** The search index writes to hidden tables that may not show in rowsWritten, so allow for them. */
export const indexPad = (r) => 4 + Math.ceil((String(r.toks || "").length + String(r.ptoks || "").length) / 4000);

/** Upper estimate of the rows one record will cost, checked before writing it. */
export const recordCost = (r, isNew) => (isNew ? 4 + 3 * (r.dirs || []).length : 3) + indexPad(r);
