# Voice Studio UX V3 — Phase 7 Acceptance

**Date:** 2026-12-04<br>
**Repository:** `Sokphirun99/voxcpm2-voice-studio-web`  
**Branch / reviewed baseline:** `stage-phirun` / `6ffbb94`  
**Result:** 36 passed · 0 partial · 1 blocked

This record distinguishes automated regression evidence, isolated browser behavior, and real local-service media output. The 37 acceptance cases are taken from the Phase 07 specification. “Partial” identifies an unverified sub-check; “blocked” identifies a capability unavailable in the test environment.

## Acceptance scenarios

| ID | Result | Evidence and limit |
|---|---|---|
| P7-01 | **Pass** | Mounted subtitle workflow tests and the isolated local smoke used the same subtitle project when entering dubbing, returning, and reopening. The project ID, source, cues, takes, and export history remained attached to that record. |
| P7-02 | **Pass** | `dubbingWorkflow.test.js` covers empty state; `videoSubtitleMounted.test.js` verifies blank-cue export guards and visible import/generate paths. |
| P7-03 | **Pass** | `dubbingWorkflow.test.js` covers audio-only and captions-only workflows; `videoDubExport.test.js` covers supported output modes and silent-video guards. |
| P7-04 | **Pass** | Final isolated smoke reopened the saved project after browser reload. Both cue IDs, source video, translations, Malis cue override, English and Khmer take references, and export history were restored. A regression also exercises rehydration when the same segment array is loaded again. |
| P7-05 | **Pass** | Original text selection is covered by `subtitleTts.test.js`; real smoke synthesized `Hello there.` and `សួស្តី។` in original mode without requiring translations. |
| P7-06 | **Pass** | `subtitleTts.test.js` verifies explicit translated text and language-sensitive signatures; `batchJobsPersistence.test.js` verifies translated narration uses the saved per-speaker voice. |
| P7-07 | **Pass** | `videoSubtitleMounted.test.js` covers partial translation retry, stale translation remedies, and preservation of reviewed source cues. |
| P7-08 | **Pass** | `subtitleTts.test.js` covers cue override → speaker map → selected default; `batchJobsPersistence.test.js` verifies two mapped speakers receive the intended characters. |
| P7-09 | **Pass** | `batchJobsPersistence.test.js` now verifies an unavailable mapped profile blocks synthesis and does not substitute the toolbar-selected default. |
| P7-10 | **Pass** | Multi-speaker regression verifies a voice change invalidates only the dependent take and marks it outdated. Current-take signatures include the selected speech language. |
| P7-11 | **Pass** | Durable batch job tests verify per-item status/progress; real local generation displayed progress for two cues and completed both, preserving their separate assets. |
| P7-12 | **Pass** | `subtitleTts.test.js` verifies selected-scope planning and the full-scope MP4 coverage gate. |
| P7-13 | **Pass** | Batch job persistence tests verify completed assets survive partial failure and retry only remaining work. |
| P7-14 | **Pass** | `batchJobsPersistence.test.js` verifies cancellation stops the active item and retains the completed frame asset. |
| P7-15 | **Pass** | `batchJobsPersistence.test.js` resolves delayed synthesis after dialogue changes and verifies it is not uploaded or attached. |
| P7-16 | **Pass** | `subtitleTts.test.js` verifies stale targets are rejected after project ID, transcript epoch, source file, or dialogue changes. |
| P7-17 | **Pass** | Domain planning tests verify a matching current take is reused; the browser reopen smoke restored the two durable assets without resynthesis. |
| P7-18 | **Pass** | `subtitleTts.test.js` verifies cue-positioned silence and aligned assembly. Real WAV inspection showed voice energy in the two cue windows and zeroed gaps/outside ranges. |
| P7-19 | **Pass** | R3-05 mounted regression reports over-duration speech and blocks final WAV/MP4 export until resolved; it never truncates the clip silently. |
| P7-20 | **Pass** | R3-05 mounted regression verifies explicit safe extension/spill remedies and invalidation after a neighboring timing edit. |
| P7-21 | **Pass** | `durationMismatch.test.js` and subtitle timing tests cover unsorted/overlapping cues, cue ordering, media boundaries, and touching endpoints deterministically. |
| P7-22 | **Pass** | Subtitle validation and WAV codec/format tests reject invalid timestamps and incompatible audio. Real exports also passed FFprobe and FFmpeg decoding. |
| P7-23 | **Pass** | Mounted subtitle UI tests render individual and aligned preview controls. The real smoke showed playable per-cue controls and produced a time-aligned track. A subjective listen-through was not recorded. |
| P7-24 | **Pass** | R3-09 mounted tests cover original/mute/duck semantics and gain controls. Real MP4 export used the saved auto-duck settings. |
| P7-25 | **Pass** | R3-09 and `videoDubExport.test.js` cover audio-less input guards and safe supported modes. |
| P7-26 | **Pass** | Final real aligned WAV: 768,044 bytes, PCM signed 16-bit little-endian, mono, 48 kHz, 8.000 s. FFprobe parsed it and FFmpeg decoded it; mean/max audio levels were -20.0/-1.5 dB. |
| P7-27 | **Pass** | Final real dubbed MP4: 199,415 bytes, H.264 640×360 yuv420p video plus AAC 48 kHz stereo audio, 8.000 s. FFprobe parsed both streams and FFmpeg decoded the complete file; audio mean/max were -21.8/-4.4 dB. |
| P7-28 | **Pass** | Real smoke linked the saved source to the local media job, retained both reviewed captions, then exported the MP4. Project/source linking remains non-destructive. |
| P7-29 | **Pass** | Export modal tests cover busy cancellation and visible failures; mounted export tests verify failed exports do not create successful history. Successful exports are recorded after completion. |
| P7-30 | **Pass** | `batchJobsPersistence.test.js` changes the project revision while synthesis is pending and verifies the late take is neither uploaded nor attached. `subtitleDubExportSafety.test.js` changes the revision while the export response is pending and verifies no download or history entry. Phase 06 durable conflict-recovery tests remain green. |
| P7-31 | **Pass** | `projectRecovery.test.js` verifies ordinary and conflict drafts coexist independently after reload and can be recovered/discarded by type. |
| P7-32 | **Pass** | Strict voice-reference inventory tests verify deletion fails closed for incomplete/offline inventories and retained project references. |
| P7-33 | **Pass** | A production-Chromium profile of a synthetic 5,000-cue project measured 3,532.5 ms to render/import, 316,777 DOM nodes, and about 103 MiB used JS heap. This covers the large-cue path; it is not a long-video or device profile. |
| P7-34 | **Pass** | Layout checks at 1024, 1280, 1440, and 1920 CSS px in light and dark themes found no horizontal overflow. A keyboard-only task opened the export dialog, tabbed to the time-aligned MP4 action, activated it, and confirmed successful history. |
| P7-35 | **Blocked** | No real VoiceOver session was available through the browser automation surface. Accessibility-tree inspection is not claimed as VoiceOver testing. |
| P7-36 | **Pass** | Final isolated smoke used an 8-second synthetic MP4 and two reviewed English cues, translated them to Khmer, and generated real English and Khmer takes with built-in Malis and Nisa profiles. After reload, the source, cue override, translations, takes, and export history reopened. Real aligned WAV and dubbed MP4 passed FFprobe and full FFmpeg decode. Voice quality was not subjectively rated. |
| P7-37 | **Pass** | Baseline/current AST metrics, dependency direction/cycle check, and full automated suites are recorded below. Phase 07 adds no dependency, controller, service, migration, or engine edit. |

