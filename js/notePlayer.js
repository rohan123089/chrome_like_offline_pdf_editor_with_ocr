/**
 * Playback in a note's reading view: a small player bar for an embedded recording (`![[x.webm]]`),
 * bold `**[12:30]**` stamps that play from that time, and the paragraph being played highlighted.
 */
import { formatClock, parseClock } from "./core/transcriptDoc.js";

const RATES = [1, 1.5, 2];
const STAMP_RE = /^\[?(\d{1,2}(?::\d{2}){1,2})\]?(?:\s+(?:Me|Them):)?$/;
/** First `![[recording.webm]]` in a note (transcript header embed). */
export const AUDIO_EMBED_RE = /!\[\[([^\]|#]+\.(?:webm|ogg|m4a|mp3|wav))(?:\|[^\]]*)?\]\]/i;

/** @param {string} markdown full note text */
export function firstAudioEmbed(markdown) {
  const m = AUDIO_EMBED_RE.exec(String(markdown || ""));
  return m ? m[1] : null;
}

/** Seconds for a bold stamp's text ("[12:30] Me:", "12:30"), or null. */
export function stampSeconds(text) {
  const m = STAMP_RE.exec(String(text || "").trim());
  return m ? parseClock(m[1]) : null;
}

/** Seconds for a transcript block id: "t1230" → 750, "t10230" → 3750 (see stampId). */
export function blockSeconds(id) {
  const m = /^\^?t(\d{3,})$/.exec(String(id || ""));
  if (!m) return null;
  const d = m[1];
  const sec = Number(d.slice(-2));
  const rest = d.slice(0, -2);
  const min = rest.length > 2 ? Number(rest.slice(-2)) + Number(rest.slice(0, -2)) * 60 : Number(rest);
  return min * 60 + sec;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter(Boolean));
  return node;
}

/**
 * @param {string} url object URL of the audio
 * @param {string} name the file name (for the tooltip)
 */
export function createNotePlayer(url, name) {
  const audio = new Audio();
  audio.preload = "metadata";
  audio.src = url;
  const playBtn = el("button", { type: "button", class: "notePlayerPlay", "aria-label": "Play", text: "▶" });
  const scrub = el("input", { type: "range", class: "notePlayerSeek", min: "0", max: "0", step: "0.1", value: "0", "aria-label": "Position" });
  const time = el("span", { class: "notePlayerTime", text: "0:00" });
  const rateBtn = el("button", { type: "button", class: "notePlayerRate", title: "Playback speed", text: "1x" });
  const bar = el("div", { class: "notePlayer", title: name }, playBtn, scrub, time, rateBtn);
  let onTime = null;
  let dragging = false;

  const duration = () => (Number.isFinite(audio.duration) ? audio.duration : 0);
  const showTime = () => {
    const d = duration();
    time.textContent = d ? `${formatClock(audio.currentTime)} / ${formatClock(d)}` : formatClock(audio.currentTime);
    if (!dragging) scrub.value = String(audio.currentTime);
  };
  audio.addEventListener("loadedmetadata", () => {
    scrub.max = String(duration());
    showTime();
  });
  audio.addEventListener("durationchange", () => (scrub.max = String(duration())));
  audio.addEventListener("timeupdate", () => {
    showTime();
    onTime?.(audio.currentTime);
  });
  const showPlaying = () => {
    const playing = !audio.paused;
    playBtn.textContent = playing ? "❚❚" : "▶";
    playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    bar.classList.toggle("playing", playing);
  };
  audio.addEventListener("play", showPlaying);
  audio.addEventListener("pause", showPlaying);
  audio.addEventListener("ended", showPlaying);
  playBtn.addEventListener("click", () => (audio.paused ? audio.play().catch(() => {}) : audio.pause()));
  scrub.addEventListener("input", () => {
    dragging = true;
    time.textContent = formatClock(Number(scrub.value));
  });
  scrub.addEventListener("change", () => {
    dragging = false;
    audio.currentTime = Number(scrub.value);
  });
  rateBtn.addEventListener("click", () => setRate(RATES[(RATES.indexOf(audio.playbackRate) + 1) % RATES.length] || 1));

  function setRate(rate) {
    audio.playbackRate = rate;
    rateBtn.textContent = `${rate}x`;
  }

  return {
    el: bar,
    audio,
    name,
    /** Jumps to `sec`; plays unless `play` is false. */
    seekTo(sec, play = true) {
      audio.currentTime = Math.max(0, sec);
      if (play) audio.play().catch(() => {});
      showTime();
    },
    setRate,
    set onTime(fn) {
      onTime = fn;
    },
    destroy() {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      onTime = null;
    },
  };
}

/**
 * Turns the bold stamps under `container` into play buttons for `player` and highlights the
 * paragraph being played. Returns the stamps found.
 */
export function wireStamps(container, player) {
  const stamps = [];
  for (const node of container.querySelectorAll("strong")) {
    const sec = stampSeconds(node.textContent);
    if (sec == null) continue;
    node.classList.add("noteStamp");
    node.dataset.sec = String(sec);
    node.setAttribute("role", "button");
    node.setAttribute("tabindex", "0");
    node.title = `Play from ${formatClock(sec)}`;
    stamps.push({ sec, para: node.closest("p, li") || node });
  }
  stamps.sort((a, b) => a.sec - b.sec);
  const onStamp = (event) => {
    const stamp = event.target.closest?.(".noteStamp");
    if (!stamp || !container.contains(stamp)) return;
    event.preventDefault();
    player.seekTo(Number(stamp.dataset.sec));
  };
  const onStampKey = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const stamp = event.target.closest?.(".noteStamp");
    if (!stamp || !container.contains(stamp)) return;
    event.preventDefault();
    player.seekTo(Number(stamp.dataset.sec));
  };
  container.addEventListener("click", onStamp);
  container.addEventListener("keydown", onStampKey);
  let lit = null;
  player.onTime = (t) => {
    let hit = null;
    for (const s of stamps) {
      if (s.sec > t + 0.25) break;
      hit = s;
    }
    const para = hit?.para || null;
    if (para === lit) return;
    lit?.classList.remove("notePlaying");
    para?.classList.add("notePlaying");
    lit = para;
  };
  return stamps;
}
