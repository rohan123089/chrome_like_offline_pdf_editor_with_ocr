/**
 * Vault-index worker shell (Study Phase 0). Holds the SQLite DB off the main thread.
 * Message protocol: { id, op, ... } → { id, ok, result } | { id, ok:false, error }.
 *
 * Ops: open | ingest | remove | searchExact | stats | close
 *
 * Phase 0 check: open memory DB, ingest one page, FTS hit.
 */

import { openVaultStore } from "./vaultStore.js";
import { ingestPages } from "./retrieve.js";

let store = null;

async function ensureStore(memory = true) {
  if (!store) store = await openVaultStore({ memory });
  return store;
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  const { id, op } = msg;
  try {
    let result = null;
    if (op === "open") {
      store = await openVaultStore({ memory: msg.memory !== false });
      result = store.stats();
    } else if (op === "ingest") {
      const s = await ensureStore(msg.memory !== false);
      result = ingestPages(s, msg.doc, msg.payload || {});
    } else if (op === "remove") {
      const s = await ensureStore();
      s.removeDocument(msg.path);
      result = { removed: msg.path };
    } else if (op === "searchExact") {
      const s = await ensureStore();
      result = s.searchExact(msg.query, msg.opts || {});
    } else if (op === "stats") {
      const s = await ensureStore();
      result = s.stats();
    } else if (op === "close") {
      if (store) store.close();
      store = null;
      result = { closed: true };
    } else {
      throw new Error(`Unknown op: ${op}`);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
