/**
 * Recorder (desktop only): listens to the microphone and/or the computer's audio, transcribes it
 * on this computer with the bundled whisper.cpp in ~30 s chunks, and on Stop has the local AI tidy
 * the transcript into the notes the user picked (lecture notes, meeting notes, by topic…).
 *
 * - Starts from anywhere (toolbar mic, Ctrl+Shift+R, a pop-out note window) and is anchored to
 *   where it started: the transcript .md goes next to the note being written (which gets a
 *   "Recording: [[…]]" line), else next to the open PDF (listed in its embedded links), else into
 *   the Home folder being browsed or the default folder from recorder settings.
 * - A floating card, not a modal: reading the slides while it listens is the point. Closing the
 *   card keeps recording; the toolbar indicator brings it back.
 * - Re-tidy rewrites the "## Notes" of an existing transcript note in another style.
 */
import { listMics, startCapture } from "./core/audioCapture.js";
import { PcmChunker, SAMPLE_RATE, floatToPcm16 } from "./core/pcmChunker.js";
import {
  buildTranscriptDoc,
  chunkPrompt,
  cleanSegments,
  dropOverlap,
  entriesFromAi,
  formatClock,
  keyTerms,
  liveHeader,
  nearbyTerms,
  parseClock,
  promptTail,
  promptTermList,
  rankDictionary,
  renderEntries,
  replaceNotes,
  splitTranscriptDoc,
  transcriptForAi,
} from "./core/transcriptDoc.js";
import { TIDY_STYLES, TIDY_STYLE_IDS, isMappedStyle, runTranscriptTidy } from "./core/transcriptTidy.js";
import { isAbortError, preferredEngine, requireConsent, sendsTextOnline } from "./core/ai.js";
import { getRuntimeConfig, setRuntimeConfig } from "./core/runtimeConfig.js";
import { courseFromPath, recordingLinkLine, typedNotesTimeline } from "./core/recorderAnchor.js";
import { buildStudyMap } from "./core/studyMap.js";
import { PASS2_MODELS, defaultPass2, entriesFromSegments } from "./core/secondPass.js";
import { buildRecoverySession, recoverySummary } from "./core/recorderRecovery.js";
import { addLevels, newLevels, speakerFor } from "./core/speakers.js";
import { applyTermFixes, buildVocabulary, fixTranscriptTerms, parseTermFixes, termFixPrompt } from "./core/termFix.js";
import { choosePrompt, databaseProvider, findLinks, homeIndexProvider, openPdfProvider, parseChoice, vaultTitlesProvider } from "./core/linkFinder.js";

const DRAFT_MS = 1200;
const PAGE_SAMPLE_MS = 1000;
const SNAPSHOT_MS = 15000;
const SIDECAR_MS = 15000;
const PCM_FLUSH_BYTES = 32000;
const PAGES_WAIT_MS = 5000;
const VOCAB_WAIT_MS = 3000;

