/**
 * Privacy zones (P2): path deny for online AI / MCP.
 * Levels: open | ai-ok-local (local models OK, MCP blocked) | local-only (no AI).
 * Defaults match Privacy-Zones-Plan + rules-starter privacy-zone-refuse.
 * Renderer mirror: js/privacyZones.js (keep in sync).
 */
const DEFAULT_ZONES = Object.freeze([
  { name: "Personal Documents", level: "ai-ok-local" },
  { name: "Records", level: "ai-ok-local" },
  { name: "Photos", level: "local-only" },
  { name: "Receipts", level: "local-only" },
]);

function normalizeZones(list) {
  if (!Array.isArray(list) || !list.length) return [...DEFAULT_ZONES];
  return list
    .map((z) => {
      if (typeof z === "string") return { name: z.trim(), level: "local-only" };
      const name = String(z?.name || "").trim();
      const level = String(z?.level || "local-only").trim().toLowerCase();
      if (!name) return null;
      if (level !== "open" && level !== "ai-ok-local" && level !== "local-only") return { name, level: "local-only" };
      return { name, level };
    })
    .filter(Boolean);
}

function topSegment(relOrAbs) {
  const parts = String(relOrAbs || "")
    .split(/[/\\]/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[0] || "";
}

/** Match a zone by any path segment equal to the zone folder name (case-insensitive). */
function zoneForPath(relOrAbs, zones = DEFAULT_ZONES) {
  const parts = String(relOrAbs || "")
    .split(/[/\\]/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.length) return null;
  for (const z of zones) {
    const name = String(z.name || "").trim().toLowerCase();
    if (name && parts.includes(name)) return z;
  }
  return null;
}

/** MCP / Door C / online agents must not read or write these. */
function blocksOnlineAi(zone) {
  if (!zone) return false;
  const level = String(zone.level || "").toLowerCase();
  return level === "ai-ok-local" || level === "local-only" || level === "vault-sealed";
}

/** Index / Ask: hide from aiFacing retrieve. */
function blocksAiFacingIndex(zone) {
  if (!zone) return false;
  const level = String(zone.level || "").toLowerCase();
  return level === "local-only" || level === "vault-sealed";
}

/** Map a path to the privacy tag used when ingesting into the vault index. */
function privacyTagForPath(relOrAbs, zones = DEFAULT_ZONES) {
  const z = zoneForPath(relOrAbs, zones);
  if (!z) return "open";
  if (z.level === "local-only" || z.level === "vault-sealed") return "local-only";
  if (z.level === "ai-ok-local") return "ai-ok-local";
  return "open";
}

module.exports = {
  DEFAULT_ZONES,
  normalizeZones,
  topSegment,
  zoneForPath,
  blocksOnlineAi,
  blocksAiFacingIndex,
  privacyTagForPath,
};
