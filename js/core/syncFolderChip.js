/**
 * Status chip for one folder in the editor's Sync panel. Kept out of syncthingClient.js because that
 * module is a byte-identical copy shared with Organizer (Shared-Sync-Engine.md, REST client).
 */
import { describeFolderSync } from "./syncthingClient.js";

/**
 * @param {object|null|undefined} folderStatus  /rest/db/status, or null when the request failed
 * @param {Array<{ name?: string, connected?: boolean, lastSeen?: string }>} peers  devices sharing it
 */
export function folderChip(folderStatus, peers = [], now = Date.now()) {
  if (!peers.length) return { tone: "idle", text: "Not shared yet" };
  const state = folderStatus?.state;
  if (!state || state === "unknown") return { tone: "idle", text: "Status unknown" };
  return describeFolderSync(folderStatus, peers, now);
}
