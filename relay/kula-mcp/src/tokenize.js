/**
 * Shared by the Worker and by Kula (electron/cloudVault). Words are lower-cased, stripped of accents
 * and lightly stemmed so "kidneys" finds "kidney". Both sides then replace each word with a keyed hash
 * (HMAC), so the stored search index holds no readable words.
 */
export function stem(w) {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2); // boxes, buses, churches
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

/** Unique stemmed words of `text`. */
export function tokenize(text) {
  const norm = String(text ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  const out = new Set();
  for (const w of norm.match(/[\p{L}\p{N}]+/gu) || []) {
    if (w.length >= 2 && w.length <= 40) out.add(stem(w));
  }
  return [...out];
}

/** Folder prefixes of a vault path, lower-cased: "A/B/c.md" -> ["a", "a/b"]. */
export function dirPrefixes(path) {
  const parts = String(path).replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase().split("/");
  parts.pop();
  const out = [];
  for (let i = 0; i < parts.length; i++) out.push(parts.slice(0, i + 1).join("/"));
  return out;
}

export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^\/+/, "");

/** Kula's own settings and hidden folders: Claude may not propose edits to these. Keep in step with electron/cloudVault/apply.cjs. */
const PROTECTED_DIRS = new Set(["agent", "rules", "_quarantine"]);
export function isProtectedPath(p) {
  return normPath(p).split("/").some((seg) => seg.startsWith(".") || PROTECTED_DIRS.has(seg.toLowerCase()));
}
