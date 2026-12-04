/**
 * Runs one backup on its own thread so hashing, encryption and PDF reading never stall Kula's windows.
 * Started by cloudVaultHost.cjs with { vaultRoot, stateDir, url, token, masterB64, folders, excluded };
 * sends { type: "progress", p } while it works and one { type: "done", result } or { type: "error", message }.
 */
const { parentPort, workerData } = require("node:worker_threads");
const keysLib = require("./keys.cjs");
const { createClient } = require("./client.cjs");
const { runSync } = require("./sync.cjs");

(async () => {
  const d = workerData;
  try {
    const result = await runSync({
      vaultRoot: d.vaultRoot, stateDir: d.stateDir, folders: d.folders, excluded: d.excluded,
      client: createClient({ url: d.url, token: d.token }),
      keys: keysLib.deriveAll(Buffer.from(d.masterB64, "base64")),
      onProgress: (p) => parentPort.postMessage({ type: "progress", p }),
    });
    parentPort.postMessage({ type: "done", result });
  } catch (e) {
    parentPort.postMessage({ type: "error", message: String(e?.message || e) });
  }
})();
