/** Reads the to-do lists named in `Todo/_lists.md` (Contracts: "To-do lists"). Pure. Returns [{ id, name }]. */
export function parseTodoLists(text) {
  const out = [];
  const re = /^\s*-\s*\{\s*id:\s*([^,}\s]+)\s*,\s*name:\s*([^,}]+?)\s*(?:,[^}]*)?\}\s*$/gm;
  for (const m of String(text || "").matchAll(re)) out.push({ id: m[1].replace(/^["']|["']$/g, ""), name: m[2].replace(/^["']|["']$/g, "").trim() });
  return out;
}
