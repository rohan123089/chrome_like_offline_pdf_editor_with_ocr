# Kula reset state (post-cleanup)

Date: 2026-12-06 · Working branch: `claude/kula-daily-use-2026-11`

## Git

- One worktree: the inner repo checkout only.
- `agent/a6-satchel` merged (Satchel app, live Yjs, clipboard IME).
- Local `agent/a1`–`a7` branches deleted; remote `origin/agent/a6-satchel` left alone.
- Launchers in repo: `Open Kula.bat` + `Start-Web.bat` only (`Open PDF Editor.bat` removed).

## Archive

Obsolete paths moved to `C:\KulaAgents-archive\cleanup-2026-12-06\` (see `MANIFEST.txt` there):

- `%APPDATA%\Offline PDF Editor` (legacy profile; live app uses `%APPDATA%\Kula`)
- `%APPDATA%\chrome_like_offline_pdf_editor_with_ocr`
- Outer `Gemini_Bridge`
- `C:\KulaAgents\a3-npm-test*.log` (folder removed when empty)
- `C:\Projects\Canvas PDF opener - Copy`
- Downloads `Kula-Nook-Reader-Spec.md`

## Do not touch

- `%APPDATA%\Kula` (live profile; `.migrated-from-ope` present)
- Downloads `Organizer` / Desktop `Organizer.lnk`
- `%LOCALAPPDATA%\SharedOCR`
- `dist\`, `node_modules\`, `vendor\`

## Rebuildable junk cleared

Deleted gitignored Android/Nook build outputs under `tablet/**/build`, `tablet/.gradle`, `nook*/bin|gen`, plus test logs and root `Kula-fixed.mcpb`.
