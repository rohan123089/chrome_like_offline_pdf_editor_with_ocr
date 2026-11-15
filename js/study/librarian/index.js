/**
 * Public S5 vault-index API (Librarian).
 * Exact search works with no AI. Evidence / structured modes grow later.
 */
export { chunksFromPdfPages, chunksFromMarkdown, chunkId, textHash8, splitParagraphs } from "./chunkText.js";
export { labelChunk, labelChunks, extractObjectives } from "./labelChunks.js";
export { openVaultStore, ftsMatchQuery } from "./vaultStore.js";
export { ingestPages, retrieve, searchStudyDb } from "./retrieve.js";
export {
  enqueueVaultIngest,
  vaultRetrieve,
  vaultSearchStudyDb,
  vaultIndexStats,
  pauseVaultIndex,
  vaultIndexPaused,
  resetVaultIndexForTests,
  wireUiActivityPause,
  wireRecorderPause,
} from "./indexBridge.js";
export { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.js";
