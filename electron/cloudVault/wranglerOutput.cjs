/**
 * Reads what `wrangler` prints. Its layout for "kv namespace create / list" has changed between versions
 * (JSON, a TOML snippet to paste, "id: ...", log banners around any of them), so every known shape is
 * accepted here and the caller falls back to looking the namespace up by its title.
 * Pure text in, id out: no process, no network, so it is tested against saved samples.
 */

const ID = /^[a-f0-9]{32}$/i;

/** Namespaces named in `kv namespace list` output (a JSON array, possibly with banner lines around it). */
function namespacesFromList(text) {
  const out = [];
  const t = String(text || "");
  const add = (n) => { if (n && typeof n === "object" && n.id && n.title != null) out.push({ id: String(n.id), title: String(n.title) }); };
  const a = t.indexOf("["), b = t.lastIndexOf("]");
  if (a >= 0 && b > a) {
    try { const arr = JSON.parse(t.slice(a, b + 1)); if (Array.isArray(arr)) { arr.forEach(add); if (out.length) return out; } } catch {}
  }
  // Banner or warning lines can contain "[", so also scan every flat {...} block.
  for (const m of t.match(/\{[^{}]*\}/g) || []) { try { add(JSON.parse(m)); } catch {} }
  return out;
}

/** The id of the namespace called `title` (or ending in it: older wrangler prefixes the Worker name), or "". */
function idFromList(text, title = "OAUTH_KV") {
  const hits = namespacesFromList(text).filter((n) => n.title === title || n.title.endsWith(`-${title}`) || n.title.endsWith(`_${title}`));
  hits.sort((x, y) => Number(y.title === title) - Number(x.title === title)); // an exact title beats a prefixed one
  return (hits.find((n) => ID.test(n.id)) || hits[0])?.id || "";
}

/** The id from `kv namespace create` output in any known layout, or "". */
function idFromCreate(text) {
  const t = String(text || "");
  // JSON ("id": "..."), TOML snippet (id = "..."), plain (id: ...), with any quoting.
  const labelled = t.match(/["']?\bid["']?\s*[:=]\s*["']?([a-f0-9]{32})\b/i);
  if (labelled) return labelled[1];
  // A bare 32-hex id on its own, e.g. "Created namespace ... with ID <id>".
  return (t.match(/\b([a-f0-9]{32})\b/i) || [])[1] || "";
}

/** True when `create` failed only because the namespace is already there (a retry). */
const alreadyExists = (text) => /already exists|10014|namespace with this (title|name)/i.test(String(text || ""));

module.exports = { namespacesFromList, idFromList, idFromCreate, alreadyExists };
