/**
 * Folders kept off the online copy. The list lives in Kula's own settings (cloud-vault/config.json in the
 * user-data folder), never in the vault. Until the person changes it, `Personal Documents` and `Records`
 * are kept off. Matching is by top-level folder name, ignoring case.
 */
const DEFAULT_EXCLUDED = Object.freeze(["Personal Documents", "Records"]);

const clean = (list) => [...new Set((Array.isArray(list) ? list : []).map((n) => String(n || "").trim()).filter(Boolean))];

/** The list in effect: what the person saved, or the defaults when they never changed it. */
const effectiveExcluded = (cfg) => (cfg && Array.isArray(cfg.excluded) ? clean(cfg.excluded) : [...DEFAULT_EXCLUDED]);

const topOf = (rel) => String(rel || "").split("\\").join("/").replace(/^\/+/, "").split("/")[0];

/** Is this vault-relative path (or a bare folder name) under an excluded top-level folder? */
function isExcludedPath(rel, excluded) {
  const top = topOf(rel).toLowerCase();
  return Boolean(top) && (excluded || []).some((n) => String(n).trim().toLowerCase() === top);
}

module.exports = { DEFAULT_EXCLUDED, effectiveExcluded, isExcludedPath, cleanExcluded: clean };
