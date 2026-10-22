# PDF Editor — Change List (for Claude/agent use)

*Written by Claude, 2026-10-09, from a live session using the pdf-editor MCP tools against Rohan's Obsidian vault. Also at: https://claude.ai/artifact/5FcndsakGxkhZtPHwqZ4sw*

2026-10-09 · Rohan Waghray

## Checked against the app (2026-10-09)

Each item below now has a **Status** line saying what the app actually did when this list was written, and who owns it:

- **AI Access chat** = the chat that built the MCP connector (AI Access). It owns the connector tools, what the AI can reach, and the Claude engine.
- **Other chat** = note-editor / Home work done elsewhere.

Corrections in short:

- **#1 was misdiagnosed.** The connector already reached the whole `Organized` vault (it walks up to `.obsidian`, and both pinned Home folders are roots). `list_folders` just didn't say so.
- **#2 already exists for people** (Ctrl+P / Ctrl+K quick open on Home). Only the AI-side tool was missing.
- **#10 was partial** (`md_write` had `expectMtime`), and **#11 already existed** (`pdf_read_text` `pages: "1-3, 7"`).
- **#14 should reuse** the existing `<lecture> - Study.md` format rather than invent a schema. It became #17, Claude as an AI engine.

Three things the list missed are added as #15–#17: control over what the AI can reach, scale of the vault walk, and Claude as an engine.

## Why this list exists

Today's session had me use pdf-editor instead of the Obsidian MCP server for the first time, on the same vault. It worked, but it's missing a handful of things Obsidian's tools already do, and Rohan separately flagged two live pain points (broken `[[links]]` with no way to find the right target, and no quick way to paste a correct link). Goal: close the gap so pdf-editor fully replaces Obsidian for note work, and fix the link-reliability problem at the root instead of patching it after the fact.

## 1. Vault-wide indexing, not per-session folder scoping

**Status: misdiagnosed; the real gaps were fixed 2026-10-09 (AI Access chat).** The connector's roots are the pinned Home folders, any extra AI Access folders, and the vault root found by walking up to `.obsidian`. So every tool already reached all of `Organized`, which is why `md_read`/`md_write` worked on paths "outside" the listed folders. The problem was `list_folders` only listing the pinned folders. It now returns every root with its kind (pinned / extra / vault), skipped folders, and a note that everything under them is reachable. The scale side (6000-note cap, re-reading files) is #16.

The root cause behind both of Rohan's complaints. pdf-editor's MCP tools (`list_folders`, `md_list`) currently only report the folders connected to that particular session — today it was `Course Materials\Pharmacology` and `Micro\Exam 5`. A note sitting anywhere else is invisible to those calls (though `md_read`/`md_write`/`md_search` worked fine on full paths outside that scope, which suggests the restriction may already be partial/inconsistent).

The app itself should have one vault-root concept, like Obsidian does: index everything under the vault root once, not folder-by-folder as sessions happen to connect them. That's also what makes the two live pain points fixable — a broken link to a file in an unindexed folder is unfindable not because the link is wrong, but because the app never looked there.

## 2. Vault-wide fuzzy file search (quick switcher)

**Status: exists for people; AI tool added 2026-10-09 (AI Access chat).** Home has Ctrl+P / Ctrl+K quick open: fuzzy search over every pinned folder plus Recent, with a text search inside files. The AI side is the new `md_find_files(query)` tool (ranked filename match across everything the AI can reach).

Type part of a filename, get ranked matches from the *entire* vault regardless of folder — Obsidian's Cmd/Ctrl+O. This is the direct fix for "I have no way of finding it": right now, finding a file outside the loaded folders means asking me to search externally. A built-in fuzzy switcher (ranked by edit distance / substring match, not just exact prefix) closes that gap for good.

## 3. Copy-link action on any file

**Status: open (other chat).**

