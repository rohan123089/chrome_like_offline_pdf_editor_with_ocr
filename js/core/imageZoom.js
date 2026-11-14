/**
 * Full-window picture viewer for notes. Click opens the picture as large as the
 * window allows; scroll or the buttons zoom further, and drag pans.
 */

function button(label, title) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "imgZoomBtn";
  b.textContent = label;
  b.title = title;
  b.setAttribute("aria-label", title);
  return b;
}

/** Opens `src` over the page. A second call replaces the one already open. */
export function openImageZoom(src, alt = "") {
  if (!src || typeof document === "undefined") return;
  document.querySelector(".imgZoom")?.remove();
  const shade = document.createElement("div");
  shade.className = "imgZoom";
  shade.tabIndex = -1;
  const img = document.createElement("img");
  img.src = src;
  img.alt = alt || "Enlarged picture";
  img.draggable = false;
  const bar = document.createElement("div");
  bar.className = "imgZoomBar";
  const zoomOut = button("−", "Zoom out");
  const zoomLabel = document.createElement("span");
  zoomLabel.className = "imgZoomPct";
  const zoomIn = button("+", "Zoom in");
  const fit = button("Fit", "Fit to the window");
  const closeBtn = button("Close", "Close");
  const hint = document.createElement("span");
  hint.className = "imgZoomHint";
  hint.textContent = "Scroll to zoom · drag to move";
  bar.append(zoomOut, zoomLabel, zoomIn, fit, hint, closeBtn);
  shade.append(img, bar);

  let scale = 1;
  let x = 0;
  let y = 0;
  const apply = () => {
    img.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  };
  const zoomBy = (factor, clientX, clientY) => {
    const next = Math.min(12, Math.max(0.2, scale * factor));
    const cx = (clientX ?? innerWidth / 2) - innerWidth / 2 - x;
    const cy = (clientY ?? innerHeight / 2) - innerHeight / 2 - y;
    x -= cx * (next / scale - 1);
    y -= cy * (next / scale - 1);
    scale = next;
    apply();
  };
  const reset = () => {
    scale = 1;
    x = 0;
    y = 0;
    apply();
  };
  const close = () => {
    shade.remove();
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomBy(1.25);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomBy(1 / 1.25);
    } else if (event.key === "0") {
      event.preventDefault();
      reset();
    }
  };

  zoomOut.addEventListener("click", (event) => {
    event.stopPropagation();
    zoomBy(1 / 1.25);
  });
  zoomIn.addEventListener("click", (event) => {
    event.stopPropagation();
    zoomBy(1.25);
  });
  fit.addEventListener("click", (event) => {
    event.stopPropagation();
    reset();
  });
  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    close();
  });
  shade.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoomBy(Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
    },
    { passive: false },
  );
  let drag = null;
  shade.addEventListener("pointerdown", (event) => {
    if (bar.contains(event.target)) return;
    if (event.target !== img) return close();
    drag = { px: event.clientX, py: event.clientY, x, y };
    shade.setPointerCapture(event.pointerId);
    shade.classList.add("is-dragging");
  });
  shade.addEventListener("pointermove", (event) => {
    if (!drag) return;
    x = drag.x + event.clientX - drag.px;
    y = drag.y + event.clientY - drag.py;
    apply();
  });
  const end = () => {
    drag = null;
    shade.classList.remove("is-dragging");
  };
  shade.addEventListener("pointerup", end);
  shade.addEventListener("pointercancel", end);
  img.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    reset();
  });
  document.addEventListener("keydown", onKey, true);
  document.body.append(shade);
  apply();
  shade.focus();
}
