/**
 * The real vault-ops adapter for the Inbox (see actions.js for the contract), desktop only.
 *
 * Everything goes through the journal:
 *   - edits to an existing note (`write-text-file`)   -> op edit, actor human/inbox, with the reason
 *   - new notes (`write-new-file-in-folder`)           -> op create
 *   - moves and quarantine (`inbox-move-entries`)      -> op move / quarantine, actor human/inbox, with the reason
 *     (older builds without that IPC fall back to Home's unjournaled move)
 * Quarantine lands in `_Quarantine/<same folders>`, the layout journalUndo.quarantineTarget uses.
 */
import {
  FileExistsError,
  absPathFor,
  canChangeFiles,
  makeRootFolder,
  moveRootEntries,
  readRootText,
  rootEntryInfo,
  writeNewRootFile,
} from "../home/folderSources.js";

export const QUARANTINE_DIR = "_Quarantine";
const READ_MAX = 1024 * 1024;

const api = () => (typeof window !== "undefined" ? window.electronAPI : null);
const dirOf = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf("/")));

/**
 * @param {object} root a pinned Home folder (kind "electron")
 * @param {{ getFiles: () => { rel: string }[] }} deps the scanned files of that folder (companions, Keep ranks)
 */
export function createVaultOps(root, { getFiles = () => [] } = {}) {
  const mtimes = new Map();

  async function ensureDir(rel) {
    if (!rel) return;
    const parts = rel.split("/");
    for (let i = 0; i < parts.length; i += 1) {
      const here = parts.slice(0, i + 1).join("/");
      if (await rootEntryInfo(root, here)) continue;
      const made = await makeRootFolder(root, parts.slice(0, i).join("/"), parts[i]);
      if (made.name !== parts[i]) throw new Error(`Couldn't make the folder “${here}”: the name was taken.`);
    }
  }

  async function moveTo(rel, destDirRel, companions, { reason = "", quarantine = false } = {}) {
    if (!canChangeFiles(root)) throw new Error("Files in this folder can't be moved here.");
    let results;
    if (api()?.inboxMoveEntries) {
      // Journaled in the main process (actor human/inbox, the reason, one batch); makes the folder.
      const res = await api().inboxMoveEntries({ rootPath: root.path, items: [{ rel, companions }], destDirRel, quarantine, reason });
      if (res?.ok === false) throw new Error(res.error || "Couldn't move it.");
      results = res.results;
    } else {
      await ensureDir(destDirRel);
      results = await moveRootEntries(root, [{ rel, companions }], root, destDirRel, { onConflict: "rename" });
    }
    const r = results?.[0];
    if (!r?.ok) throw new Error(r?.error || "Couldn't move it.");
    mtimes.delete(rel);
    return { toRel: r.toRel, companions: (r.companions || []).map((c) => ({ rel: c.rel, toRel: c.toRel })) };
  }

  return {
    async readText(rel) {
      const read = await api().readTextFile(absPathFor(root, rel), READ_MAX);
      if (read.truncated) throw new Error(`“${rel}” is too large to change here.`);
      mtimes.set(rel, read.mtimeMs);
      return read.text;
    },

    async writeText(rel, text, { reason = "" } = {}) {
      if (!mtimes.has(rel)) await this.readText(rel);
      const res = await api().writeTextFile(absPathFor(root, rel), text, mtimes.get(rel), {
        reason: String(reason || ""),
        client: "inbox",
        tool: "inbox",
      });
      if (res?.conflict) {
        mtimes.delete(rel);
        throw new Error(`“${rel}” changed on disk while you were working. Open the Inbox again.`);
      }
      mtimes.set(rel, res.mtimeMs);
    },

    async createFile(rel, text) {
      await ensureDir(dirOf(rel));
      try {
        await writeNewRootFile(root, rel, new TextEncoder().encode(text));
      } catch (error) {
        if (error instanceof FileExistsError) throw new Error(`“${rel}” already exists.`);
        throw error;
      }
    },

    /** Saves a link-preview picture under Inbox/_attachments/. Resolves true when the file is there. */
    async saveBinary(rel, bytes) {
      if (!api()?.inboxSaveAttachment) return false;
      const res = await api().inboxSaveAttachment({ rootPath: root.path, rel, bytes });
      if (res?.ok === false) throw new Error(res.error || "Couldn't save the picture.");
      return Boolean(res?.saved || res?.exists);
    },

    async exists(rel) {
      try {
        const read = await api().readTextFile(absPathFor(root, rel), 1);
        return Boolean(read);
      } catch {
        return false;
      }
    },

    async companions(rel) {
      const stem = rel.replace(/\.md$/i, "");
      return getFiles()
        .map((f) => f.rel)
        .filter((r) => r !== rel && r.startsWith(`${stem}.`) && !r.slice(stem.length + 1).includes("/"));
    },

    move: (rel, destDirRel, { companions = [], reason = "" } = {}) => moveTo(rel, destDirRel, companions, { reason }),

    quarantine: (rel, { companions = [], reason = "" } = {}) => moveTo(rel, `${QUARANTINE_DIR}/${dirOf(rel)}`.replace(/\/$/, ""), companions, { reason, quarantine: true }),

    /** The `rank` of every card already in Keep/ (heads only), for "a rank at the end". */
    async keepRanks() {
      const cards = getFiles().map((f) => f.rel).filter((r) => /^Keep\/[^/]+\.md$/i.test(r)).slice(0, 2000);
      const ranks = [];
      for (let i = 0; i < cards.length; i += 16) {
        await Promise.all(
          cards.slice(i, i + 16).map(async (rel) => {
            try {
              const { text } = await readRootText(root, rel, { maxBytes: 4096 });
              const m = /^rank:\s*"?([0-9a-z]+)"?\s*$/im.exec(text);
              if (m) ranks.push(m[1]);
            } catch {
              /* a card we cannot read has no rank to compare */
            }
          }),
        );
      }
      return ranks;
    },
  };
}
