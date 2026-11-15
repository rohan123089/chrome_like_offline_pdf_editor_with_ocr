/**
 * Global, document-only Focus mode. This deliberately does not enter fullscreen.
 */

export const FOCUS_CLASS = "focusMode";

function defaultBody() {
  return globalThis.document?.body || null;
}

export function canFocus(body = defaultBody()) {
  if (!body?.classList) return false;
  return body.classList.contains("note-doc-open")
    || (body.classList.contains("has-doc") && !body.classList.contains("libraryHome"));
}

export function isOn(body = defaultBody()) {
  return Boolean(body?.classList?.contains(FOCUS_CLASS));
}

export function apply(enabled, body = defaultBody()) {
  if (!body?.classList) return false;
  const next = Boolean(enabled) && canFocus(body);
  body.classList.toggle(FOCUS_CLASS, next);
  return next;
}

export function set(enabled, body = defaultBody()) {
  return apply(enabled, body);
}

export function toggle(body = defaultBody()) {
  return set(!isOn(body), body);
}