## Initial Phase 07 verification — 2026-12-03

| Check | Result |
|---|---|
| `cd web && npm test -- --test-reporter=spec` | 751 passed, 0 failed |
| `cd media && .venv/bin/pytest -q tests` | 87 passed; one Starlette/httpx `TestClient` deprecation warning |
| `cd web && npm run lint` | Passed; 234 files checked |
| `cd web && npm run check:architecture` | Passed; 131 modules, 398 static relative edges, no cycles or forbidden layer imports |
| `cd web && npm run build` | Passed; Vite transformed 193 modules; JS 1,072.03 kB minified / 308.98 kB gzip; existing >500 kB chunk advisory remains |
| Repository root `git diff --check` | Passed after final source and documentation updates |

## Initial architecture and algorithm profile — baseline `6ffbb94`

The metric method is the AST method documented in `docs/architecture/ARCHITECTURE-AUDIT.md`: inclusive source spans, CC decision points, and the explicit local cognitive-complexity proxy. The baseline is the reviewed `6ffbb94` tree.

| Measure | Baseline | Current |
|---|---:|---:|
| Source modules / physical lines | 129 / 41,550 | 131 / 42,240 |
| Callable nodes | 3,560 | 3,636 |
| Functions CC ≥20 | 37 | 36 |
| Functions cognitive proxy ≥15 | 109 | 113 |
| Static relative edges / cycles | 395 / 0 | 398 / 0 |

