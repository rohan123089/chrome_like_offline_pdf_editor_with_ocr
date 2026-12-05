/** Lets Capture see the vault's file list that Home already holds, without scanning again. Home registers it once. */
let provider = () => [];

export function setVaultFilesProvider(fn) {
  provider = typeof fn === "function" ? fn : () => [];
}

/** @returns {{ rel: string, mtime?: number }[]} */
export function vaultFiles() {
  try {
    return provider() || [];
  } catch {
    return [];
  }
}