const within = (promise, ms) => Promise.race([Promise.resolve(promise).catch(() => null), new Promise((r) => setTimeout(() => r(null), ms))]);
const LIVE_MAX_PARAS = 60;
const REFERENCE_MAX_CHARS = 24000;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "onclick") el.addEventListener("click", v);
    else if (k === "onchange") el.addEventListener("change", v);
    else if (k === "oninput") el.addEventListener("input", v);
    else if (k === "checked") el.checked = Boolean(v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function formatBytes(n) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function clockLabel(ms) {
  const d = new Date(ms);
  const date = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${date}, ${time}`;
}

const SOURCE_NAMES = { mic: "microphone", system: "computer-audio" };
const ICON_MIC = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';

function svg(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup;
  return t.content.firstChild;
}

/**
 * @param {{
 *   $: (id: string) => HTMLElement,
 *   status: (msg: string) => void,
 *   api: object,
 *   getDoc: () => ({ path: string, name: string, docId: string }|null),
 *   getAnchor: () => ({ note: { path: string, title: string }|null, pdf: { path: string, name: string, docId: string }|null,
 *     folder: { path: string, label: string }|null }),
 *   insertNoteLink: (note: { path: string }, line: string) => Promise<{ ok: boolean, error?: string }>,
 *   noteSnapshot: (note: { path: string }) => Promise<string|null>,
 *   getCurrentPage: () => number,
 *   getPages: () => { page: number, text: string }[],
 *   ensurePages: () => Promise<any>,
 *   ai: { config: () => object, saveConsent: () => void, confirmOnline: (c: object) => Promise<boolean>, openSettings: () => void },
 *   openNote: (path: string, opts: { beside: boolean, avoid?: string }) => Promise<any>,
 *   getLinkNames: (pdfPath: string) => string[],
 *   addLink: (pdfPath: string, item: { file: string, title: string, created: string }) => boolean,
 *   closeMenus: () => void,
 * }} deps
 */
export function createRecorderPanel(deps) {
  const { $, api } = deps;
  const supported = Boolean(api?.whisperStatus && api?.transcriptCreate);
  let card = null;
  const ui = {};
  /** idle | starting | recording | paused | finishing | tidying | done | retidy */
  let phase = "idle";
  let session = null;
  let models = [];
  let engineAvailable = true;
  let download = null;
  /** whisper-gpu-status, and the GPU pack install in progress ({ requestId, phase, loaded, total }). */
  let gpu = null;
  let gpuJob = null;
  let mics = [];
  let choice = null;
  let tidyJob = null;
  /** The second pass running after Stop: { requestId, done, total }. */
  let refineJob = null;
  let retidyTarget = null;
  let uiTimer = 0;
  let linked = [];
  let linkToken = 0;
  let menu = null;
  let lastDone = null;
  let lastPublished = "";
  let lastAnchorPath = "";
  /** Sidecars still in recording/stopped with a PCM on disk (from recordingsPending). */
  let pendingRecoveries = [];

  // ---------- building ----------

  function build() {
    if (card) return;
    const cfg = getRuntimeConfig();
    ui.close = h("button", { type: "button", class: "icon-btn", title: "Hide (recording continues)", "aria-label": "Hide recorder", onclick: () => hide() }, "×");
    ui.target = h("p", { class: "mini recTarget" });
    ui.mic = h("input", { type: "checkbox", checked: cfg.recorderMic !== false });
    ui.micSel = h("select", { class: "recSelect", "aria-label": "Microphone" });
    ui.system = h("input", { type: "checkbox", checked: cfg.recorderSystemAudio !== false });
    ui.model = h("select", { class: "recSelect", "aria-label": "Speech model", onchange: () => renderModels() });
    ui.modelBtn = h("button", { type: "button", class: "linkBtn", onclick: () => (download ? cancelDownload() : downloadModel(ui.model.value)) });
    ui.modelNote = h("p", { class: "mini recNote" });
    ui.gpuLabel = h("span", { class: "recLabel" }, "NVIDIA GPU");
    ui.gpuUse = h("input", { type: "checkbox", onchange: () => setGpuEnabled(ui.gpuUse.checked) });
    ui.gpuUseLabel = h("label", { class: "recCheck" }, ui.gpuUse, " Use it");
    ui.gpuBtn = h("button", { type: "button", class: "linkBtn", onclick: () => gpuAction() });
    ui.gpuNote = h("p", { class: "mini recNote" });
    ui.gpuRow = h("div", { class: "recRow" }, ui.gpuLabel, ui.gpuUseLabel, ui.gpuBtn);
    ui.gpuRow.hidden = true;
    ui.gpuNote.hidden = true;
    ui.pass2 = h(
      "select",
      {
        class: "recSelect",
        "aria-label": "Second pass",
        onchange: () => {
          setRuntimeConfig({ recorderPass2: ui.pass2.value });
          renderModels();
        },
      },
      h("option", { value: "large-v3-turbo-q5" }, "Large v3 Turbo (best)"),
      h("option", { value: "small.en" }, "Small"),
      h("option", { value: "off" }, "Off (keep the live text)"),
    );
    ui.pass2Btn = h("button", { type: "button", class: "linkBtn", onclick: () => downloadModel(ui.pass2.value) });
    ui.pass2Note = h("p", { class: "mini recNote" });
    ui.live = h("input", { type: "checkbox", checked: Boolean(cfg.recorderLiveCaptions), onchange: () => renderModels() });
    ui.liveNote = h("p", { class: "mini recNote" });
    ui.style = h("select", { class: "recSelect", "aria-label": "Notes style", onchange: () => syncCustom() }, TIDY_STYLE_IDS.map((id) => h("option", { value: id }, TIDY_STYLES[id].label)));
    ui.style.value = TIDY_STYLES[cfg.tidyStyle] ? cfg.tidyStyle : "lecture";
    ui.styleHint = h("p", { class: "mini recNote" });
    ui.custom = h("textarea", { class: "recCustom", rows: "3", placeholder: "e.g. A list of every drug mentioned with its mechanism and side effects" });
    ui.custom.value = cfg.tidyCustomPrompt || "";
    ui.keep = h(
      "select",
      { class: "recSelect", "aria-label": "Keep the audio" },
      h("option", { value: "ask" }, "Ask when I stop"),
      h("option", { value: "keep" }, "Always keep"),
      h("option", { value: "discard" }, "Never keep"),
    );
    ui.keep.value = ["ask", "keep", "discard"].includes(cfg.recorderKeepAudio) ? cfg.recorderKeepAudio : "ask";
    ui.consent = h("input", { type: "checkbox" });
    ui.consentRow = h("label", { class: "recCheck" }, ui.consent, " Let AI tidy the transcript into notes (on this computer unless AI settings say Online)");
    ui.setupMsg = h("p", { class: "mini recMsg", role: "status" });
    ui.recoverHead = h("p", { class: "mini recTarget" });
    ui.recoverList = h("div", { class: "recRecoverList" });
    ui.recoverSection = h("section", { class: "recRecover", hidden: true }, ui.recoverHead, ui.recoverList);
    ui.startBtn = h("button", { type: "button", class: "primary recStart", onclick: () => start() }, svg(ICON_MIC), " Start recording");
    ui.vocabSummary = h("summary", {}, "Vault dictionary");
    ui.vocabFolders = h("ul", { class: "recVocabFolders" });
    ui.vocabNote = h("p", { class: "mini recNote" });
    ui.vocabWords = h("textarea", { class: "recCustom", rows: "3", placeholder: "My words, one per line (names, drugs, acronyms the speech model gets wrong)" });
    ui.vocabWords.addEventListener("change", () => api.vocabSetWords?.(ui.vocabWords.value.split("\n")).then(renderVocab).catch(() => {}));
    ui.vocab = h(
      "details",
      { class: "recVocab" },
      ui.vocabSummary,
      h("p", { class: "mini recNote" }, "Titles, aliases, headings and bold terms from your notes: used to spell terms and to link the notes to them."),
      ui.vocabFolders,
      h(
        "div",
        { class: "recRow" },
        h("button", { type: "button", class: "linkBtn", onclick: () => vocabCall(() => api.vocabSetFolders({ add: true })) }, "Add folder…"),
        h("button", { type: "button", class: "linkBtn", onclick: () => vocabCall(() => api.vocabRebuild()) }, "Refresh"),
      ),
      ui.vocabNote,
      ui.vocabWords,
    );
    ui.vocab.hidden = !api.vocabStatus;
    ui.vocab.addEventListener("toggle", () => ui.vocab.open && vocabCall(() => api.vocabStatus()));

    ui.setup = h(
      "section",
      { class: "recSetup" },
      ui.recoverSection,
      ui.target,
      h("div", { class: "recRow" }, h("label", { class: "recCheck" }, ui.mic, " Microphone"), ui.micSel),
      h("div", { class: "recRow" }, h("label", { class: "recCheck", title: "What plays through the speakers: a Zoom/Teams call, a recorded lecture" }, ui.system, " Computer audio (calls, videos)")),
      h("div", { class: "recRow" }, h("span", { class: "recLabel" }, "Speech model"), ui.model, ui.modelBtn),
      ui.modelNote,
      ui.gpuRow,
      ui.gpuNote,
      h("div", { class: "recRow" }, h("label", { class: "recCheck" }, ui.live, " Live captions (rough text as you listen)")),
      ui.liveNote,
      h("div", { class: "recRow" }, h("span", { class: "recLabel", title: "After Stop, the whole recording is transcribed again with a bigger model" }, "After Stop, re-transcribe with"), ui.pass2, ui.pass2Btn),
      ui.pass2Note,
      h("div", { class: "recRow" }, h("span", { class: "recLabel" }, "Notes style"), ui.style),
      ui.styleHint,
      ui.custom,
      h("div", { class: "recRow" }, h("span", { class: "recLabel" }, "Audio file"), ui.keep),
      ui.vocab,
      ui.consentRow,
      ui.setupMsg,
      h("div", { class: "recRow recActions" }, ui.startBtn),
    );

    ui.meters = h("div", { class: "recMeters" });
    ui.elapsed = h("b", { class: "recElapsed" }, "0:00");
    ui.state = h("span", { class: "mini recState" });
    ui.liveBox = h("div", { class: "recLive", "aria-live": "off" });
    ui.finals = h("div", { class: "recFinals" });
    ui.pending = h("div", { class: "recPending" });
    ui.liveBox.append(ui.finals, ui.pending);
    ui.choice = h("div", { class: "recChoice", hidden: true });
    ui.liveMsg = h("p", { class: "mini recMsg", role: "status" });
    ui.pauseBtn = h("button", { type: "button", onclick: () => togglePause() });
    ui.stopBtn = h("button", { type: "button", class: "danger", onclick: () => stop() }, svg(ICON_STOP), " Stop");
    ui.stopTidyBtn = h("button", { type: "button", onclick: () => tidyJob?.abort() }, "Stop tidying");
    ui.skipPass2Btn = h("button", { type: "button", title: "Keep the live text as the transcript", onclick: () => refineJob && api.transcribeJobCancel(refineJob.requestId).catch(() => {}) }, "Skip re-transcribing");
    ui.progress = h("progress", { class: "recProgress", max: "1", value: "0" });
    ui.openBtn = h("button", { type: "button", class: "primary", onclick: () => openLast() }, "Open notes");
    ui.newBtn = h("button", { type: "button", onclick: () => reset() }, "New recording");
    ui.liveActions = h("div", { class: "recRow recActions" }, ui.pauseBtn, ui.stopBtn, ui.skipPass2Btn, ui.stopTidyBtn, ui.openBtn, ui.newBtn);
    ui.headRow = h("div", { class: "recRow recHeadRow" }, h("span", { class: "recDotBig", "aria-hidden": "true" }), ui.elapsed, ui.state, ui.meters);
    ui.liveSection = h(
      "section",
      { class: "recLiveSection" },
      ui.headRow,
      ui.progress,
      ui.liveBox,
      ui.choice,
      ui.liveMsg,
      ui.liveActions,
    );

    ui.retidyTitle = h("p", { class: "mini recTarget" });
    ui.retidyStyle = h("select", { class: "recSelect", "aria-label": "Notes style", onchange: () => syncCustom() }, TIDY_STYLE_IDS.map((id) => h("option", { value: id }, TIDY_STYLES[id].label)));
    ui.retidyStyleHint = h("p", { class: "mini recNote" });
    ui.retidyCustom = h("textarea", { class: "recCustom", rows: "3", placeholder: "What should the notes look like?" });
    ui.retidyConsentRow = h("label", { class: "recCheck" }, (ui.retidyConsent = h("input", { type: "checkbox" })), " Let AI rewrite the notes from the transcript");
    ui.retidyGo = h("button", { type: "button", class: "primary", onclick: () => runRetidy() }, "Re-tidy");
    ui.retidyCancel = h("button", { type: "button", onclick: () => (tidyJob ? tidyJob.abort() : reset()) }, "Cancel");
    ui.retidySection = h(
      "section",
      { class: "recRetidy" },
      ui.retidyTitle,
      h("div", { class: "recRow" }, h("span", { class: "recLabel" }, "Notes style"), ui.retidyStyle),
      ui.retidyStyleHint,
      ui.retidyCustom,
      ui.retidyConsentRow,
      h("div", { class: "recRow recActions" }, ui.retidyGo, ui.retidyCancel),
    );

    ui.title = h("h2", {}, "Recorder ", h("span", { class: "capabilityTag local" }, "On this device"));
    card = h(
      "div",
      { id: "recorderPanel", class: "recPanel", role: "dialog", "aria-label": "Recorder", hidden: true },
      h("header", { class: "recHeader" }, ui.title, ui.close),
      ui.setup,
      ui.retidySection,
      ui.liveSection,
    );
    card.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        hide();
      }
    });
    document.body.append(card);
    syncCustom();
  }

  async function vocabCall(fn) {
    if (!api.vocabStatus) return;
    setMsg(ui.vocabNote, "Reading your notes…");
    try {
      renderVocab(await fn());
    } catch (err) {
      setMsg(ui.vocabNote, `The dictionary couldn't be read (${err?.message || err}).`);
    }
  }

  function renderVocab(st) {
    if (!card || !st) return;
    ui.vocabSummary.textContent = st.termCount ? `Vault dictionary · ${st.termCount.toLocaleString()} terms` : "Vault dictionary";
    ui.vocabFolders.replaceChildren(
      ...st.folders.map((f) =>
        h(
          "li",
          {},
          h("span", { class: "mini", title: f }, f),
          " ",
          h("button", { type: "button", class: "linkBtn", "aria-label": `Stop using ${f}`, onclick: () => vocabCall(() => api.vocabSetFolders({ remove: f })) }, "Remove"),
        ),
      ),
    );
    setMsg(
      ui.vocabNote,
      st.scanning ? "Reading your notes…" : st.folders.length ? `${st.fileCount.toLocaleString()} notes read${st.builtAt ? `, last on ${new Date(st.builtAt).toLocaleString()}` : ""}.` : "No folders yet: add your vault (or a course folder).",
    );
    if (document.activeElement !== ui.vocabWords) ui.vocabWords.value = (st.myWords || []).join("\n");
  }

  /** One-line explanation so the dropdown isn't a black box after Stop. */
  const STYLE_HINTS = {
    routed: "Study bullets under the PDF's own sections (outline / slides).",
    enhance: "Keeps your typed lines; adds what was said under them with timestamps. Needs a note that already has content.",
    verbatim: "Readable prose of everything said, in order — not a summary.",
    lecture: "Study notes by topic with a high-yield list at the end.",
    meeting: "Summary, Discussion, Decisions, and Action items checklist.",
    topics: "Same content regrouped under topic headings; small talk dropped.",
    summary: "Short overview plus key bullets.",
    custom: "Follows whatever you type in the box below.",
  };

  function syncCustom() {
    if (!card) return;
    ui.custom.hidden = ui.style.value !== "custom";
    ui.retidyCustom.hidden = ui.retidyStyle.value !== "custom";
    if (ui.styleHint) ui.styleHint.textContent = STYLE_HINTS[ui.style.value] || "";
    if (ui.retidyStyleHint) ui.retidyStyleHint.textContent = STYLE_HINTS[ui.retidyStyle.value] || "";
  }

  // ---------- indicator + transcripts button ----------

  function buildIndicator() {
    const host = $("recIndicator");
    if (!host || host.childElementCount) return;
    ui.indTime = h("span", { class: "recIndTime" }, "0:00");
    ui.indShow = h("button", { type: "button", class: "recIndShow", title: "Show the recorder", onclick: () => show() }, h("span", { class: "recDot", "aria-hidden": "true" }), ui.indTime);
    ui.indPause = h("button", { type: "button", class: "icon-btn recIndBtn", onclick: () => togglePause() });
    ui.indStop = h("button", { type: "button", class: "icon-btn recIndBtn", title: "Stop recording", "aria-label": "Stop recording", onclick: () => stop() }, svg(ICON_STOP));
    host.append(ui.indShow, ui.indPause, ui.indStop);
  }

  function renderIndicator() {
    publish();
    const host = $("recIndicator");
    if (!host) return;
    const active = ["starting", "recording", "paused", "finishing", "refining", "tidying"].includes(phase);
    host.hidden = !active;
    const startBtn = $("recStartBtn");
    if (startBtn) startBtn.hidden = !supported || active;
    if (!active) return;
    buildIndicator();
    host.dataset.phase = phase;
    const recordingNow = phase === "recording" || phase === "paused";
    ui.indPause.hidden = !recordingNow;
    ui.indStop.hidden = !recordingNow;
    ui.indPause.replaceChildren(svg(phase === "paused" ? ICON_PLAY : ICON_PAUSE));
    ui.indPause.title = phase === "paused" ? "Resume recording" : "Pause recording";
    ui.indPause.setAttribute("aria-label", ui.indPause.title);
    const label = {
      starting: "Starting…",
      finishing: "Finishing…",
      refining: `Refining ${refinePct()}%`,
      tidying: "Tidying…",
    }[phase];
    ui.indTime.textContent = label || formatClock(session?.audioSec || 0);
  }

  function buildRecoverToolbar() {
    if (ui.recoverBtn) return;
    const anchor = $("recStartBtn");
    const parent = anchor?.parentElement;
    if (!parent) return;
    ui.recoverBtn = h(
      "button",
      {
        type: "button",
        id: "recRecoverBtn",
        class: "transcriptsBtn",
        hidden: true,
        onclick: () => {
          show();
          if (pendingRecoveries.length === 1) finishRecovery(pendingRecoveries[0]);
        },
      },
      svg(ICON_MIC),
      " Finish interrupted recording",
    );
    parent.insertBefore(ui.recoverBtn, $("recIndicator") || anchor.nextSibling);
  }

  function renderRecoverToolbar() {
    if (!supported || !api.recordingsPending) return;
    buildRecoverToolbar();
    if (!ui.recoverBtn) return;
    const busy = Boolean(session) || ["starting", "recording", "paused", "finishing", "refining", "tidying"].includes(phase);
    const n = pendingRecoveries.length;
    ui.recoverBtn.hidden = !n || busy;
    if (!n) return;
    const label = n === 1 ? "Finish interrupted recording" : `Finish ${n} interrupted recordings`;
    ui.recoverBtn.replaceChildren(svg(ICON_MIC), ` ${label}`);
    ui.recoverBtn.title = label;
    ui.recoverBtn.setAttribute("aria-label", label);
  }

  function renderRecoverSection() {
    if (!ui.recoverSection) return;
    const show = phase === "idle" && pendingRecoveries.length && !session;
    ui.recoverSection.hidden = !show;
    if (!show) return;
    ui.recoverHead.textContent =
      pendingRecoveries.length === 1
        ? "This recording wasn't finished (the app closed or crashed). Re-transcribe the saved audio and write the notes."
        : "These recordings weren't finished (the app closed or crashed).";
    ui.recoverList.replaceChildren(
      ...pendingRecoveries.map((item) =>
        h(
          "div",
          { class: "recRow recActions" },
          h("span", { class: "mini", title: item.transcriptName || "" }, recoverySummary(item)),
          h("button", { type: "button", class: "primary", onclick: () => finishRecovery(item) }, "Finish"),
          h("button", { type: "button", onclick: () => discardRecovery(item) }, "Discard"),
        ),
      ),
    );
  }

  async function scanPendingRecoveries() {
    if (!api.recordingsPending) return;
    pendingRecoveries = (await api.recordingsPending().catch(() => [])) || [];
    renderRecoverToolbar();
    renderRecoverSection();
  }

  /** Pop-out note windows mirror the recorder (main relays it); unchanged states aren't resent. */
  function publish(message = "") {
    if (!supported || !api.recorderPublishState) return;
    const state = {
      phase,
      elapsed: Math.floor(session?.audioSec || 0),
      anchorPath: session?.anchor?.note?.path || lastAnchorPath,
      transcriptName: session?.transcript?.name || "",
      message,
    };
    const key = JSON.stringify(state);
    if (!message && key === lastPublished) return;
    lastPublished = key;
    api.recorderPublishState(state).catch(() => {});
  }

  async function refreshLinked() {
    const btn = $("transcriptsBtn");
    if (!btn || !supported) return;
    const my = ++linkToken;
    const doc = deps.getDoc();
    if (!doc?.path || !api.transcriptsList) {
      linked = [];
      renderLinkedBtn();
      return;
    }
    const list = await api.transcriptsList(doc.path, deps.getLinkNames(doc.path)).catch(() => []);
    if (my !== linkToken) return;
    linked = Array.isArray(list) ? list : [];
    renderLinkedBtn();
  }

  function renderLinkedBtn() {
    const btn = $("transcriptsBtn");
    if (!btn) return;
    btn.hidden = !linked.length;
    if (!linked.length) {
      closeMenu();
      return;
    }
    btn.replaceChildren(svg(ICON_MIC), h("span", { class: "transcriptsCount" }, String(linked.length)));
    btn.title = `${linked.length} transcript${linked.length === 1 ? "" : "s"} linked to this PDF`;
    btn.setAttribute("aria-label", btn.title);
  }

  function closeMenu() {
    if (!menu) return;
    menu.remove();
    menu = null;
    $("transcriptsBtn")?.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onMenuKey, true);
  }

  function onOutside(e) {
    if (menu && !menu.contains(e.target) && !$("transcriptsBtn")?.contains(e.target)) closeMenu();
  }

  function onMenuKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
      $("transcriptsBtn")?.focus();
    }
  }

  function toggleMenu() {
    if (menu) return closeMenu();
    const btn = $("transcriptsBtn");
    if (!btn || !linked.length) return;
    menu = h(
      "div",
      { class: "transcriptsMenu", role: "menu", "aria-label": "Linked transcripts" },
      h("div", { class: "mini transcriptsMenuHead" }, "Transcripts linked to this PDF"),
      linked.map((t) =>
        h(
          "button",
          {
            type: "button",
            class: "menu-row",
            role: "menuitem",
            title: t.path,
            onclick: () => {
              closeMenu();
              deps.openNote(t.path, { beside: true });
            },
          },
          svg(ICON_MIC),
          ` ${t.name.replace(/\.md$/i, "")}`,
        ),
      ),
    );
    document.body.append(menu);
    const r = btn.getBoundingClientRect();
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
    menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    btn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onMenuKey, true);
    menu.querySelector("button")?.focus();
  }

  // ---------- showing ----------

  function show() {
    if (!supported) return;
    build();
    if ((phase === "done" || phase === "retidy") && !tidyJob) reset({ keepHidden: true });
    card.hidden = false;
    render();
    if (phase === "idle") prepareSetup();
    requestAnimationFrame(() => card.querySelector(phase === "idle" ? ".recStart" : "button:not([hidden])")?.focus({ preventScroll: true }));
  }

  function hide() {
    if (card) card.hidden = true;
    if (phase === "done" || phase === "retidy") {
      if (!tidyJob) reset({ keepHidden: true });
    }
  }

  function setMsg(el, text) {
    if (el) el.textContent = text || "";
  }

  /**
   * Pick a notes style from what's open. Enhance only when a note sits next to a PDF
   * (lecture notes beside slides). A lone note is almost always a meeting / capture —
   * Enhance would dump the raw transcript into time buckets and look "broken".
   */
  function styleFor(a) {
    if (a?.note && a?.pdf?.path) return "enhance";
    if (a?.pdf?.path) return "routed";
    if (a?.note) return "meeting";
    const saved = getRuntimeConfig().tidyStyle;
    return TIDY_STYLES[saved] && !isMappedStyle(saved) ? saved : "lecture";
  }

  async function prepareSetup() {
    const a = deps.getAnchor();
    const style = styleFor(a);
    ui.style.value = style;
    syncCustom();
    const styleLabel = TIDY_STYLES[style]?.label || style;
    if (a.note) {
      ui.target.textContent = a.pdf
        ? `The recording goes next to “${a.note.title}” (linked there). “${a.pdf.name}” supplies the slides. Notes style: ${styleLabel}.`
        : `The recording goes next to “${a.note.title}” (linked there). Notes style: ${styleLabel} — change it below if you want Enhance or a summary instead.`;
    } else if (a.pdf?.path) ui.target.textContent = `The transcript goes next to “${a.pdf.name}” and is linked to it. Notes style: ${styleLabel}.`;
    else if (a.folder) ui.target.textContent = `Nothing open: the recording goes into the folder you're browsing (${a.folder.label}). Notes style: ${styleLabel}.`;
    else {
      const { folder } = await api.recorderFolderGet().catch(() => ({ folder: "" }));
      ui.target.replaceChildren(
        folder ? `Nothing open: recordings go to ${folder}. Notes style: ${styleLabel}. ` : "Nothing open: choose a folder for recordings. ",
        h("button", { type: "button", class: "linkBtn", onclick: () => pickFolder() }, folder ? "Change folder" : "Choose folder"),
      );
    }
    ui.consentRow.hidden = Boolean(deps.ai.config().aiConsent);
    renderRecoverSection();
    api.vocabStatus?.().then(renderVocab).catch(() => {});
    await Promise.all([loadModels(), loadMics()]);
  }

  async function pickFolder() {
    await api.recorderFolderPick().catch(() => null);
    prepareSetup();
  }

  async function loadMics() {
    const cfg = getRuntimeConfig();
    mics = await listMics().catch(() => []);
    ui.micSel.replaceChildren(h("option", { value: "" }, "Default microphone"), ...mics.filter((m) => m.id && m.id !== "default" && m.id !== "communications").map((m) => h("option", { value: m.id }, m.label)));
    ui.micSel.value = [...ui.micSel.options].some((o) => o.value === cfg.recorderMicId) ? cfg.recorderMicId : "";
  }

  async function loadModels() {
    const st = await api.whisperStatus().catch(() => null);
    engineAvailable = Boolean(st?.available);
    models = st?.models || (await api.whisperModels().catch(() => []));
    gpu = st?.gpu || null;
    renderGpu();
    const cfg = getRuntimeConfig();
    const keep = ui.model.value || cfg.whisperModel || "base.en";
    ui.model.replaceChildren(...models.map((m) => h("option", { value: m.id }, `${m.label}${m.downloaded ? "" : ` · ${formatBytes(m.size)}`}`)));
    ui.model.value = models.some((m) => m.id === keep) ? keep : models[0]?.id || "";
    renderModels();
  }

  function renderModels() {
    if (!card) return;
    const m = models.find((x) => x.id === ui.model.value);
    if (!engineAvailable) {
      ui.modelBtn.hidden = true;
      ui.modelNote.textContent = "The speech engine isn't included in this build.";
    } else if (download) {
      const pct = download.total ? Math.floor((100 * download.loaded) / download.total) : 0;
      ui.modelBtn.hidden = false;
      ui.modelBtn.textContent = "Cancel";
      ui.modelNote.textContent = `Downloading ${download.label}… ${pct}% (${formatBytes(download.loaded)} of ${formatBytes(download.total || 0)})`;
    } else if (m && !m.downloaded) {
      ui.modelBtn.hidden = false;
      ui.modelBtn.textContent = `Download (${formatBytes(m.size)})`;
      ui.modelNote.textContent = `${m.note}. Downloads once, then works offline.`;
    } else {
      ui.modelBtn.hidden = true;
      ui.modelNote.textContent = m ? `${m.note}. Ready.` : "";
    }
    const draftId = draftModelId();
    const draft = models.find((x) => x.id === draftId);
    if (!ui.live.checked) ui.liveNote.textContent = "Off: text appears about every 30 seconds, as each part is transcribed.";
    else if (draft && !draft.downloaded && draftId !== ui.model.value && !download) {
      ui.liveNote.replaceChildren(
        `Captions are best with the ${draft.label} model (${formatBytes(draft.size)}); without it they update less often. `,
        h("button", { type: "button", class: "linkBtn", onclick: () => downloadModel(draftId) }, "Download it"),
      );
    } else ui.liveNote.textContent = "Gray text is a quick first guess; it's replaced by the accurate version every ~30 seconds.";
    renderPass2();
    ui.startBtn.disabled = !engineAvailable || !m?.downloaded || Boolean(download);
  }

  /** The saved second-pass choice, or the default for this machine until one is picked. */
  function pass2Choice() {
    const saved = getRuntimeConfig().recorderPass2;
    return PASS2_MODELS.includes(saved) ? saved : defaultPass2(gpuExpected());
  }

  function renderPass2() {
    ui.pass2.value = pass2Choice();
    const id = ui.pass2.value;
    const pm = models.find((x) => x.id === id);
    ui.pass2Btn.hidden = true;
    if (id === "off" || !pm) ui.pass2Note.textContent = "The live text is the final transcript.";
    else if (!pm.downloaded) {
      ui.pass2Btn.hidden = Boolean(download);
      ui.pass2Btn.textContent = `Download (${formatBytes(pm.size)})`;
      ui.pass2Note.textContent = `After Stop, the whole recording is transcribed again with ${pm.label}: slower but more accurate, with the slides' terms. It downloads once; until then the live text is kept.`;
    } else ui.pass2Note.textContent = `After Stop, the whole recording is transcribed again with ${pm.label}${gpuExpected() ? " on the GPU" : ""}. The live text stays readable meanwhile.`;
  }

  async function downloadModel(id) {
    const m = models.find((x) => x.id === id);
    if (!m || download) return;
    download = { id, label: m.label, requestId: `wm-${Date.now()}-${Math.random().toString(36).slice(2)}`, loaded: 0, total: m.size };
    renderModels();
    const res = await api
      .whisperModelDownload({ requestId: download.requestId, id }, (p) => {
        if (!download) return;
        download.loaded = p.loaded;
        download.total = p.total || download.total;
        renderModels();
      })
      .catch((err) => ({ ok: false, error: err?.message || String(err) }));
    download = null;
    if (!res?.ok && !res?.cancelled) setMsg(ui.setupMsg, res?.error || "The download failed.");
    else if (res?.ok) setMsg(ui.setupMsg, `${m.label} is ready.`);
    await loadModels();
  }

  function cancelDownload() {
    if (download) api.whisperModelCancel(download.requestId).catch(() => {});
  }

  /** The GPU pack should run this recording (installed, switched on, and it hasn't failed this run). */
  function gpuExpected() {
    return Boolean(gpu?.installed && gpu.enabled && !gpu.reason);
  }

  /** Live captions use Base on the GPU (it keeps up easily there), Tiny on the CPU. */
  function draftModelId() {
    return getRuntimeConfig().whisperDraftModel || (gpuExpected() ? "base.en" : "tiny.en");
  }

  function renderGpu() {
    if (!card) return;
    const show = Boolean(api.whisperGpuStatus && gpu?.nvidia);
    ui.gpuRow.hidden = !show;
    ui.gpuNote.hidden = !show;
    if (!show) return;
    const cardName = gpu.card || "your NVIDIA graphics card";
    ui.gpuUseLabel.hidden = !gpu.installed || Boolean(gpuJob);
    ui.gpuUse.checked = Boolean(gpu.enabled);
    if (gpuJob) {
      ui.gpuBtn.hidden = gpuJob.phase !== "download";
      ui.gpuBtn.textContent = "Cancel";
      const pct = gpuJob.total ? Math.floor((100 * gpuJob.loaded) / gpuJob.total) : 0;
      ui.gpuNote.textContent = {
        download: `Downloading the GPU speed-up… ${pct}% (${formatBytes(gpuJob.loaded)} of ${formatBytes(gpuJob.total || gpu.downloadSize || 0)})`,
        extract: "Unpacking the GPU speed-up…",
        warm: "Preparing your graphics card (one time, about a minute)…",
      }[gpuJob.phase || "download"];
    } else if (!gpu.installed) {
      ui.gpuBtn.hidden = false;
      ui.gpuBtn.textContent = `Speed up with your NVIDIA GPU (${formatBytes(gpu.downloadSize || 0)})`;
      ui.gpuNote.textContent = `Transcribes on ${cardName} instead of the processor: several times faster, so text appears sooner and bigger models keep up. Uses about 1.2 GB of disk.`;
    } else {
      ui.gpuBtn.hidden = false;
      ui.gpuBtn.textContent = "Remove";
      if (!gpu.enabled) ui.gpuNote.textContent = "Off: transcribing on the processor.";
      else if (gpu.reason) ui.gpuNote.textContent = `Using the processor instead: ${gpu.reason}.`;
      else ui.gpuNote.textContent = `${gpu.device || cardName}${gpu.active ? " is transcribing." : " will transcribe."}`;
    }
    ui.gpuBtn.disabled = Boolean(session);
  }

  async function gpuAction() {
    if (gpuJob) {
      if (gpuJob.phase === "download") api.whisperGpuCancel(gpuJob.requestId).catch(() => {});
      return;
    }
    if (gpu?.installed) {
      const res = await api.whisperGpuRemove().catch((err) => ({ ok: false, error: err?.message || String(err) }));
      if (!res?.ok) setMsg(ui.setupMsg, `The GPU speed-up couldn't be removed (${res?.error || "unknown error"}).`);
      return loadModels();
    }
    gpuJob = { requestId: `wg-${Date.now()}-${Math.random().toString(36).slice(2)}`, phase: "download", loaded: 0, total: gpu?.downloadSize || 0 };
    renderGpu();
    const res = await api
      .whisperGpuInstall({ requestId: gpuJob.requestId }, (p) => {
        if (!gpuJob) return;
        Object.assign(gpuJob, p, { total: p.total || gpuJob.total });
        renderGpu();
      })
      .catch((err) => ({ ok: false, error: err?.message || String(err) }));
    gpuJob = null;
    if (res?.ok) setMsg(ui.setupMsg, res.warning ? `GPU speed-up installed, but ${res.warning}` : `GPU speed-up ready${res.device ? ` on ${res.device}` : ""}.`);
    else if (!res?.cancelled) setMsg(ui.setupMsg, res?.error || "The GPU speed-up couldn't be installed.");
    await loadModels();
  }

  async function setGpuEnabled(enabled) {
    gpu = (await api.whisperGpuSet(enabled).catch(() => null)) || gpu;
    renderGpu();
    renderModels();
  }

  // ---------- rendering ----------

  function render() {
    renderIndicator();
    renderRecoverToolbar();
    if (!card) return;
    renderRecoverSection();
    ui.setup.hidden = phase !== "idle";
    ui.retidySection.hidden = phase !== "retidy";
    ui.liveSection.hidden = phase === "idle";
    ui.headRow.hidden = phase === "retidy";
    ui.liveBox.hidden = phase === "retidy" && !ui.pending.childElementCount;
    const recordingNow = phase === "recording" || phase === "paused";
    ui.pauseBtn.hidden = !recordingNow;
    ui.stopBtn.hidden = !recordingNow;
    ui.pauseBtn.replaceChildren(svg(phase === "paused" ? ICON_PLAY : ICON_PAUSE), phase === "paused" ? " Resume" : " Pause");
    ui.stopTidyBtn.hidden = phase !== "tidying" || Boolean(retidyTarget);
    ui.skipPass2Btn.hidden = phase !== "refining";
    ui.progress.hidden = phase !== "refining";
    ui.openBtn.hidden = phase !== "done" || !lastDone?.path;
    ui.newBtn.hidden = phase !== "done";
    ui.retidyGo.disabled = Boolean(tidyJob);
    ui.retidyCancel.textContent = tidyJob ? "Stop" : "Cancel";
    card.dataset.phase = phase;
    renderLiveHead();
  }

  function refinePct() {
    return refineJob?.total ? Math.min(99, Math.floor((100 * refineJob.done) / refineJob.total)) : 0;
  }

  function renderLiveHead() {
    if (!card) return;
    const s = session;
    if (refineJob) ui.progress.value = refineJob.total ? refineJob.done / refineJob.total : 0;
    ui.elapsed.textContent = formatClock(s?.audioSec || lastDone?.durationSec || 0);
    const text = {
      starting: "Loading the speech model…",
      recording: "Listening",
      paused: "Paused",
      finishing: "Transcribing the last part…",
      refining: `Re-transcribing the whole recording… ${refinePct()}%`,
      tidying: "Writing notes…",
      done: "Done",
    }[phase];
    ui.state.textContent = text || "";
    if (s?.capture && (phase === "recording" || phase === "paused")) {
      ui.meters.replaceChildren(
        ...s.capture.sources.map((src) => {
          const lvl = Math.min(1, (s.capture.level(src) || 0) * 1.6);
          return h(
            "span",
            { class: "recMeter", title: src === "mic" ? "Microphone" : "Computer audio" },
            src === "mic" ? "Mic" : "PC",
            h("span", { class: "recMeterBar" }, h("span", { class: "recMeterFill", style: `width:${Math.round(lvl * 100)}%` })),
          );
        }),
      );
    } else ui.meters.replaceChildren();
  }

  function nearBottom(el) {
    return el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }

  function appendFinals(groups) {
    if (!card) return;
    const stick = nearBottom(ui.liveBox);
    for (const g of groups) {
      ui.finals.append(
        h("p", { class: "recPara" }, h("span", { class: "recStamp" }, `${formatClock(g.t0)}${g.page ? ` · p.${g.page}` : ""}${g.speaker ? ` · ${g.speaker}` : ""}`), " ", g.text),
      );
    }
    while (ui.finals.childElementCount > LIVE_MAX_PARAS) ui.finals.firstElementChild.remove();
    renderPending(stick);
  }

  function renderPending(stick = nearBottom(ui.liveBox)) {
    if (!card) return;
    const s = session;
    const bits = [];
    if (s) {
      for (const c of s.inFlight) if (c.draftText) bits.push(h("p", { class: "recDraft" }, c.draftText));
      if (s.live && s.draft.text) bits.push(h("p", { class: "recDraft" }, s.draft.text));
      if (!bits.length && (phase === "recording" || phase === "starting")) {
        const waiting = s.chunker?.pendingSeconds || 0;
        const queued = s.inFlight.length;
        bits.push(
          h(
            "p",
            { class: "mini recHint" },
            queued ? `Transcribing ${queued} part${queued === 1 ? "" : "s"}…` : waiting > 2 ? `Listening… text appears after a pause (${Math.round(waiting)} s so far).` : "Listening…",
          ),
        );
      }
    }
    ui.pending.replaceChildren(...bits);
    if (stick) ui.liveBox.scrollTop = ui.liveBox.scrollHeight;
  }

  function startUiTimer() {
    clearInterval(uiTimer);
    uiTimer = setInterval(() => {
      renderIndicator();
      if (card && !card.hidden) renderLiveHead();
    }, 250);
  }

  // ---------- recording ----------

  function saveSettings() {
    setRuntimeConfig({
      recorderMic: ui.mic.checked,
      recorderMicId: ui.micSel.value,
      recorderSystemAudio: ui.system.checked,
      recorderLiveCaptions: ui.live.checked,
      recorderKeepAudio: ui.keep.value,
      whisperModel: ui.model.value,
      tidyStyle: ui.style.value,
      tidyCustomPrompt: ui.custom.value,
    });
  }

  function pageAt(s, t) {
    let page = 0;
    for (const sample of s.pages) {
      if (sample.t > t) break;
      page = sample.page;
    }
    return page;
  }

  function samplePage(s) {
    const doc = deps.getDoc();
    const same = s.doc && doc && (doc.path ? doc.path === s.doc.path : doc.docId === s.doc.docId);
    const page = same ? Number(deps.getCurrentPage()) || 0 : 0;
    const last = s.pages[s.pages.length - 1];
    if (!last || last.page !== page) s.pages.push({ t: s.audioSec, page });
  }

  /** A start that can't go ahead: say why in the card (shown) and in a note window that asked. */
  function setupFail(message) {
    build();
    setMsg(ui.setupMsg, message);
    card.hidden = false;
    render();
    publish(message);
    return false;
  }

  /** The note a recording started from, or what's on screen: { note, pdf, folder }. */
  function resolveAnchor(notePath) {
    const a = deps.getAnchor() || {};
    if (!notePath) return { note: a.note || null, pdf: a.pdf || null, folder: a.note || a.pdf ? null : a.folder || null };
    const name = notePath.split(/[\\/]/).pop() || notePath;
    return { note: { path: notePath, title: name.replace(/\.(md|markdown)$/i, ""), external: true }, pdf: a.pdf || null, folder: null };
  }

  /** Transcript file at the anchor, falling back (note, PDF, Home folder, default folder) when one can't be used. */
  async function createTranscriptFile(s, text) {
    const a = s.anchor;
    const tries = [];
    if (a.note) tries.push({ kind: "note", where: { notePath: a.note.path } });
    if (a.pdf?.path) tries.push({ kind: "pdf", where: { pdfPath: a.pdf.path } });
    if (a.folder?.path) tries.push({ kind: "folder", where: { folderPath: a.folder.path } });
    tries.push({ kind: "default", where: {} });
    let why = "";
    for (const t of tries) {
      let res = await api.transcriptCreate({ ...t.where, startedAt: s.meta.startedAt, text });
      if (!res?.ok && res?.needsFolder) {
        await api.recorderFolderPick().catch(() => null);
        res = await api.transcriptCreate({ ...t.where, startedAt: s.meta.startedAt, text });
      }
      if (res?.ok) {
        if (why) s.errors.push(`Saved ${t.kind === "default" ? "in the recordings folder" : "elsewhere"}: ${why}.`);
        return { ...res, kind: t.kind };
      }
      if (res?.needsFolder) throw new Error("Choose a folder for recordings first.");
      why ||= res?.error || "that place couldn't be used";
    }
    throw new Error(why || "Couldn't create the transcript file.");
  }

  /** The anchored note's text now (null when it can't be read); kept when it changed. */
  async function snapshotNote(s) {
    if (!s.anchor.note || !deps.noteSnapshot) return;
    const text = await deps.noteSnapshot(s.anchor.note).catch(() => null);
    if (typeof text !== "string") return;
    const last = s.snapshots[s.snapshots.length - 1];
    if (!last || last.text !== text) s.snapshots.push({ t: s.audioSec, text });
  }

  /** From a note window (through main) or the toolbar: start anchored to `notePath`, or stop. */
  async function request({ notePath = "", stop: wantStop = false } = {}) {
    if (!supported) return;
    if (wantStop) {
      if (session) await stop();
      return;
    }
    if (session || tidyJob) {
      publish("A recording is already running; stop it in the main window first.");
      return;
    }
    if (phase === "done" || phase === "retidy") reset({ keepHidden: true });
    build();
    await Promise.all([loadModels(), loadMics()]);
    ui.style.value = styleFor(resolveAnchor(notePath));
    await start({ notePath });
  }

  async function start({ notePath = "" } = {}) {
    if (session || phase !== "idle") return;
    saveSettings();
    const cfg = getRuntimeConfig();
    if (!ui.mic.checked && !ui.system.checked) return setupFail("Pick the microphone, the computer's audio, or both.");
    const model = models.find((m) => m.id === ui.model.value);
    if (!model?.downloaded) return setupFail(engineAvailable ? "Download the speech model first." : "The speech engine isn't included in this build.");
    if (!deps.ai.config().aiConsent && ui.consent.checked) deps.ai.saveConsent();

    const anchor = resolveAnchor(notePath);
    const doc = anchor.pdf;
    if (!anchor.note && !doc?.path && !anchor.folder) {
      const { folder } = await api.recorderFolderGet().catch(() => ({ folder: "" }));
      if (!folder) {
        const picked = await api.recorderFolderPick().catch(() => ({ folder: "" }));
        if (!picked?.folder) return setupFail("Choose a folder for recordings first (used when nothing is open).");
      }
    }

    const startedAt = Date.now();
    const pdfName = doc?.name || "";
    const base = anchor.note ? anchor.note.title : pdfName.replace(/\.pdf$/i, "");
    const meta = {
      title: base ? `${base}: recording ${clockLabel(startedAt)}` : `Recording ${clockLabel(startedAt)}`,
      startedAt,
      pdfName,
      anchorName: anchor.note ? (anchor.note.path.split(/[\\/]/).pop() || "").replace(/\.(md|markdown)$/i, "") : "",
      course: courseFromPath(anchor.note?.path || doc?.path || anchor.folder?.path || ""),
      docId: doc?.docId || "",
      sources: [],
      model: model.id,
      tidyStyle: ui.style.value,
    };
    const live = ui.live.checked;
    const s = {
      anchor,
      snapshots: [],
      snapTimer: 0,
      doc: doc ? { ...doc } : null,
      meta,
      promptTitle: base,
      live,
      keepAudio: ui.keep.value,
      style: ui.style.value,
      customPrompt: ui.custom.value,
      transcript: null,
      capture: null,
      chunker: new PcmChunker(),
      entries: [],
      lastPage: 0,
      pages: [],
      /** All prompt terms (My words, slide terms, dictionary terms the PDF mentions), for pass 2 and the sidecar. */
      terms: [],
      /** The PDF's OCR'd pages and their text (lowercase), and the vault dictionary. */
      slidePages: [],
      pdfText: "",
      vocab: { terms: [], myWords: [] },
      dictPdf: [],
      queue: Promise.resolve(),
      inFlight: [],
      errors: [],
      audioSec: 0,
      recReady: null,
      recChain: Promise.resolve(),
      recBytes: 0,
      draft: { busy: false, gen: 0, text: "", lastAt: 0, timer: 0 },
      pageTimer: 0,
      /** userData/recordings/<pcmId>.pcm: the whole recording at 16 kHz, for the second pass and recovery. */
      pcmId: "",
      pcmParts: [],
      pcmPending: 0,
      pcmChain: Promise.resolve(),
      pcmFailed: false,
      sideTimer: 0,
      pass2: ui.pass2.value,
      /** Mic and computer-audio levels per 100 ms (speakers.js), while both are recording. */
      levels: ui.mic.checked && ui.system.checked ? newLevels() : null,
      levelsDone: false,
      stopping: false,
    };
    session = s;
    phase = "starting";
    ui.finals.replaceChildren();
    setMsg(ui.liveMsg, "");
    render();
    startUiTimer();

    const checkCancelled = () => {
      if (s.cancelled) throw new Error("Recording cancelled.");
    };
    try {
      // Terms before the first chunk: the slides' text (OCR may need a moment) and the vault dictionary.
      const [vocab] = await Promise.all([within(api.vocabTerms?.(), VOCAB_WAIT_MS), doc?.path ? within(deps.ensurePages(), PAGES_WAIT_MS) : null]);
      if (vocab) s.vocab = { terms: vocab.terms || [], myWords: vocab.myWords || [] };
      refreshTerms(s);
      checkCancelled();
      const w = await api.whisperStart({ model: model.id, draftModel: live ? draftModelId() : "" });
      if (!w?.ok) throw new Error(w?.error || "The speech engine didn't start.");
      checkCancelled();
      // GPU chunks take about a second, so shorter parts put text on screen sooner.
      s.gpu = Boolean(w.gpu?.active);
      if (s.gpu) s.chunker = new PcmChunker({ minSec: 8, maxSec: 15 });
      if (w.gpu?.reason && gpuExpected()) s.errors.push(`The GPU wasn't used (${w.gpu.reason}); transcribing on the processor.`);
      if (gpu) gpu = { ...gpu, active: s.gpu, reason: w.gpu?.reason || "" };
      if (anchor.note && !meta.course) meta.course = courseFromPath(anchor.note.path);
      const created = await createTranscriptFile(s, liveHeader(meta));
      s.transcript = { id: created.id, path: created.path, name: created.name };
      s.linkedToPdf = created.kind === "pdf";
      if (created.kind !== "note") meta.anchorName = "";
      if (!meta.course) meta.course = courseFromPath(created.path);
      checkCancelled();
      if (created.kind === "note") await snapshotNote(s);
      else if (anchor.note) s.anchor = { ...anchor, note: null };
      checkCancelled();
      if (api.recordingPcmBegin) {
        const pcm = await api.recordingPcmBegin({ transcriptId: s.transcript.id, meta: s.meta, terms: s.terms }).catch(() => null);
        if (pcm?.ok) s.pcmId = pcm.id;
      }
      checkCancelled();

      let resolveRec;
      s.recReady = new Promise((r) => (resolveRec = r));
      const record = s.keepAudio !== "discard";
      s.capture = await startCapture({
        mic: ui.mic.checked,
        micId: ui.micSel.value,
        system: ui.system.checked,
        record,
        onPcm: (block, lv) => onPcm(s, block, lv),
        onAudioData: (bytes) => {
          s.recChain = s.recChain
            .then(async () => {
              const rec = await s.recReady;
              if (!rec?.ok) return;
              const res = await api.recordingAppend(rec.id, bytes);
              if (res?.ok) s.recBytes += bytes.length;
            })
            .catch(() => {});
        },
        onTrackEnded: (src) => onTrackEnded(s, src),
      });
      resolveRec(record ? await api.recordingBegin({ ext: s.capture.audioExt }).catch(() => null) : null);
      s.meta.sources = s.capture.sources.map((x) => SOURCE_NAMES[x] || x);
      if (s.capture.sources.length < 2) s.levels = null;
      checkCancelled();
      phase = "recording";
      samplePage(s);
      s.pageTimer = setInterval(() => phase === "recording" && samplePage(s), PAGE_SAMPLE_MS);
      if (s.pcmId) s.sideTimer = setInterval(() => saveSidecar(s), SIDECAR_MS);
      if (live) s.draft.timer = setInterval(() => tickDraft(s), DRAFT_MS);
      render();
      renderPending();
      if (s.anchor.note) {
        // Added once capture runs, so a start that fails never leaves a link to nothing.
        const linked = await deps.insertNoteLink(s.anchor.note, recordingLinkLine(s.transcript.name)).catch((err) => ({ ok: false, error: err?.message || String(err) }));
        if (!linked?.ok) s.errors.push(`The link couldn't be added to “${s.anchor.note.title}” (${linked?.error || "not saved"}); the recording is next to it.`);
        s.snapTimer = setInterval(() => phase === "recording" && snapshotNote(s), SNAPSHOT_MS);
      }
      lastAnchorPath = s.anchor.note?.path || "";
      setMsg(ui.liveMsg, [...s.capture.warnings, ...s.errors].join(" "));
      deps.status(
        s.anchor.note ? `Recording: linked from “${s.anchor.note.title}”.` : s.linkedToPdf ? `Recording: the transcript will be linked to ${s.doc.name}.` : `Recording into ${s.transcript.name}.`,
      );
      if (s.doc?.path) {
        // OCR that finishes after the first few seconds still reaches the prompts.
        Promise.resolve(deps.ensurePages())
          .then(() => session === s && refreshTerms(s))
          .catch(() => {});
      }
      refreshLinked();
    } catch (err) {
      await abortStart(s, err?.message || String(err));
    }
  }

  async function abortStart(s, message) {
    s.stopping = true;
    clearInterval(s.pageTimer);
    clearInterval(s.draft.timer);
    clearInterval(s.snapTimer);
    clearInterval(s.sideTimer);
    if (s.pcmId) await api.recordingPcmDiscard(s.pcmId).catch(() => {});
    await s.capture?.stop().catch(() => {});
    const rec = await Promise.race([s.recReady, Promise.resolve(null)]);
    if (rec?.ok) await api.recordingFinish({ id: rec.id, keep: false }).catch(() => {});
    if (s.transcript) await api.transcriptDiscard(s.transcript.id).catch(() => {});
    await api.whisperStop().catch(() => {});
    if (session === s) session = null;
    clearInterval(uiTimer);
    phase = "idle";
    build();
    card.hidden = false;
    render();
    setMsg(ui.setupMsg, message);
    publish(message);
    deps.status(`Recorder: ${message}`);
  }

  function onPcm(s, block, lv) {
    if (session !== s || s.stopping) return;
    if (s.levels && !s.levelsDone && lv?.mic != null && lv?.sys != null) addLevels(s.levels, s.audioSec, lv.mic, lv.sys);
    s.audioSec += block.length / SAMPLE_RATE;
    keepPcm(s, block);
    for (const chunk of s.chunker.push(block)) enqueue(s, chunk);
  }

  /** Batches the recording's PCM to main about once a second (in order, one write at a time). */
  function keepPcm(s, block) {
    if (!s.pcmId || s.pcmFailed) return;
    const bytes = floatToPcm16(block);
    s.pcmParts.push(bytes);
    s.pcmPending += bytes.length;
    if (s.pcmPending >= PCM_FLUSH_BYTES) flushPcm(s);
  }

  function flushPcm(s) {
    if (!s.pcmId || !s.pcmParts.length) return s.pcmChain;
    const out = new Uint8Array(s.pcmPending);
    let at = 0;
    for (const p of s.pcmParts) {
      out.set(p, at);
      at += p.length;
    }
    s.pcmParts = [];
    s.pcmPending = 0;
    s.pcmChain = s.pcmChain
      .then(() => api.recordingPcmAppend(s.pcmId, out))
      .then((res) => {
        // Without the whole PCM there's no second pass; the live text is still complete.
        if (!res?.ok) s.pcmFailed = true;
      })
      .catch(() => {
        s.pcmFailed = true;
      });
    return s.pcmChain;
  }

  function saveSidecar(s, patch = {}) {
    if (!s.pcmId) return Promise.resolve();
    return api.recordingState({ id: s.pcmId, timeline: s.pages, audioSec: s.audioSec, terms: s.terms, meta: s.meta, levels: s.levels, ...patch }).catch(() => {});
  }

  function onTrackEnded(s, src) {
    if (session !== s || s.stopping) return;
    const name = src === "mic" ? "The microphone" : "The computer audio";
    const others = s.capture?.sources.filter((x) => x !== src) || [];
    s.ended = new Set([...(s.ended || []), src]);
    s.levelsDone = true;
    if (others.every((x) => s.ended.has(x))) {
      setMsg(ui.liveMsg, `${name} stopped, so the recording was stopped.`);
      stop();
    } else setMsg(ui.liveMsg, `${name} stopped; still recording the rest.`);
  }

  function enqueue(s, chunk) {
    chunk.draftText = s.live ? s.draft.text : "";
    s.draft.gen += 1;
    s.draft.text = "";
    if (!chunk.speech) return renderPending();
    s.inFlight.push(chunk);
    renderPending();
    s.queue = s.queue
      .then(() => transcribe(s, chunk))
      .catch((err) => {
        s.errors.push(err?.message || String(err));
        if (session === s) setMsg(ui.liveMsg, `A part couldn't be transcribed: ${err?.message || err}`);
      })
      .finally(() => {
        s.inFlight = s.inFlight.filter((c) => c !== chunk);
        if (session === s) renderPending();
      });
  }

  /** The recording's PDF pages while it's still the open document, else the last ones seen. */
  function slidePages(s) {
    const doc = deps.getDoc();
    const same = s.doc && doc && (doc.path ? doc.path === s.doc.path : doc.docId === s.doc.docId);
    if (same) s.slidePages = deps.getPages() || [];
    return s.slidePages;
  }

  /** Recomputes the whole-recording terms (and the dictionary terms the PDF mentions). */
  function refreshTerms(s) {
    const pages = s.doc ? slidePages(s) : [];
    s.pdfText = pages
      .map((p) => p.text || "")
      .join("\n")
      .toLowerCase();
    s.dictPdf = s.pdfText ? rankDictionary(s.vocab.terms, { pdfText: s.pdfText }) : [];
    s.terms = promptTermList({ mine: s.vocab.myWords, slide: keyTerms(pages, { max: 80, maxChars: 800 }), dict: s.dictPdf, maxChars: 1000, dictChars: 300 });
  }

  /**
   * Terms for one chunk's prompt: My words, then slide terms from the pages around the one on
   * screen, then dictionary terms the PDF or the last two chunks mention.
   */
  function chunkTerms(s, chunk) {
    const pages = s.doc ? slidePages(s) : [];
    const page = pageAt(s, chunk.startSec) || s.lastPage;
    const recent = s.entries
      .slice(-2)
      .map((e) => e.text)
      .join(" ");
    const recentDict = recent ? rankDictionary(s.vocab.terms, { recentText: recent }) : [];
    const pdfSet = new Set(s.dictPdf.map((t) => t.toLowerCase()));
    const dict = [...recentDict.filter((t) => pdfSet.has(t.toLowerCase())), ...s.dictPdf, ...recentDict];
    return promptTermList({ mine: s.vocab.myWords, slide: pages.length ? nearbyTerms(pages, page) : [], dict });
  }

  async function transcribe(s, chunk) {
    const prompt = chunkPrompt({ title: s.promptTitle, terms: chunkTerms(s, chunk), tail: promptTail(s.entries, 300) });
    const res = await api.whisperTranscribeChunk({ pcm: floatToPcm16(chunk.pcm), prompt });
    if (!res?.ok) throw new Error(res?.error || "The speech engine failed.");
    const groups = [];
    for (const seg of dropOverlap(cleanSegments(res.segments), promptTail(s.entries, 120), chunk.overlapSec)) {
      const t = chunk.startSec + seg.t0;
      const page = pageAt(s, t);
      const speaker = s.levels ? speakerFor(s.levels, t, chunk.startSec + seg.t1) : "";
      const last = groups[groups.length - 1];
      if (last && last.page === page && (last.speaker || "") === speaker) last.text += ` ${seg.text}`;
      else groups.push(speaker ? { t0: t, page, speaker, text: seg.text } : { t0: t, page, text: seg.text });
    }
    if (!groups.length) return;
    const md = renderEntries(groups, { pdfName: s.meta.pdfName, prevPage: s.lastPage });
    s.entries.push(...groups);
    s.lastPage = groups[groups.length - 1].page || s.lastPage;
    if (session === s) appendFinals(groups);
    const wrote = await api.transcriptAppend(s.transcript.id, md);
    if (!wrote?.ok) s.appendFailed = wrote?.error || "couldn't write";
  }

  async function tickDraft(s) {
    if (session !== s || !s.live || s.draft.busy || phase !== "recording") return;
    if (s.chunker.pendingSeconds < 1.5 || s.audioSec - s.draft.lastAt < 1) return;
    s.draft.busy = true;
    s.draft.lastAt = s.audioSec;
    const gen = s.draft.gen;
    try {
      const { pcm } = s.chunker.pending(30);
      const res = await api.whisperDraft({ pcm: floatToPcm16(pcm) });
      if (session !== s || gen !== s.draft.gen || !res?.ok || res.skipped) return;
      s.draft.text = cleanSegments(res.segments)
        .map((x) => x.text)
        .join(" ");
      renderPending();
    } catch {
      /* captions are best-effort */
    } finally {
      s.draft.busy = false;
    }
  }

  async function togglePause() {
    const s = session;
    if (!s?.capture || (phase !== "recording" && phase !== "paused")) return;
    if (phase === "recording") {
      await s.capture.pause();
      phase = "paused";
      deps.status("Recording paused.");
    } else {
      await s.capture.resume();
      phase = "recording";
      deps.status("Recording resumed.");
    }
    render();
  }

  /** In-panel question (the card is shown if hidden); resolves with the picked id. */
  function ask(text, options) {
    build();
    card.hidden = false;
    return new Promise((resolve) => {
      choice = resolve;
      ui.choice.hidden = false;
      ui.choice.replaceChildren(
        h("p", { class: "recChoiceText" }, text),
        h(
          "div",
          { class: "recRow" },
          options.map((o, i) =>
            h(
              "button",
              {
                type: "button",
                class: i === 0 ? "primary" : "",
                onclick: () => {
                  ui.choice.hidden = true;
                  choice = null;
                  resolve(o.id);
                },
              },
              o.label,
            ),
          ),
        ),
      );
      ui.choice.querySelector("button")?.focus();
    });
  }

  /**
   * Stop: transcribe what's left, decide on the audio, write the final file, link it to the PDF,
   * then tidy. `quick` (closing the app): no questions and no tidying; the audio is kept when
   * the setting is "ask", since it can be deleted later but not recovered.
   */
  function stop(opts = {}) {
    const s = session;
    if (!s) return Promise.resolve();
    if (s.stopPromise) return s.stopPromise;
    if (phase === "starting") {
      // start() notices at its next step and cleans up.
      s.cancelled = true;
      return Promise.resolve();
    }
    s.stopPromise = finishRecording(s, opts);
    return s.stopPromise;
  }

  async function finishRecording(s, { quick = false } = {}) {
    s.stopping = true;
    phase = "finishing";
    clearInterval(s.pageTimer);
    clearInterval(s.draft.timer);
    clearInterval(s.snapTimer);
    clearInterval(s.sideTimer);
    render();
    await s.capture?.stop().catch(() => {});
    await flushPcm(s);
    await snapshotNote(s);
    const last = s.chunker.flush();
    if (last) enqueue(s, last);
    s.draft.text = "";
    renderPending();
    await s.queue;
    await s.recChain;
    await api.whisperStop().catch(() => {});
    s.meta.durationSec = s.audioSec;
    await saveSidecar(s, { state: "stopped" });

    let audioName = "";
    const rec = await s.recReady;
    if (rec?.ok) {
      let keep = s.keepAudio === "keep" || (quick && s.keepAudio === "ask");
      if (!quick && s.keepAudio === "ask" && s.recBytes) {
        keep = (await ask(`Keep the audio recording (${formatBytes(s.recBytes)}) next to the transcript?`, [
          { id: "keep", label: "Keep audio" },
          { id: "delete", label: "Delete audio" },
        ])) === "keep";
      }
      const fin = await api.recordingFinish({ id: rec.id, keep: keep && s.recBytes > 0, transcriptId: s.transcript.id }).catch(() => null);
      if (fin?.ok && fin.kept) audioName = fin.name;
    }

    if (!s.entries.length && !audioName) {
      await api.transcriptDiscard(s.transcript.id).catch(() => {});
      if (s.pcmId) await api.recordingPcmDiscard(s.pcmId).catch(() => {});
      finish(s, null, s.errors.length ? `Nothing was transcribed (${s.errors[s.errors.length - 1]}).` : "Nothing was heard, so no transcript was saved.");
      return;
    }

    s.audioName = audioName;
    if (s.pcmId) await saveSidecar(s, { audioKept: audioName });
    const wrote = await api.transcriptWrite(s.transcript.id, buildTranscriptDoc({ meta: s.meta, entries: s.entries, audioName }));
    if (!wrote?.ok) {
      if (s.pcmId) await api.recordingPcmDiscard(s.pcmId).catch(() => {});
      finish(s, s.transcript.path, `The transcript couldn't be finished (${wrote?.error || "write failed"}); what was transcribed live is in the file.`);
      return;
    }
    if (s.linkedToPdf) {
      deps.addLink(s.doc.path, { file: s.transcript.name, title: s.meta.title, created: new Date(s.meta.startedAt).toISOString() });
      refreshLinked();
    }
    const refined = quick || s.closing || !s.entries.length ? "" : await refine(s);
    if (quick || s.closing) {
      // The PCM stays (sidecar "stopped"): next start offers to finish it with the second pass.
      finish(s, s.transcript.path, "Recording saved. Use Re-tidy on the note to write the notes.");
      return;
    }
    if (s.pcmId) await api.recordingPcmDiscard(s.pcmId).catch(() => {});
    if (!s.entries.length) {
      finish(s, s.transcript.path, "Saved the audio; nothing was transcribed.");
      return;
    }
    if (fixTerms(s)) await api.transcriptWrite(s.transcript.id, buildTranscriptDoc({ meta: s.meta, entries: s.entries, audioName: s.audioName })).catch(() => null);

    phase = "tidying";
    render();
    const transcript = transcriptForAi(renderEntries(s.entries, { pdfName: s.meta.pdfName }));
    const preview = h("div", { class: "recNotesPreview" });
    ui.pending.replaceChildren(preview);
    const map = isMappedStyle(s.style) ? await studyMapFor({ entries: s.entries, timeline: s.pages, typed: typedNotesTimeline(s.snapshots), endSec: s.audioSec, pdfName: s.meta.pdfName, style: s.style }) : null;
    const result = await tidy({
      transcript,
      style: s.style,
      customPrompt: s.customPrompt,
      pdfName: s.meta.pdfName,
      map,
      nearPath: s.transcript.path,
      course: s.meta.course,
      prepare: (engine, signal) => llmFixTerms(s, engine, signal),
      onText: (full) => {
        preview.textContent = full;
        ui.liveBox.scrollTop = ui.liveBox.scrollHeight;
      },
      msgEl: ui.liveMsg,
    });
    if (result.text) {
      if (result.related?.length) s.meta.related = result.related;
      const doc = buildTranscriptDoc({ meta: { ...s.meta, tidyStyle: s.style }, notes: result.text, entries: s.entries, audioName });
      const res = await api.transcriptWrite(s.transcript.id, doc);
      if (!res?.ok) result.message = `The notes couldn't be saved (${res?.error || "write failed"}).`;
    }
    finish(s, s.transcript.path, [refined, result.message].filter(Boolean).join(" "));
  }

  async function discardRecovery(item) {
    if (!item?.id || session || phase !== "idle") return;
    await api.recordingPcmDiscard(item.id).catch(() => {});
    await scanPendingRecoveries();
    setMsg(ui.setupMsg, `Discarded “${recoverySummary(item)}”.`);
    deps.status("Interrupted recording discarded.");
  }

  /** Second pass and tidying for PCM left behind when the app closed mid-recording. */
  async function finishRecovery(item) {
    if (!item?.id || session || tidyJob || phase !== "idle") return;
    if (!deps.ai.config().aiConsent && ui.consent?.checked) deps.ai.saveConsent();
    build();
    await Promise.all([loadModels(), loadMics()]);
    const rec = await api.recordingRecover(item.id).catch(() => null);
    if (!rec?.ok) {
      setMsg(ui.setupMsg, rec?.error || "That recording couldn't be opened.");
      await scanPendingRecoveries();
      return;
    }
    const s = buildRecoverySession(rec, item, {
      pass2: pass2Choice(),
      style: ui.style.value,
      customPrompt: ui.custom.value,
    });
    if (!s.pcmId) {
      setMsg(ui.setupMsg, "The saved audio for that recording is missing.");
      await scanPendingRecoveries();
      return;
    }
    session = s;
    phase = "finishing";
    card.hidden = false;
    ui.finals.replaceChildren();
    if (s.entries.length) appendFinals(s.entries);
    setMsg(ui.liveMsg, "Finishing the interrupted recording…");
    render();
    await api.recordingState({ id: s.pcmId, state: "stopped" }).catch(() => {});
    const refined = await refine(s);
    const wrote = await api.transcriptWrite(s.transcript.id, buildTranscriptDoc({ meta: s.meta, entries: s.entries, audioName: s.audioName }));
    if (!wrote?.ok) {
      await api.recordingPcmDiscard(s.pcmId).catch(() => {});
      await scanPendingRecoveries();
      finish(s, s.transcript.path, `The transcript couldn't be finished (${wrote?.error || "write failed"}); the live text in the file was kept.`);
      return;
    }
    const doc = deps.getDoc();
    if (s.doc?.path && doc?.path === s.doc.path) {
      deps.addLink(s.doc.path, { file: s.transcript.name, title: s.meta.title, created: new Date(s.meta.startedAt || Date.now()).toISOString() });
      refreshLinked();
    }
    await api.recordingPcmDiscard(s.pcmId).catch(() => {});
    await scanPendingRecoveries();
    if (!s.entries.length) {
      finish(s, s.transcript.path, refined || "Saved; nothing was transcribed.");
      return;
    }
    if (fixTerms(s)) await api.transcriptWrite(s.transcript.id, buildTranscriptDoc({ meta: s.meta, entries: s.entries, audioName: s.audioName })).catch(() => null);
    phase = "tidying";
    render();
    const transcript = transcriptForAi(renderEntries(s.entries, { pdfName: s.meta.pdfName }));
    const preview = h("div", { class: "recNotesPreview" });
    ui.pending.replaceChildren(preview);
    const map = isMappedStyle(s.style)
      ? await studyMapFor({ entries: s.entries, timeline: s.pages, typed: [], endSec: s.audioSec, pdfName: s.meta.pdfName, style: s.style })
      : null;
    const result = await tidy({
      transcript,
      style: s.style,
      customPrompt: s.customPrompt,
      pdfName: s.meta.pdfName,
      map,
      nearPath: s.transcript.path,
      course: s.meta.course,
      prepare: (engine, signal) => llmFixTerms(s, engine, signal),
      onText: (full) => {
        preview.textContent = full;
        ui.liveBox.scrollTop = ui.liveBox.scrollHeight;
      },
      msgEl: ui.liveMsg,
    });
    if (result.text) {
      if (result.related?.length) s.meta.related = result.related;
      const docText = buildTranscriptDoc({ meta: { ...s.meta, tidyStyle: s.style }, notes: result.text, entries: s.entries, audioName: s.audioName });
      const res = await api.transcriptWrite(s.transcript.id, docText);
      if (!res?.ok) result.message = `The notes couldn't be saved (${res?.error || "write failed"}).`;
    }
    finish(s, s.transcript.path, [refined, result.message].filter(Boolean).join(" ") || "Interrupted recording finished.");
  }

  /** Respells transcript words as the slides or the vault dictionary spell them (see termFix.js). */
  function fixTerms(s) {
    const pages = s.doc ? slidePages(s) : [];
    if (!pages.length && !s.vocab.terms.length && !s.vocab.myWords.length) return 0;
    const vocab = buildVocabulary({ pages, dictTerms: s.vocab.terms, myWords: s.vocab.myWords });
    const isKnown = api.knownWords ? (w) => api.knownWords([w])?.[0] === true : null;
    const res = fixTranscriptTerms(s.entries, vocab, { isKnown });
    if (!res.count) return 0;
    s.entries = res.entries;
    s.meta = { ...s.meta, termFixes: (s.meta.termFixes || 0) + res.count };
    return res.count;
  }

  /**
   * The optional model pass over term spellings, with the model the tidy just loaded. Fixes are
   * applied to the entries in place (the study map holds the same objects) and saved.
   * @returns {Promise<string|undefined>} the transcript for the tidy, when something changed
   */
  async function llmFixTerms(s, engine, signal) {
    const terms = [...new Set([...s.vocab.myWords, ...s.terms])];
    if (!terms.length || !engine?.chat) return undefined;
    setMsg(ui.liveMsg, "Checking how terms are spelled…");
    const p = termFixPrompt({ transcript: s.entries.map((e) => e.text).join("\n"), terms });
    const reply = await engine.chat({ system: p.system, user: p.user, signal });
    const res = applyTermFixes(s.entries, parseTermFixes(reply), { pdfText: s.pdfText, dictTerms: [...s.vocab.terms, ...s.vocab.myWords] });
    if (!res.count) return undefined;
    res.entries.forEach((e, i) => {
      s.entries[i].text = e.text;
    });
    s.meta = { ...s.meta, termFixes: (s.meta.termFixes || 0) + res.count };
    await api.transcriptWrite(s.transcript.id, buildTranscriptDoc({ meta: s.meta, entries: s.entries, audioName: s.audioName })).catch(() => null);
    return transcriptForAi(renderEntries(s.entries, { pdfName: s.meta.pdfName }));
  }

  /**
   * Second pass: the whole recording again with the bigger model chosen in setup (main runs it on
   * the saved PCM). On success the transcript's entries are rebuilt on the same page timeline and
   * the file is rewritten; otherwise the live text stays. Returns a sentence for the final message.
   */
  async function refine(s) {
    const id = s.pass2;
    if (!s.pcmId || id === "off" || !api.transcribeJob) return "";
    if (s.pcmFailed) return "The audio for re-transcribing wasn't saved, so the live text was kept.";
    const pm = models.find((x) => x.id === id);
    if (!pm?.downloaded) return `Kept the live text (${pm?.label || id} isn't downloaded for re-transcribing).`;
    phase = "refining";
    refineJob = { requestId: `rp-${Date.now()}-${Math.random().toString(36).slice(2)}`, done: 0, total: s.audioSec };
    render();
    const res = await api
      .transcribeJob({ requestId: refineJob.requestId, recId: s.pcmId, model: id, title: s.promptTitle, terms: s.terms }, (p) => {
        if (!refineJob) return;
        refineJob.done = p.done;
        refineJob.total = p.total || refineJob.total;
        renderIndicator();
        if (card && !card.hidden) renderLiveHead();
      })
      .catch((err) => ({ ok: false, error: err?.message || String(err) }));
    refineJob = null;
    if (!res?.ok) return res?.cancelled ? "Kept the live text (re-transcribing skipped)." : `Re-transcribing failed (${res?.error || "unknown error"}); the live text was kept.`;
    const levels = s.levels;
    const entries = entriesFromSegments(res.segments, s.pages, { speakerAt: levels ? (t0, t1) => speakerFor(levels, t0, t1) : null });
    if (!entries.length) return "Re-transcribing found no speech, so the live text was kept.";
    const meta = { ...s.meta, secondPass: id };
    const wrote = await api.transcriptWrite(s.transcript.id, buildTranscriptDoc({ meta, entries, audioName: s.audioName }));
    if (!wrote?.ok) return `The re-transcribed text couldn't be saved (${wrote?.error || "write failed"}); the live text was kept.`;
    s.entries = entries;
    s.meta = meta;
    if (card) {
      ui.finals.replaceChildren();
      appendFinals(entries);
    }
    return `Re-transcribed with ${pm.label}.`;
  }

  function finish(s, path, message) {
    if (session === s) session = null;
    clearInterval(uiTimer);
    lastDone = { path, durationSec: s.audioSec, beside: Boolean(s.doc || s.anchor?.note), avoid: s.anchor?.note?.path || "" };
    lastAnchorPath = s.anchor?.note?.path || "";
    phase = "done";
    render();
    setMsg(ui.liveMsg, message);
    publish(message);
    deps.status(`Recorder: ${message}`);
    if (path) openLast();
  }

  function openLast() {
    if (!lastDone?.path) return;
    deps.openNote(lastDone.path, { beside: lastDone.beside, avoid: lastDone.avoid });
  }

  function reset({ keepHidden = false } = {}) {
    if (session || tidyJob) return;
    phase = "idle";
    retidyTarget = null;
    lastDone = null;
    if (card) {
      ui.finals.replaceChildren();
      ui.pending.replaceChildren();
      setMsg(ui.liveMsg, "");
      setMsg(ui.setupMsg, "");
    }
    render();
    if (!keepHidden && card && !card.hidden) prepareSetup();
  }

  // ---------- tidying ----------

  /**
   * The study map of a recording: sections from the PDF when it's still the open document
   * (bookmarks, slide titles, pages), else from the pages seen, the note's headings or time.
   */
  async function studyMapFor({ entries, timeline, typed = [], endSec = 0, pdfName = "", style }) {
    const doc = deps.getDoc();
    let outline = [];
    let pages = [];
    let pageCount = timeline.reduce((m, x) => Math.max(m, Number(x.page) || 0), 0);
    if (pdfName && doc?.name === pdfName) {
      await Promise.resolve(deps.ensurePages()).catch(() => {});
      pages = deps.getPages();
      pageCount = deps.getPageCount?.() || pages.length || pageCount;
      outline = (await Promise.resolve(deps.getOutline?.()).catch(() => [])) || [];
    }
    return buildStudyMap({ entries, timeline, outline, pages, pageCount, typed, endSec, preferNote: style === "enhance" });
  }

  /**
   * Cross-references: terms from the vault dictionary and the slides that the notes mention,
   * each linked to the vault note, PDF page or Home file that fits best (see linkFinder.js).
   * Never fails the tidy: on any error the notes stay as they were.
   */
  async function linkNotes(text, { style, pdfName, nearPath, course, engine, signal, msgEl }) {
    if (!text) return { text, related: [], links: 0 };
    // Meeting / summary notes aren't study material — vault dictionary matches ("spread" →
    // connective-tissue disease, random PDFs for "group") make the Related section look broken.
    if (style === "meeting" || style === "summary") return { text, related: [], links: 0 };
    try {
      setMsg(msgEl, "Linking the notes to your files…");
      const vocab = (await Promise.resolve(api.vocabTerms?.()).catch(() => null)) || { titles: [], terms: [] };
      const doc = deps.getDoc();
      const pages = pdfName && doc?.name === pdfName ? deps.getPages() : [];
      const slideTerms = pages.length ? keyTerms(pages, { max: 80, maxChars: 4000 }) : [];
      const providers = [
        vaultTitlesProvider(vocab.titles || []),
        openPdfProvider({ pdfName, pdfPath: doc?.path || "", pages }),
        deps.searchHome ? homeIndexProvider({ search: deps.searchHome, pathFor: deps.homePathFor, skipName: pdfName }) : null,
        databaseProvider,
      ].filter(Boolean);
      const choose = engine?.chat
        ? async (q) => {
            const p = choosePrompt(q);
            return parseChoice(await engine.chat({ system: p.system, user: p.user, signal }));
          }
        : null;
      return await findLinks({
        notes: text,
        terms: [...(vocab.terms || []), ...slideTerms.map((term) => ({ term, kind: "slide" }))],
        providers,
        ctx: { pdfName, anchorPath: nearPath, course },
        choose,
        // Enhance: only the lines the recording added; Rohan's own lines stay as typed.
        editable: style === "enhance" ? (line) => line.includes("([[#^t") : null,
      });
    } catch (err) {
      if (isAbortError(err)) throw err;
      return { text, related: [], links: 0 };
    }
  }

  /** @returns {Promise<{ text: string, message: string, related: string[] }>} */
  async function tidy({ transcript, style, customPrompt, pdfName, map = null, nearPath = "", course = "", prepare = null, onText, msgEl }) {
    const cfg = deps.ai.config();
    if (!cfg.aiConsent) return { text: "", message: "Transcript saved. AI notes are off: open Re-tidy on the note and tick the AI box to write them." };
    const pref = preferredEngine({ engine: cfg.aiEngine, config: cfg });
    if (sendsTextOnline(pref) && !(await deps.ai.confirmOnline(cfg))) return { text: "", message: "Transcript saved. Notes cancelled: nothing was sent online." };
    requireConsent(true);
    const doc = deps.getDoc();
    let reference = "";
    if (pdfName && doc?.name === pdfName) {
      await Promise.resolve(deps.ensurePages()).catch(() => {});
      reference = deps
        .getPages()
        .map((p) => p.text)
        .filter(Boolean)
        .join("\n\n")
        .slice(0, REFERENCE_MAX_CHARS);
    }
    tidyJob = new AbortController();
    const signal = tidyJob.signal;
    render();
    try {
      const res = await runTranscriptTidy({
        transcript,
        style,
        customPrompt,
        reference,
        map,
        pdfName,
        pref,
        config: cfg,
        signal,
        prepare: prepare ? (engine) => prepare(engine, signal) : undefined,
        onToken: (_d, full) => onText?.(full),
        onProgress: (p) => p?.message && setMsg(msgEl, p.message),
      });
      const linked = await linkNotes(res.text, { style, pdfName, nearPath, course, engine: res.engine, signal: tidyJob.signal, msgEl });
      onText?.(linked.text);
      const label = res.engineLabel ? ` with ${res.engineLabel}` : "";
      const styleLabel = TIDY_STYLES[style]?.label || style;
      const links = linked.links ? ` ${linked.links} cross-reference${linked.links === 1 ? "" : "s"} added.` : "";
      return { text: linked.text, related: linked.related, message: `Notes written as ${styleLabel}${label}.${res.note ? ` ${res.note}` : ""}${links}` };
    } catch (err) {
      if (isAbortError(err)) return { text: "", message: "Tidying stopped; the transcript is saved. Use Re-tidy on the note to try again." };
      return { text: "", message: `The notes couldn't be written (${err?.message || err}); the transcript is saved.` };
    } finally {
      tidyJob = null;
    }
  }

  /** Re-tidy from a transcript note's header: rewrite its "## Notes" in a chosen style. */
  function retidy(view) {
    if (!supported) return;
    if (session) {
      deps.status("Finish the recording first, then Re-tidy.");
      show();
      return;
    }
    if (tidyJob) return show();
    build();
    retidyTarget = view;
    phase = "retidy";
    const text = view.liveText();
    const style = /^tidy-style:\s*(\S+)/m.exec(text.slice(0, 1200))?.[1];
    ui.retidyStyle.value = TIDY_STYLES[style] ? style : getRuntimeConfig().tidyStyle || "lecture";
    ui.retidyCustom.value = getRuntimeConfig().tidyCustomPrompt || "";
    ui.retidyTitle.textContent = `Rewrite the Notes of “${view.title}”. The transcript itself isn't changed.`;
    ui.retidyConsentRow.hidden = Boolean(deps.ai.config().aiConsent);
    ui.finals.replaceChildren();
    ui.pending.replaceChildren();
    setMsg(ui.liveMsg, "");
    syncCustom();
    card.hidden = false;
    render();
    ui.retidyGo.focus();
  }

  /** Text of the note a transcript was anchored to (frontmatter `anchor:`, in the same folder), or null. */
  async function anchorNoteText(transcriptPath, head) {
    const name = /^anchor:\s*"?\[\[([^\]|#]+)/m.exec(head)?.[1];
    if (!name || !transcriptPath) return null;
    const sep = transcriptPath.includes("\\") ? "\\" : "/";
    const path = `${transcriptPath.replace(/[\\/][^\\/]*$/, "")}${sep}${name}.md`;
    const live = await Promise.resolve(deps.noteSnapshot?.({ path })).catch(() => null);
    if (typeof live === "string") return live;
    const file = await api.readTextFile?.(path).catch(() => null);
    return typeof file?.text === "string" ? file.text : null;
  }

  async function runRetidy() {
    const view = retidyTarget;
    if (!view || tidyJob) return;
    if (!deps.ai.config().aiConsent) {
      if (!ui.retidyConsent.checked) return setMsg(ui.liveMsg, "Tick the AI box first.");
      deps.ai.saveConsent();
    }
    const before = view.liveText();
    const parts = splitTranscriptDoc(before);
    if (!parts) return setMsg(ui.liveMsg, "This note has no “## Transcript” section.");
    const style = ui.retidyStyle.value;
    setRuntimeConfig({ tidyStyle: style, tidyCustomPrompt: ui.retidyCustom.value });
    const pdfName = /^source(?:-pdf)?:\s*"?\[\[([^\]|#]+\.pdf)/im.exec(parts.head)?.[1] || "";
    const preview = h("div", { class: "recNotesPreview" });
    ui.finals.replaceChildren();
    ui.pending.replaceChildren(preview);
    phase = "retidy";
    const aiText = transcriptForAi(parts.transcript);
    let map = null;
    if (isMappedStyle(style)) {
      const { entries, timeline } = entriesFromAi(aiText);
      const anchorText = style === "enhance" ? await anchorNoteText(view.path, parts.head) : null;
      const typed = typeof anchorText === "string" ? typedNotesTimeline([{ t: 0, text: anchorText }]) : [];
      const endSec = parseClock(/^duration:\s*"?([\d:]+)/m.exec(parts.head)?.[1]);
      map = await studyMapFor({ entries, timeline, typed, endSec, pdfName, style });
    }
    const result = await tidy({
      transcript: aiText,
      style,
      customPrompt: ui.retidyCustom.value,
      pdfName,
      map,
      nearPath: view.path,
      course: /^course:\s*"?([^"\n]+)/m.exec(parts.head)?.[1]?.trim() || courseFromPath(view.path),
      onText: (full) => {
        preview.textContent = full;
        ui.liveBox.scrollTop = ui.liveBox.scrollHeight;
      },
      msgEl: ui.liveMsg,
    });
    render();
    if (!result.text) return setMsg(ui.liveMsg, result.message.replace(/^Transcript saved\. /, ""));
    try {
      if (view.liveText() !== before) throw new Error("the note was edited while the notes were being written; nothing was replaced");
      await view.applyExternalText(replaceNotes(before, result.text, style, result.related || []));
      setMsg(ui.liveMsg, result.message);
      deps.status(`Re-tidied “${view.title}”.`);
    } catch (err) {
      setMsg(ui.liveMsg, `Couldn't update the note: ${err?.message || err}.`);
    }
  }

  // ---------- wiring ----------

  if (supported) {
    const row = $("recorderBtn");
    if (row) {
      row.hidden = false;
      row.addEventListener("click", () => {
        deps.closeMenus();
        show();
      });
    }
    $("transcriptsBtn")?.addEventListener("click", () => toggleMenu());
    const startBtn = $("recStartBtn");
    if (startBtn) {
      startBtn.hidden = false;
      startBtn.addEventListener("click", () => (card && !card.hidden ? hide() : show()));
    }
    publish();
    scanPendingRecoveries();
  }

  return {
    supported,
    show,
    hide,
    toggle: () => (card && !card.hidden ? hide() : show()),
    request,
    retidy,
    refreshLinked,
    /** A recording is running or being finished. */
    isBusy: () => Boolean(session) || phase === "tidying" || phase === "refining",
    /** Closing the app mid-recording: finish and save without questions or tidying. */
    async stopForClose() {
      const s = session;
      if (s) s.closing = true;
      if (refineJob) api.transcribeJobCancel(refineJob.requestId).catch(() => {});
      tidyJob?.abort();
      if (choice) {
        ui.choice.hidden = true;
        const resolve = choice;
        choice = null;
        resolve("keep");
      }
      if (s) await stop({ quick: true });
    },
    get phase() {
      return phase;
    },
  };
}
