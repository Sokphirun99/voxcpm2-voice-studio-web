# Voice Studio UX V3 — Phase 08 Implementation Plan

**Phase:** 08 · Projects & Processing Tasks
**Specification:** [Voice-Studio-UX-V3-Phase-08-Projects-Processing-Tasks.md](./Voice-Studio-UX-V3-Phase-08-Projects-Processing-Tasks.md) (preserved unchanged)
**Branch / baseline:** `stage-phirun` / `1dceffa`
**Status:** Implemented and verified in an isolated worktree; uncommitted and awaiting owner review

## 1. Baseline (re-established in this worktree)

| Check | Baseline result |
|---|---|
| `cd web && npm test` | 767 passed, 0 failed |
| `cd web && npm run lint` | Passed; 240 files |
| `cd web && npm run check:architecture` | 135 source modules, 413 relative edges, 0 cycles, 0 forbidden layer imports |
| `cd web && npm run build` | Passed; 197 modules; 1,084.90 kB minified / 312.15 kB gzip; existing >500 kB advisory |
| `cd media && .venv/bin/pytest -q tests` | 87 passed (one Starlette/httpx deprecation warning) |
| `git diff --check` | Passed |

The media suite requires the upstream `engine/` checkout to exist for `test_setup_script.py`; this worktree links it read-only and does not modify it.

## 2. Confirmed investigation targets

These are source-backed hypotheses from the specification. Each is characterized by a failing regression test before a fix; hypotheses that do not reproduce are recorded, not "fixed".

1. **Stale background commits (P1).** `saveProjectMutationWithRetry` re-reads the latest revision and reapplies a targeted mutation, but the mutation callback does not re-check semantic input identity (segment text, language, voice intent, translation provenance, source media). A delayed synthesis/translation/extraction can therefore attach output produced from older input. Affected executors live in `useProductionJobs.js`.
2. **Ownership on commit (P1).** `item_complete` and `complete` lifecycle actions do not assert worker ownership, unlike `prepare`, `start`, `heartbeat`, and `item_start`. A stale tab that lost its lease can still commit item completion.
3. **Post-response export commits (P1).** Video burn/dub executors upload the artifact and record export history without re-checking cancellation, worker state, or current project identity after the gateway response; history can be recorded when upload produced no durable asset.
4. **Extraction replacement (P1).** A background transcription replaces the project's cue list wholesale without checking the source/transcript state that was authorized when the job was enqueued.
5. **Project discovery (P2).** `useProjects` drops the repository's `total`/`hasMore` pagination metadata, always requests offset 0, and has no load-more or sort control. The offline localStorage fallback is indistinguishable from authoritative server results.
6. **Project lifecycle (P2).** Rename/duplicate/delete operate directly on the repository while an editor may hold unsaved work.
7. **Processing tasks UX (P2).** Summary counts, per-row details, cancellation-vs-failure distinction, and action availability are partly derived in the component rather than from the authoritative domain state.
8. **Oversized modules (P2).** `useProductionJobs.js`, `productionJobs.js`, `useProjects.js` and related presentation modules are reviewed for cohesive extraction after safety fixes.

## 3. Workstreams and order

### W1 — Characterization harness

- Add deterministic fixtures and regression tests at the owning seams:
  - mounted hook tests for stale synthesis/translation/extraction commits;
  - domain transition tests for worker ownership;
  - repository/server tests for paging and offline metadata;
  - mounted UI tests for Projects and Processing Tasks.
- Use fake clocks, fake repositories and synthetic fixtures only. Never touch real user data.

### W2 — Job-input identity and stale-write safety

- Add a pure domain module for commit-time preconditions (expected project ID, segment ID, text, languages, voice intent, translation provenance, source identity, export settings identity).
- Capture the minimum immutable input metadata at enqueue time in existing job/item metadata (no new storage schema).
- Before each irreversible project/history commit: re-read authoritative project state, revalidate the semantic precondition, and use `expectedRevision` for the write.
- Fail closed with an actionable message; retain completed artifacts; never overwrite newer reviewed work.
- Reuse Phase 07 rules (`subtitleTts.js`, `subtitleVoiceAssignment.js`, `subtitleDubExport.js`) rather than duplicating them.

### W3 — Worker ownership, cancellation, recovery

- Pass `workerSessionId` through `item_complete` and `complete`, and assert ownership in the domain transition (backward compatible when absent).
- Check cancellation/ownership after each await that changes external state and before attach/upload/history.
- Only record export history after a durable artifact exists and the current project/settings identity still matches.
- Preserve completed items on cancel/partial failure; retry only remaining or invalidated work.
- Keep the existing heartbeat/staleness contract; no speculative concurrency increase.

### W4 — Project discovery

- Consume `total`/`hasMore`, append pages with ID deduplication, reset on search/filter/sort changes, and keep the existing request-sequence guard.
- Preserve search/filter/sort across refreshes and when returning from an editor.
- Add a sort control backed by deterministic client ordering of the complete loaded set only where the server contract is paginated by `updatedAt`; never present a partial page as a globally sorted result.
- Mark offline fallback results explicitly as cached/incomplete and keep them non-authoritative.
- Distinguish empty library, no matching results, loading, offline and error states.

### W5 — Safe project lifecycle

