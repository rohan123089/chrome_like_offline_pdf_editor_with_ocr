/**
 * Shared Ask progress strip: step list + optional Cancel hook.
 * Used by AI panel Ask and Home Ask.
 */

/**
 * @param {HTMLElement|null} host
 * @returns {{
 *   reset: () => void,
 *   step: (s: { step?: string, detail?: string }) => void,
 *   setCancel: (fn: (() => void)|null) => void,
 *   destroy: () => void,
 * }}
 */
export function mountAskProgress(host) {
  if (!host) {
    return { reset() {}, step() {}, setCancel() {}, destroy() {} };
  }
  let list = host.querySelector(".askSteps");
  if (!list) {
    list = document.createElement("ol");
    list.className = "askSteps";
    list.setAttribute("aria-label", "Ask steps");
    host.append(list);
  }
  let cancelBtn = host.querySelector(".askCancelBtn");
  if (!cancelBtn) {
    cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "askCancelBtn linkBtn";
    cancelBtn.hidden = true;
    cancelBtn.textContent = "Cancel";
    host.append(cancelBtn);
  }
  let onCancel = null;
  cancelBtn.onclick = () => onCancel?.();

  function reset() {
    if (typeof list.replaceChildren === "function") list.replaceChildren();
    else while (list.firstChild) list.removeChild(list.firstChild);
    list.hidden = true;
    cancelBtn.hidden = true;
  }

  function step(s) {
    const label = [s?.step, s?.detail].filter(Boolean).join(": ");
    if (!label) return;
    list.hidden = false;
    const li = document.createElement("li");
    li.textContent = label;
    list.append(li);
    const kids = list.children || list.childNodes || [];
    while (kids.length > 8) {
      const first = list.firstChild;
      if (!first) break;
      if (typeof first.remove === "function") first.remove();
      else list.removeChild(first);
    }
  }

  function setCancel(fn) {
    onCancel = typeof fn === "function" ? fn : null;
    cancelBtn.hidden = !onCancel;
  }

  function destroy() {
    reset();
    setCancel(null);
  }

  return { reset, step, setCancel, destroy };
}
