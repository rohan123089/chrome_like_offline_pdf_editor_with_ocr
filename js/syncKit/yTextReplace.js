/**
 * Replace Y.Text with a minimal delete+insert (shared prefix/suffix kept).
 * Whole-doc wipe would clobber concurrent peer edits on Tidy / disk bridge.
 * @param {import("yjs").Text} ytext
 * @param {string} next
 * @param {unknown} [origin]
 */
export function replaceYText(ytext, next, origin) {
  const prev = ytext.toString();
  const text = String(next ?? "");
  if (prev === text) return;
  let start = 0;
  const minLen = Math.min(prev.length, text.length);
  while (start < minLen && prev.charCodeAt(start) === text.charCodeAt(start)) start += 1;
  let endPrev = prev.length;
  let endNext = text.length;
  while (endPrev > start && endNext > start && prev.charCodeAt(endPrev - 1) === text.charCodeAt(endNext - 1)) {
    endPrev -= 1;
    endNext -= 1;
  }
  const doc = ytext.doc;
  const run = () => {
    if (endPrev > start) ytext.delete(start, endPrev - start);
    if (endNext > start) ytext.insert(start, text.slice(start, endNext));
  };
  if (doc) doc.transact(run, origin);
  else run();
}
