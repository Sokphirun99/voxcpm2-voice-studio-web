# Voice Studio UX V3 — Phase 7 Implementation Plan

**Repository:** `Sokphirun99/voxcpm2-voice-studio-web`  
**Branch / baseline:** `stage-phirun` / `6ffbb94`  
**Plan date:** 2026-12-03  
**Scope:** guided video dubbing within the existing subtitle project and media workspace

## Baseline

The checkout matches the requested branch and reviewed baseline. The only pre-existing untracked file is the owner-provided `docs/Voice-Studio-UX-V3-Phase-07-Video-Dubbing.md`; it is specification input and is being preserved unchanged.

Baseline checks, run before source changes:

| Check | Result |
|---|---|
| `cd web && npm test -- --test-reporter=spec` | 742 passed, 0 failed (16.7 s) |
| `cd web && npm run lint` | Passed; 231 files checked |
| `cd web && npm run check:architecture` | Passed; 129 source modules, 395 relative edges, no detected static cycles or forbidden layer imports |
| `cd web && npm run build` | Passed; 1,056.17 kB minified JS (304.17 kB gzip), existing 500 kB chunk advisory |
| `cd media && .venv/bin/pytest -q tests` | 87 passed; one existing Starlette/httpx `TestClient` deprecation warning |
| `git diff --check` | Passed; baseline had no tracked changes |

### Baseline structure and complexity

File and callable measurements use the method in `docs/architecture/ARCHITECTURE-AUDIT.md`: physical source lines, inclusive AST callable spans, cyclomatic decision counts, and the explicitly documented local cognitive-complexity proxy. This pass used Node 22.23.4 and the machine-installed `@babel/parser` 7.26.7. It measures the reviewed files at the current checkout; the parser was not added to project dependencies.

| Module | Lines | Longest callable (lines; CC / cognitive proxy) | Notable callable |
|---|---:|---|---|
| `useSubtitleVoiceover.js` | 1,947 | `useSubtitleVoiceover` 697; 14 / 13 | `processTrackedSubtitleTarget` 103; 26 / 31; anonymous callback 45; 48 / 51 |
| `DubbingWorkflowGuide.jsx` | 280 | `DubbingWorkflowGuide` 136; 7 / 6 | `resolveStepContent` 83; 27 / 42 |
| `VideoSubtitleWorkspace.jsx` | 1,529 | `VideoSubtitleWorkspace` 857; 57 / 56 | `SubtitleCueList` 208; 15 / 15 |
| `subtitleTts.js` | 681 | `assembleTimelineAlignedVoiceover` 29; 4 / 3 | `buildTakeSpecFromRecord` 16; 16 / 15 |
| `audioAssembly.js` | 277 | `createAssembledRecording` 23; 1 / 0 | `resolveTakeAudioBlob` 17; 11 / 13 |
| `durationMismatch.js` | 474 | `computeShiftFeasibility` 18; 14 / 15 | — |
| `videoDubExport.js` | 333 | `formatVideoAudioModeSummary` 18; 6 / 7 | — |
| `useProductionJobs.js` | 1,193 | `useProductionJobs` 303; 5 / 4 | `finalizeJobFailure` 52; 25 / 29 |

The same AST pass counted 129 source modules, 41,550 physical source lines, 3,560 callable nodes, 37 callables at CC ≥20, and 109 at cognitive proxy ≥15. The architecture checker independently reports the 395 relative edges and no static cycles. These structural counts are review signals, not quality grades.

## Existing functionality to preserve

- `VideoSubtitleWorkspace` and `useVideoSubtitles` remain the sole subtitle project/state owners. `DubbingWorkflowGuide` already enters and exits dubbing in the same workspace.
- Original dialogue, reviewed translations, cue IDs/timing, source bytes, existing take history, voice catalog, export history, revision conflict handling, and durable recovery keep their current storage contracts.
- `useSubtitleVoiceover` already supports selected-batch synthesis, durable jobs, cancellation, partial completion, take reuse, timing review, preview, aligned WAV, MP4 export and supported audio/subtitle modes.
- `subtitleTts.js`, `durationMismatch.js`, `audioAssembly.js`, `videoDubExport.js`, `productionJobs.js`, and the existing media gateway remain the domain and infrastructure sources of truth.
- Zustand remains scoped to subtitle playback. No new framework, model, service, dependency, route, or Home workflow is planned.

## Confirmed gaps and implemented changes

