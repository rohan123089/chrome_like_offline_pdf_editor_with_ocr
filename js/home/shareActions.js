/**
 * Sync Kit share / join helpers for Home (W2 relay + W4 offline pack).
 */

const api = () => (typeof window !== "undefined" ? window.electronAPI : null);

export function canUseSyncKit() {
  return Boolean(api()?.syncKitShare && api()?.syncKitJoin);
}

export function canUseLocalPack() {
  return Boolean(api()?.syncKitExportPack && api()?.syncKitImportPack);
}

export async function shareWorkspace(workspaceId) {
  if (!canUseSyncKit()) throw new Error("Sharing needs the desktop app.");
  return api().syncKitShare({ workspaceId });
}

export async function joinWorkspaceInvite(invite, pinnedRoots = []) {
  if (!canUseSyncKit()) throw new Error("Joining a share needs the desktop app.");
  return api().syncKitJoin({ invite, pinnedRoots });
}

export async function decodeWorkspaceInvite(invite) {
  return api().syncKitDecode({ invite });
}

/** W4: write encrypted .kula-share pack (no relay). */
export async function exportWorkspacePack(workspaceId, destPath) {
  if (!canUseLocalPack()) throw new Error("Saving a share pack needs the desktop app.");
  return api().syncKitExportPack({ workspaceId, destPath });
}

/** W4: import a .kula-share file. */
export async function importWorkspacePack(packPath, pinnedRoots = []) {
  if (!canUseLocalPack()) throw new Error("Opening a share pack needs the desktop app.");
  return api().syncKitImportPack({ packPath, pinnedRoots });
}

export async function probeSyncRelay() {
  return api()?.syncKitRelayProbe?.() || { ok: false };
}