Right-click a file (wherever it's listed) → "Copy link" → clipboard gets `[[Exact File Name]]`, taken straight from the real filename rather than retyped. Paste it into whatever note is open. This is the direct fix for "I need to paste links to files easily," and it also prevents new broken links at the source — the title can never be mistyped or stale because it's never typed at all. Small build: the file list/browser already has the filenames, so this is just a clipboard write with the right formatting, no search UI needed.

## 4. MD viewer rendering bug (screenshot, 2026-10-09)

**Status: open (other chat).** Possibly a regression from the 2026-10-07 Live/Word note editor; start the repro there.

Rohan sent a screenshot of "Exam Review — Full CMMS" open in the md viewer: the title renders fine, but the whole body is illegible — every line of text is rendered as a blurred/garbled smear instead of readable characters, across all of Week 3 through Week 8 and the reference sections at the bottom. Headings, bullets, and nested indentation are all still structurally visible (the outline shape is right), so this reads like a font-rendering or text-layer bug rather than a layout/parsing bug — the content loaded and positioned correctly, it just isn't painting as legible glyphs. Needs a repro: does it happen on every note or only long/deeply-nested ones, and does zooming in fix it (suggesting a sub-pixel rendering issue) or not (suggesting a font file or canvas-rendering problem)?

## 5. Open .md files as tabs

**Status: done 2026-10-22.** Notes already had tab objects; they now stay in the tab strip with PDFs, closing one switches to the neighbour, and split view can show a `.md`/`.txt` (or a PDF) on the other side so any two open types sit side by side. Home no longer hides split view while a note is covering it.

## 6. `[[ ]]` autocomplete while typing

**Status: open (other chat).** Can reuse the quick-open index from #2.

The Obsidian-native version of #3: typing `[[` in the editor pops a fuzzy-matched dropdown of vault-wide filenames; picking one inserts the exact link and closes the brackets. Depends on the vault-wide fuzzy index from #2, so build that first — this is the in-editor finishing move once it exists, not a separate index.

## 7. Broken-links report with closest-match suggestions

**Status: open (other chat).**

Scan every note for `[[...]]`, resolve each against the full vault index, and for anything unresolved, show the closest real filenames by string similarity instead of a dead link. Normalize punctuation before comparing (em dash vs hyphen, extra/missing words) so a near-miss link still surfaces its real target. This is the cleanup pass for links that already exist and are already broken; #3 and #6 are what stop new ones from being created.

## 8. Document outline/map call

**Status: done 2026-10-09 (AI Access chat).** `md_outline(path)` returns headings (level, line), block ids (`^id`), frontmatter keys, and the note's `mtimeMs` as its version, without the body.

A call that returns one file's headings (with nesting), block IDs, frontmatter keys, and a content hash — without returning the whole file body. Mirrors what the Obsidian MCP server's `vault_get_document_map` gives me. Right now, editing one section of a long note means reading the entire file first just to see its structure; for a ~14KB note that's the single biggest avoidable cost in a multi-edit session.

## 9. Heading/block-scoped patch, not just find-and-replace

**Status: done 2026-10-09 (AI Access chat).** `md_replace_section(path, heading, text, expectMtime?)` replaces everything under a heading up to the next heading of the same or higher level, with the same backup/undo as `md_edit`. Inserting after a heading was already possible with `md_append` `where: "afterHeading"`.

`md_edit`'s exact-text find/replace works, but it means every edit has to carry enough unique surrounding text to not collide with similar phrasing elsewhere in the file — expensive and fragile on long, repetitive notes. "Replace everything under heading X" or "insert after block ^id" would need far less text per edit and wouldn't break if the target text wasn't perfectly unique.

## 10. Optimistic-concurrency token on writes

**Status: was partial; finished 2026-10-09 (AI Access chat).** `md_read` already returned `mtimeMs`, and `md_write` already took `expectMtime`. Now `md_edit`, `md_append` and `md_replace_section` take it too, every write returns `{ path, mtimeMs }`, and a mismatch fails with `[stale]` instead of overwriting.

Return a version hash from reads/the document map; require it on writes; reject on mismatch instead of silently overwriting. Matters more for Rohan than for me — if he's annotating on the tablet while a Claude session edits the same note, right now whichever write lands last silently wins. A version check turns that into a surfaced conflict instead of a lost edit.

## 11. Page-range text extraction from PDFs

**Status: already existed.** `pdf_read_text` takes `pages: "30-65"`. Its description now says to use that instead of reading the whole PDF.

`pdf_read_text` should take a `startPage`/`endPage` (or similar) so I can pull, say, pages 30–65 of a 50-slide deck directly through the MCP tool. Today I dropped to `device_bash` + `pdftotext` for anything longer than a few pages, which bypasses the app entirely — if ranges already exist and I just didn't find them, the fix is just making that clearer in the tool's description.

## 12. Other changes specifically for MCP/agent use

**Status (AI Access chat, 2026-10-09):**

- Multi-file read: done (`md_read` takes `paths`, up to 20).
- Content grep: done (`md_grep`).
- Full-path rule in descriptions: done.
- Canonical path and version echoed back: done.
- Reason codes: done (errors start with `[not_found]`, `[not_allowed]`, `[stale]`, `[too_large]`, …).
- Transactional multi-op writes: still open.

Everything above helps both Rohan and an agent, but these are specifically about making the MCP server easier for Claude (or any agent) to drive well:

- **Multi-file read in one call.** Let `md_read` take a list of paths and return all of them in one response, the way the memory and Claude Docs tools here do. Reading several related notes today costs one round trip each — for a task that touches 5–6 notes, that's 5–6 avoidable calls.
- **A content-grep tool**, separate from `md_search`'s relevance-ranked fuzzy search — something that returns exact/regex matches with surrounding context and line numbers, across the vault or a folder. `md_search` is great for "find the note about X"; it's the wrong tool for "find every note that mentions this exact drug name" or "show me every line matching this pattern," which is a different and more precise kind of lookup.
- **Transactional multi-op writes.** A single call that applies several patches atomically (several heading replacements, or edits across a couple of files) and rolls back together on any failure. Today each `md_edit`/`md_write` call is independent, so a multi-section rewrite (like extending the Study Journey today) is several separate calls with no all-or-nothing guarantee if one fails partway through.
- **Document the full-path requirement directly in each tool's description**, not just as an error message after a failed call. `md_list` telling me "use a full path" only after I guessed wrong cost a wasted round trip; a tool description that states this up front means fewer failed first attempts across every session, not just this one.
- **Echo back stable, reusable identifiers.** Where a write returns a newly created or modified file, include its full canonical path and (once #10 exists) its new version token directly in the response — so a follow-up edit never has to re-read or re-list just to recover an id/path it technically already had.
- **Structured errors with a machine-readable reason code**, not just prose (e.g. `{"error":"not_found","suggestions":[...]}` rather than a sentence). Easier for me to branch on automatically — e.g. auto-retry with the closest fuzzy match from #7 — instead of parsing English error text to decide what to do next.

## 13. Image-based question generation (new goal, 2026-10-09)

**Status (AI Access chat, 2026-10-09):**

- Whole-PDF listing: done (`pdf_list_images` takes `pages: "1-50"`, or nothing for the whole PDF).
- Vector-drawing detection: done (each result has `kind: "raster" | "drawing"`).
- Extract-only mode: done (`pdf_image_to_note` `mode: "extract"`).
- Image→Anki: still open (other chat; needs the `anki-tool` server).

Goal: generate practice questions *from* lecture images — a clinical photo, a chemical structure, a mechanism diagram — and maintain them alongside a running question list, the same way "Block 1 — 1st-Order Questions" already does for text-only questions. `pdf_list_images` + `pdf_image_to_note` already cover the core mechanics (confirmed working live today, on the Misc Antimicrobials note). Four changes would make this actually practical at lecture-deck scale rather than one page at a time:

- **Whole-PDF image listing, not one page at a time.** `pdf_list_images` takes a single page number, so scanning a ~50-slide deck for question-worthy images today means ~50 separate calls. An `allPages: true` (or a page range) option that returns every page's image list in one call is the single biggest friction point for "find the good images in this deck."
- **Detect vector-drawn diagrams, not just raster images.** `pdf_list_images`'s own description says vector drawings don't show up as images at all ("use a rect for those") — but most lecture mechanism/pathway diagrams *are* built from vector shapes, not embedded photos. That means exactly the diagrams most worth turning into a question (a labeled pathway, a binding-site schematic) are invisible to the listing tool today, and I have to render the whole page and eyeball a rect by hand. A `pdf_list_drawings`-style call (bounding boxes of vector-drawn regions, the same way `pdf_list_images` does for raster ones) would close this.
- **An extract-only / dry-run mode for `pdf_image_to_note`.** Right now it always inserts immediately with a single fixed caption line. For a question, I need the image plus my own multi-part block — the stem, answer choices, and a hidden/collapsible answer — assembled as one unit. Today that means either accepting its fixed caption-and-link template, or inserting first and editing around it after. A mode that just returns the saved PNG path + embed markdown *without* writing anything lets me compose the whole question block myself in one `md_append`, in the right order, in one shot. (I already caught one wrong caption this session because I couldn't preview the image before it was committed to the note — this fixes that too.)
- **A bridge from an extracted image straight into an Anki note** (the vault also has an `anki-tool` MCP server). Image-occlusion-style cards are one of the more effective formats for exactly this kind of material (label this structure, identify this finding) — right now an image can only land in a markdown note; there's no path from "this PNG I just extracted" to "a flashcard with that image on it" without a manual round trip through the filesystem.

## 14. Claude terminal bridge — in-vault question generation

**Status: replaced by #17.** Study mode already has the question file this item asks for: `<lecture> - Study.md` next to the PDF holds the questions, answers, and `[[lecture.pdf#page=N]]` source links. It merges Obsidian edits and skips duplicates. So the gap was only "let Claude write the questions", which #17 does inside the app. A visible terminal session can still use the connector's tools to edit that same file.

Goal: a button/action in pdf-editor that spawns a terminal running Claude (Claude Code) scoped to whatever document is open, which generates study questions and writes them straight into a vault .md file. pdf-editor's existing quiz UI already renders that file as a question panel on the right, with wrong answers pulling up their source material on the left — so the generation side is the real gap here, not the display side.

- **Terminal-spawn action** — pdf-editor needs an action that launches a terminal running Claude Code, passing in the current note/PDF path (and ideally the open page or selection) as context, so the spawned session knows what to generate from without Rohan re-explaining it each time.
- **MCP + vault-wide search from that terminal** — the spawned Claude Code session needs the pdf-editor MCP tools plus vault-wide search (#2), so it can pull supporting context from anywhere in the vault, not just the one open document.
- **A documented question-file schema** — question text, choices/answer, and a source-link field per question, matching whatever format pdf-editor's quiz panel already expects. The source-link field is the new part — it's what lets a wrong answer jump to where it came from.
- **A predictable write location** — a fixed place/naming convention (e.g. beside the source note, or a dedicated Questions folder) so the quiz panel picks up new question files without being told where to look each time.
- **Duplicate-avoidance on regeneration** — when Claude is re-invoked on the same material later, it should read the existing question file first rather than re-asking the same questions.

Depends on #2 (vault-wide fuzzy search) for the cross-document pulling.

## 15. Control over what the AI can reach (added 2026-10-09)

**Status: done 2026-10-09 (AI Access chat).** Because the vault root is reachable, so were `Personal Documents/`, `Receipts/`, `Photos/` and everything else in `Organized`. AI Access settings now has **What AIs can reach**: a checklist of the top-level folders under each root, all ticked by default. Unticking one hides it from every connected AI. Each connection also has its own **Skip folders** list next to the existing "Limit to a folder…". Nothing changes until a box is unticked.

## 16. Scale of the vault walk (added 2026-10-09)

**Status: done 2026-10-09 (AI Access chat).** The note walk stopped silently at 6000 files, and `md_search` re-read every note on every call. The cap is now 50000, and results say `truncated: true` if it's hit. Note text is cached in memory and re-read only when a file's modified time changes; `md_search` and `md_grep` share the cache.

## 17. Claude as an AI engine for Study and AI Tools (added 2026-10-09)

**Status: done 2026-10-09 (AI Access chat).** AI settings has a new engine, **Claude (Claude Code)**, next to Ollama, the built-in Smart/Smarter model, Online AI and Quick. None of those were removed. It runs Claude Code in the background with Rohan's Claude subscription, so no API key is needed, and writes Study questions into the same `<lecture> - Study.md` as every other engine.

- It's only offered when Claude Code is installed.
- It asks before sending text, like Online AI.
- If Claude fails, the app falls back to the built-in model, then Quick.

## Recommended build order

Done on 2026-10-09 in the AI Access chat: #1 (real fix), #8, #9, #10, #11 (description), most of #12, most of #13, #15, #16, #17.

Remaining:

1. **MD viewer rendering bug (#4)** — a live bug; repro first.
2. **Copy-link action (#3)** — smallest build, stops new broken links immediately.
3. **Broken-links report (#7)** — cleans up what's already broken. The connector's note cache (#16) and `md_find_files` scoring can back it.
4. **`[[ ]]` autocomplete (#6)** — reuse the quick-open index (#2).
5. **Open .md files as tabs (#5)** — done 2026-10-22.
6. **Transactional multi-op writes (#12)** — only if multi-section edits keep failing partway; `md_replace_section` plus `expectMtime` covers most cases.
7. **Image→Anki bridge (#13)** — needs coordinating with the `anki-tool` server.