1. The original guide had four broad steps. It now derives seven stages and surfaces original/translated narration, voice assignments, current blockers, and next actions in the existing workspace. Workflow decisions are pure domain rules.
2. Generation planning now resolves cue override → speaker map → selected default, and takes include the selected language in their identity. Unavailable voice assignments fail with a visible error instead of substituting another profile.
3. Generation checks current project/source/dialogue identity across synthesis, asset persistence, and editor commit boundaries. Completed clips remain durable through cancellation and partial failure. A project-transition regression also led the hydrator to rerun after transient clip state is cleared.
4. Existing timing, format validation, mix bounds, export presets, failure handling, and successful-export history remain in their existing domain/gateway path. Targeted tests cover the new language/voice planning and stale-result cases.
5. A keyed lookup benchmark justified the repeated ID map path. The voiceover planner benchmark is slower in absolute time because it resolves more inputs and reuse state; it is documented as additional measured work, not an optimization. Active-cue time lookup remains a simple scan to preserve input-order behavior.

## Implemented files

### Source

- `web/src/domain/dubbingWorkflow.js` — new pure stage and readiness rules.
- `web/src/domain/subtitleTts.js` — deterministic cue/voice generation planning and current-take reuse rules.
- `web/src/presentation/components/DubbingWorkflowGuide.jsx` — state-derived guided stages and voice/language selection presentation.
- `web/src/presentation/components/DubbingSpeakerAssignments.jsx` — focused speaker-to-voice controls.
- `web/src/presentation/components/VideoSubtitleWorkspace.jsx` — wire existing project options, speakers, voice catalog and controller callbacks; no new project/controller.
- `web/src/presentation/hooks/useSubtitleVoiceover.js` — execute per-cue plans; reject obsolete async results while retaining valid completed takes.
- `web/src/presentation/hooks/useSubtitleSourceMediaPersistence.js` — retain the source-media durable-asset/status lifecycle.
- `web/src/presentation/components/SubtitleSegmentRow.jsx` and `web/src/presentation/styles/studio.css` — keep cue voice states and workflow presentation integrated with existing UI.
- Existing related domain, gateway, repository, job, playback and export modules only if tests demonstrate a contract gap.

### Tests and documentation

- Add focused pure-domain and mounted-workspace regressions in `web/tests/domain/` and `web/tests/presentation/` for language choice, speaker mapping and overrides, stale async results, and export coverage.
- Update `docs/Voice-Studio-UX-V3-Phase-7-Acceptance.md` with P7-01 through P7-37 evidence, command output, modified-file inventory and blockers.
- Update `docs/architecture/ARCHITECTURE-AUDIT.md`, `SYSTEM-ARCHITECTURE.md`, and `REFACTORING-REPORT.md` only for measured structural changes and actual ownership decisions. Do not duplicate the README or accepted ADRs.

## Execution and safety

1. Add characterization tests for the existing guide and synthesis contracts before changing them.
2. Implement the pure dubbing-stage and generation-planning rules, then wire the same controller to the focused presentation.
3. Add generation identity checks around async boundaries. Keep successful prior takes and do not clear project content on failures or cancellation.
4. Measure helper workload before changing any repeated scan. Compare before/after with the same runtime, input shape, warm-up and repeated-run method.
5. Run the full frontend and media suites, lint, architecture check, production build and `git diff --check` after the final changes.
6. Use isolated temporary project/media fixtures for browser checks. Do not restart or modify the shared local stack. Verify actual MP4/WAV only when configured local services can produce them; mock blobs are not media validation.
7. Record real VoiceOver as blocked unless an actual VoiceOver session is available. Stop at Phase 07 review.

No files under `engine/` will be changed. No commit, push, deployment, Phase 08 work, real user-data change, or destructive migration is in scope.

## Execution results

- Source baseline: `6ffbb94`; current dependency check reports 131 modules, 398 relative edges, no static cycles or forbidden layer imports.
- Current source-wide metric pass: 42,240 lines, 3,636 callable nodes, 36 functions at CC ≥20, and 113 at cognitive proxy ≥15. The audit addendum records the complete before/after file-level measurements and benchmark method.
- The full JavaScript suite, Python media suite, lint, architecture check, production build, and root diff check are recorded in `docs/Voice-Studio-UX-V3-Phase-7-Acceptance.md`.
- A short synthetic 640×360 color/tone MP4 and a reviewed two-cue English/Khmer SRT were run through local VoxCPM and media services. Real aligned WAV and dubbed MP4 outputs were checked with FFprobe and decoded with FFmpeg. No subjective voice-quality claim is made.
- Layout geometry was checked at 1024, 1280, 1440, and 1920 CSS px in light and dark themes. VoiceOver remains blocked because the available browser surface cannot run a real screen-reader session. Long-media memory/render profiling remains partial.
- The current outcome is 33 acceptance scenarios passed, three partial, and one blocked; see the per-scenario matrix for evidence and limitations.
