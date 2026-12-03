# Voice Studio UX V3 — Phase 7 Acceptance

**Date:** 2026-12-03  
**Repository:** `Sokphirun99/voxcpm2-voice-studio-web`  
**Branch / reviewed baseline:** `stage-phirun` / `6ffbb94`  
**Result:** 33 passed · 3 partial · 1 blocked

This record distinguishes automated regression evidence, isolated browser behavior, and real local-service media output. The 37 acceptance cases are taken from the Phase 07 specification. “Partial” identifies an unverified sub-check; “blocked” identifies a capability unavailable in the test environment.

## Acceptance scenarios

| ID | Result | Evidence and limit |
|---|---|---|
| P7-01 | **Pass** | Mounted subtitle workflow tests and the isolated local smoke used the same subtitle project when entering dubbing, returning, and reopening. The project ID, source, cues, takes, and export history remained attached to that record. |
| P7-02 | **Pass** | `dubbingWorkflow.test.js` covers empty state; `videoSubtitleMounted.test.js` verifies blank-cue export guards and visible import/generate paths. |
| P7-03 | **Pass** | `dubbingWorkflow.test.js` covers audio-only and captions-only workflows; `videoDubExport.test.js` covers supported output modes and silent-video guards. |
| P7-04 | **Pass** | Real local smoke reopened the saved project after browser reload and a Home transition. Both cue IDs, source media, Nisa take references, and export history were restored. A regression also exercises rehydration when the same segment array is loaded again. |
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
| P7-26 | **Pass** | Real exported WAV: 480,044 bytes, PCM signed 16-bit little-endian, mono, 48 kHz, 5.000 s. FFprobe parsed it and FFmpeg decoded it without errors. |
| P7-27 | **Pass** | Real exported MP4: 154,127 bytes, H.264 640×360 video plus AAC 48 kHz stereo audio, 5.000 s. FFprobe parsed both streams and FFmpeg decoded the complete file without errors. |
| P7-28 | **Pass** | Real smoke linked the saved source to the local media job, retained both reviewed captions, then exported the MP4. Project/source linking remains non-destructive. |
| P7-29 | **Pass** | Export modal tests cover busy cancellation and visible failures; mounted export tests verify failed exports do not create successful history. Successful exports are recorded after completion. |
| P7-30 | **Partial** | Existing Phase 06 tests verify revision conflicts, durable copy-before-load, authoritative latest reads, and editor protection. Voiceover stale-result guards are also tested. A combined generation/export plus revision-conflict race was not run. |
| P7-31 | **Pass** | `projectRecovery.test.js` verifies ordinary and conflict drafts coexist independently after reload and can be recovered/discarded by type. |
| P7-32 | **Pass** | Strict voice-reference inventory tests verify deletion fails closed for incomplete/offline inventories and retained project references. |
| P7-33 | **Partial** | Node microbenchmarks measure planning and keyed cue lookups at 1,000 and 10,000 / 5,000 cues. No long-media browser memory, render, or device profile was collected. |
| P7-34 | **Partial** | Browser geometry checked 1024, 1280, 1440, and 1920 CSS px in light and dark themes; document width matched the viewport with no horizontal overflow, and 1024px screenshots were inspected. A complete manual keyboard-only task was not recorded. |
| P7-35 | **Blocked** | No real VoiceOver session was available through the browser automation surface. Accessibility-tree inspection is not claimed as VoiceOver testing. |
| P7-36 | **Pass** | Isolated local smoke used a synthetic 5-second color/tone MP4 and reviewed English/Khmer SRT, generated both lines with built-in Nisa through the local VoxCPM service, linked the media job, previewed/restored clips, and exported aligned WAV plus dubbed MP4 through the real services. FFprobe/FFmpeg validated the files. Voice quality was not subjectively rated. |
| P7-37 | **Pass** | Baseline/current AST metrics, dependency direction/cycle check, and full automated suites are recorded below. Phase 07 adds no dependency, controller, service, migration, or engine edit. |

## Automated verification

| Check | Result |
|---|---|
| `cd web && npm test -- --test-reporter=spec` | 751 passed, 0 failed |
| `cd media && .venv/bin/pytest -q tests` | 87 passed; one Starlette/httpx `TestClient` deprecation warning |
| `cd web && npm run lint` | Passed; 234 files checked |
| `cd web && npm run check:architecture` | Passed; 131 modules, 398 static relative edges, no cycles or forbidden layer imports |
| `cd web && npm run build` | Passed; Vite transformed 193 modules; JS 1,072.03 kB minified / 308.98 kB gzip; existing >500 kB chunk advisory remains |
| Repository root `git diff --check` | Passed after final source and documentation updates |

## Measured architecture and algorithms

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

## Isolated media and layout evidence

- Local services reported healthy model/API readiness. The temporary project used a synthetic color-bar video with a 440 Hz source tone; no user media or voice samples were used.
- The imported SRT contained `Hello there.` and `សួស្តី។`; the local engine returned two separate durable voice assets. Reopen from Home restored both takes after the hydration lifecycle regression was fixed.
- The real aligned WAV has two non-silent cue windows, 0.4–2.0 s and 2.4–4.6 s, with silence outside them and a 5.0 s duration. The real MP4 contains H.264 video and AAC audio at 5.0 s; both files decoded fully with FFmpeg.
- At 1024/1280/1440/1920 widths in light/dark modes, the dubbing view had `documentWidth === viewportWidth` and zero horizontal overflow. Screenshots were inspected at 1024 in both themes.
- Generated fixture files were removed. The isolated project and its three persisted assets could not be removed during final cleanup: the project API at `127.0.0.1:8087` refused the connection and Docker access returned permission denied. The synthetic project is `e209cbeb-70e9-40a9-8fc8-738629de4a52`; its source asset is `f49ba421-d90c-4b5a-9029-b89e01a69dad`, and its generated voice assets are `f0bc2241-b9c9-473e-8f77-e338a9f480ee` and `0ffeda83-4ccd-4ef5-8b64-daa9d5ad6cd8`. The media-job cache record `ee43809a-b206-43db-8bd0-8b472c340bbf` may also remain; no deletion route was found, and its storage was not modified directly.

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

## Remaining debt and boundaries

- `VideoSubtitleWorkspace` remains the largest and most complex UI callable. `useSubtitleVoiceover` also retains high-complexity asynchronous orchestration. Further decomposition should follow lifecycle boundaries and preserve the single subtitle controller.
- Long-media browser/device memory and render performance are not measured. The planner benchmark shows added per-cue work; large real projects need a browser profile before more optimization.
- Combined project-revision-conflict races during active generation/export remain a partial scenario; Phase 06 recovery tests pass independently.
- The Vite large-chunk advisory remains. No dependency was added for Phase 07.
- Real VoiceOver is blocked, and no subjective narration quality review was performed.
- Cleanup of the isolated persisted smoke records remains outstanding because the local storage API was unavailable and Docker denied access; no other project records were touched.
- No commit, push, deployment, Phase 08 work, or upstream engine change was performed.
