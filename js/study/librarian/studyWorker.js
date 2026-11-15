/**
 * Vault-index worker. Holds the SQLite DB off the main thread so Home/editor
 * stay responsive while a vault is ingested.
 * Message protocol: { id, op, ... } → { id, ok, result } | { id, ok:false, error }.
 *
 * Ops: open | ingest | remove | searchExact | retrieve | searchStudyDb | stats | close
 */

import { openVaultStore } from "./vaultStore.js";
import { ingestPages, retrieve, searchStudyDb } from "./retrieve.js";

let store = null;

async function ensureStore(memory = false) {
  if (!store) store = await openVaultStore({ memory });
  return store;
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  const { id, op } = msg;
  try {
    let result = null;
    if (op === "open") {
      store = await openVaultStore({ memory: Boolean(msg.memory) });
      result = store.stats();
    } else if (op === "ingest") {
      const s = await ensureStore(Boolean(msg.memory));
      result = ingestPages(s, msg.doc, msg.payload || {});
    } else if (op === "remove") {
      const s = await ensureStore();
      s.removeDocument(msg.path);
      result = { removed: msg.path };
    } else if (op === "searchExact") {
      const s = await ensureStore();
      result = s.searchExact(msg.query, msg.opts || {});
    } else if (op === "retrieve") {
      const s = await ensureStore();
      result = retrieve(s, msg.query, msg.opts || {});
    } else if (op === "searchStudyDb") {
      const s = await ensureStore();
      result = searchStudyDb(s, msg.term, msg.ctx || {});
    } else if (op === "stats") {
      const s = await ensureStore();
      result = s.stats();
    } else if (op === "close") {
      if (store) await store.close();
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
