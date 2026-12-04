# Voice Studio — Phase 07 Final Corrections & Architecture Acceptance

- Repository: `Sokphirun99/voxcpm2-voice-studio-web`
- Branch: `stage-phirun`
- Reviewed baseline: `99eb71881f83f8726a07377bdba9ef79989b2da6`
- Date: 2026-12-04
- Status: conditional acceptance; targeted follow-up, not a new feature phase

## 1. Objective and scope

Complete the outstanding Phase 07 safety, maintainability, and verification work. Preserve the implemented seven-stage dubbing workflow, all accepted Phases 01–06.2 functionality, existing project IDs, source media, reviewed dialogue, translations, speaker assignments, generated takes, and export history. Do not restart the original Phase 07 implementation or rebuild the application.

Read `AGENTS.md`, `docs/Voice-Studio-UX-V3-Roadmap-PDS.md`, `docs/Voice-Studio-UX-V3-Phase-07-Video-Dubbing.md`, `docs/UX-V3-PHASE7-PLAN.md`, `docs/Voice-Studio-UX-V3-Phase-7-Acceptance.md`, and the existing architecture documents before changing code. Establish the current checkout and working-tree state. Inspect and reproduce each finding first; if a finding is already resolved, document the evidence rather than duplicate the fix.

## 2. Baseline evidence

The reviewed commit's acceptance record reports 33 of 37 scenarios passed, 3 partial and 1 blocked; 751 JavaScript tests and 87 Python tests passed. Real local inference and decoding of a five-second aligned WAV and dubbed MP4 were reported. These are historical results, not independent reruns. Remaining scenarios: P7-30 combined processing/revision conflict, P7-33 representative performance, P7-34 keyboard-only workflow, P7-35 real VoiceOver. Real outputs should be reverified after relevant changes.

## 3. P1 — Explicit cue voice assignment

### Finding

`resolveSubtitleVoiceId` in `web/src/domain/subtitleTts.js` infers a cue override by comparing `segment.voiceId` with the active take's character ID. `attachSubtitleClipTake` writes the generated character into `voiceId`. After successful synthesis, an override can become indistinguishable from historical take metadata, potentially allowing the speaker mapping to supersede it.

### Required behavior

- Define a durable distinction between the user's explicit cue-level assignment and a generated take's voice provenance.
- Apply precedence consistently: explicit cue override, speaker assignment, selected default.
- Support clearing an override to inherit the speaker/default assignment.
- Preserve explicit assignments through synthesis, take selection, undo/redo where supported, autosave, recovery, and reopening.
- Changing a speaker mapping invalidates only dependent current takes. Never silently substitute an unavailable profile.
- Use compatible existing record fields or an additive backward-compatible representation if needed. Document legacy interpretation and ambiguity; never infer historical intent without evidence or perform a destructive migration.
- Extend existing strict voice-reference verification to any new assignment representation, including saved projects, deleted-but-recoverable records, drafts, and active editor snapshots.

### Regression tests

1. Cue override A → B with speaker mapping A; generate B and verify B remains the intended voice and the resulting take is current.
2. Select a historical take with another voice; verify intentional assignment is unchanged.
3. Clear override, change speaker mapping, and verify correct invalidation.
4. Save, reload and reopen; verify assignments and take history.
5. Verify unavailable voice ID blocks synthesis and strict deletion checks include all referenced profiles.
6. Legacy records retain their existing readable content and references.

Primary review targets: `subtitleTts.js`, `useSubtitleVoiceover.js`, subtitle cue editing UI, project serialization and recovery, existing voice-reference use cases, `subtitleTts.test.js`, `batchJobsPersistence.test.js`.

## 4. P1 — Translation readiness and explicit narration scope

### Finding

The workflow guide exposes missing/stale translation counts, but generation planning and export scope may omit missing translated cues. The current speech signature does not itself guarantee that a translation is current relative to its source.

### Required behavior

