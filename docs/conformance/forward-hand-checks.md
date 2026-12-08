# Forward hand checks (after polish 2026-12-07)

Agent finished source polish + P2 dock shell. These gates need Rohan's hands (agents do not run `build:app` / push / paste Cloudflare tokens).

## Phase 2 — Packaged smoke (R2 / R3 / P3e)

1. Close Kula → `npm run build:app` (source is ahead of tonight's earlier exe) → open `dist\win-unpacked\Kula.exe`.
2. **R2:** 20 Add saves; 10 keyboard triages; Z undo; Keep preview; Throw away → `_Quarantine/`.
3. **R3:** Ctrl+J; list rename across restart; tick shade ↔ note; Keep drag; fixed Where-it-lives rows (Boards/Kula/Clinic/SDOY/Life); Keep wall loading flash then cards.
4. **P3e:** Paper & Ink light/dark; Classic fonts offline; reduced motion.
5. **P2 dock:** AI button opens dock; AI | Study tabs switch; Study without a PDF stays on AI.

Tick Implementation Plan P3a/b/c/e + R2/R3 after pass.

## Phase 3A — Online copy R1

1. Settings → Online copy → Sync now (no tokens in chat).
2. If auth/Worker mismatch: redeploy from Settings; `docs/online-copy-clean-install.md`.
3. Exclusions never mirror; one cloud proposal → History + Undo.
4. Tick **R1**.

## Phase 3B — Satchel R4

Local `:app:assembleDebug` blocked here (`JAVA_HOME` points at a missing Android Studio JBR). Use CI APK or fix JAVA_HOME, then:

1. Install APK; pair QR (`kula-phone-v1`).
2. Share → desktop Inbox &lt;1 min; tick phone→desktop; tablet two-pane; History shows `satchel`; star → `Todo/_stars.md`.
3. Tick **R4** / P3d.

## Agent commits on this branch (ahead of origin)

- Settings ambient + Nook Home allowlist
- Keep loading/error, fixed Where-views, journal C5/C3
- P2 `js/rightDock.js` (AI + Study tabs)
