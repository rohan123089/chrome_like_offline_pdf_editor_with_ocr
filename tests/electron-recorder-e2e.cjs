#!/usr/bin/env node
/**
 * Recorder acceptance test against the real Electron app (opt-in: needs the 75 MB Tiny model,
 * downloaded through the app on the first run and cached in %TEMP%\ope-whisper-cache):
 *   open a PDF with bookmarks → Record with a fake microphone that plays a synthesized lecture
 *   (Windows TTS) → live text appears → Stop, keep the audio → the transcript .md and audio sit
 *   next to the PDF, the PDF's embedded links list the transcript, the Transcripts button shows
 *   it, and a routed Re-tidy puts the notes under the PDF's bookmarks.
 *   Then: start from a pop-out note window (transcript beside the note, link line in it), and
 *   from Home with nothing open (the default recordings folder).
 *
 * Run: node tests/electron-recorder-e2e.cjs
 */
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const ELECTRON = require("electron");
const PDFLib = require("pdf-lib");
const PORT = Number(process.env.PDF_EDITOR_E2E_PORT || 9449);
const MODEL_FILE = "ggml-tiny.en.bin";
const CACHE = path.join(os.tmpdir(), "ope-whisper-cache");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* already gone */
  }
}

async function pageTarget(timeoutMs = 30000, urlRe = /chrome_like_offline_pdf_editor\.html/) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === "page" && urlRe.test(t.url));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error("Electron debug target never appeared");
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      const entry = data.id && pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.error) entry.reject(new Error(data.error.message));
      else entry.resolve(data.result);
    };
    ws.onerror = () => reject(new Error("CDP socket error"));
    ws.onopen = () => {
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          seq += 1;
          pending.set(seq, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id: seq, method, params }));
        });
      const evaluate = async (expression) => {
        const out = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
        return out.result.value;
      };
      resolve({ evaluate, close: () => ws.close() });
    };
  });
}

async function waitEval(cdp, expression, label, timeoutMs = 30000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await cdp.evaluate(expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(250);
  }
  throw new Error(`Timeout waiting for ${label} (last: ${JSON.stringify(last)})`);
}

const LECTURE = [
  "Today we will talk about the adrenal gland.",
  "The adrenal cortex has three zones.",
  "The zona glomerulosa makes aldosterone.",
  "The zona fasciculata makes cortisol.",
  "The zona reticularis makes androgens.",
  "Addison disease is primary adrenal insufficiency.",
  "It causes hyperpigmentation and hyperkalemia.",
];

const TERMS = ["adrenal", "cortex", "glomerulosa", "aldosterone", "fasciculata", "cortisol", "reticularis", "androgens", "Addison", "hyperpigmentation", "hyperkalemia"];

function synthesizeLecture(wavPath) {
  const sentences = LECTURE.map((s) => `$p.AppendText('${s.replace(/'/g, "''")}'); $p.AppendBreak([TimeSpan]::FromMilliseconds(1300));`).join(" ");
  const script = [
    "Add-Type -AssemblyName System.Speech;",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
    "$s.Rate = -1;",
    "$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono);",
    `$s.SetOutputToWaveFile('${wavPath.replace(/'/g, "''")}', $fmt);`,
    "$p = New-Object System.Speech.Synthesis.PromptBuilder;",
    sentences,
    "$s.Speak($p); $s.Dispose();",
  ].join(" ");
  execFileSync("powershell", ["-NoProfile", "-Command", script], { stdio: "ignore" });
}

