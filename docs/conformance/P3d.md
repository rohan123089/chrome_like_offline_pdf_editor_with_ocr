---
type: audit
date: 2026-12-06
project: chrome_like_offline_pdf_editor_with_ocr
status: active
tags: [type/audit, kula, conformance, p3d, satchel]
source: agent A6 after Partial board gaps pass 2026-12-06
---

# P3d Kula Satchel — conformance audit

Base: worktree `C:\KulaAgents\wt-a6-satchel` (`agent/a6-satchel`). Look: Paper & Ink (not mockup Caprasimo). Nav: Keep · To-do · + · Inbox · Read (P3d lock).

## Board checklist

| Board | Status | Notes |
|---|---|---|
| 1 Keep | Partial→closer | Two-col masonry, search, Take a note, label chips, pin, checklist ticks, open card, link site chip, loading copy, **link preview image on wall**, **photo thumb**, **file/PDF banner**, **voice banner**, **linked-page crumb**, remind chip. Still missing: sketch/drawing surface. |
| 2 Open a card | Partial→closer | Editor with pin, color, checklist tick, archive, + Add item, **reminder sheet** (`remind:` + `remind_at:`), **AlarmManager notification**, **attachments row + attach picker**. |
| 3 Arrange / style | Partial→closer | **Arrange mode** (↑↓ moves write per-card `rank`); **Style sheet** writes `Keep/_wall.md` background/size (dots/grid/plain, compact/comfortable/large). Free-drag masonry slot still desktop-only. |
| 4–5 To-do | Partial→closer | Lists/sections/When?, **vault-synced Top-3 stars** via `Todo/_stars.md` (migrates from phone prefs; desktop still localStorage until it reads the file). |
| 6 Keep something | Partial→closer | Kind grid, why, link preview (+ og:image download into attachments), **Camera + Library**, **live mic Record + Pick audio**, attachment name/thumb. |
| 7 Share-in | Partial→closer | Keep something sheet; Inbox vs Save page; **Save video file switch (off by default)**. |
| 8 Reader | Partial | Saved reader with denser action bar. |
| 9 Capture bubble | Partial | Overlay FGS + terracotta circle. |
| 14 Backup | Partial→closer | Pair + toggles; **real per-file progress** (`progressDone`/`progressTotal`) while WorkManager runs. |
| 15 On this phone | Partial | Breakdown + Free up when paired. |
| 10–13 Library/Notes/PDF/Sync | N/A | Not Satchel. |

## Contracts / journal

| Item | Status |
|---|---|
| Shared fixtures `tests/fixtures/contracts/` | Present |
| Actor `satchel` on vault writes | Done |
| Offline queue flush journals + attachment bytes | Done |
| Capture attachments under `Inbox/_attachments/<id>/` | Done |
| Stars vault file `Todo/_stars.md` | Done (phone writes; desktop reader later) |
| R4 device smoke | Pending Rohan |

## Build note (2026-12-06)

`:format:test` covers KeepPartialGaps + prior suites (JDK 17). Local `:app:assembleDebug` still blocked without Android SDK licenses/packages. CI publishes Satchel APK. Mockup `110dcc2`; visual polish `b77397c`; Partial gaps + arrange/remind alarms in this commit.

## Done when (P3d)

- [ ] APK installs; share → desktop Inbox &lt;1 min
- [ ] Tick to-do on phone → desktop
- [ ] Tablet two-pane Keep\|To-do
- [ ] Journal History shows satchel actor
- [ ] Star on phone lands in `Todo/_stars.md` (and later desktop)
