/**
 * Note-local slash commands. The matching helpers are DOM-free so their trigger and filtering
 * rules can be tested in Node; createNoteSlashPalette owns only the small caret palette.
 */

export const NOTE_SLASH_COMMANDS = Object.freeze([
  { name: "h1", label: "Heading 1", hint: "Large section heading", action: "heading", value: 1, keywords: "heading title" },
  { name: "h2", label: "Heading 2", hint: "Section heading", action: "heading", value: 2, keywords: "heading subtitle" },
  { name: "h3", label: "Heading 3", hint: "Subsection heading", action: "heading", value: 3, keywords: "heading subtitle" },
  { name: "h4", label: "Heading 4", hint: "Small heading", action: "heading", value: 4, keywords: "heading subtitle" },
  { name: "promote", label: "Promote heading", hint: "Add one heading level", action: "promote", keywords: "heading level up" },
  { name: "demote", label: "Demote heading", hint: "Remove one heading level", action: "demote", keywords: "heading level down" },
  { name: "split", label: "Split heading to note", hint: "Move this heading section into a new note", action: "split-heading", keywords: "extract section child note" },
  { name: "bullet", label: "Bulleted list", hint: "Start a bullet list", action: "list", value: "bullet", keywords: "unordered list" },
  { name: "number", label: "Numbered list", hint: "Start a numbered list", action: "list", value: "numbered", keywords: "ordered list" },
  { name: "task", label: "Task", hint: "Start a task list", action: "list", value: "task", keywords: "todo checkbox list" },
  { name: "quote", label: "Quote", hint: "Start a block quote", action: "list", value: "quote", keywords: "blockquote" },
  { name: "link", label: "Link", hint: "Insert a Markdown link", action: "link", keywords: "url markdown" },
  { name: "wikilink", label: "Wikilink", hint: "Link to another note", action: "wikilink", keywords: "note internal link" },
  { name: "callout", label: "Callout", hint: "Insert a note callout", action: "callout", keywords: "admonition note" },
  { name: "code", label: "Code", hint: "Insert inline code", action: "code", keywords: "monospace fence" },
  { name: "type", label: "Note type", hint: "Set what kind of note this is (plan, resume…)", action: "note-type", keywords: "kind property frontmatter template resume bibliography plan" },
]);

/**
 * Return the slash token ending at `pos`, but only when "/" starts a whitespace-delimited token.
 * A space after the query ends the palette, leaving normal Markdown text untouched.
 */
export function slashTokenAt(text, pos) {
  const source = String(text || "");
  if (!Number.isInteger(pos) || pos < 0 || pos > source.length) return null;
  const lineStart = pos === 0 ? 0 : source.lastIndexOf("\n", pos - 1) + 1;
  const before = source.slice(lineStart, pos);
  const match = /(?:^|[ \t])\/([a-z0-9-]*)$/i.exec(before);
  if (!match) return null;
  const query = match[1];
  const from = pos - query.length - 1;
  return { from, to: pos, query };
}

/** Name prefixes first, then label/keyword word prefixes, preserving command order. */
export function filterNoteSlashCommands(query, commands = NOTE_SLASH_COMMANDS) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [...commands];
  const prefix = [];
  const related = [];
  for (const command of commands) {
    const name = command.name.toLowerCase();
    if (name.startsWith(q)) prefix.push(command);
    else {
      const words = `${command.label} ${command.keywords || ""}`.toLowerCase().split(/[^a-z0-9]+/);
      if (words.some((word) => word.startsWith(q))) related.push(command);
    }
  }
  return [...prefix, ...related];
}

