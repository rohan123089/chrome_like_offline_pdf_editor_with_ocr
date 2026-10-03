/**
 * The Ctrl+F bar: one floating box for whatever is on screen (a PDF, a rendered note, the note
 * editor). Each surface supplies a provider; the bar owns only the input, the count and the keys.
 *
 * provider: {
 *   run(query, report): void | Promise<void>,   // search and show the first match
 *   step(dir, report): void,                    // dir = 1 | -1
 *   clear(): void,                              // remove highlights
 *   close?(): void,                             // the bar closed (e.g. select the match in an editor)
 * }
 * report({ current, total, pending }): current is 0-based, -1 for none.
 */

const DEBOUNCE_MS = 120;

export function createFindBar({ root, input, count, prevBtn, nextBtn, closeBtn }) {
  let provider = null;
  let owner = "";
  let anchor = null;
  let timer = 0;
  let ranQuery = null;
  let last = { current: -1, total: 0, pending: false };

  function report(next = {}) {
    last = { current: -1, total: 0, pending: false, ...next };
    const hasQuery = Boolean(input.value.trim());
    count.textContent = hasQuery ? `${last.total ? last.current + 1 : 0}/${last.total}${last.pending ? "…" : ""}` : "";
    root.classList.toggle("noMatch", hasQuery && !last.total && !last.pending);
    prevBtn.disabled = nextBtn.disabled = !last.total;
  }

  function position() {
    if (root.hidden || !anchor?.isConnected) return;
    const r = anchor.getBoundingClientRect();
    root.style.top = `${Math.max(8, Math.round(r.top + 10))}px`;
    root.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right + 22))}px`;
  }

  function exec() {
    clearTimeout(timer);
    timer = 0;
    ranQuery = input.value;
    if (!provider) return;
    if (!ranQuery.trim()) {
      provider.clear();
      report();
      return;
    }
    Promise.resolve(provider.run(ranQuery, report)).catch(() => report());
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(exec, DEBOUNCE_MS);
  }

  /**
   * @param {object} nextProvider
   * @param {{ owner?: string, anchor?: HTMLElement, query?: string | null }} [opts]
   */
  function open(nextProvider, { owner: nextOwner = "", anchor: nextAnchor = null, query = null } = {}) {
    const switching = provider !== nextProvider;
    if (provider && switching) provider.clear();
    provider = nextProvider;
    owner = nextOwner;
    anchor = nextAnchor || anchor;
    root.hidden = false;
    position();
    const changed = query != null && query !== input.value;
    if (changed) input.value = query;
    input.focus();
    input.select();
    if (switching || changed || ranQuery !== input.value) exec();
  }

  /** Same surface, new content or a new provider (e.g. note switched to edit mode): search again. */
  function swap(nextProvider) {
    if (!provider) return;
    if (nextProvider && nextProvider !== provider) {
      provider.clear();
      provider = nextProvider;
    }
    exec();
  }

  function step(dir) {
    if (!provider) return;
    if (timer || ranQuery !== input.value) {
      exec();
      return;
    }
    if (last.total) provider.step(dir, report);
  }

  function close() {
    if (!provider && root.hidden) return;
    clearTimeout(timer);
    timer = 0;
    const p = provider;
    provider = null;
    owner = "";
    ranQuery = null;
    root.hidden = true;
    p?.close?.();
    p?.clear();
    report();
  }

  function closeIf(which) {
    if (provider && owner === which) close();
  }

  input.addEventListener("input", schedule);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target !== input) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  prevBtn.addEventListener("click", () => step(-1));
  nextBtn.addEventListener("click", () => step(1));
  closeBtn.addEventListener("click", close);
  window.addEventListener("resize", position);
  report();

  return {
    open,
    swap,
    step,
    close,
    closeIf,
    position,
    isOpen: () => Boolean(provider),
    get owner() {
      return owner;
    },
    get provider() {
      return provider;
    },
    get query() {
      return input.value;
    },
  };
}
