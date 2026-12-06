# Conformance: P3b To-do (A4)

Date: 2026-12-05 · Auditor: read-only · Branch audited: `claude/kula-daily-use-2026-11` (merge `f72a43d` / commit `a9cb0c5`).

**After fixes 2026-12-06: 12 Done, 3 Partial, 0 Missing, 0 Different** (was 8 / 6 / 0 / 1).

Fix commits (this chat, max 4): `56af592` Ctrl+J · `28760e9` journal reason · `f76a277` get_open_todos · `c6dc631` shared parseQuickAdd.

Sources: `Projects/Kula-Implementation-Plan.md` (P3b card, Contracts, Rules, Look, Release gates), locks 26–32 on `Projects/Kula-Master-Plan.md`, pre-work baseline `Projects/Kula-Today.md`, sketches via `Projects/Kula-Mockups.md` (`16 11 To-do pull-down desktop.png`, `05 4 To-do.png`, `06 5 Your to-do lists.png`).

---

## Checklist (Build / Tests / Done when)

| # | Item | Status | Where found |
|---|---|---|---|
| B1 | **Lists.** `Todo/_lists.md` per Contracts; `[list:: id]` on each line; starter Short term / Long term / Ideas; add, rename, recolor, reorder, delete (asks where open to-dos go); setting “A new to-do goes into”; day still files under Today / Next 7 days | **Done** | `js/todo/todoModel.js` (`starterState`, `parseListsNote`, `serializeListsNote`, `addList`, `renameList`, `recolorList`, `moveList`, `removeList`, `setDefaultList`, `withList`); `electron/todoHost.cjs` (`todo-lists-load`, `todo-lists-save` with `retag`); `js/todo/todoPanel.js` (`editRow`, `newListRow`, `chooseDest`, `refreshDest`). Delete asks via `tdAsk`. Day buckets still `buildLists`. |
| B2 | **Where it lives.** Left list groups by note, folder or `#tag` (Boards, Kula, Clinic, SDOY, Life each get a view). Each to-do belongs to the note it was written in | **Partial** | `whereGroups` / `inView` / rail in `todoPanel.js` `renderRail`. Folder / Note / Tag modes work and filter. There are **no fixed named views** for Boards / Kula / Clinic / SDOY / Life — only whatever folders/tags the scan finds. Row meta shows folder/note name, not the phone sketch’s `Folder > Note.md` path. |
| B3 | **Steps.** Indented `- [ ]` under a to-do show as “1 of 3” | **Done** | `electron/todoHost.cjs` `structureOf`; `todoModel.js` `buildTasks`, `stepsLabel`; `todoPanel.js` `rowFor` / `stepRow`. Label is `"1 of 3"` (not “1 of 3 steps”). |
| B4 | **Pull-down shade.** `Ctrl+J` opens the same list over whatever is open, `Esc` closes; drawer not a second list; motion pull-down | **Done** | Shade UI + `Esc` as before. **Fixed 2026-12-06:** `js/app.js` calls `installTodoShortcut(todoOptions)`; test `app.js wires Ctrl+J via installTodoShortcut`. |
| B5 | **Long lists.** Default Overdue + Today only (7 rows, then “Show more”); rest folded with counts; star up to 3; `/` filter; page so 500+ stay quick; keys arrows, Space, D, S, O | **Done** | `layoutSections` (`max` 7, folded soon/later/undated); `toggleStar` / `MAX_STARS`; `filterTasks` + `/` in `onKey`; paging `PAGE = 50`; keys in `onKey` (also U undo, A add). Scan hard-capped at 500 (`TODO_MAX` / `todo-scan`). |
| B6 | **Add.** Day words and `#name` read as you type (**shared parser with P3a**). New to-dos → Inbox or default list’s note per setting | **Done** | To-do Add: `parseQuickAdd`. **Fixed 2026-12-06:** Add box `parseHints` wraps `parseQuickAdd` and passes live lists; `#list` → `listId` in hints / suggestDest (`quickCapture.js`, `captureFormat.js`). Inbox-only extras remain in the wrapper (see “What P3a still needs” below). |
| T1 | Line parser round trips (every field) | **Done** | `tests/todo-model-tests.mjs` “the line parser round-trips every field…”. Reads `📅` / `[due::]` / `⏳` / priority / `#tag` / `[list::]` / `[at::]` / `[cal::]`; `withList`+`withDue` keep the others. |
| T2 | List rename keeps every to-do | **Done** | Same file: “lists on disk: first save… rename, restart, nothing is lost” — id `st` kept on lines; only `_lists.md` name changes. |
| T3 | Deleting a list moves its to-dos | **Done** | “deleting a list moves… one journaled step, and Undo puts everything back”; also 120-item multi-batch test. |
| T4 | Paging with 1000 lines | **Done** | “long lists: … paged when open (1000 lines)” — synthetic `layoutSections` with `pageSize` 50. Live scan still stops at 500. |
| T5 | Tick writes through the journal | **Done** | Actor `human` + Undo. **Fixed 2026-12-06:** `todoHost` passes `reason` (`todo: tick or re-date` / save lists / add line); `mcpFiles` `commitPlan` / `finishPlans` / `mdBatch` / `updateNote` journal it. Test asserts `line.reason`. |
| D1 | Rename a list, restart, nothing lost | **Done** | Covered by T2 (reload host over same vault). |
| D2 | Tick in the pull-down; same line ticked in its note | **Done** | Tick path journaled; **Ctrl+J now opens the shade** (B4). Packaged hand-check still needed. |
| D3 | Claude’s `get_open_todos` sees the same list | **Done** | **Fixed 2026-12-06:** `getOpenTodos` nests steps, folds them out of the top list, exposes `list`, default **limit 500**, tool description states the default. `todo-scan` uses the same shape. Test: `get_open_todos / todo-scan nest steps…`. |
| D4 | 500 items stay smooth | **Partial** | A4 log / `scripts/todo-shots.cjs` claimed ~123 ms to first rows in **dev**. Not re-measured in the packaged app. |