function makeElement(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "text") node.textContent = value;
    else if (value != null) node.setAttribute(key, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

export function createNoteSlashPalette({ parent, view, onPick }) {
  const palette = makeElement("div", {
    class: "noteSlashPalette",
    role: "listbox",
    "aria-label": "Note commands",
    hidden: "",
  });
  parent.append(palette);

  let token = null;
  let items = [];
  let index = 0;
  let dismissed = "";
  let positionFrame = 0;

  const signature = (value) => (value ? `${value.from}:${value.to}:${value.query}` : "");

  function hide({ dismiss = false } = {}) {
    if (dismiss && token) dismissed = signature(token);
    token = null;
    items = [];
    index = 0;
    palette.hidden = true;
    palette.replaceChildren();
    cancelAnimationFrame(positionFrame);
    positionFrame = 0;
  }

  function position() {
    positionFrame = 0;
    if (palette.hidden || !token) return;
    const caret = view.coordsAtPos(token.to, -1);
    if (!caret) return hide();
    const hostRect = parent.getBoundingClientRect();
    const scrollRect = view.scrollDOM.getBoundingClientRect();
    const gap = 6;
    const pad = 6;
    const leftEdge = Math.max(hostRect.left, scrollRect.left) + pad;
    const rightEdge = Math.min(hostRect.right, scrollRect.right) - pad;
    const topEdge = Math.max(hostRect.top, scrollRect.top) + pad;
    const bottomEdge = Math.min(hostRect.bottom, scrollRect.bottom) - pad;
    const left = Math.max(leftEdge, Math.min(caret.left, rightEdge - palette.offsetWidth));
    const below = caret.bottom + gap;
    const top = below + palette.offsetHeight <= bottomEdge ? below : Math.max(topEdge, caret.top - palette.offsetHeight - gap);
    palette.style.left = `${Math.round(left - hostRect.left)}px`;
    palette.style.top = `${Math.round(top - hostRect.top)}px`;
  }

  function schedulePosition() {
    cancelAnimationFrame(positionFrame);
    positionFrame = requestAnimationFrame(position);
  }

  function render() {
    palette.hidden = false;
    palette.replaceChildren(
      ...items.map((command, itemIndex) => {
        const button = makeElement(
          "button",
          {
            type: "button",
            class: `noteSlashItem${itemIndex === index ? " active" : ""}`,
            role: "option",
            "aria-selected": itemIndex === index ? "true" : "false",
          },
          makeElement("span", { class: "noteSlashName", text: `/${command.name}` }),
          makeElement("span", { class: "noteSlashLabel", text: command.label }),
          makeElement("span", { class: "noteSlashHint", text: command.hint }),
        );
        button.addEventListener("mousedown", (event) => {
          event.preventDefault();
          pick(itemIndex);
        });
        return button;
      }),
    );
    schedulePosition();
  }

  function update(nextView = view) {
    const selection = nextView.state.selection.main;
    let next = null;
    if (nextView.hasFocus && !nextView.state.readOnly && nextView.state.selection.ranges.length === 1 && selection.empty) {
      // Only the current line can hold a slash token — never stringify the whole note.
      const line = nextView.state.doc.lineAt(selection.head);
      const prefix = nextView.state.sliceDoc(line.from, selection.head);
      const hit = slashTokenAt(prefix, prefix.length);
      if (hit) next = { from: hit.from + line.from, to: selection.head, query: hit.query };
    }
    const nextSignature = signature(next);
    if (!next || nextSignature === dismissed) return hide();
    if (nextSignature !== signature(token)) dismissed = "";
    const matches = filterNoteSlashCommands(next.query);
    if (!matches.length) return hide();
    token = next;
    items = matches;
    index = Math.min(index, items.length - 1);
    render();
  }

  function pick(itemIndex = index) {
    const command = items[itemIndex];
    const pickedToken = token;
    if (!command || !pickedToken) return false;
    hide();
    dismissed = "";
    onPick(command, pickedToken);
    return true;
  }

  function onKeyDown(event) {
    if (palette.hidden || !items.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowDown" ? 1 : -1;
      index = (index + step + items.length) % items.length;
      render();
      palette.children[index]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      pick();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide({ dismiss: true });
    }
  }

  function onDocumentMouseDown(event) {
    if (!palette.hidden && !palette.contains(event.target)) hide({ dismiss: true });
  }

  view.dom.addEventListener("keydown", onKeyDown, true);
  view.scrollDOM.addEventListener("scroll", schedulePosition, { passive: true });
  window.addEventListener("resize", schedulePosition);
  document.addEventListener("mousedown", onDocumentMouseDown, true);

  return {
    update,
    close: () => hide({ dismiss: true }),
    destroy() {
      hide();
      view.dom.removeEventListener("keydown", onKeyDown, true);
      view.scrollDOM.removeEventListener("scroll", schedulePosition);
      window.removeEventListener("resize", schedulePosition);
      document.removeEventListener("mousedown", onDocumentMouseDown, true);
      palette.remove();
    },
  };
}
