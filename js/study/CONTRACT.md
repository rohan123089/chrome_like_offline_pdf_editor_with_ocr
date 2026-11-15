# Study / vault-index contract (frozen)

> Change an entry here first, add a dated Log line, then change code.
> S5 ([[Kula-Build-Order-Plan]] / [[RAG-and-Small-Model-Retrieve-Plan]]): one store for Ask, Tutor, MCP `find_evidence`, and exact search.

## Hand-offs

| Name | Owner | Role |
|---|---|---|
| `ingestPages` | Librarian | Turn page/heading texts into labeled chunks; upsert by doc path + content hash |
| `labelChunks` | Librarian | Instant rule labels (no AI); Phase 4 may add cached AI labels |
| `retrieve` | Librarian | `{ mode: "exact" \| "evidence" \| "structured", query, … }` → hits / pack / rows |
| `searchStudyDb` | Librarian | Thin exact search for the recorder (`{ kind, target, page, title, snippet, score }`) |
| `buildPacket` | Librarian | Study packet: target + bridge + traps (Phase 2+) |
| `buildPrompt` / `verifyQuestion` | Tutor | Later |
| `replaceAiSection` | Shared | Safe `<!-- AI_SECTION:id -->` write; fingerprint last body |
| Recording-busy pause | Librarian | Background ingest/label pauses while recorder is recording/refining |

## Store

- DB name: `vault_index.db` (not `study_workspace.db`).
- Tables: `documents`, `chunks`, `chunk_links`, FTS5 over chunk text.
- Chunk ids are stable across Ask / Tutor / MCP.
- Privacy: `documents.privacy` (`open` \| `ai-ok-local` \| `local-only`); AI-facing modes filter out blocked zones.

## Log

- 2026-11-14 — Contract opened for S5 Phase 0–1. One store; rename from study-only.
- 2026-11-14 — `retrieve` exact+evidence live; MCP `find_evidence`; Ask uses askWithSearch. Persist: OPFS (worker) or IndexedDB blob.
- 2026-11-14 — Home Ask + study readiness + `wireRecorderPause` in app.
