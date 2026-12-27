/**
 * Three-way line merge for notes, to-do lists and cards. Pure; the phone's copy is satchel/format .../cloud/Merge3.kt
 * and must give byte-for-byte the same answer, or two devices merging at once would not settle.
 * merge3(base, a, b) -> merged text, or null when both changed the same lines in different ways.
 * Two additions at the same spot are both kept, `a` first (callers order a/b the same way on every device).
 */
const MAX_CELLS = 4_000_000;

/** Pairs [baseIndex, otherIndex] of lines in common, in order; null when the texts are too big to compare. */
function matches(base, other) {
  let s = 0;
  while (s < base.length && s < other.length && base[s] === other[s]) s++;
  let e = 0;
  while (e < base.length - s && e < other.length - s && base[base.length - 1 - e] === other[other.length - 1 - e]) e++;
  const n = base.length - s - e, m = other.length - s - e;
  if ((n + 1) * (m + 1) > MAX_CELLS) return null;
  const w = m + 1, t = new Int32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    t[i * w + j] = base[s + i] === other[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  }
  const out = [];
  for (let i = 0; i < s; i++) out.push([i, i]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (base[s + i] === other[s + j]) { out.push([s + i, s + j]); i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  for (let k = e; k > 0; k--) out.push([base.length - k, other.length - k]);
  return out;
}

const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

function merge3(base, a, b) {
  if (a === b) return a;
  if (a === base) return b;
  if (b === base) return a;
  const O = base.split("\n"), A = a.split("\n"), B = b.split("\n");
  const ma = matches(O, A), mb = matches(O, B);
  if (!ma || !mb) return null;
  const inA = new Map(ma), inB = new Map(mb);
  const out = [];
  let o = 0, i = 0, j = 0;
  for (let k = 0; k <= O.length; k++) {
    const end = k === O.length;
    if (!end && !(inA.has(k) && inB.has(k))) continue;
    const ia = end ? A.length : inA.get(k), jb = end ? B.length : inB.get(k);
    const co = O.slice(o, k), ca = A.slice(i, ia), cb = B.slice(j, jb);
    if (same(ca, cb)) out.push(...ca);
    else if (same(ca, co)) out.push(...cb);
    else if (same(cb, co)) out.push(...ca);
    else if (!co.length) out.push(...ca, ...cb);
    else return null;
    if (!end) out.push(O[k]);
    o = k + 1; i = ia + 1; j = jb + 1;
  }
  return out.join("\n");
}

module.exports = { merge3 };