### Extra checks from the audit brief

| Check | Status | Note |
|---|---|---|
| `Todo/_lists.md` matches Contracts | **Done** | Sample from `serializeListsNote(starterState())` matches the contract block field-for-field (`type`, `default-list`, three starter lists + colours). |
| Lists add / rename / recolor / reorder / delete (asks where open items go) | **Done** | UI + model + host; see B1. |
| `[list:: id]` on each line | **Partial** | Written when adding into a list / retagging. Untagged open checkboxes stay without `[list::]` (“No list”). Contract example always has the field; the product allows unlisted lines. |
| Default-list setting | **Done** | `default-list` in note + dest select “A new to-do goes into” / Inbox. |
| Round-trip every field, nothing lost | **Partial** | Parse ↔ mutate (`withDue` / `withList` / tick) keeps day, priority, tags, list, at, cal. **`newTaskLine` / Add UI never write `[at::]`, `[cal::]`, or priority** — only title, optional due, optional list. Field order after mutate differs from the contract example (list often last). |
| Keys arrows, Space, D, S, O | **Done** | Plus U, A, `/`, Esc. |

---

## C. Rules on the code this step added

| Rule | Finding |
|---|---|
| Tokens only + `js/ui/motion.js` | **Pass for `js/todo`.** `todoPanel.js` uses CSS variables and `flip` / `readDuration` from `motion.js`. `scripts/check-tokens.cjs` reports **0** problems under `js/todo`. (Suite fails overall on `js/keep/sketchPad.js` hex — out of P3b scope.) Literal layout `px` in the injected CSS (`980px`, `12px`, …) are sizing, not radii/durations; token gate did not flag them. |
| `check-contrast.cjs` | **Pass:** 42 pairs. |
| Every vault write → journal with actor + reason; Undo tested | **Pass for to-do writes** (actor `human` + reason on tick / lists / add). |
| One wiring block in the shell | **Pass.** `todoOptions` + `installTodoShortcut` + `registerTool("todo")` + palette. |
| No new database | **Pass.** Markdown notes + `localStorage` for stars / prefs only. |
| Empty / loading / error states | **Pass.** “Looking through your notes…”, error + “Try again”, “Nothing here.” / filter empty copy. Truncation banner at 500. |
| Every action from the keyboard | **Pass** once open (arrows, Space, D, S, O, U, A, `/`, Esc, Tab trap). Opening via Ctrl+J wired in `app.js`. |
| No placeholder / TODO / stub / commented-out leftovers | **Pass** in `js/todo/*` and `todoHost.cjs` (input `placeholder=` attrs are real UI hints, not stubs). |

