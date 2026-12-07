/**
 * Clipboard infinite radial wheel — engine + UI.
 * Movable orb is the wheel center. Virtualized cards on an arc around it.
 */
(function () {
  "use strict";

  // ─── Tunable constants ─────────────────────────────────────────────
  let W = 390;
  let H = 844;
  /** Orbit radius around the orb (wheel center = orb). Keep tight so the bubble reads as the hub. */
  let R = 168;
  /** Orb center (= wheel center). */
  let Cx = 0;
  let Cy = 0;
  const ORB_SIZE = 56;
  const ITEM_H = 78;
  /** Portrait photo tiles — taller + skinnier than text cards. */
  let PHOTO_W = 96;
  let PHOTO_H = 148;
  /** Extra air along the arc between card centers (reads as spacing around the hub). */
  const GAP = 52;
  let CARD_W = 0.44 * W;
  /** Clearance from orbit point to card’s inner edge. */
  const CARD_GAP_X = 8;
  let RING_R = R + 12;
  let dTheta = (ITEM_H + GAP) / R;
  const FRICTION = 0.95;
  const SNAP_EPS = 0.04;
  const RING_GAIN = 6;
  const TAP_PX = 6;
  const LONG_MS = 450;
  const VIS_BUFFER = 2;
  const PAGE_NEAR = 25;
  /** Cards follow the spoke; capped so far slots don’t flip upside-down. */
  const MAX_TILT = (48 * Math.PI) / 180;
  /** Half-angle of the visible fan (radians) — avoids wrapping under the orb. */
  const FAN_HALF = 1.35;
  /** Focus direction from orb toward screen center (updated when orb moves). */
  let FOCUS_OFFSET = Math.PI;

  // ─── Palette ───────────────────────────────────────────────────────
  const LIGHT = {
    page: "#F4EFE6",
    card: "#FFFDF8",
    ink: "#1B1712",
    muted: "#6B6256",
    hair: "#E4DBCB",
    accent: "#C2491F",
  };

  function recomputeFromViewport(w, h) {
    W = w;
    H = h;
    // Orbit around the movable orb — close enough to read as hub, far enough for air
    R = Math.max(168, Math.min(196, Math.min(W, H) * 0.46));
    CARD_W = Math.min(0.46 * W, 178);
    PHOTO_W = Math.min(104, Math.round(W * 0.26));
    PHOTO_H = Math.round(PHOTO_W * 1.55);
    RING_R = R + 12;
    // Step for the tallest common tile so photo cards don’t collide
    dTheta = (Math.max(ITEM_H, Math.round(PHOTO_H * 0.62)) + GAP) / R;
    clampOrb();
    syncOrbDom();
    readOrbCenter();
    updateFocusOffset();
  }

  function updateFocusOffset() {
    // Fan opens toward the middle of the phone from wherever the orb sits
    FOCUS_OFFSET = Math.atan2(H / 2 - Cy, W / 2 - Cx);
  }

  function defaultOrbPos() {
    // Match CaptureBubbleService: TOP|END, x≈12dp, y≈120dp
    return {
      left: W - ORB_SIZE - 12,
      top: 120,
    };
  }

  let orbLeft = 0;
  let orbTop = 0;
  let orbPlaced = false;

  function clampOrb() {
    if (!orbPlaced) return;
    orbLeft = Math.max(8, Math.min(W - ORB_SIZE - 8, orbLeft));
    orbTop = Math.max(8, Math.min(H - ORB_SIZE - 8, orbTop));
  }

  function syncOrbDom() {
    orb.style.left = `${orbLeft}px`;
    orb.style.top = `${orbTop}px`;
  }

  function readOrbCenter() {
    Cx = orbLeft + ORB_SIZE / 2;
    Cy = orbTop + ORB_SIZE / 2;
    updateFocusOffset();
  }

  function placeOrbDefault() {
    const d = defaultOrbPos();
    orbLeft = d.left;
    orbTop = d.top;
    orbPlaced = true;
    syncOrbDom();
    readOrbCenter();
  }

  // ─── Seed data ─────────────────────────────────────────────────────
  const DOMAINS = ["pubmed.ncbi.nlm.nih.gov", "nature.com", "nejm.org", "wikipedia.org"];
  const WORDS = [
    "podocyte", "foot", "process", "effacement", "focal", "segmental",
    "glomerulosclerosis", "creatinine", "ACE", "inhibitor", "hypersensitivity",
    "nephron", "glomerulus", "board", "review", "clerkship", "schedule",
  ];

  function seedClips(n, days) {
    const out = [];
    const now = Date.now();
    const span = days * 86400000;
    for (let i = 0; i < n; i++) {
      const t = now - Math.floor((i / n) * span) - (i % 7) * 60000;
      const roll = i % 11;
      let kind = "text";
      let text = "";
      let title = "";
      let domain = "";
      let thumb = "";
      let pinned = false;
      if (roll === 0) {
        kind = "link";
        domain = DOMAINS[i % DOMAINS.length];
        title = "Article on glomerular disease pathways";
        text = `https://${domain}/articles/${1000 + i}-long-title-without-spaces`;
      } else if (roll === 1 || roll === 2) {
        kind = "image";
        thumb = `https://picsum.photos/seed/kula${i}/160/160`;
      } else if (roll === 3) {
        kind = "code";
        text = `fn prune(items: &[Clip]) -> Vec<Clip> {\n  items.iter().filter(|c| c.t > cutoff).cloned().collect()\n}`;
      } else if (roll === 4) {
        text = "Tue clerkship";
      } else if (roll === 5) {
        text = "ACE inhibitors ↑ creatinine — recheck in a week";
      } else if (roll === 6) {
        text =
          "podocyte foot process effacement in focal segmental glomerulosclerosis — high-yield for boards and wards";
      } else if (roll === 7) {
        text = WORDS.slice(0, 4 + (i % 4)).join(" ");
      } else {
        text = Array.from({ length: 3 + (i % 3) }, (_, k) => WORDS[(i + k) % WORDS.length]).join(" ");
      }
      if (i % 37 === 0) pinned = true;
      out.push({ id: `c${i}`, t, kind, text, title, domain, thumb, pinned });
    }
    return out;
  }

  let clips = seedClips(500, 45);
  let debug10k = false;

  // ─── State ─────────────────────────────────────────────────────────
  const state = {
    open: false,
    scrollIndex: 0,
    velocity: 0,
    dragging: false,
    scrubbing: false,
    lastY: 0,
    moving: false,
    moveUntil: 0,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };

  // ─── DOM ───────────────────────────────────────────────────────────
  const phone = document.getElementById("phone");
  const stage = document.getElementById("wheelStage");
  const cardsLayer = document.getElementById("cardsLayer");
  const ringSvg = document.getElementById("ringSvg");
  const orb = document.getElementById("orb");
  const bubble = document.getElementById("timeBubble");
  const live = document.getElementById("ariaLive");
  const sheet = document.getElementById("actionSheet");
  const captureMenu = document.getElementById("captureMenu");
  const toast = document.getElementById("toast");
  const field = document.getElementById("field");
  const dim = document.getElementById("dim");

  const pool = [];
  const active = new Map(); // index -> el

  function measure() {
    const r = phone.getBoundingClientRect();
    recomputeFromViewport(r.width, r.height);
    if (!orbPlaced) placeOrbDefault();
    else {
      clampOrb();
      syncOrbDom();
      readOrbCenter();
    }
    applyMask();
    layoutRingPath();
  }

  function applyMask() {
    // Soft fade only at phone edges — never clip the fan around the orb
    const fade = Math.min(72, H * 0.08);
    const pct = (y) => `${((y / H) * 100).toFixed(2)}%`;
    const grad = `linear-gradient(to bottom, transparent 0%, #000 ${pct(fade)}, #000 ${pct(H - fade)}, transparent 100%)`;
    cardsLayer.style.webkitMaskImage = grad;
    cardsLayer.style.maskImage = grad;
    ringSvg.style.webkitMaskImage = grad;
    ringSvg.style.maskImage = grad;
  }

  function layoutRingPath() {
    const start = FOCUS_OFFSET - FAN_HALF - 0.15;
    const end = FOCUS_OFFSET + FAN_HALF + 0.15;
    const steps = 56;
    let d = "";
    for (let i = 0; i <= steps; i++) {
      const th = start + ((end - start) * i) / steps;
      const x = Cx + RING_R * Math.cos(th);
      const y = Cy + RING_R * Math.sin(th);
      d += i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
    }
    const arc = document.getElementById("ringArc");
    if (arc) {
      arc.setAttribute("d", d);
      const len = arc.getTotalLength?.() || 800;
      arc.style.strokeDasharray = String(len);
      arc.style.strokeDashoffset = state.open ? "0" : String(len);
    }
    const ptr = document.getElementById("ringPointer");
    if (ptr) {
      const x = Cx + RING_R * Math.cos(FOCUS_OFFSET);
      const y = Cy + RING_R * Math.sin(FOCUS_OFFSET);
      // Point toward the orb (outward along radius from focus back to center)
      const ang = (FOCUS_OFFSET * 180) / Math.PI;
      ptr.setAttribute("transform", `translate(${x}, ${y}) rotate(${ang + 180})`);
    }
    const hit = document.getElementById("ringHit");
    if (hit) {
      const x = Cx + RING_R * Math.cos(FOCUS_OFFSET);
      const y = Cy + RING_R * Math.sin(FOCUS_OFFSET);
      hit.style.left = `${x}px`;
      hit.style.top = `${y}px`;
    }
    const latest = document.getElementById("endLatest");
    const oldest = document.getElementById("endOldest");
    if (latest) {
      const th = FOCUS_OFFSET - 0.55;
      latest.style.left = `${Cx + (RING_R + 28) * Math.cos(th)}px`;
      latest.style.top = `${Cy + (RING_R + 28) * Math.sin(th)}px`;
    }
    if (oldest) {
      const th = FOCUS_OFFSET + 0.55;
      oldest.style.left = `${Cx + (RING_R + 28) * Math.cos(th)}px`;
      oldest.style.top = `${Cy + (RING_R + 28) * Math.sin(th)}px`;
    }
  }

  function clampIndex(v) {
    const max = Math.max(0, clips.length - 1);
    if (v < -0.35) return -0.35;
    if (v > max + 0.35) return max + 0.35;
    return v;
  }

  function nearestSnap(v) {
    const max = Math.max(0, clips.length - 1);
    return Math.max(0, Math.min(max, Math.round(v)));
  }

  function cardPose(i) {
    const theta = (i - state.scrollIndex) * dTheta;
    const th = theta + FOCUS_OFFSET;
    // Point on orbit; focus (theta=0) sits inward from the orb
    const x = Cx + R * Math.cos(th);
    const y = Cy + R * Math.sin(th);
    // Right-center of card faces the orb (along radius)
    const ax = x + CARD_GAP_X * Math.cos(th);
    const ay = y + CARD_GAP_X * Math.sin(th);
    const tilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, theta));
    const slots = Math.min(3, Math.abs(i - state.scrollIndex));
    const scale = 1 - (1 - 0.88) * (slots / 3);
    const opacity = 1 - (1 - 0.4) * (slots / 3);
    return { theta, th, ax, ay, tilt, scale, opacity, focused: Math.abs(i - state.scrollIndex) < 0.5 };
  }

  function visibleRange() {
    const half = Math.ceil(FAN_HALF / dTheta) + VIS_BUFFER;
    const center = Math.round(state.scrollIndex);
    return [
      Math.max(0, center - half),
      Math.min(clips.length - 1, center + half),
    ];
  }

  function acquire() {
    let el = pool.pop();
    if (el) return el;
    el = document.createElement("button");
    el.type = "button";
    el.className = "clipCard";
    el.innerHTML =
      '<span class="glyph"></span><span class="content"></span><span class="ts"></span><span class="pin" hidden>📌</span>';
    el.style.willChange = "transform, opacity";
    cardsLayer.appendChild(el);
    return el;
  }

  function cardSize(clip) {
    if (clip?.kind === "image") return { w: PHOTO_W, h: PHOTO_H };
    return { w: CARD_W, h: ITEM_H };
  }

  /** Offline-safe portrait preview; unique per seed so tiles don’t look identical. */
  function photoPreviewDataUri(seed) {
    const palettes = [
      ["#7eb6d9", "#d9e8f2", "#3d6b4f", "#c4a574"],
      ["#f0b27a", "#f7e2c8", "#6b4f3a", "#8aa6b8"],
      ["#9b8ec4", "#e4dff2", "#4a5568", "#d4a5a5"],
      ["#6ec1b0", "#d5f0ea", "#2f4858", "#e8c39e"],
      ["#e08a6b", "#f5d6c8", "#3e4a3d", "#a8b5a0"],
    ];
    const [sky, haze, ground, accent] = palettes[seed % palettes.length];
    const sunX = 28 + (seed * 17) % 50;
    const sunY = 28 + (seed * 11) % 36;
    const hill = 58 + (seed * 13) % 18;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="310" viewBox="0 0 200 310">
      <defs>
        <linearGradient id="sky${seed}" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="${sky}"/><stop offset="1" stop-color="${haze}"/>
        </linearGradient>
        <linearGradient id="land${seed}" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="${ground}"/><stop offset="1" stop-color="${accent}"/>
        </linearGradient>
      </defs>
      <rect width="200" height="310" fill="url(#sky${seed})"/>
      <circle cx="${sunX}" cy="${sunY}" r="22" fill="#ffe8a3" opacity="0.9"/>
      <path d="M0 ${hill + 40} Q50 ${hill} 100 ${hill + 28} T200 ${hill + 20} V310 H0 Z" fill="url(#land${seed})"/>
      <rect x="0" y="0" width="200" height="310" fill="none" stroke="#000" stroke-opacity="0.06"/>
    </svg>`;
    return "data:image/svg+xml," + encodeURIComponent(svg);
  }

  function release(el) {
    el.style.visibility = "hidden";
    el.style.pointerEvents = "none";
    pool.push(el);
  }

  function glyphFor(kind) {
    if (kind === "link") return "🔗";
    if (kind === "image") return "🖼";
    if (kind === "code") return "</>";
    return "¶";
  }

  function shortTs(t) {
    const d = Date.now() - t;
    if (d < 60_000) return "now";
    if (d < 3_600_000) return `${Math.round(d / 60_000)}m`;
    if (d < 86_400_000) return `${Math.round(d / 3_600_000)}h`;
    return new Date(t).toLocaleDateString(undefined, { weekday: "short" });
  }

  function bubbleLabel(t) {
    const now = new Date();
    const d = new Date(t);
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayDiff = Math.round((startToday - startThat) / 86400000);
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (dayDiff === 0) return `Today · ${time}`;
    if (dayDiff === 1) return `Yesterday · ${time}`;
    if (dayDiff < 7) {
      return `${d.toLocaleDateString(undefined, { weekday: "short" })} · ${time}`;
    }
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function dayKey(t) {
    const d = new Date(t);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }

  function fillCard(el, clip, i) {
    el.dataset.index = String(i);
    el.style.visibility = "visible";
    el.style.pointerEvents = "auto";
    const { w, h } = cardSize(clip);
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.classList.toggle("pinned", !!clip.pinned);
    el.classList.toggle("isImage", clip.kind === "image");
    el.classList.toggle("isLink", clip.kind === "link");
    el.classList.toggle("isCode", clip.kind === "code");
    const glyph = el.querySelector(".glyph");
    glyph.textContent = clip.kind === "image" ? "" : glyphFor(clip.kind);
    glyph.hidden = clip.kind === "image";
    el.querySelector(".pin").hidden = !clip.pinned;
    el.querySelector(".ts").textContent = shortTs(clip.t);
    const content = el.querySelector(".content");
    content.className = "content";
    if (clip.kind === "image") {
      content.innerHTML = "";
      const img = document.createElement("img");
      img.alt = "Photo preview";
      img.className = "thumb";
      img.loading = "lazy";
      content.classList.add("shimmer");
      const fallback = photoPreviewDataUri(i);
      img.onload = () => content.classList.remove("shimmer");
      img.onerror = () => {
        if (img.dataset.fell !== "1") {
          img.dataset.fell = "1";
          img.src = fallback;
          return;
        }
        content.classList.remove("shimmer");
      };
      // Show a painted preview immediately; swap to remote thumb when it loads
      img.src = fallback;
      if (clip.thumb) {
        const remote = new Image();
        remote.onload = () => {
          img.src = clip.thumb;
        };
        remote.src = clip.thumb;
      }
      content.appendChild(img);
    } else if (clip.kind === "link") {
      content.classList.add("linkish");
      content.innerHTML = `<strong>${escapeHtml(clip.domain || "link")}</strong><span>${escapeHtml(clip.title || clip.text)}</span>`;
    } else if (clip.kind === "code") {
      content.classList.add("codeish");
      content.textContent = clip.text;
    } else {
      content.textContent = clip.text;
    }
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function syncCards() {
    const [a, b] = visibleRange();
    const keep = new Set();
    for (let i = a; i <= b; i++) {
      keep.add(i);
      let el = active.get(i);
      if (!el) {
        el = acquire();
        fillCard(el, clips[i], i);
        active.set(i, el);
      }
      const p = cardPose(i);
      const { w, h } = cardSize(clips[i]);
      // Place so right-center sits at (ax, ay), then rotate about that edge
      const tx = p.ax - w;
      const ty = p.ay - h / 2;
      const deg = (p.tilt * 180) / Math.PI;
      el.style.transform = `translate3d(${tx}px, ${ty}px, 0) rotate(${deg}deg) scale(${p.scale})`;
      el.style.opacity = String(p.opacity);
      el.style.zIndex = String(p.focused ? 8 : Math.max(1, 6 - Math.round(Math.abs(i - state.scrollIndex))));
      el.classList.toggle("focused", p.focused);
      el.tabIndex = p.focused ? 0 : -1;
    }
    for (const [i, el] of active) {
      if (!keep.has(i)) {
        release(el);
        active.delete(i);
      }
    }
    // Ensure more data near end (paged)
    if (b > clips.length - PAGE_NEAR && !debug10k) {
      // already seeded 500; no-op for mock
    }
  }

  function syncTicks() {
    const g = document.getElementById("ticks");
    if (!g) return;
    g.innerHTML = "";
    const [a, b] = visibleRange();
    let prevDay = "";
    for (let i = a; i <= b; i++) {
      const clip = clips[i];
      const theta = (i - state.scrollIndex) * dTheta;
      const th = theta + FOCUS_OFFSET;
      const x0 = Cx + (RING_R - 4) * Math.cos(th);
      const y0 = Cy + (RING_R - 4) * Math.sin(th);
      const day = dayKey(clip.t);
      const long = day !== prevDay;
      prevDay = day;
      const len = long ? 10 : 5;
      const x1 = Cx + (RING_R + len) * Math.cos(th);
      const y1 = Cy + (RING_R + len) * Math.sin(th);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", x0);
      line.setAttribute("y1", y0);
      line.setAttribute("x2", x1);
      line.setAttribute("y2", y1);
      line.setAttribute("stroke", long ? LIGHT.ink : LIGHT.muted);
      line.setAttribute("stroke-opacity", long ? "0.45" : "0.28");
      line.setAttribute("stroke-width", long ? "1.5" : "1");
      g.appendChild(line);
    }
    const latest = document.getElementById("endLatest");
    const oldest = document.getElementById("endOldest");
    if (latest) latest.style.opacity = state.scrollIndex < 0.2 ? "1" : "0";
    if (oldest) oldest.style.opacity = state.scrollIndex > clips.length - 1.2 ? "1" : "0";
  }

  function syncBubble() {
    const i = nearestSnap(state.scrollIndex);
    const clip = clips[i];
    if (!clip) return;
    const label = bubbleLabel(clip.t);
    bubble.textContent = label;
    live.textContent = label;
    const fx = Cx + R * Math.cos(FOCUS_OFFSET);
    const fy = Cy + R * Math.sin(FOCUS_OFFSET);
    bubble.style.left = `${fx}px`;
    bubble.style.top = `${fy}px`;
    const show = state.moving || state.dragging || state.scrubbing || Date.now() < state.moveUntil;
    bubble.classList.toggle("on", show && state.open);
  }

  function markMoving() {
    state.moving = true;
    state.moveUntil = Date.now() + 900;
  }

  // ─── RAF loop ──────────────────────────────────────────────────────
  function frame() {
    if (!state.dragging && !state.scrubbing) {
      if (Math.abs(state.velocity) > SNAP_EPS) {
        state.scrollIndex = clampIndex(state.scrollIndex + state.velocity);
        state.velocity *= FRICTION;
        markMoving();
        if (Math.abs(state.velocity) <= SNAP_EPS) {
          state.velocity = 0;
          state.scrollIndex = nearestSnap(state.scrollIndex);
        }
      } else if (state.scrollIndex !== nearestSnap(state.scrollIndex) && !state.dragging) {
        const target = nearestSnap(state.scrollIndex);
        state.scrollIndex += (target - state.scrollIndex) * 0.22;
        if (Math.abs(target - state.scrollIndex) < 0.001) state.scrollIndex = target;
      }
      // rubber visual already via clampIndex soft range; snap soft ends
      if (state.scrollIndex < 0 && Math.abs(state.velocity) < 0.01) {
        state.scrollIndex += (0 - state.scrollIndex) * 0.2;
      }
      const max = Math.max(0, clips.length - 1);
      if (state.scrollIndex > max && Math.abs(state.velocity) < 0.01) {
        state.scrollIndex += (max - state.scrollIndex) * 0.2;
      }
    }
    if (state.open) {
      readOrbCenter();
      syncCards();
      syncTicks();
      syncBubble();
      layoutRingPath();
    }
    if (Date.now() > state.moveUntil) state.moving = false;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ─── Input ─────────────────────────────────────────────────────────
  let ptr = null;

  function onDown(e, mode) {
    if (!state.open) return;
    const y = e.clientY;
    ptr = {
      id: e.pointerId,
      y,
      startY: y,
      startIndex: state.scrollIndex,
      mode, // "wheel" | "scrub"
      moved: false,
      longTimer: null,
      longFired: false,
      targetIndex: e.target?.closest?.(".clipCard")?.dataset?.index,
    };
    stage.setPointerCapture?.(e.pointerId);
    state.velocity = 0;
    if (mode === "wheel") {
      state.dragging = true;
      ptr.longTimer = setTimeout(() => {
        if (ptr && !ptr.moved && ptr.targetIndex != null) {
          ptr.longFired = true;
          openSheet(Number(ptr.targetIndex));
        }
      }, LONG_MS);
    } else {
      state.scrubbing = true;
    }
    markMoving();
  }

  function onMove(e) {
    if (!ptr || ptr.id !== e.pointerId) return;
    const dy = e.clientY - ptr.y;
    const total = e.clientY - ptr.startY;
    if (Math.abs(total) > TAP_PX) {
      ptr.moved = true;
      clearTimeout(ptr.longTimer);
    }
    const gain = ptr.mode === "scrub" ? RING_GAIN : 1;
    const dIndex = (dy / (ITEM_H + GAP)) * gain;
    // theta increases downward; drag down -> older (higher index)
    state.scrollIndex = clampIndex(state.scrollIndex + dIndex);
    state.velocity = dIndex;
    ptr.y = e.clientY;
    markMoving();
  }

  function onUp(e) {
    if (!ptr || ptr.id !== e.pointerId) return;
    clearTimeout(ptr.longTimer);
    const wasTap = !ptr.moved && !ptr.longFired && ptr.mode === "wheel";
    const idx = ptr.targetIndex;
    state.dragging = false;
    state.scrubbing = false;
    if (wasTap && idx != null) {
      copyClip(Number(idx));
    } else {
      // keep velocity for inertia; already set
    }
    ptr = null;
    markMoving();
  }

  stage.addEventListener("pointerdown", (e) => {
    if (e.target.closest("#ringHit")) onDown(e, "scrub");
    else onDown(e, "wheel");
  });
  stage.addEventListener("pointermove", onMove);
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onUp);

  stage.addEventListener(
    "wheel",
    (e) => {
      if (!state.open) return;
      e.preventDefault();
      state.scrollIndex = clampIndex(state.scrollIndex + e.deltaY / (ITEM_H + GAP));
      state.velocity = e.deltaY / (ITEM_H + GAP) * 0.2;
      markMoving();
    },
    { passive: false },
  );

  window.addEventListener("keydown", (e) => {
    if (!state.open) return;
    if (e.key === "ArrowDown" || e.key === "PageDown") {
      e.preventDefault();
      state.scrollIndex = clampIndex(nearestSnap(state.scrollIndex) + (e.key === "PageDown" ? 5 : 1));
      markMoving();
    }
    if (e.key === "ArrowUp" || e.key === "PageUp") {
      e.preventDefault();
      state.scrollIndex = clampIndex(nearestSnap(state.scrollIndex) - (e.key === "PageUp" ? 5 : 1));
      markMoving();
    }
    if (e.key === "Enter" || e.key === " ") {
      const el = document.activeElement;
      if (el?.classList?.contains("clipCard")) {
        e.preventDefault();
        copyClip(Number(el.dataset.index));
      }
    }
    if (e.key === "Escape") setOpen(false);
  });

  // ─── Copy / sheet ──────────────────────────────────────────────────
  function copyClip(i) {
    const clip = clips[i];
    if (!clip) return;
    const el = active.get(i);
    if (el) {
      el.classList.add("press");
      setTimeout(() => el.classList.remove("press"), 140);
    }
    const text = clip.kind === "link" ? clip.text : clip.text || clip.title || "";
    const done = () => {
      // Match CaptureBubbleService: text → IME paste toast; else copy
      showToast(clip.kind === "image" ? "Copied — long-press to paste" : "Pasted");
      try {
        navigator.vibrate?.(8);
      } catch (_) {}
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {
        document.execCommand("insertText", false, text);
        done();
      });
    } else {
      field.focus();
      document.execCommand("insertText", false, text);
      done();
    }
  }

  function openSheet(i) {
    const clip = clips[i];
    if (!clip) return;
    closeCaptureMenu();
    sheet.dataset.index = String(i);
    sheet.classList.add("on");
  }
  function closeSheet() {
    sheet.classList.remove("on");
  }

  function openCaptureMenu() {
    setOpen(false);
    if (!captureMenu) return;
    // Park menu near the orb like the Android expanded Capture panel
    const left = Math.max(12, Math.min(W - 212, orbLeft + ORB_SIZE - 200));
    const top = Math.max(12, Math.min(H - 320, orbTop + ORB_SIZE + 8));
    captureMenu.style.left = `${left}px`;
    captureMenu.style.right = "auto";
    captureMenu.style.top = `${top}px`;
    captureMenu.classList.add("on");
  }
  function closeCaptureMenu() {
    captureMenu?.classList.remove("on");
  }

  sheet?.addEventListener("click", (e) => {
    const act = e.target.dataset?.act;
    const i = Number(sheet.dataset.index);
    const clip = clips[i];
    if (act === "copy") {
      closeSheet();
      copyClip(i);
    } else if (act === "keep") {
      closeSheet();
      setOpen(false);
      showToast(clip?.kind === "link" ? "Opening Capture… Link" : "Opening Capture… Note");
    } else if (act === "delete") {
      clips.splice(i, 1);
      active.forEach((el) => release(el));
      active.clear();
      state.scrollIndex = clampIndex(state.scrollIndex);
      closeSheet();
    } else if (act === "cancel") closeSheet();
  });

  captureMenu?.addEventListener("click", (e) => {
    const cap = e.target.dataset?.cap;
    if (!cap) return;
    closeCaptureMenu();
    if (cap === "clipboard") {
      setOpen(true);
      return;
    }
    if (cap === "collapse") return;
    showToast(`Capture · ${cap}`);
  });

  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add("on");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toast.classList.remove("on"), 1200);
  }

  // ─── Open / close ──────────────────────────────────────────────────
  function setOpen(next) {
    state.open = next;
    phone.classList.toggle("wheel-open", next);
    dim.classList.toggle("on", next);
    stage.classList.toggle("on", next);
    if (next) {
      closeCaptureMenu();
      phone.classList.remove("bubble-off");
      state.scrollIndex = 0;
      state.velocity = 0;
      measure();
      layoutRingPath();
      const arc = document.getElementById("ringArc");
      if (arc && !state.reducedMotion) {
        const len = arc.getTotalLength?.() || 800;
        arc.style.strokeDashoffset = String(len);
        requestAnimationFrame(() => {
          arc.style.transition = "stroke-dashoffset 500ms ease";
          arc.style.strokeDashoffset = "0";
        });
      }
      markMoving();
    } else {
      closeSheet();
      bubble.classList.remove("on");
      active.forEach((el) => release(el));
      active.clear();
    }
  }

  function dismissBubble() {
    setOpen(false);
    closeCaptureMenu();
    phone.classList.add("bubble-off");
    showToast("Bubble off");
  }

  function restoreBubble() {
    phone.classList.remove("bubble-off");
    placeOrbDefault();
    showToast("Bubble on");
  }

  // Orb: drag to move (wheel center follows); tap = clipboard; long-press = Capture
  // Drag past ~75% screen height dismisses — same as CaptureBubbleService.
  let orbPtr = null;
  orb.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    e.preventDefault();
    orb.setPointerCapture(e.pointerId);
    orbPtr = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: orbLeft,
      origTop: orbTop,
      moved: false,
      longTimer: setTimeout(() => {
        if (orbPtr && !orbPtr.moved) {
          orbPtr.longFired = true;
          openCaptureMenu();
        }
      }, LONG_MS),
      longFired: false,
    };
  });
  orb.addEventListener("pointermove", (e) => {
    if (!orbPtr || orbPtr.id !== e.pointerId) return;
    const dx = e.clientX - orbPtr.startX;
    const dy = e.clientY - orbPtr.startY;
    if (Math.abs(dx) > TAP_PX || Math.abs(dy) > TAP_PX) {
      orbPtr.moved = true;
      clearTimeout(orbPtr.longTimer);
    }
    if (!orbPtr.moved) return;
    orbLeft = orbPtr.origLeft + dx;
    orbTop = orbPtr.origTop + dy;
    clampOrb();
    syncOrbDom();
    readOrbCenter();
    if (state.open) {
      applyMask();
      layoutRingPath();
    }
  });
  orb.addEventListener("pointerup", (e) => {
    if (!orbPtr || orbPtr.id !== e.pointerId) return;
    clearTimeout(orbPtr.longTimer);
    const wasTap = !orbPtr.moved && !orbPtr.longFired;
    const dropHide = orbPtr.moved && orbTop > H * 0.75;
    orbPtr = null;
    if (dropHide) {
      dismissBubble();
      return;
    }
    if (wasTap) setOpen(!state.open);
  });
  orb.addEventListener("pointercancel", () => {
    if (orbPtr) clearTimeout(orbPtr.longTimer);
    orbPtr = null;
  });
  dim.addEventListener("click", () => {
    closeCaptureMenu();
    setOpen(false);
  });

  document.getElementById("restoreBubble")?.addEventListener("click", restoreBubble);

  document.getElementById("dbg10k")?.addEventListener("click", () => {
    debug10k = !debug10k;
    clips = seedClips(debug10k ? 10000 : 500, debug10k ? 400 : 45);
    active.forEach((el) => release(el));
    active.clear();
    state.scrollIndex = 0;
    showToast(debug10k ? "10,000 clips" : "500 clips");
  });

  window.addEventListener("resize", () => {
    measure();
    if (state.open) syncCards();
  });

  measure();
  function setOrbPosition(left, top) {
    orbLeft = left;
    orbTop = top;
    orbPlaced = true;
    clampOrb();
    syncOrbDom();
    readOrbCenter();
    applyMask();
    layoutRingPath();
    if (state.open) {
      syncCards();
      syncTicks();
      syncBubble();
    }
  }

  // Expose for QA
  window.__clipboardWheel = {
    state,
    get clips() {
      return clips;
    },
    constants: () => ({ R, CARD_W, ITEM_H, PHOTO_W, PHOTO_H, GAP, FRICTION, RING_GAIN, dTheta, Cx, Cy, orbLeft, orbTop }),
    setOpen,
    setOrbPosition,
  };
})();