Key target changes: `useSubtitleVoiceover.js` 1,947 → 2,149 lines, with its main hook 697 → 763 lines at 14/13; `DubbingWorkflowGuide.jsx` 280 → 298 lines, with the largest decision callable reduced from 27/42 to 18/17; `VideoSubtitleWorkspace.jsx` 1,529 → 1,581 lines and 57/56 → 61/60 for its main callable; `subtitleTts.js` 681 → 875 lines with new pure planning rules; `useVideoSubtitles.js` 1,384 → 1,393 lines with the same single controller and main-hook complexity.

Performance samples are synthetic Node helper measurements, not product latency claims. With 7 warm-ups and 31 medians, the old planning loop/new richer planner measured 0.0825/0.2896 ms at 1,000 cues and 0.9779/1.5358 ms at 10,000 cues. With 5 warm-ups and 15 medians, repeated `Array.find`/Map join measured 2.4562/0.1296 ms at 1,000 cues and 26.3567/0.2295 ms at 5,000 cues. Map construction is included. Detailed formulas and limitations are in the audit.

## Earlier isolated media and layout evidence

- Local services reported healthy model/API readiness. The temporary project used a synthetic color-bar video with a 440 Hz source tone; no user media or voice samples were used.
- The imported SRT contained `Hello there.` and `សួស្តី។`; the local engine returned two separate durable voice assets. Reopen from Home restored both takes after the hydration lifecycle regression was fixed.
- The real aligned WAV has two non-silent cue windows, 0.4–2.0 s and 2.4–4.6 s, with silence outside them and a 5.0 s duration. The real MP4 contains H.264 video and AAC audio at 5.0 s; both files decoded fully with FFmpeg.
- At 1024/1280/1440/1920 widths in light/dark modes, the dubbing view had `documentWidth === viewportWidth` and zero horizontal overflow. Screenshots were inspected at 1024 in both themes.
- This earlier run's synthetic project (`e209cbeb-70e9-40a9-8fc8-738629de4a52`), three assets (`f49ba421-d90c-4b5a-9029-b89e01a69dad`, `f0bc2241-b9c9-473e-8f77-e338a9f480ee`, `0ffeda83-4ccd-4ef5-8b64-daa9d5ad6cd8`), and media-job cache record (`ee43809a-b206-43db-8bd0-8b472c340bbf`) were outside the final run's temporary storage API and could not be verified or removed through that isolated API. No direct storage edits were made. The final run's own test records were removed as recorded below.

## Changed files

### Source

- `web/src/domain/dubbingWorkflow.js` (new)
- `web/src/domain/subtitleTts.js`
- `web/src/presentation/components/DubbingSpeakerAssignments.jsx` (new)
- `web/src/presentation/components/DubbingWorkflowGuide.jsx`
- `web/src/presentation/components/SubtitleSegmentRow.jsx`
- `web/src/presentation/components/VideoSubtitleWorkspace.jsx`
- `web/src/presentation/hooks/useSubtitleSourceMediaPersistence.js`
- `web/src/presentation/hooks/useSubtitleVoiceover.js`
- `web/src/presentation/hooks/useVideoSubtitles.js`
- `web/src/presentation/styles/studio.css`

