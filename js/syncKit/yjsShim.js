/**
 * Phone / esbuild shim: same named exports yDocSession/annotSession pull from
 * libs/codemirror/codemirror.mjs, but from npm yjs + y-protocols.
 */
export {
  Doc,
  Map as YMap,
  Array as YArray,
  Text,
  UndoManager,
  applyUpdate,
  encodeStateAsUpdate,
} from "yjs";
export {
  Awareness,
  encodeAwarenessUpdate,
  applyAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
