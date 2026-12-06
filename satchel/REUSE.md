---
type: project-note
date: 2026-12-05
project: chrome_like_offline_pdf_editor_with_ocr
status: active
tags: [type/project-note, source/session, kula, satchel]
source: agent A6 P3d pre-build survey
---

# Satchel reuse note (checked before code)

What was opened: P3d card + Rules / Look / Contracts; Master locks 29 and 32; `docs/remote-access-and-phone-plan.md`; Shared-Sync-Engine; `tablet/` (Gradle, Theme, Library SAF, MainActivity folder pick, manifest); Shelf at `C:\Projects\Shelf` (manifest share filters, IncomingPlugin, `www/lib/outbox.js`, `jobs.js`, `net.js`, OCR plugin); desktop `js/capture/captureFormat.js`, Keep/Inbox actions, `tests/capture-format-tests.mjs`.

## Reuse from `tablet/`

| Take | Why |
|---|---|
| Compose + Material3 stack, minSdk **29**, AGP/Kotlin versions from `libs.versions.toml` | Same floor as the workspace app; UI toolkit the plan says to follow |
| `OpenDocumentTree` + persistable URI permission (`Library.addFolder` / MainActivity launchers) | Vault folder pick without All Files Access |
| Document tree walk that skips `.stfolder` / `.stversions` / dotted names | Syncthing-safe listing |
| Intent to open a PDF in another app | Read tab → existing `tablet/` PDF app |
| Do **not** depend on `:syncthing` or change `tablet/` | Lock 29 + Shared-Sync: one engine per device; Satchel is files-only |

## Reuse from Shelf

| Take | Why |
|---|---|
| `ACTION_SEND` / `SEND_MULTIPLE` filters (text, image, `*/*`) + singleTask MainActivity | Share target that lands in one place |
| Incoming-style parse once (text / URL / URI / mime) then clear | One capture per share |
| Outbox pattern: stage locally, flush when the vault is writable | Offline: one Inbox file when signal/folder returns; **not** Shelf’s encrypted hub transport |
| `Net.call`-style single logged HTTP for link preview (short timeout) | Matches desktop “one logged network function” |
| Do **not** copy Jobs scheduler, OCR plugin, camera pipeline, or encrypted outbox wire | Later items / wrong product; Satchel uses vault Markdown only |

## Deliberately not reused

- Tablet Desk Theme (Classic warm) → Satchel uses **Paper & Ink** tokens from the plan
- Shelf Outbox encryption / hub QR / LAN flush
- Any second database or Syncthing binary inside Satchel

## Format lock

Inbox / Keep / to-do text must match desktop Contracts. Shared fixtures live under `tests/fixtures/contracts/` and are copied into Satchel test resources so Kotlin and Node assert the same bytes.

## Later boards (8 / 9 / 14 / 15)

| Take | Why |
|---|---|
| `SavedFormat` + `ArticleExtract` (format module) | Offline reader edits + Readability-style HTML → Markdown; fixtures `saved-page.md`, `article-sample.html` |
| `Seal` / `Keys` / `CloudFiles` / `CloudClient` / `BackupGate` / `FreeUpPolicy` | Byte-compatible with `electron/cloudVault/*` (AES-GCM chunk seal, KULA recovery, 8 MB chunks) |
| `CloudPairing` + EncryptedSharedPreferences | Derived keys never land in the vault |
| `CaptureBubbleService` + `SYSTEM_ALERT_WINDOW` FGS | Real overlay bubble; Settings off by default; boot only if enabled |
| WorkManager `BackupWorker` | Wi‑Fi + charging gates; vault folders + optional Screenshots/Camera |
| Phone storage + Free up | Manifest id/sha trust check; notes older than this week only |