### Tests

- `web/tests/domain/dubbingWorkflow.test.js` (new)
- `web/tests/domain/subtitleTts.test.js`
- `web/tests/integration/batchJobsPersistence.test.js`
- `web/tests/integration/release3Regression.test.js`
- `web/tests/presentation/studioComponents.test.js`
- `web/tests/presentation/videoSubtitleMounted.test.js`

### Documentation

- `docs/UX-V3-PHASE7-PLAN.md`
- `docs/Voice-Studio-UX-V3-Phase-7-Acceptance.md` (this file)
- `docs/architecture/ARCHITECTURE-AUDIT.md`
- `docs/architecture/SYSTEM-ARCHITECTURE.md`
- `docs/architecture/CODE-QUALITY-STANDARDS.md`
- `docs/architecture/REFACTORING-REPORT.md`

The owner-provided `docs/Voice-Studio-UX-V3-Phase-07-Video-Dubbing.md` was treated as specification input and left unchanged.

## Remaining debt at the initial acceptance snapshot

- `VideoSubtitleWorkspace` remains the largest and most complex UI callable. `useSubtitleVoiceover` also retains high-complexity asynchronous orchestration. Further decomposition should follow lifecycle boundaries and preserve the single subtitle controller.
- Long-media browser/device memory and render performance are not measured. The planner benchmark shows added per-cue work; large real projects need a browser profile before more optimization.
- The initial snapshot did not include the final P7-30 active-processing race coverage or P7-33 browser profile; the final corrections addendum below records both.
- The Vite large-chunk advisory remains. No dependency was added for Phase 07.
- Real VoiceOver is blocked, and no subjective narration quality review was performed.
- The earlier smoke records remain unverified outside the final run's temporary store. The final run's own project, five assets, and completed test job were removed through supported APIs; no other project records were touched.
- No commit, push, deployment, Phase 08 work, or upstream engine change was performed.

## Final corrections rerun — 2026-12-04

This addendum records work after the reviewed `99eb718` baseline. The 37-row matrix and local media/layout evidence above remain historical evidence from the earlier Phase 07 run; this section records what was independently rerun for the final corrections.

### Corrections and regression coverage

- Cue-level voice overrides now have an explicit optional `voiceOverrideId`, separate from active-take voice provenance. Resolution remains cue override → speaker mapping → selected default. Legacy records keep their existing shape and infer a legacy override only when active-take metadata does not explain the cue voice. Tests cover before generation, after generation, after selecting a different take, and project serialization/reopen.
- Full translated narration and translated subtitle output fail closed for missing or stale dialogue. MP4 selected-cue scope is an explicit user choice and requires a non-empty selection. Original-language narration remains independent from translations. Current scope/readiness is rechecked at generation, combined/aligned WAV, and MP4 execution boundaries.
- Dubbed MP4 export captures request and project identity, uses a stable configuration key, and checks cancellation, revision conflict, source/project/cue/take changes, and subsequent persisted-setting changes after the gateway response. Late cancelled or obsolete responses do not download or write successful history. Preset-specific values remain attached to the captured request.
- Export request validation and the MP4 lifecycle now have separate domain and focused hook modules. `useVideoSubtitles` remains the only subtitle/project-content controller; Zustand remains limited to playback.

### Current automated results

| Check | Current result |
|---|---|
| `cd web && npm test -- --test-reporter=tap` | **766 passed, 0 failed**; 24.04 s |
| Focused mounted workflow regression after live UI fix | **22 passed, 0 failed** |
| `cd media && .venv/bin/pytest -q tests` | **87 passed** in 67.64 s; one Starlette/httpx `TestClient` deprecation warning |
| `cd web && npm run lint` | **Passed; 240 files checked** |
| `cd web && npm run check:architecture` | **Passed; 135 source files, 413 relative edges, no static cycles or forbidden layer imports** |
| `cd web && npm run build` | **Passed; 197 modules transformed; JS 1,084.79 kB minified / 312.12 kB gzip; existing >500 kB advisory remains** |
| Repository-root `git diff --check` | **Passed after the final source and report edits** |

