/**
 * Keyed DOM reconciliation for Home, so a re-render updates what changed instead of wiping
 * the grid (which re-decoded every thumbnail and made the whole screen blink).
 *
 * Nodes opt in with `data-rkey` (identity, e.g. `file:<rootId>|<rel>`):
 * - same key and the same markup as when the existing node was built → the existing node stays;
 * - same key on a `data-rbox` container → the container stays and its children are reconciled;
 * - same key, different markup → the new node replaces it, but the thumbnail image is moved
 *   across (same picture, or the old picture until the new one has loaded) so it never blanks.
 * Nodes without a key are always replaced.
 */

const BUILT_SIG = Symbol("homeBuiltSig");

function signatureOf(node) {
  return node.nodeType === 1 ? node.outerHTML : `#${node.nodeType}:${node.textContent}`;
}

function syncAttributes(target, source) {
  for (const { name } of [...target.attributes]) {
    if (!source.hasAttribute(name)) target.removeAttribute(name);
  }
  for (const { name, value } of [...source.attributes]) {
    if (target.getAttribute(name) !== value) target.setAttribute(name, value);
  }
}

/** Keep the picture on screen: reuse the old <img> for the same file in the new node. */
export function carryThumbnail(oldNode, newNode) {
  const oldBox = oldNode.querySelector?.(".homeThumb");
  const newBox = newNode.querySelector?.(".homeThumb");
  const oldImg = oldBox?.querySelector("img");
  if (!oldImg || !newBox || newBox.classList.contains("noimg")) return;
  const newImg = newBox.querySelector("img");
  if (newImg) {
    if (newImg.getAttribute("src") !== oldImg.getAttribute("src")) return;
    oldImg.classList.remove("fadeIn");
    newImg.replaceWith(oldImg);
    return;
  }
  // The file changed (new size/mtime → new thumbnail key): show the old picture until the new
  // one is ready; applyThumb swaps it in.
  oldImg.classList.remove("fadeIn");
  newBox.replaceChildren(oldImg);
  newBox.dataset.staleImg = "1";
}

function remember(node) {
  if (node.nodeType === 1 && node.dataset.rkey && node.dataset.rbox == null) node[BUILT_SIG] = signatureOf(node);
}

/**
 * Make `parent`'s children match `nextNodes` (freshly built, not yet in the document).
 * @param {Element} parent
 * @param {Iterable<Node|null|undefined>} nextNodes
 */
export function reconcileChildren(parent, nextNodes) {
  const oldByKey = new Map();
  for (const child of parent.children) {
    const key = child.dataset?.rkey;
    if (key && !oldByKey.has(key)) oldByKey.set(key, child);
  }
  const result = [];
  for (const next of nextNodes) {
    if (!next) continue;
    const key = next.nodeType === 1 ? next.dataset.rkey : null;
    const old = key ? oldByKey.get(key) : null;
    if (old && old.tagName === next.tagName) {
      oldByKey.delete(key);
      if (next.dataset.rbox != null) {
        syncAttributes(old, next);
        reconcileChildren(old, [...next.childNodes]);
        result.push(old);
        continue;
      }
      const sig = signatureOf(next);
      if (old[BUILT_SIG] === sig) {
        result.push(old);
        continue;
      }
      next[BUILT_SIG] = sig;
      carryThumbnail(old, next);
      result.push(next);
      continue;
    }
    remember(next);
    if (next.nodeType === 1 && next.dataset.rbox != null) {
      for (const child of next.querySelectorAll("[data-rkey]")) remember(child);
    }
    result.push(next);
  }
  let cursor = parent.firstChild;
  for (const node of result) {
    if (node === cursor) {
      cursor = cursor.nextSibling;
      continue;
    }
    parent.insertBefore(node, cursor);
  }
  while (cursor) {
    const after = cursor.nextSibling;
    cursor.remove();
    cursor = after;
  }
}

/** Tag a node for reconciliation; `box` = reconcile its children instead of comparing markup. */
export function keyed(node, key, { box = false } = {}) {
  if (!node || node.nodeType !== 1) return node;
  node.dataset.rkey = key;
  if (box) node.dataset.rbox = "";
  return node;
}
