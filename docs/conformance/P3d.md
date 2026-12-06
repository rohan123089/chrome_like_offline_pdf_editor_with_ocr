---
type: audit
date: 2026-12-06
project: chrome_like_offline_pdf_editor_with_ocr
status: active
tags: [type/audit, kula, conformance, p3d, satchel]
source: agent A6-A draft after mockup-faithful UI pass
---

# P3d Kula Satchel — conformance audit

Base: worktree `C:\KulaAgents\wt-a6-satchel` (`agent/a6-satchel`). Look: Paper & Ink (not mockup Caprasimo). Nav: Keep · To-do · + · Inbox · Read (P3d lock).

## Board checklist

| Board | Status | Notes |
|---|---|---|
| 1 Keep | Partial | Two-col masonry, search, Take a note, label chips, pin, checklist ticks, open card. Missing: link preview images, PDF/file/voice rich surfaces, linked-page crumb. |
| 2 Open a card | Partial | Editor with pin, color, checklist tick, archive. No reminder UI, attachments row, nest add-item. |
| 3 Arrange / style | Missing | Cut (page themes); no drag arrange. |
| 4–5 To-do | Partial | Title + counts, list tabs, Overdue/Today/Show more, folded Soon/Later, add + When?, tick, steps label. No Top-3 stars, When picker sheet. |
| 6 Keep something | Partial | Kind icon grid, why, link preview text, Cancel/Keep it, footer. Photo/Voice/File pickers wired; no live camera/mic recorder UI. |
| 7 Share-in | Partial | Keep something sheet; Inbox vs Save page. No rich video toggles (plan: no video download). |
| 8 Reader | Partial | Saved reader with Aa, Highlight/Note/Done/Archive. Layout thinner than sketch. |
| 9 Capture bubble | Partial | Overlay FGS + expand; off by default. Chrome is system Button, not drawn bubble. |
| 14 Backup | Partial | Pair + toggles + Back up now. |
| 15 On this phone | Partial | Breakdown + Free up when paired. |
| 10–13 Library/Notes/PDF/Sync | N/A | Not Satchel. |

## Contracts / journal

| Item | Status |
|---|---|
| Shared fixtures `tests/fixtures/contracts/` | Present |
| Actor `satchel` on vault writes | Done (Journal.kt + VaultAccess) |
| Offline queue flush journals | Done |
| R4 device smoke | Pending Rohan |

## Smallest visual fixes (≤10)

1. Keep wall: show link site chip when `kind=link` and url in FM.
2. To-do: star Top-3 (cap 3) if desktop stars sync.
3. Plus: show attachment thumbnail name after pick.
4. Reader: action bar spacing closer to board 8.
5. Bubble: terracotta circle draw instead of default Button.
6. Inbox: empty filter chip “All sources”.
7. Card: “+ Add item” for lists.
8. Keep: empty loading copy (not spinner-only).
9. Backup: progress bar placeholder when lastStatus set.
10. Dark theme screenshot pass after APK install.

## Build note (2026-12-06)

`:format:test` green (JDK 17). Node `satchel-contract-fixtures` 5/5. Local `:app:assembleDebug` blocked: `%LOCALAPPDATA%\Android\Sdk` has no platforms/build-tools installed (license/packages). CI job in `build-tablet-apk.yml` publishes `Kula-Satchel-Android.apk` when pushed. Commit on `agent/a6-satchel`: `110dcc2`.

## Done when (P3d)

- [ ] APK installs; share → desktop Inbox &lt;1 min
- [ ] Tick to-do on phone → desktop
- [ ] Tablet two-pane Keep\|To-do
- [ ] Journal History shows satchel actor