- Derive translation completeness/freshness from the authoritative cue state using existing domain policy.
- Share the readiness rule between guidance, synthesis actions, batch resume/retry, aligned WAV and narrated MP4 export. Revalidate at execution time, not only when rendering buttons.
- Full translated narration must cover every eligible original dialogue cue with valid, current translated text. Do not silently omit untranslated dialogue.
- Allow intentional partial dubbing only through an explicit, clearly labeled selected-cue scope; verify every cue within that scope.
- Original-language dubbing and original-audio-only export must not depend on translation completeness.
- Preserve reviewed text and prior takes when blocking, cancelling, or failing a request. Source edits invalidate translated narration as appropriate; preserve outdated takes as historical assets.
- Keep subtitle rendering options distinct from narration language and scope, and report precise blockers.

### Regression tests

7. Missing translation blocks full translated generation/export and identifies the cue.
8. Source-text edit marks a previously translated cue stale even when the translation string is unchanged.
9. A valid explicitly selected subset can export with clear scope; a stale/missing cue within that subset blocks it.
10. Original-language narration works with incomplete translations.
11. Retry/resume and direct action entry points cannot bypass validation.

Primary targets: `dubbingWorkflow.js`, `subtitleTts.js`, `useSubtitleVoiceover.js`, `VideoSubtitleWorkspace.jsx`, existing translation staleness and export validation helpers.

## 5. P1 — Export request identity and cancellation

### Finding

`useDubExportAction` awaits `mediaSubtitleGateway.exportDubbedVideo` and then downloads the returned blob and records successful export history. An explicit post-await identity/cancellation guard is needed to reject delayed obsolete results.

### Required behavior

- Capture immutable export input/request identity, including originating project, relevant media/job identity, relevant cue/take and export configuration version, and cancellation signal.
- Ensure the current owner and request are still valid after each asynchronous boundary and immediately before download/history/status updates. Reuse established epoch and change-version patterns where appropriate.
- Do not download or record success after cancellation, obsolete project state, or a relevant revision conflict. If an output was already produced by the backend, do not misrepresent it as a successful current-editor export.
- Do not let an old request clear busy state for a newer request.
- Preserve completed takes, prior exports and recovery records. Provide actionable errors and allow safe retries.
- Test the corresponding aligned WAV/preview paths wherever asynchronous work can outlive its input. Preserve valid export modes and existing local media service interfaces.

### Regression tests

12. Gateway resolves successfully after cancellation: no automatic download and no success history.
13. Gateway resolves after project/source replacement or relevant configuration change: no result attaches to another project.
14. Older request finishes after newer request starts: busy state and output belong to the current owner.
15. Active narration generation encounters an actual or controlled revision conflict: no silent overwrite, durable recovery remains available.
16. Active export encounters a conflict: preserve existing project work and reject obsolete result application.
17. Failure, cancellation and retry retain existing audio assets; successful current request records history exactly once.

Primary targets: `useSubtitleVoiceover.js`, `videoDubExport.js`, project transition/autosave/conflict hooks, `videoDubExportMounted.test.js`, `batchJobsPersistence.test.js`, `release3Regression.test.js`.

## 6. Targeted architecture and algorithms

The preceding audit recorded `useSubtitleVoiceover.js` growing from 1,947 to 2,149 physical lines and the main subtitle workspace cyclomatic complexity rising from 57 to 61. These are review signals rather than arbitrary size limits. Maintain the established architecture, scoped Zustand playback store, and existing public controller interface.

Inspect the existing boundaries and extract the highest-risk cohesive responsibilities incrementally:

- Narration job lifecycle: planning execution, cancellation, retry, stale request guards, job progress.
- Take persistence and hydration: asset attachment, durable restoration, resource ownership.
- Preview/playback: object URL lifecycle, audio resource cleanup, stale preview guards.
- Export lifecycle: request preparation, validation, execution, identity checks and completion.
- Pure domain policies: explicit voice assignment, scope/readiness and timing validation. Reuse current modules where cohesive; do not create redundant layers or another state owner.

Make one behavior-preserving extraction at a time with characterization/regression tests. Measure before and after with the same documented metric method. Use keyed lookup for repeated joins where justified, preserve deterministic cue order and Khmer Unicode behavior, and avoid repeated scans or large binary copies when measured evidence supports improvement. Do not claim a complexity reduction merely because code moved to another file. Do not refactor unrelated TTS or project features.