---

## D. File formats vs Contracts

### `Todo/_lists.md`

Produced by `serializeListsNote(starterState())`:

```yaml
---
type: todo-lists
default-list: st
lists:
  - { id: st, name: Short term, color: sky }
  - { id: lt, name: Long term, color: sage }
  - { id: id, name: Ideas, color: lilac }
---
```

Differences vs Contracts: **none** on required fields. Extra body paragraph after frontmatter is fine (serializer preserves / adds explanatory body).

### To-do line

Contract example:
`- [ ] Email Dr. Sackett 📅 2026-12-05 ⏫ #research [list:: st] [at:: 09:00] [cal:: kula-4f9a2c]`  
Done: `- [x] … ✅ 2026-12-03`. Also `[due::]` / `⏳`. Steps = indented checkboxes.

| Field | Read | Write (Add / mutate) | Lost? |
|---|---|---|---|
| Checkbox open/done | yes | tick / untick | no |
| Title | yes (tags left in title string) | yes | no |
| `📅` / `[due::]` | yes | `withDue` / When? / parseQuickAdd | no |
| `⏳` scheduled | yes | no UI writer | kept if already present |
| Priority ⏫🔼🔽 | yes | no UI writer | kept if already present |
| `#tags` | yes | stay in title text | no |
| `[list:: id]` | yes | `withList` / Add / retag | no when set |
| `[at::]` | yes | **no writer** | kept on mutate; **not creatable from Add** |
| `[cal::]` | yes | **no writer** (P3f) | kept on mutate; **not creatable from Add** |
| `✅` done stamp | yes | `tickedText` | no |
| Steps (indent) | yes | tick step | no |

`newTaskLine("Email Dr. Sackett #research", "2026-12-05", "st")` →  
`- [ ] Email Dr. Sackett #research [list:: st] 📅 2026-12-05`  
— missing priority / at / cal vs contract example; field order differs (`[list::]` before date).

Default add file uses `Todo/To-do.md` with `type: todo` frontmatter (not specified in Contracts; harmless extra).

---

## E. Layout sketches vs build

Ignore sketch colours / bar names (lock 26 / Mockups note). Layout only.

### Desktop “To-do pull-down”

| Sketch shows | Build |
|---|---|
| Shade over the open doc | Yes (pull-down from top) |
| Title “To-do” + “Esc to close” + “N due today” | Title yes; hint is “Ctrl+J…”; **no due-today count** in the header |
| Add field + Add button | Yes (also When? + list dest) |
| **Horizontal** list tabs: All · Short term · Long term · Ideas · pencil | **Different:** **left rail** Lists + Edit (inline edit, not a separate “Your lists” screen) |
| OVERDUE / TODAY sections; steps “1 of 3”; stars | Yes |
| **Completed row** still visible (“Print SEVA…”) | **No** — scan is open checkboxes only; ticked rows fold away |
| Bottom folded pills: Next 7 / Later / No day yet | **Folded buttons inside the list**, not a footer pill row |
| Legend: Ctrl+J and Ctrl+Alt+Space | Ctrl+J wired (`installTodoShortcut`); Ctrl+Alt+Space correctly out of scope (“Not now”) |

### Phone “To-do” / “Your to-do lists”

Desktop build is the P3b surface; phone boards are also Satchel (P3d). Against those sketches the desktop shade is still thinner on:

