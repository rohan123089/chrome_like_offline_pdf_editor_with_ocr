# Keep wall and Google Keep import (P3c): notes for the integrator

Built 2026-12-04 by agent A5 on branch `agent/a5-keep`. Code: `js/keep/*`, `js/keep/import/*`, host `js/keep/keepHost.cjs`.

## Unverified: the Takeout format
The importer was written against `tests/fixtures/keep-takeout/` (made up from Google's help page and open importers), **not a real export**. Before trusting it: Rohan puts a Takeout export (Keep only) in a scratch folder, runs Settings-less entry "Bring in notes from Google Keep" (command palette), and checks the 10-note trial. The folder is only read. Things to compare: colour names, `listContent`, `attachments[].filePath`, label shape, whether reminders appear under any key (anything matching /remind|alarm/ is listed).

## Wiring (shared files touched, one block each)
- `js/app.js`: one import and two palette commands ("Open Keep", "Bring in notes from Google Keep").
- `electron/main.cjs`: one `registerKeep(...)` block. `electron/preload.cjs`: one line, `keep:`.
- Left to the shell owner: a Home rail entry and a Settings > Bring in notes button that call `openKeep()` / `openKeepImport()` from `js/keep/index.js`.

## Measuring (not the packaged app)
`tests/keep-wall-harness.html?n=500&mode=dark` runs the real wall on an in-memory bridge: `__keep.openMs` is open time (about 340 ms in the dev browser with 500 cards, 20 cards drawn). Drag: dispatch pointer events and time frames. In the integrator's packaged app, confirm 1 s and 60 fps.

## Known edges
- `electron/mcpFiles.cjs` `applyRenameMove` calls `results.find` on the return of `moveEntries`, which is `{ results }`, so MCP `md_move` throws "results.find is not a function". Not touched; Keep's archive moves the file itself and journals it as op `move`.
- Archive is two journal steps (set `archived`, then move).
- Search is an exact substring match over the loaded cards (title, text, labels, path), not the vault index.
- Previews: pictures only (`.kula/thumbs/`). PDF page 1 needs the renderer; file cards show name and type.

## For the integrator (decided with Rohan 2026-12-04)
- **Fix `md_move`:** `electron/mcpFiles.cjs` `applyRenameMove` treats the return of `moveEntries` as an array, but it is `{ results }`. Every MCP `md_move` fails until `results` is read from `.results`. Not fixed in the A5 branch (shared file).
- **Real Takeout export:** Rohan will supply one later. Do not import his real notes until the 10-note trial has been checked against it.
- **To-do lists in the import:** if `Todo/_lists.md` does not exist yet, the four lists import as plain cards. Accepted.
