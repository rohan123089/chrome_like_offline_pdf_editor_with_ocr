/**
 * One vault write wrapper for desktop UI writers (note editor, Study, recorder).
 * Appends to the same Agent journal: `.journal/<device>/<YYYY-MM-DD>.jsonl` (LOCKED).
 * Does not invent a second sidecar. MCP/Agent still commit through mcpFiles + journal.cjs;
 * this module is the shared "record after a human UI write" path those three call sites use.
 *
 * J1 / S1: journal every write. J2: every write also stores its before/after text as
 * `.journal/blobs/<sha256>` and journals base_hash / new_hash, so journalUndo.cjs can undo it.
 */

const path = require("node:path");
const { createJournal, newBatchId, sha1, sha256, putBlob, noteFailure, health, JOURNAL_DIR } = require("./journal.cjs");

const toPosix = (p) => String(p).split(path.sep).join("/");

/** Shared journal instance so UI writers and tests share one device folder name. */
let sharedJournal = null;

/**
 * @param {{ device?: string, now?: () => number, journal?: ReturnType<typeof createJournal> }} [opts]
 */
function getJournal(opts = {}) {
  if (opts.journal) return opts.journal;
  if (!sharedJournal || opts.device || opts.now) {
    sharedJournal = createJournal({ device: opts.device, now: opts.now });
  }
  return sharedJournal;
}

/** Test hook: drop the singleton so the next call can pick a fresh device/clock. */
function resetJournalForTests() {
  sharedJournal = null;
}

/**
 * Human / app-ui actor for the journal (plan format v1 object; MCP still uses strings).
 * @param {"app-ui" | "study" | "recorder" | string} client
 */
function humanActor(client) {
  return { kind: "human", client: String(client || "app-ui"), session: "" };
}

/**
 * Append one journal line for a vault note write. No-op (returns null) outside a vault.
 * Never throws — history must not block the save the user already made.
 *
 * @param {{
 *   vaultRoot?: string,
 *   absPath: string,
 *   before?: string | null,
 *   after: string,
 *   created?: boolean,
 *   client?: string,
 *   tool?: string,
 *   op?: string,
 *   actor?: object | string,
 *   reason?: string,   // optional why (e.g. a cloud proposal id); omitted from the entry when empty
 *   batchId?: string,
 *   journal?: ReturnType<typeof createJournal>,
 *   device?: string,
 *   now?: () => number,
 * }} args
 */
async function recordWrite({
  vaultRoot = "",
  absPath,
  before = null,
  after,
  created = false,
  client = "app-ui",
  tool = "",
  op = "",
  actor = null,
  batchId = null,
  journal = null,
  device,
  now,
  task_id = "",
  rules_version = "",
  removed = false,
  reason = "",
} = {}) {
  if (!vaultRoot || !absPath) return null;
  const j = journal || getJournal({ device, now });
  const id = batchId || newBatchId();
  const rel = toPosix(path.relative(vaultRoot, absPath));
  if (rel.startsWith("..")) return null;
  const resolvedOp = op || (created ? "create" : "edit");
  try {
    // J2: before/after images, content-addressed, so the write can be undone after a restart.
    const baseHash = before == null ? "" : await putBlob(vaultRoot, String(before));
    const newHash = removed ? "" : await putBlob(vaultRoot, String(after ?? ""));
    const file = await j.append(vaultRoot, {
      v: 1,
      id,
      batch_id: id,
      actor: actor || humanActor(client),
      task_id: String(task_id || ""),
      rules_version: String(rules_version || ""),
      kind: "note",
      tool: tool || client,
      op: resolvedOp,
      path: rel,
      created: Boolean(created),
      before_sha1: before == null ? "" : sha1(before),
      after_sha1: sha1(String(after ?? "")),
      base_hash: baseHash,
      new_hash: newHash,
      ...(removed ? { removed: true } : {}),
      ...(reason ? { reason: String(reason).slice(0, 300) } : {}),
      approval: { state: "auto" },
    });
    return file ? { batchId: id, file, path: rel, device: j.device, base_hash: baseHash, new_hash: newHash } : null;
  } catch (error) {
    noteFailure(error, "recordWrite");
    return null;
  }
}

/**
 * Resolve the Obsidian vault that owns `absPath` (folder with `.obsidian`), or "".
 * Lazy-requires studyFiles so textFiles/transcriptFiles can journal without a cycle at load.
 */
async function vaultRootFor(absPath) {
  if (!absPath) return "";
  try {
    const { findVaultRoot } = require("./studyFiles.cjs");
    return (await findVaultRoot(absPath).catch(() => null)) || "";
  } catch {
    return "";
  }
}

/**
 * Convenience: find vault + recordWrite. Writers that already know the vault can call recordWrite.
 */
async function journalVaultWrite(args) {
  const vaultRoot = args.vaultRoot || (await vaultRootFor(args.absPath));
  return recordWrite({ ...args, vaultRoot });
}

module.exports = {
  getJournal,
  resetJournalForTests,
  humanActor,
  recordWrite,
  vaultRootFor,
  journalVaultWrite,
  JOURNAL_DIR,
  newBatchId,
  sha1,
  sha256,
  health,
};
