/**
 * Home's note bundle commands (desktop app only): "Export with linked files…" on a note and
 * "Import a note bundle…". Also "Send to Nook" reuses the same depth/list dialog (notes only).
 * The main process collects, hashes, zips and unzips; this side shows the dialog and reports.
 */

import { buildBundlePages } from "../core/bundlePages.js";
import { el } from "./homeView.js";

export const BUNDLE_DEPTHS = [0, 1, 2, 3, 4, 5];
const DEFAULT_DEPTH = 2;
const DEPTH_KEY = "chromeLikePdf.home.bundleDepth";
const FILES_KEY = "chromeLikePdf.home.bundleWithFiles";
const NOOK_DEPTH_KEY = "chromeLikePdf.home.nookBundleDepth";
const SIZE_WARN_BYTES = 100 * 1024 * 1024;
const REPORT_MAX_LINES = 12;
const LIST_MAX_ROWS = 300;

const api = () => (typeof window !== "undefined" ? window.electronAPI : null);

export function canUseBundles() {
  return Boolean(api()?.bundlePreview && api()?.bundleImport);
}

export function sizeLabel(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function loadBundleDepth() {
  try {
    const raw = localStorage.getItem(DEPTH_KEY);
    const n = raw === null ? NaN : Number(raw);
    return BUNDLE_DEPTHS.includes(n) ? n : DEFAULT_DEPTH;
  } catch {
    return DEFAULT_DEPTH;
  }
}

function loadNookBundleDepth() {
  try {
    const raw = localStorage.getItem(NOOK_DEPTH_KEY);
    const n = raw === null ? NaN : Number(raw);
    return BUNDLE_DEPTHS.includes(n) ? n : 1;
  } catch {
    return 1;
  }
}

/** True: notes plus the PDFs, images and other files they link. False: the .md notes only. */
export function loadBundleWithFiles() {
  try {
    return localStorage.getItem(FILES_KEY) !== "0";
  } catch {
    return true;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function depthHint(depth, withFiles = true) {
  const files = withFiles ? ", plus the PDFs, images and files it links" : "";
  if (depth === 0) return `Just this note${files}.`;
  if (depth === 1) return `This note and the notes it links to${withFiles ? ", with their PDFs, images and files" : ""}.`;
  if (depth === 2) return "Also the notes those notes link to. Usually enough for one topic.";
  return `Notes up to ${depth} links away. Hub notes (an index or MOC) can pull in a large part of the vault at this depth.`;
}

export function skipReasonText(reason, depth) {
  return {
    missing: "file not found",
    "outside-vault": "outside the vault",
    "too-deep": `more than ${plural(depth, "link")} away`,
    "notes-only": "left out (notes only)",
  }[reason] || reason;
}

export function summaryText(preview) {
  const c = preview.counts;
  const parts = [plural(c.notes, "note"), c.pdfs ? plural(c.pdfs, "PDF") : "", c.images ? plural(c.images, "image") : "", c.files ? plural(c.files, "other file") : ""].filter(Boolean);
  return `${parts.join(" · ")}, ${sizeLabel(preview.totalBytes)} in total`;
}

function capped(lines) {
  if (lines.length <= REPORT_MAX_LINES) return lines;
  return [...lines.slice(0, REPORT_MAX_LINES), `…and ${lines.length - REPORT_MAX_LINES} more (listed in index.html and manifest.json).`];
}

const KIND_ORDER = { note: 0, pdf: 1, image: 2, file: 3 };
const KIND_LABEL = { note: "MD", pdf: "PDF", image: "IMG", file: "FILE" };

/**
 * Linked-files dialog for export zip or Send to Nook.
 * @param {string} notePath absolute path of a .md note
 * @param {{ status?: (msg: string) => void, mode?: "export"|"nook" }} [ui]
 */
export function openBundleDialog(notePath, { status = () => {}, mode = "export" } = {}) {
  const isNook = mode === "nook";
  const electron = api();
  if (isNook && !electron?.nookSendFromPlan) {
    status("Send to Nook needs a newer desktop build.");
    return Promise.resolve(null);
  }
  if (!isNook && !electron?.bundlePreview) {
    status("Export needs the desktop app.");
    return Promise.resolve(null);
  }

  const noteName = String(notePath).split(/[\\/]/).pop().replace(/\.md$/i, "");
  /** "depth:withFiles" → Promise<preview>; each holds a plan in the main process until cancelled or written. */
  const previews = new Map();
  let depth = isNook ? loadNookBundleDepth() : loadBundleDepth();
  let withFiles = isNook ? false : loadBundleWithFiles();
  const keyNow = () => `${depth}:${withFiles ? 1 : 0}`;
  let busy = false;
  let closed = false;
  let saved = null;
  let finish;
  const done = new Promise((resolve) => (finish = resolve));

  const depthButtons = BUNDLE_DEPTHS.map((d) =>
    el("button", { type: "button", class: "bxDepth", dataset: { depth: String(d) }, "aria-pressed": "false", onclick: () => pick({ depth: d }) },
      el("span", { class: "bxDepthNum", text: d === 0 ? "This note" : String(d) }),
      el("span", { class: "bxDepthSub", text: d === 0 ? "only" : d === 1 ? "link" : "links" }),
    ),
  );
  const contentButtons = [
    [true, "Notes + linked files", "PDFs, images and other files"],
    [false, "Notes only", ".md files, nothing else"],
  ].map(([value, label, sub]) =>
    el("button", { type: "button", class: "bxDepth", dataset: { files: value ? "1" : "0" }, "aria-pressed": "false", onclick: () => pick({ files: value }), disabled: isNook && value },
      el("span", { class: "bxDepthNum", text: label }),
      el("span", { class: "bxDepthSub", text: sub }),
    ),
  );
  const hint = el("p", { class: "bxHint" });
  const summary = el("div", { class: "bxSummary", "aria-live": "polite" });
  const warn = el("p", { class: "bxWarn", hidden: true });
  const listCount = el("span");
  const list = el("ul", { class: "bxList" });
  const details = el("details", { class: "bxDetails", hidden: true }, el("summary", {}, "What's included ", listCount), list);
  const skippedLine = el("p", { class: "bxSkipped", hidden: true });
  const msg = el("p", { class: "qmMsg", "aria-live": "polite" });
  const cancel = el("button", { type: "button", class: "qmCancel", text: "Cancel", onclick: () => close() });
  const go = el("button", {
    type: "button",
    class: "qmGo",
    text: isNook ? "Send to Nook" : "Export…",
    disabled: true,
    onclick: () => (isNook ? sendNookNow() : exportNow()),
  });
  const reveal = el("button", { type: "button", class: "qmCancel", text: "Show in Explorer", hidden: true });

  const contentSection = isNook
    ? el("section", { class: "qmSection" },
        el("div", { class: "qmSectionHead" }, el("span", { text: "What goes" })),
        el("p", { class: "bxHint", text: "Simplified for e-ink. Notes only — PDFs aren’t sent (the Nook reader has no PDF path yet)." }))
    : el("section", { class: "qmSection" },
        el("div", { class: "qmSectionHead" }, el("span", { text: "What to include" })),
        el("div", { class: "bxDepths bxContents", role: "group", "aria-label": "Include linked PDFs, images and files, or notes only" }, contentButtons));

  const privacySection = isNook
    ? null
    : el("section", { class: "qmSection bxPrivacy" },
        el("div", { class: "qmSectionHead" }, el("span", { text: "Before you share it" })),
        el("ul", {},
          el("li", { text: "Don't export notes with patient information or other restricted material. The zip isn't encrypted." }),
          el("li", { text: "The manifest lists where each file was in your vault (folder names), and PDFs keep their own metadata (author, title)." }),
          el("li", { text: "Whoever you send it to must extract the zip first, then open index.html or open the folder in Obsidian." })));

  const setup = el("div", { class: "bxSetup" },
    contentSection,
    el("section", { class: "qmSection" },
      el("div", { class: "qmSectionHead" }, el("span", { text: "How far to follow links" })),
      el("div", { class: "bxDepths", role: "group", "aria-label": "How many links away to include notes" }, depthButtons),
      hint),
    el("section", { class: "qmSection" },
      el("div", { class: "qmSectionHead" }, el("span", { text: "What goes in" })),
      summary, warn, skippedLine, details),
    privacySection,
  );
  const result = el("div", { class: "bxResult", hidden: true });
  const body = el("div", { class: "qmBody" }, setup, result);
  const panel = el("div", {
    class: "homeQOPanel qmPanel bxPanel",
    role: "dialog",
    "aria-modal": "true",
    "aria-label": isNook ? "Send to Nook" : "Export with linked files",
  },
    el("div", { class: "qmHead" },
      el("div", { class: "qmHeadText" },
        el("div", { class: "qmHeadTitle", text: isNook ? "Send to Nook" : "Export with linked files" }),
        el("div", { class: "qmHeadSub", text: noteName })),
      el("button", { type: "button", class: "qmX", title: "Close (Esc)", "aria-label": "Close", text: "×", onclick: () => close() })),
    body,
    el("div", { class: "qmFoot" }, msg, el("div", { class: "qmButtons" }, reveal, cancel, go)),
  );
  const overlay = el("div", { class: "homeQO qmOverlay" }, panel);
  overlay.addEventListener("pointerdown", (e) => {
    if (e.target === overlay) close();
  });
  overlay.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });
  document.body.append(overlay);

  function say(text, tone = "") {
    msg.textContent = text;
    msg.dataset.tone = tone;
  }

  function previewFor(key) {
    if (!previews.has(key)) {
      const [d, f] = key.split(":");
      const p = electron.bundlePreview(notePath, Number(d), f === "1");
      p.catch(() => previews.get(key) === p && previews.delete(key));
      previews.set(key, p);
    }
    return previews.get(key);
  }

  function renderPreview(preview) {
    summary.textContent = summaryText(preview);
    const big = !isNook && preview.totalBytes > SIZE_WARN_BYTES;
    warn.hidden = !big;
    warn.textContent = big ? "This is a large bundle (over 100 MB). Email and chat apps may refuse it; a shared drive or USB stick works better. A smaller depth or Notes only makes it smaller." : "";
    const count = (reason) => preview.skipped.filter((s) => s.reason === reason).length;
    const tooDeep = count("too-deep");
    const notesOnly = count("notes-only");
    const other = preview.skipped.length - tooDeep - notesOnly;
    const bits = [
      notesOnly ? `${plural(notesOnly, "link")} to PDFs, images or other files (notes only)` : "",
      tooDeep ? `${plural(tooDeep, "linked note")} further away than ${plural(preview.depth, "link")}` : "",
      other ? `${plural(other, "link")} to missing files or outside the vault` : "",
    ].filter(Boolean);
    skippedLine.hidden = !bits.length;
    skippedLine.textContent = bits.length
      ? `Left out: ${bits.join("; ")}. Those links stay as plain text.`
      : "";
    const files = [...preview.files].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.bundlePath.localeCompare(b.bundlePath, undefined, { numeric: true }));
    listCount.textContent = `(${files.length})`;
    list.replaceChildren(
      ...files.slice(0, LIST_MAX_ROWS).map((f) =>
        el("li", { class: f.bundlePath === preview.root ? "root" : "" },
          el("span", { class: `bxKind ${f.kind}`, text: KIND_LABEL[f.kind] }),
          el("span", { class: "bxPath", text: f.bundlePath, title: f.bundlePath }),
          el("span", { class: "bxSize", text: sizeLabel(f.size) }))),
      files.length > LIST_MAX_ROWS ? el("li", { class: "bxMore", text: `…and ${files.length - LIST_MAX_ROWS} more` }) : null,
    );
    details.hidden = false;
    const sub = depthButtons[BUNDLE_DEPTHS.indexOf(preview.depth)]?.querySelector(".bxDepthSub");
    if (sub && preview.depth > 0) sub.textContent = plural(preview.counts.notes, "note");
  }

  async function pick(change = {}) {
    if (busy || saved) return;
    if (change.depth !== undefined) {
      depth = change.depth;
      savePref(isNook ? NOOK_DEPTH_KEY : DEPTH_KEY, String(depth));
    }
    if (change.files !== undefined && !isNook) {
      withFiles = change.files;
      savePref(FILES_KEY, withFiles ? "1" : "0");
    }
    if (isNook) withFiles = false;
    const setOn = (b, on) => {
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    };
    for (const b of depthButtons) setOn(b, Number(b.dataset.depth) === depth);
    for (const b of contentButtons) setOn(b, (b.dataset.files === "1") === withFiles);
    hint.textContent = depthHint(depth, withFiles);
    go.disabled = true;
    say("");
    summary.textContent = withFiles ? "Counting the files and their sizes…" : "Counting the notes…";
    summary.classList.add("busy");
    const key = keyNow();
    let preview;
    try {
      preview = await previewFor(key);
    } catch (error) {
      if (closed || keyNow() !== key) return;
      summary.classList.remove("busy");
      summary.textContent = "";
      details.hidden = true;
      say(error?.message || "Could not collect the linked files.", "warn");
      return;
    }
    if (closed || keyNow() !== key) return;
    summary.classList.remove("busy");
    renderPreview(preview);
    go.disabled = false;
    go.focus({ preventScroll: true });
  }

  async function exportNow() {
    if (busy || saved) return;
    busy = true;
    panel.classList.add("busy");
    go.disabled = true;
    cancel.disabled = true;
    const d = keyNow();
    try {
      const preview = await previewFor(d);
      say("Rendering pages for index.html…");
      const { pages, indexHtml } = await buildBundlePages(preview);
      say("Choose where to save the bundle…");
      const written = await electron.bundleWrite(preview.planId, pages, indexHtml);
      if (!written) {
        say("Not saved yet. Export again to pick a place, or close.");
        return;
      }
      previews.delete(d);
      saved = written;
      showExportResult(preview, written);
      status(`Saved ${written.path.split(/[\\/]/).pop()}.`);
    } catch (error) {
      const stale = previews.get(d);
      previews.delete(d);
      stale?.then((p) => electron.bundleCancel(p.planId)).catch(() => {});
      say(error?.message || "Could not save the bundle.", "warn");
    } finally {
      busy = false;
      panel.classList.remove("busy");
      cancel.disabled = false;
      if (!saved) go.disabled = false;
    }
  }

  async function sendNookNow() {
    if (busy || saved) return;
    busy = true;
    panel.classList.add("busy");
    go.disabled = true;
    cancel.disabled = true;
    const d = keyNow();
    try {
      const preview = await previewFor(d);
      say("Building simplified pages for the Nook…");
      const written = await electron.nookSendFromPlan(preview.planId);
      if (!written || written.error) {
        say(written?.error || "Could not send to the Nook.", "warn");
        return;
      }
      previews.delete(d);
      saved = written;
      showNookResult(preview, written);
      status(
        written.unchanged
          ? `Already on the Nook: ${written.title}`
          : `On the Nook: ${written.title}`,
      );
    } catch (error) {
      const stale = previews.get(d);
      previews.delete(d);
      stale?.then((p) => electron.bundleCancel(p.planId)).catch(() => {});
      say(error?.message || "Could not send to the Nook.", "warn");
    } finally {
      busy = false;
      panel.classList.remove("busy");
      cancel.disabled = false;
      if (!saved) go.disabled = false;
    }
  }

  function showExportResult(preview, written) {
    const name = written.path.split(/[\\/]/).pop();
    const section = (title, lines) => el("section", { class: "qmSection" }, el("div", { class: "qmSectionHead" }, el("span", { text: title })), el("ul", { class: "bxReport" }, lines.map((t) => el("li", { text: t }))));
    result.replaceChildren(
      el("section", { class: "qmSection" },
        el("p", { class: "bxSaved", text: `Saved “${name}” (${sizeLabel(written.bytes)}, ${plural(written.fileCount, "file")}).` }),
        el("p", { class: "bxHint", text: "To use it: extract the zip, then open index.html in a browser, or open the folder as a vault in Obsidian." })),
      written.skipped.length ? section(`Not included (${written.skipped.length})`, capped(written.skipped.map((s) => `${s.raw} in ${s.from}: ${skipReasonText(s.reason, preview.depth)}`))) : null,
      written.renamed.length ? section(`Renamed so names don't clash (${written.renamed.length})`, capped(written.renamed.map((r) => `${r.originalPath} → ${r.bundlePath}`))) : null,
    );
    setup.hidden = true;
    result.hidden = false;
    say("");
    go.hidden = true;
    cancel.textContent = "Close";
    if (electron.showInFolder) {
      reveal.hidden = false;
      reveal.onclick = () => electron.showInFolder(written.path);
    }
    cancel.focus({ preventScroll: true });
  }

  function showNookResult(preview, written) {
    const n = preview.counts?.notes || 1;
    result.replaceChildren(
      el("section", { class: "qmSection" },
        el("p", { class: "bxSaved", text: written.unchanged
          ? `Already on the shelf: “${written.title}”.`
          : `Sent “${written.title}” (${plural(n, "note")}).` }),
        el("p", { class: "bxHint", text: "On the Nook: Library → open it, or Get from Kula if it’s on Wi‑Fi." })),
    );
    setup.hidden = true;
    result.hidden = false;
    say("");
    go.hidden = true;
    cancel.textContent = "Close";
    cancel.focus({ preventScroll: true });
  }

  function close() {
    if (busy || closed) return;
    closed = true;
    overlay.remove();
    for (const p of previews.values()) p.then((preview) => electron.bundleCancel(preview.planId)).catch(() => {});
    previews.clear();
    finish(saved);
  }

  pick();
  return done;
}

/**
 * The export dialog. Resolves the write result, or null when closed without saving.
 * @param {string} notePath absolute path of a .md note
 * @param {{ status?: (msg: string) => void }} [ui]
 */
export function exportNoteBundle(notePath, { status = () => {} } = {}) {
  return openBundleDialog(notePath, { status, mode: "export" });
}

/**
 * Send-to-Nook dialog (same linked-files UI, notes only). Resolves the send result or null.
 */
export function sendNoteBundleToNook(notePath, { status = () => {} } = {}) {
  return openBundleDialog(notePath, { status, mode: "nook" });
}

/**
 * Asks for a bundle (zip or extracted folder) and imports it. Resolves
 * { destParent, folderName, path, rootNote, already, fileCount } or null when cancelled.
 */
export async function importNoteBundle(source, { status = () => {} } = {}) {
  status(source === "folder" ? "Choose the extracted bundle folder…" : "Choose the bundle zip…");
  const result = await api().bundleImport(source);
  status("");
  return result || null;
}
