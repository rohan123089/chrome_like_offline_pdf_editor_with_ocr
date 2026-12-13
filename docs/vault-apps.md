# Vault apps: plugging an HTML app into Kula

A vault app is a folder in the vault with a `space.md` and an HTML file. Click the folder in Kula and it opens
as an app. Kula puts **`window.kula`** on the page. Everything an app needs to *know* or *remember about
questions* comes from there, so two apps (or an app and Study) can never keep two copies.

**The one rule: an app never stores answers or question data itself.** Ask `kula`.

## Make one
1. Copy `docs/vault-apps/template/` into the vault as a new folder (any name).
2. Edit `space.md`: `view:` is your HTML file; `needs:` lists what Kula may give it (below).
3. Build the page in `index.html`. Reload by clicking the folder again. Nothing to build or install.

## `space.md` needs
| needs | gives the app |
|---|---|
| `practice-index` | `kula.questions()`, `kula.study()` and the index of every practice set |
| `progress` | `kula.progress.*` (`practice-index` apps get it too) |

An app that did not ask gets an error naming the missing `needs:` line.

## `window.kula`
- `kula.questions()` → `{ text, mtimeMs }`; `JSON.parse(text)` is `{ sets, questions, journeys, skipped }`. Question ids are `<set path under Practice Questions>#<number>`, the same ids everywhere.
- `kula.progress.all()` → `{ rev, states }`. `states[id]` = `{ box, right, wrong, last, due, t, ok, hist }`. Missing = never answered.
- `kula.progress.record(id, ok)` writes one answer. Study sees it at once, the next time it refreshes.
- `kula.progress.clear(id)` forgets that question's earlier answers.
- `kula.progress.onChange(cb, ms)` calls `cb` when anything answers a question (any app, Study, another device after sync). Returns a stop function.
- `kula.study(rels, replace)` opens practice sets in Study.
- `kula.store("name")` → `{ get(), set(value) }`: the app's own settings in `name.json` inside the app folder (layout, open blocks). Not for questions or answers.
- `kula.read/write/list/open(rel)`: files inside the app's own folder (writes go through History, so they can be undone).

## How the shared record works
Answers are append-only events in `<vault>/.kula/progress/<device>.jsonl` (one file per device, so sync never conflicts).
State is folded from them with Study's Leitner rule (`BOX_DAYS`: due again 1, 3, 7, 21 days after a right answer, same day after a miss), so "due" is the same number everywhere.
Study's browser-storage progress and the Practice Map's old `ledger.json` / `attempts.jsonl` are carried in once and left untouched on disk.

## Outside Kula
- **Existing apps and plain HTML files keep working exactly as before.** `window.kulaBridge` and everything it did is untouched; `window.kula` is only added. Nothing has to move to the SDK.
- **A new app that includes `<script src="kula-sdk.js"></script>` also runs in a normal browser.** Inside Kula the real `window.kula` is already there and the file does nothing. Outside, it supplies the same calls: questions come from a `questions.json` next to the page, answers and settings live in that browser's localStorage, with the same due rule. What it cannot do outside Kula: open Study, read/write vault files, or share answers with Kula. `kula.progress.exportEvents()` gives the answers as lines you can drop into `<vault>/.kula/progress/` to bring them across.

## What got migrated
On first use Kula folds the old stores into the shared record, once, and leaves the old files untouched:
- Practice Map `ledger.json` + `attempts.jsonl` -> answers on the same question ids (older counts the ledger only kept as totals become a starting count).
- First Aid Tracker `ledger.json` per-topic right/missed counts -> `fa:<topic id>`; each UWorld capture in `captures.json` -> an answer on `uworld:<qid>`. The tracker keeps its own topic states, notes and keywords in its `ledger.json`; it is not rewritten yet.
- Study's saved progress for practice notes -> handed over per question, kept only where it has more answers than the record.

## Asking Claude to make one
Tell Claude: "Make a vault app from `docs/vault-apps/template/`. Use only `window.kula` for questions and answers; do not create your own data file for either."