The architecture graph reports importer → dependency counts of root → presentation 3, root → data 19, root → domain 1, presentation → presentation 147, presentation → domain 102, presentation → data 14, domain → domain 94, data → data 9, and data → domain 24.

### Current measurements and refactoring result

The same AST method and parser were used on a tree materialized from baseline `99eb718` and on the final working tree. Source-wide metrics changed from 131 modules / 42,240 lines / 3,636 callables / 36 functions at CC ≥20 / 113 functions at cognitive proxy ≥15 to 135 / 42,742 / 3,679 / 40 / 116. The static graph changed from 398 to 413 relative edges and still has zero detected cycles.

| Target | Baseline → current |
|---|---|
| `useSubtitleVoiceover.js` | 2,149 → 2,149 lines; main hook 763 lines at 14/13 → 900 at 23/22 |
| `DubbingWorkflowGuide.jsx` | 298 → 319 lines; main component 183 lines at 18/17 → 204 at 21/20 |
| `VideoSubtitleWorkspace.jsx` | 1,581 → 1,604 lines; main component 908 lines at 61/60 → 919 at 67/66 |
| `useVideoSubtitles.js` | 1,393 → 1,395 lines; main hook remains 1,039 lines at 13/12 |
| New `useSubtitleDubExport.js` | 176 lines; asynchronous callback 95 lines at 38/49 |
| New `domain/subtitleDubExport.js` | 152 lines; request validator 84 lines at 28/30 |

These numbers do not show a total complexity reduction. The MP4 lifecycle extraction improves its test seam and makes request identity visible, but the central voiceover hook and pure export validator remain high-complexity hotspots. The full function tables and measurement rules are in [the architecture audit](architecture/ARCHITECTURE-AUDIT.md). The large-cue browser profile is recorded above; it does not support a speedup or long-video performance claim.

### Current live and manual verification status

The final isolated browser used a temporary storage API, local VoxCPM and media services, and generated fixtures only. The live UI exposed a `ReferenceError` in the cue-voice change handler (`state` was not in scope); the component now reads `state` from the authoritative subtitle controller, and the mounted override regression passes. A reload then reopened the synthetic project with its source video, cue override, translations, English/Khmer takes, and export history intact.

- **P7-30 — Pass.** A delayed synthesis response after a simulated revision conflict was neither uploaded nor attached; an export response after a revision change was neither downloaded nor recorded in history. Existing Phase 06 durable recovery tests passed in the full suite.
- **P7-33 — Pass for the large-cue path.** A synthetic 5,000-cue production-Chromium profile measured 3,532.5 ms render/import, 316,777 DOM nodes, and about 103 MiB used heap. No long-video/device profile was performed.
- **P7-34 — Pass.** The current light/dark viewport sweep and keyboard-only MP4 export task both completed successfully.
- **P7-35 — Blocked.** Real VoiceOver could not be operated in the available browser automation surface. Accessibility-tree inspection is not claimed as VoiceOver testing.
- **P7-36 — Pass.** Real English and Khmer synthesis, 8-second aligned WAV and dubbed MP4 export, FFprobe/FFmpeg decoding, and project reopen were verified. WAV: PCM s16le, mono 48 kHz, 8.000 s, 768,044 bytes. MP4: H.264 640×360 plus AAC stereo 48 kHz, 8.000 s, 199,415 bytes.
- **Synthetic cleanup.** The final isolated project (`df52405f-e207-4863-9317-86811635d105`), five identified video/WAV assets, and completed test job (`8f63e69f-cf2c-49c7-8c51-f9d378d6a548`) were deleted through supported storage APIs and each returned 404 afterward. The earlier project IDs listed in the historical section were not in this temporary store and remain unverified; no other project records or storage files were touched.

### Files changed for final corrections

**Source:**