- Coordinate rename/duplicate/delete with the active editor and autosave state; never save an unrelated stale snapshot.
- Rename uses revision-aware targeted updates and reports conflicts explicitly.
- Duplicate confirms the created ID/revision before navigating; no worker ownership is copied.
- Delete keeps soft-delete semantics, requires explicit confirmation, and coordinates active jobs/dirty editors. Restore only if the existing API supports it.

### W6 — Processing tasks UX

- Summary counts (active, needs attention, completed) from `summarizeJobs`.
- Per task: type/title, project, truthful state label, actual completed/total, last update, and contextual actions.
- Expandable details: items, artifacts, errors, retry reason.
- Distinguish queued/running/cancel-requested/cancelled/interrupted/failed/completed; indeterminate progress where totals are unavailable.
- Confirm history cleanup and explain its scope.
- Describe processing honestly as browser-owned with durable checkpoints.

### W7 — Architecture and measured extraction

- Extract cohesive responsibilities only after W2–W6:
  - pure commit-precondition rules → domain;
  - job execution/commit helpers → focused presentation modules;
  - project query state → focused hook.
- Keep one project owner and one shared job coordinator; no parallel queue or store.
- Run the AST measurement procedure documented in `ARCHITECTURE-AUDIT.md` before/after; record CC and cognitive proxy honestly. Do not claim a reduction from moving code.
- `npm run check:architecture` after every extraction.

### W8 — Acceptance and documentation

- Update `docs/Voice-Studio-UX-V3-Phase-8-Acceptance.md` with the 42-row matrix and evidence classification.
- Update `ARCHITECTURE-AUDIT.md`, `SYSTEM-ARCHITECTURE.md`, `CODE-QUALITY-STANDARDS.md`, `REFACTORING-REPORT.md` only for actual changes.
- Record blockers (real browser automation, real VoiceOver, live model/media services, long-media profiling) explicitly.
- Full final verification: JS suite, Python suite, lint, architecture, build, `git diff --check`.

## 4. Evidence classification

Every acceptance row is labelled as one of: **automated unit/integration**, **mounted UI**, **isolated browser**, **real local service/media**, **manual**, or **blocked**. A passing mock test is never described as live-service evidence. VoiceOver cannot be claimed from an accessibility snapshot.

## 5. Known blockers in this environment

- Real VoiceOver operation: blocked (no screen-reader automation surface).
- Subjective voice quality: requires a person.
- Full long-video/device profiling: not available in the automated session; synthetic large-cue profiling is used where feasible.
- Live model/media services: only if the existing local stack is reachable; shared services are never restarted, models never downloaded, and real user data never touched.

## 6. Exit criteria

1. Confirmed P1 stale-write/ownership/data-loss hazards fixed and regression-tested.
2. Phase 01–07 behavior preserved (full suite green).
3. Project and job workflows have explicit failure/recovery paths.
4. Full applicable suites, lint, architecture, build and diff checks pass.
5. Acceptance evidence and remaining debt are documented honestly.

## 7. Final result

All eight workstreams are implemented. The full 42-row evidence matrix is in [Voice-Studio-UX-V3-Phase-8-Acceptance.md](./Voice-Studio-UX-V3-Phase-8-Acceptance.md); the measured extraction is recorded in the [architecture audit](./architecture/ARCHITECTURE-AUDIT.md#phase-08-snapshot-projects--processing-tasks).

| Workstream | Result |
|---|---|
| W1 Baseline/characterization | 767-test baseline recorded; isolated worktree with synthetic fixtures only. |
| W2 Job-input identity | Pure `jobCommitValidation.js`; executors re-read authoritative state, validate semantic input, and save with `expectedRevision`; failed verdicts become actionable validation codes. |
| W3 Ownership/cancellation/recovery | `workerSessionId` on item/job completion; ownership asserted additively; cancellation/ownership rechecked before uploads/history; export history requires a durable artifact. |
| W4 Project discovery | Server-backed pagination with `total`/`hasMore`, ID deduplication, stable sort, Khmer search, confirmed totals, load-more, explicit offline/incomplete results, and distinct empty/no-results states. |
| W5 Safe lifecycle | Rename flushes the editor, reads authoritative state, and adopts the confirmed revision; duplicate is independent; delete is revision-aware and blocked by active work/dirty editors; soft-delete plus Trash/Restore uses the existing contract. |
| W6 Processing tasks UX | Truthful summary/progress, per-item statuses/errors, artifact links with explicit unavailable states, missing-project notice, and confirmed scoped history cleanup. |
| W7 Measured extraction | `BatchJobsCards.jsx` and `useProjectList.js` extracted; `jobCommitValidation.js` and `projectMutationGuards.js` added. Source-wide metrics and per-file complexity are reported, including the added CC ≥20 progress section; no reduction is claimed from moving code. |
| W8 Acceptance | 805 JavaScript tests, 87 Python tests, lint 246 files, 139 modules / 424 edges / 0 cycles, production build, and `git diff --check` pass. Blockers (real VoiceOver, browser sweep, full long-video profiling) are labelled partial/blocked. |

State is intentionally uncommitted, unpushed, undeployed, and Phase 09 has not started. The shared services were not restarted and no real user data or `engine/` files were modified.
