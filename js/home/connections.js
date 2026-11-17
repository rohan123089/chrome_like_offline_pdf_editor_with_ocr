/**
 * Registry for the Home "Connections" menu: sync, device pairing, AI access and anything a
 * future home or dashboard wants to offer. Modules register an entry; Home (or any host)
 * just reads the list when the menu opens, so nothing has to add buttons to the header.
 *
 * @typedef {{ id: string, label: string, icon?: string, order?: number, onClick: () => void }} HomeConnection
 */
const entries = new Map();

/** @param {HomeConnection} entry  Same id replaces the earlier entry. */
export function registerHomeConnection(entry) {
  if (!entry?.id || typeof entry.onClick !== "function") return;
  entries.set(entry.id, entry);
}

/** @returns {HomeConnection[]} sorted by `order` (default 50), then label */
export function homeConnections() {
  return [...entries.values()].sort((a, b) => (a.order ?? 50) - (b.order ?? 50) || String(a.label).localeCompare(String(b.label)));
}