- `web/src/domain/projectSegments.js`
- `web/src/domain/projects.js`
- `web/src/domain/subtitleTts.js`
- `web/src/domain/subtitleValidation.js`
- `web/src/domain/subtitleDubExport.js` (new)
- `web/src/domain/subtitleVoiceAssignment.js` (new)
- `web/src/presentation/components/DubbingWorkflowGuide.jsx`
- `web/src/presentation/components/SubtitleCueVoiceAssignment.jsx` (new)
- `web/src/presentation/components/SubtitleSegmentRow.jsx`
- `web/src/presentation/components/SubtitleVoiceControls.jsx`
- `web/src/presentation/components/VideoSubtitleWorkspace.jsx`
- `web/src/presentation/hooks/useSubtitleDubExport.js` (new)
- `web/src/presentation/hooks/useSubtitleVoiceover.js`
- `web/src/presentation/hooks/useVideoSubtitles.js`

**Tests:**

- `web/tests/domain/projectSegments.test.js`
- `web/tests/domain/projects.test.js`
- `web/tests/domain/subtitleTts.test.js`
- `web/tests/domain/subtitleDubExport.test.js` (new)
- `web/tests/integration/batchJobsPersistence.test.js`
- `web/tests/integration/release3Regression.test.js`
- `web/tests/presentation/subtitleDubExportSafety.test.js` (new)
- `web/tests/presentation/videoSubtitleMounted.test.js`

**Documentation:** this acceptance record, `docs/architecture/ARCHITECTURE-AUDIT.md`, `SYSTEM-ARCHITECTURE.md`, `CODE-QUALITY-STANDARDS.md`, and `REFACTORING-REPORT.md`. The owner-provided `docs/Voice-Studio-UX-V3-Phase-07-Final-Corrections.md` was left unchanged.

No dependency, migration, duplicate controller/pipeline, upstream engine edit, commit, push, deployment, or Phase 08 work was performed. Phase 07 remains conditional on the manual and live checks above.

## Final voice-reference safety correction — 2026-12-04

Reviewed working baseline: `6f5a147` on `stage-phirun`.

`projectReferencesVoiceProfile()` now checks the values of `speakerVoiceMap` in addition to `voiceId`, `voiceOverrideId`, and `characterId` fields. Its cycle-safe traversal continues to find voice references stored on generated takes. The existing fail-closed deletion path already checks recoverable drafts, the complete repository inventory (including soft-deleted and local-only projects), and current unsaved editor snapshots before deleting a profile; no storage or controller changes were needed.

Regression coverage verifies speaker-only assignments with no generated narration in saved, soft-deleted, local-only, recovery-draft, and active-editor snapshots. It also verifies an unavailable profile ID remains protected by both saved-project and active-editor checks. The active editor is rechecked after asynchronous repository verification, as before.

### Final correction verification

| Check | Result |
|---|---|
| Focused project, use-case, and Studio tests | **86 passed, 0 failed** |
| `cd web && npm test` | **767 passed, 0 failed**; 17.48 s |
| `cd media && .venv/bin/pytest -q tests` | **87 passed**; one existing Starlette/httpx `TestClient` deprecation warning; 57.42 s |
| `cd web && npm run lint` | **Passed; 240 files checked** |
| `cd web && npm run check:architecture` | **Passed; 135 source files, 413 relative edges, no static cycles or forbidden layer imports** |
| `cd web && npm run build` | **Passed; 197 modules transformed; JS 1,084.90 kB minified / 312.15 kB gzip**; existing >500 kB chunk advisory remains |
| Repository-root `git diff --check` | Passed after the acceptance update |

### Files changed for this correction

- `web/src/domain/projects.js`
- `web/tests/domain/projects.test.js`
- `web/tests/domain/useCases.test.js`
- `web/tests/presentation/studioComponents.test.js`
- This acceptance record

No architecture modules or dependencies were added. The existing 135-module / 413-edge graph and zero-cycle architecture-check result are unchanged. No commit, push, deployment, Phase 08 work, or upstream engine edit was performed.