Report source and function sizes, cyclomatic complexity and cognitive proxy, dependency direction, detected cycles, actual algorithm measurements and deferred debt. Maintain `npm run check:architecture`. Do not weaken tests, lint or architecture checks.

## 7. Acceptance verification

### Automated checks

Run against the final working tree and record the exact checkout, commands, counts, failures and warnings:

```bash
git status --short --branch
git rev-parse HEAD
(cd web && npm test)
(cd web && npm run lint)
(cd web && npm run check:architecture)
(cd web && npm run build)
(cd media && .venv/bin/pytest -q tests)
git diff --check
```

Use existing configured environments; do not install dependencies, restart shared services or alter real data without authorization. If blocked, report the reason and actual checks completed.

### Live and isolated verification

- P7-30: combined generation/export and revision-conflict races; verify durable local and remote work preservation across reload.
- P7-33: representative long media or large-cue fixture. Document duration, cue count, hardware, workload, browser render/memory measurements and method. Helper microbenchmarks alone do not qualify as a browser performance test.
- P7-34: complete keyboard-only workflow (entry, language, speaker mapping, generation/cancel, timing, preview, export), focus order and visible focus. Check 1024/1280/1440/1920 CSS px in both themes.
- P7-35: actual VoiceOver session where available; otherwise blocked, not passed. Accessibility snapshots are supplementary.
- Repeat isolated original/translated narration using English and Khmer, with authorized/built-in voice profiles and synthetic media. Confirm voice assignment, timing, audio mode, durable takes after reopening, aligned WAV and narrated MP4. Inspect with FFprobe and decode fully with FFmpeg. Where feasible listen to outputs; decoding alone does not establish speech quality.
- Preserve non-destructive source relinking and Phase 5/6 safety. Ensure failed exports do not enter successful history.
- Remove only identified disposable smoke-test records through supported APIs, with verification that they are test-owned and safe to remove. See the existing Phase 7 acceptance record for fixture IDs. If services are unavailable, report outstanding cleanup; never manually modify persistent data or delete unrelated records.

## 8. Documentation and deliverables

Update `docs/UX-V3-PHASE7-PLAN.md`, `docs/Voice-Studio-UX-V3-Phase-7-Acceptance.md`, `docs/architecture/ARCHITECTURE-AUDIT.md`, `docs/architecture/REFACTORING-REPORT.md`, and architecture ownership/decision records as needed. Include confirmed root causes, actual fixes, changed files, test scenarios, before/after metrics, live evidence, limitations, cleanup status, and a P7-01–P7-37 acceptance matrix. Distinguish reported historical results from current execution. Do not invent passing tests or measurements.

## 9. Non-negotiable constraints

Preserve React 19, Vite, colors, existing AI engines, local-first operation, exactly two primary Home creation workflows, shared media workspace and controller, scoped Zustand playback, durable project recovery and strict voice-reference protection. No duplicate pipeline, unnecessary dependencies, destructive migration, upstream engine edit, unrelated feature, or removal of working functionality. Do not commit, push, deploy, or start Phase 08 without owner authorization.

## 10. Definition of done

All three P1 findings have been reproduced and corrected, or disproved with explicit tests and evidence. The core narration/export paths have focused, testable boundaries and no new detected forbidden imports/cycles. Automated checks pass, combined concurrency cases are verified, and current isolated media results are recorded. Unavailable real-user/device checks remain explicit release gates. Submit an acceptance report for owner review before moving to Phase 08.

## 11. Coding-agent prompt

Read this document in full and the referenced project documents. Work on `stage-phirun`, baseline `99eb718`, and first inspect the current checkout. Implement the targeted Phase 07 final corrections in priority order: explicit cue voice assignment, translation readiness/scope, asynchronous export safety, targeted voiceover decomposition, and acceptance verification. Preserve all accepted functionality and architectural constraints. Add regression tests before or alongside each fix; run all applicable checks and document actual results. Stop after the acceptance report; do not commit, push, deploy, or begin Phase 08 without approval.