- Summary line “1 overdue · 4 today · 5 this week”
- Per-row “Top 3 · …” and full `Folder > Note.md` path
- Dedicated **Your to-do lists** screen (drag handles, `…` menus, “WHEN I ADD A TO-DO” block) — build uses **inline Edit** in the rail instead (functionally covers add/rename/recolor/reorder/delete + default, different layout)
- Phone bottom nav — Satchel, not this step

Look-check shots exist: `docs/look-checks/todo-*.png` (light/dark, 1280 / 390, edit-lists, show-more).

---

## F. Tests run

| Command | Result |
|---|---|
| `node tests/todo-model-tests.mjs` | **18 tests all ✔** (harness still prints `todo: 0 passed, 0 failed of 0` — known miscount from P0.1) |
| `node scripts/check-tokens.cjs` | Fail overall (**5** in `js/keep/sketchPad.js`); **`js/todo` clean** |
| `node scripts/check-contrast.cjs` | **42 pairs pass** |
| `npm test` | **Node suites failed (2)** — abort before browser suites. Failures: (1) `workflow-bug-hunt` sw.js missing `js/keep/wallStyle.js`, `sketchPad.js`, `sketchModel.js`; (2) `check-tokens` keep sketchPad hex. Todo suite itself: ✔ ok. |

---

## Fixes applied (2026-12-06)

1. **Ctrl+J** — `installTodoShortcut(todoOptions)` in `js/app.js`; test in `tests/todo-model-tests.mjs`.
2. **Journal `reason`** — `todoHost` + `mcpFiles` pass-through; tick test asserts reason.
3. **`get_open_todos`** — nested steps, folded out of top list, `list` field, default limit 500 in description.
4. **Shared `parseQuickAdd`** — Add box passes lists into `parseHints` → `parseQuickAdd`; inbox test covers `#short-term` → `listId`.

### What P3a still needs from `parseQuickAdd`

Keep using the thin `parseHints` wrapper; do **not** re-fork day logic. Gaps the shared parser does not cover (and should stay Inbox-side unless promoted):

| Need | Why |
|---|---|
| **All `#labels` kept** | `parseQuickAdd` only returns `listId` for a matching list tag and leaves other `#tags` in `title`; Inbox needs a `labels[]` list for routing / frontmatter. |
| **Day not only at the end** | Shared parser requires a trailing day (`… fri`). Inbox accepts mid-string days (`jan 3 exam`, `on 2026-12-20 do it`) via `inboxDayElsewhere`. |
| **Day-month order `12 dec`** | Inbox-only; `parseWhen` expects `dec 12`. |
| **Strip URLs before day parse** | So `https://…/fri` is not a day. |
| **`dayText` for the hint chip** | Shared API returns ISO `due` only. |
| **Pass live `lists` into `parseHints`** | Done in `quickCapture` now; any other Add/triage call site must pass `todoLists.lists` too or `#short-term` will not resolve. |

Optional later promotions into `parseQuickAdd` (only if both surfaces want them): mid-string days, `12 dec`, returning `{ labels }` without stripping unknown tags from title.

Remaining (not in this fix set): optional `[at::]` / `[cal::]` writers; layout polish vs sketches; packaged 500-item smoothness; fixed Boards/Kula/… place views.

---

## Done-when checks Rohan must try by hand (packaged app)

After `npm run build:app` (close Kula first):

1. **Ctrl+J** opens/closes the shade over a PDF or note; **Esc** closes.
2. **Edit → rename** a list, quit Kula, reopen — name still there; to-dos still on that list (`[list::]` unchanged).
3. Tick a to-do in the shade; open its note — same line is `- [x] … ✅ …`. History shows a reason; Undo restores it.
4. Ask Claude / MCP `get_open_todos` — top-level items only, steps nested, same open lines as the shade (default up to 500).
5. In the **Add box**, type `call mom fri #short-term` — hint shows day + list; dest suggests To-do on that list.
6. Large vault — Overdue/Today + “Show more”; stars (max 3); `/` filter; arrows / Space / D / S / O.
