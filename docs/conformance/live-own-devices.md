---
type: audit
date: 2026-12-06
project: chrome_like_offline_pdf_editor_with_ocr
status: active
tags: [type/audit, kula, conformance, live, sync-kit, satchel]
source: own-device live edit implementation pass
---

# Own-device Live — conformance

## Pairings (never merge)

| Version | Job |
|---|---|
| Syncthing device ID | Folders in step |
| `kula-cloud-v1` | Online copy / phone backup |
| `kula-live-v1` | Simultaneous editing (Sync Kit) |

## Phase checklist

| Phase | Status | Notes |
|---|---|---|
| 0 Relay | Done | `https://kula-sync-kit-relay.rohan-kula.workers.dev` health ok; baked into `defaultRelay.json`; local W3 tests green |
| day-1 cloud QR | Done (code) | Desktop `pairingPayload` + Settings Connect QR; Satchel paste hides URL/token for v1. R4 device smoke still Rohan |
| 1 Vault-path Live | Done (code) | `.kula/personal.json` + collab-docs; live locks; chip wording; Live pairing QR in Settings |
| 2 Satchel WebView | Done (code) | Real Sync Kit/Yjs bundle (`assets/live/bundle.js` ~300 KiB) + `host.html`; Go live on card |
| 3 PDF ink | Done (v1 stub) | Ink canvas in host; flush to `.live-ink.json` sidecar |
| 4 Seamless | Done (code) | Auto-join via WS peers (desktop + Satchel); durable `.kula/live-locks.json`; leave flush; quarantine `.sync-conflict-*` on Live paths |

## R4b Live (pending device)

- [ ] Type on phone Live note → laptop chip Live &lt;2s on same relay
- [ ] Stroke ink on phone → laptop annot session / sidecar
- [ ] Leave Live → vault file journaled (`satchel` / `human`)

## Writer rule

While Live: only flush path writes the vault file (`reason: live flush` / `client: live-flush`).
`sync-kit-live-lock` mirrors to `.kula/live-locks.json` (TTL soft window after leave). Folder watcher
quarantines Syncthing `.sync-conflict-*` siblings for recently Live paths into `_Quarantine/live-conflict/`.