/** Top-level bookmarks `[{ title, page }]` (0-based pages), written with pdf-lib's low-level API. */
function addOutline(doc, items) {
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const refs = items.map(() => ctx.nextRef());
  items.forEach((it, i) => {
    const dict = new Map();
    dict.set(PDFLib.PDFName.of("Title"), PDFLib.PDFHexString.fromText(it.title));
    dict.set(PDFLib.PDFName.of("Parent"), outlinesRef);
    dict.set(PDFLib.PDFName.of("Dest"), ctx.obj([doc.getPage(it.page).ref, PDFLib.PDFName.of("XYZ"), PDFLib.PDFNull, PDFLib.PDFNull, PDFLib.PDFNull]));
    if (i > 0) dict.set(PDFLib.PDFName.of("Prev"), refs[i - 1]);
    if (i < items.length - 1) dict.set(PDFLib.PDFName.of("Next"), refs[i + 1]);
    ctx.assign(refs[i], PDFLib.PDFDict.fromMapWithContext(dict, ctx));
  });
  ctx.assign(outlinesRef, ctx.obj({ Type: "Outlines", First: refs[0], Last: refs[refs.length - 1], Count: items.length }));
  doc.catalog.set(PDFLib.PDFName.of("Outlines"), outlinesRef);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ope-recorder-e2e-"));
  const docsDir = path.join(tmp, "docs");
  const defaultDir = path.join(tmp, "recordings");
  const profile = path.join(tmp, "profile");
  fs.mkdirSync(docsDir);
  fs.mkdirSync(defaultDir);
  fs.mkdirSync(path.join(profile, "whisper-models"), { recursive: true });
  fs.writeFileSync(path.join(profile, "recorder.json"), JSON.stringify({ folder: defaultDir }));
  const homeDir = path.join(tmp, "home");
  fs.mkdirSync(path.join(homeDir, "Meetings"), { recursive: true });
  fs.writeFileSync(path.join(homeDir, "Meetings", "Agenda.md"), "# Agenda\n");
  const notePath = path.join(docsDir, "Team sync.md");
  fs.writeFileSync(notePath, "# Team sync\n\n## Budget\n- agenda item\n");
  const pdfPath = path.join(docsDir, "Adrenal lecture.pdf");
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (const line of ["Adrenal cortex: glomerulosa, fasciculata, reticularis", "Addison disease: hyperpigmentation, hyperkalemia"]) {
    doc.addPage([600, 800]).drawText(line, { x: 40, y: 740, size: 14, font });
  }
  addOutline(doc, [
    { title: "Cortex", page: 0 },
    { title: "Disorders", page: 1 },
  ]);
  fs.writeFileSync(pdfPath, await doc.save());
  const wavPath = path.join(tmp, "lecture.wav");
  synthesizeLecture(wavPath);
  const cached = path.join(CACHE, MODEL_FILE);
  if (fs.existsSync(cached)) fs.copyFileSync(cached, path.join(profile, "whisper-models", MODEL_FILE));
  const vadCached = path.join(CACHE, "ggml-silero-v5.1.2.bin");
  if (fs.existsSync(vadCached)) fs.copyFileSync(vadCached, path.join(profile, "whisper-models", "ggml-silero-v5.1.2.bin"));
  // Second pass with Small, when cached (488 MB; not downloaded by the test).
  const smallCached = path.join(CACHE, "ggml-small.en.bin");
  const pass2 = fs.existsSync(smallCached) && fs.statSync(smallCached).size === 487614201;
  if (pass2) fs.copyFileSync(smallCached, path.join(profile, "whisper-models", "ggml-small.en.bin"));
  // The GPU pack as installed by the app (see whisperGpu.cjs), when a copy is cached.
  const gpuCache = path.join(CACHE, "whisper-cuda");
  const gpuSeeded = fs.existsSync(path.join(gpuCache, "whisper-server.exe"));
  if (gpuSeeded) fs.cpSync(gpuCache, path.join(profile, "whisper-cuda"), { recursive: true });
  const { readOpeFile } = await import(pathToFileURL(path.join(ROOT, "js", "core", "annotPdf.js")).href);

  const results = [];
  const check = (ok, name, detail = "") => {
    results.push({ ok, name });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  };

  const child = spawn(
    ELECTRON,
    [
      ROOT,
      `--remote-debugging-port=${PORT}`,
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${wavPath}`,
      pdfPath,
    ],
    { cwd: ROOT, env: { ...process.env, OPE_E2E_USER_DATA: profile }, stdio: "ignore", windowsHide: true },
  );
  let cdp = null;
  try {
    cdp = await connect(await pageTarget());
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && document.querySelector('.overlay[data-page="1"]') && !window.__pdfEditorDebug?.opening())`, "app boot + PDF open", 45000);

    const opened = await cdp.evaluate(`(async () => {
      const row = document.getElementById("recorderBtn");
      if (!row || row.hidden) return { error: "Record menu item missing" };
      row.click();
      for (let i = 0; i < 100 && !document.querySelector('#recorderPanel select[aria-label="Speech model"] option'); i++) await new Promise((r) => setTimeout(r, 100));
      const card = document.getElementById("recorderPanel");
      return { shown: card && !card.hidden, target: card?.querySelector(".recTarget")?.textContent || "", style: card?.querySelector('.recSetup select[aria-label="Notes style"]')?.value };
    })()`);
    check(opened.shown && /Adrenal lecture\.pdf/.test(opened.target), "Tools › Record opens the recorder, bound to the open PDF", JSON.stringify(opened));
    check(opened.style === "routed", "a PDF preselects Routed lecture notes", JSON.stringify(opened));

    const model = await cdp.evaluate(`(async () => {
      const sel = document.querySelector('#recorderPanel select[aria-label="Speech model"]');
      sel.value = "tiny.en";
      sel.dispatchEvent(new Event("change"));
      const btn = sel.parentElement.querySelector(".linkBtn");
      if (!btn.hidden && /Download/.test(btn.textContent)) btn.click();
      return { downloading: !btn.hidden };
    })()`);
    if (model.downloading) console.log("      (downloading the Tiny model through the app…)");
    const ready = await waitEval(cdp, `(() => {
      const start = document.querySelector("#recorderPanel .recStart");
      const note = document.querySelector("#recorderPanel .recNote")?.textContent || "";
      return start && !start.disabled ? note || "ready" : (/failed|didn't match/i.test(document.querySelector("#recorderPanel .recMsg")?.textContent || "") ? "ERR " + document.querySelector("#recorderPanel .recMsg").textContent : "");
    })()`, "speech model ready", 600000);
    check(!String(ready).startsWith("ERR"), "the Tiny model is downloaded and verified", ready);
    const modelPath = path.join(profile, "whisper-models", MODEL_FILE);
    if (fs.existsSync(modelPath) && !fs.existsSync(cached)) {
      fs.mkdirSync(CACHE, { recursive: true });
      fs.copyFileSync(modelPath, cached);
    }

    await cdp.evaluate(`(() => {
      const card = document.getElementById("recorderPanel");
      const box = (re) => [...card.querySelectorAll(".recSetup label.recCheck")].find((l) => re.test(l.textContent))?.querySelector("input");
      const [mic, system, live] = [box(/^\\s*Microphone/), box(/Computer audio/), box(/Live captions/)];
      mic.checked = true;
      system.checked = false;
      live.checked = true;
      live.dispatchEvent(new Event("change"));
      const keep = card.querySelector('select[aria-label="Keep the audio"]');
      keep.value = "keep";
      const pass2 = card.querySelector('select[aria-label="Second pass"]');
      pass2.value = ${pass2 ? '"small.en"' : '"off"'};
      pass2.dispatchEvent(new Event("change"));
      card.querySelector(".recStart").click();
      return true;
    })()`);
    const recording = await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "recording" || (document.getElementById("recorderPanel").dataset.phase === "idle" && "ERR " + document.querySelector("#recorderPanel .recSetup .recMsg").textContent)`, "recording to start", 60000);
    check(recording === true, "recording starts (speech engine + fake microphone)", String(recording));
    const recStartedAt = Date.now();
    const indicator = await cdp.evaluate(`!document.getElementById("recIndicator").hidden`);
    check(indicator, "the toolbar shows the recording indicator");
    if (gpuSeeded) {
      const st = await cdp.evaluate(`window.electronAPI.whisperStatus()`);
      check(st?.gpu?.installed && st.gpu.active && st.running?.final?.gpu === true, "with the GPU pack installed, the speech engine runs on the GPU", JSON.stringify(st?.gpu));
    } else console.log("SKIP  GPU pack not cached in %TEMP%\\ope-whisper-cache\\whisper-cuda");

    const live = await waitEval(cdp, `(() => {
      const t = document.querySelector("#recorderPanel .recFinals")?.textContent || "";
      return /adrenal|cortex|aldosterone|cortisol/i.test(t) ? t : "";
    })()`, "transcribed text in the panel", 90000);
    check(Boolean(live), "transcribed text appears while recording", String(live).slice(0, 160));
    const liveFile = fs.readdirSync(docsDir).find((n) => /^Adrenal lecture - Transcript .*\.md$/.test(n));
    const liveText = liveFile ? fs.readFileSync(path.join(docsDir, liveFile), "utf8") : "";
    check(/\*\*\[\d+:\d\d\]\*\*/.test(liveText) && /status: active/.test(liveText), "the transcript file grows next to the PDF during recording", liveText.slice(-200));
    // The second pass is judged on the whole lecture (the fake microphone loops the WAV).
    if (pass2) {
      const lectureMs = ((fs.statSync(wavPath).size - 44) / 32000) * 1000;
      await sleep(Math.max(0, recStartedAt + lectureMs + 1500 - Date.now()));
    }
    const liveSoFar = pass2 && liveFile ? fs.readFileSync(path.join(docsDir, liveFile), "utf8") : liveText;

    await cdp.evaluate(`document.querySelector('#recIndicator button[title="Stop recording"]').click()`);
    const done = await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "done" && document.querySelector("#recorderPanel .recLiveSection .recMsg").textContent`, "recording to finish", 120000);
    check(Boolean(done), "Stop finishes the transcript", String(done));

    const files = fs.readdirSync(docsDir);
    const md = files.find((n) => /^Adrenal lecture - Transcript .*\.md$/.test(n));
    const audio = files.find((n) => /^Adrenal lecture - Transcript .*\.(webm|ogg)$/.test(n));
    const text = md ? fs.readFileSync(path.join(docsDir, md), "utf8") : "";
    check(/^---\ntype: transcript\n/.test(text) && /status: done/.test(text) && /source: "\[\[Adrenal lecture\.pdf\]\]"/.test(text) && /tags: \[type\/transcript, source\/pdf-editor\]/.test(text), "final transcript has the transcript frontmatter", text.slice(0, 300));
    check(/\*\*\[\d+:\d\d\]\*\* .+ \^t\d+\n/.test(text), "transcript paragraphs carry block ids", "");
    check(/## Transcript\n\n[\s\S]*(adrenal|cortex|aldosterone)/i.test(text), "final transcript holds the spoken text", text.slice(text.indexOf("## Transcript"), text.indexOf("## Transcript") + 300));
    check(/\[\[Adrenal lecture\.pdf#page=1\|Page 1\]\]/.test(text), "page marker for the page on screen", "");
    const hits = (t) => TERMS.filter((w) => new RegExp(`\\b${w}`, "i").test(t)).length;
    if (pass2) {
      const liveHits = hits(liveSoFar.slice(liveSoFar.indexOf("## Transcript")));
      const finalHits = hits(text.slice(text.indexOf("## Transcript")));
      check(/second-pass: "small\.en"/.test(text) && /Re-transcribed with Small/.test(String(done)), "after Stop the recording is re-transcribed with Small", String(done));
      check(finalHits >= liveHits && finalHits >= 6, `the second pass hears the terms at least as well (${finalHits} vs ${liveHits} of ${TERMS.length} live)`, text.slice(text.indexOf("## Transcript"), text.indexOf("## Transcript") + 500));
      const pcmLeft = fs.readdirSync(path.join(profile, "recordings")).filter((n) => /\.(pcm|json)$/.test(n));
      check(!pcmLeft.length, "the temporary PCM and its sidecar are deleted after the second pass", JSON.stringify(pcmLeft));
    } else console.log("SKIP  second pass: ggml-small.en.bin not cached in %TEMP%\\ope-whisper-cache");
    check(Boolean(audio) && fs.statSync(path.join(docsDir, audio)).size > 10000 && text.includes(`![[${audio}]]`), "kept audio sits next to the transcript and is embedded", JSON.stringify(files));

    const sideOpen = await waitEval(cdp, `!document.getElementById("sidePane").hidden && document.getElementById("sidePaneTitle").textContent`, "transcript opens beside the PDF", 15000).catch((e) => "");
    check(Boolean(sideOpen), "the transcript opens in the side pane", String(sideOpen));
    const retidy = await cdp.evaluate(`!document.getElementById("sidePaneRetidyBtn").hidden`);
    check(retidy, "the side pane offers Re-tidy for a transcript note");

    const linked = await waitEval(cdp, `(() => { const b = document.getElementById("transcriptsBtn"); return b && !b.hidden && b.textContent; })()`, "Transcripts button", 10000).catch(() => "");
    check(String(linked).includes("1"), "the toolbar Transcripts button lists it", String(linked));

    const embedded = await waitEval(
      cdp,
      `(async () => { await new Promise((r) => setTimeout(r, 500)); return true; })()`,
      "pause",
      5000,
    ).then(async () => {
      const start = Date.now();
      while (Date.now() - start < 20000) {
        const read = await readOpeFile({ PDFLib, bytes: new Uint8Array(fs.readFileSync(pdfPath)) }).catch(() => null);
        if (read?.links?.transcripts?.length) return read.links;
        await sleep(500);
      }
      return null;
    });
    check(embedded?.transcripts?.[0]?.file === md, "the PDF's embedded links name the transcript (autosaved)", JSON.stringify(embedded));

    // Re-tidy from the side pane. Without Ollama or the built-in model this writes the plain
    // paragraphs version, which still proves the notes swap and save.
    await cdp.evaluate(`(() => {
      document.getElementById("sidePaneRetidyBtn").click();
      const card = document.getElementById("recorderPanel");
      const sel = card.querySelector('.recRetidy select[aria-label="Notes style"]');
      sel.value = "summary";
      sel.dispatchEvent(new Event("change"));
      const consent = card.querySelector(".recRetidy input[type=checkbox]");
      if (consent) consent.checked = true;
      card.querySelector(".recRetidy button.primary").click();
      return true;
    })()`);
    const retidied = await waitEval(cdp, `(() => {
      const msg = document.querySelector("#recorderPanel .recLiveSection .recMsg")?.textContent || "";
      return /Notes written|couldn't|Couldn't/.test(msg) ? msg : "";
    })()`, "Re-tidy to finish", 120000).catch((e) => `ERR ${e.message}`);
    await sleep(800);
    const after = fs.readFileSync(path.join(docsDir, md), "utf8");
    const notes = after.slice(after.indexOf("## Notes"), after.indexOf("## Transcript"));
    check(/Notes written/.test(retidied) && /tidy-style: summary/.test(after) && !/Notes appear here/.test(notes) && after.slice(after.indexOf("## Transcript")) === text.slice(text.indexOf("## Transcript")),
      "Re-tidy rewrites the Notes, records the style, and leaves the transcript as it was", `${retidied} | ${notes.slice(0, 200)}`);
    console.log(`\n      Transcript as heard by Whisper Tiny:\n${text.slice(text.indexOf("## Transcript")).split("\n").slice(0, 14).map((l) => `        ${l}`).join("\n")}\n`);

    // Routed Re-tidy: sections come from the PDF's bookmarks, with code-written headings.
    await cdp.evaluate(`(() => {
      document.querySelector("#recorderPanel .recLiveSection .recMsg").textContent = "";
      document.getElementById("sidePaneRetidyBtn").click();
      const card = document.getElementById("recorderPanel");
      const sel = card.querySelector('.recRetidy select[aria-label="Notes style"]');
      sel.value = "routed";
      sel.dispatchEvent(new Event("change"));
      card.querySelector(".recRetidy button.primary").click();
      return true;
    })()`);
    const routedMsg = await waitEval(cdp, `(() => {
      const msg = document.querySelector("#recorderPanel .recLiveSection .recMsg")?.textContent || "";
      return /Notes written|couldn't|Couldn't/.test(msg) ? msg : "";
    })()`, "routed Re-tidy", 240000).catch((e) => `ERR ${e.message}`);
    await sleep(800);
    const routed = fs.readFileSync(path.join(docsDir, md), "utf8");
    check(/## Cortex \(\[\[Adrenal lecture\.pdf#page=1\|p\. 1\]\]\)/.test(routed) && /tidy-style: routed/.test(routed), "routed notes sit under the PDF's bookmarks", `${routedMsg} | ${routed.slice(routed.indexOf("## Notes"), routed.indexOf("## Notes") + 300)}`);

    // From a pop-out note window: the transcript goes beside the note, which gets a link line.
    await cdp.evaluate(`window.electronAPI.openNoteWindow(${JSON.stringify(notePath)})`);
    const noteCdp = await connect(await pageTarget(30000, /note\.html/));
    try {
      await waitEval(noteCdp, `(() => { const b = document.getElementById("noteRecBtn"); return b && !b.hidden && !b.disabled && /Team sync/.test(document.title + document.body.textContent); })()`, "note window ready", 20000);
      await noteCdp.evaluate(`document.getElementById("noteRecBtn").click()`);
      const fromNote = await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "recording"`, "recording from the note window", 60000).catch((e) => `ERR ${e.message}`);
      check(fromNote === true, "a note window starts a recording", String(fromNote));
      const noteRec = await waitEval(noteCdp, `(() => { const s = document.getElementById("noteRecState"); return s && !s.hidden && document.getElementById("noteRecLabel").textContent; })()`, "note window shows the recording", 10000).catch(() => "");
      check(/Stop/.test(String(noteRec)), "the note window shows it's recording", String(noteRec));
      const linkLine = await waitEval(cdp, `true`, "", 1000).then(async () => {
        const start = Date.now();
        while (Date.now() - start < 15000) {
          const t = fs.readFileSync(notePath, "utf8");
          if (/Recording: \[\[Team sync - Recording /.test(t)) return t;
          await sleep(300);
        }
        return fs.readFileSync(notePath, "utf8");
      });
      check(/^# Team sync\n\nRecording: \[\[Team sync - Recording [^\]]+\]\]\n\n## Budget/.test(linkLine), "the note gets one link line under its title", linkLine);
      await waitEval(cdp, `/adrenal|cortex|aldosterone|cortisol|zone/i.test(document.querySelector("#recorderPanel .recFinals")?.textContent || "")`, "text from the note-window recording", 90000).catch(() => "");
      await noteCdp.evaluate(`document.getElementById("noteRecBtn").click()`);
      const noteDone = await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "done" && document.querySelector("#recorderPanel .recLiveSection .recMsg").textContent`, "note-window recording to finish", 300000).catch((e) => `ERR ${e.message}`);
      const besideNote = fs.readdirSync(docsDir).find((n) => /^Team sync - Recording .*\.md$/.test(n));
      const besideText = besideNote ? fs.readFileSync(path.join(docsDir, besideNote), "utf8") : "";
      check(Boolean(besideNote) && /anchor: "\[\[Team sync\]\]"/.test(besideText) && /tidy-style: meeting/.test(besideText), "the transcript sits beside the note, anchored to it, in Meeting style (no PDF open)", `${noteDone} | ${besideText.slice(0, 400)}`);
    } finally {
      noteCdp.close();
    }

    // From Home with nothing open: the default recordings folder.
    await cdp.evaluate(`window.__pdfEditorDebug.showHome()`);
    await sleep(800);
    await cdp.evaluate(`(async () => {
      const card = document.getElementById("recorderPanel");
      card.querySelector(".recLiveSection button:last-child")?.click();
      if (card.hidden) document.getElementById("recStartBtn").click();
      for (let i = 0; i < 50 && !/Nothing open/.test(card.querySelector(".recTarget")?.textContent || ""); i++) await new Promise((r) => setTimeout(r, 100));
      return true;
    })()`);
    const homeTarget = await cdp.evaluate(`document.querySelector("#recorderPanel .recSetup .recTarget")?.textContent || ""`);
    check(/Nothing open: recordings go to/.test(homeTarget), "on Home the card says where a recording will go", homeTarget);
    await cdp.evaluate(`document.querySelector("#recorderPanel .recStart").click()`);
    const fromHome = await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "recording" || (document.getElementById("recorderPanel").dataset.phase === "idle" && "ERR " + document.querySelector("#recorderPanel .recSetup .recMsg").textContent)`, "recording from Home", 60000).catch((e) => `ERR ${e.message}`);
    check(fromHome === true, "Home starts a recording", String(fromHome));
    await waitEval(cdp, `/adrenal|cortex|aldosterone|cortisol|zone/i.test(document.querySelector("#recorderPanel .recFinals")?.textContent || "")`, "text from the Home recording", 90000).catch(() => "");
    await cdp.evaluate(`document.querySelector("#recorderPanel .recLiveSection button.danger").click()`);
    await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "done"`, "Home recording to finish", 300000).catch(() => "");
    const inDefault = fs.readdirSync(defaultDir).filter((n) => /^Recording .*\.md$/.test(n));
    check(inDefault.length === 1, "the Home recording lands in the default folder", JSON.stringify(fs.readdirSync(defaultDir)));

    // Home with a pinned folder browsed: the recording goes into the folder on screen.
    await cdp.evaluate(`(() => {
      localStorage.setItem("chromeLikePdf.home.roots", JSON.stringify([{ id: "e2e-root", name: "e2e", kind: "electron", path: ${JSON.stringify(homeDir)}, addedAt: new Date().toISOString() }]));
      localStorage.setItem("chromeLikePdf.home.ui", JSON.stringify({ place: "root:e2e-root", locations: { "e2e-root": "Meetings" }, views: {}, sort: "az", kind: "all" }));
      setTimeout(() => location.reload(), 50);
      return true;
    })()`);
    await sleep(1500);
    await waitEval(cdp, `Boolean(window.__pdfEditorBooted && window.__pdfEditorDebug && !window.__pdfEditorDebug.opening())`, "reload with the pinned folder", 45000);
    await cdp.evaluate(`window.__pdfEditorDebug.showHome()`);
    const browsed = await waitEval(cdp, `(async () => {
      const card = document.getElementById("recorderPanel");
      if (!card || card.hidden) document.getElementById("recStartBtn").click();
      await new Promise((r) => setTimeout(r, 300));
      const t = document.querySelector("#recorderPanel .recSetup .recTarget")?.textContent || "";
      return /folder you're browsing/.test(t) ? t : "";
    })()`, "card bound to the browsed folder", 30000).catch((e) => `ERR ${e.message}`);
    check(/folder you're browsing/.test(browsed), "on Home with a folder open, the card names that folder", String(browsed));
    await cdp.evaluate(`document.querySelector("#recorderPanel .recStart").click()`);
    const fromFolder = await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "recording" || (document.getElementById("recorderPanel").dataset.phase === "idle" && "ERR " + document.querySelector("#recorderPanel .recSetup .recMsg").textContent)`, "recording from the browsed folder", 60000).catch((e) => `ERR ${e.message}`);
    check(fromFolder === true, "recording starts from the browsed folder", String(fromFolder));
    await waitEval(cdp, `/adrenal|cortex|aldosterone|cortisol|zone/i.test(document.querySelector("#recorderPanel .recFinals")?.textContent || "")`, "text from the folder recording", 90000).catch(() => "");
    await cdp.evaluate(`document.querySelector("#recorderPanel .recLiveSection button.danger").click()`);
    await waitEval(cdp, `document.getElementById("recorderPanel").dataset.phase === "done"`, "folder recording to finish", 300000).catch(() => "");
    const inFolder = fs.readdirSync(path.join(homeDir, "Meetings")).filter((n) => /^Recording .*\.md$/.test(n));
    check(inFolder.length === 1, "the recording lands in the folder being browsed", JSON.stringify(fs.readdirSync(path.join(homeDir, "Meetings"))));
  } catch (error) {
    check(false, "e2e run", error.stack || error.message);
  } finally {
    killTree(child);
    cdp?.close();
    await sleep(800);
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* files may still be locked for a moment */
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nelectron-recorder-e2e: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
