# Phase 06.2 refactoring and acceptance report

**Repository:** `Sokphirun99/voxcpm2-voice-studio-web`  
**Branch / reviewed baseline:** `stage-phirun` / `eaa2e75`  
**Scope:** final Phase 6 safety, architecture, algorithm, and acceptance follow-up  
**Report date:** 2026-12-03

## Result summary

The confirmed conflict-draft, latest-revision, asynchronous editor-state, and unchanged-transition dirty-marking gaps are addressed. Subtitle responsibilities were extracted around the existing controller, the dependency cycles identified at `eaa2e75` were removed, and a small architecture graph check was added without installing a dependency. Existing project records, voice profiles, assets, local services, React 19, Vite, colors, and the two Home creation workflows remain in place.

This work is on the existing branch as an uncommitted working tree. No commit, push, deployment, destructive migration, engine edit, or Phase 7 work was performed.

## Data-safety changes and regressions

| Confirmed issue | Change | Regression evidence |
|---|---|---|
| Conflict copies shared the ordinary autosave key and could be replaced or cleared by later autosaves | `projectRecoveryStorage` writes unresolved copies to distinct `conflict_origin` and `conflict_latest` keys. Ordinary save/clear touches only the ordinary key. Legacy conflict records migrate to the conflict namespace before ordinary writes/clears. Recovery and discard route by the record's conflict marker. | `web/tests/data/projectRecoveryStorage.test.js`: ordinary autosaves/cleanup cannot overwrite/delete conflict copies; legacy migration regression. |
| Conflict resolution could present an offline cached record as the latest server revision | `useProjectConflictResolution.loadLatestProject` requests `{ requireAuthoritative: true }`, validates matching project ID and a positive safe-integer revision, and refuses to load if the HTTP repository cannot reach the authoritative service. | `web/tests/data/httpProjectAndAssetRepository.test.js`: authoritative reads reject offline cached fallback. |
| Resolution awaits could silently discard editor changes | Resolution state disables project/editor transitions while busy. Save-as-new captures a change version before preparing the copy and verifies it before and after storage responds. Load-latest stores the local conflict snapshot successfully before applying the verified server snapshot. Failures leave the editor available and the conflict draft intact. | `web/tests/presentation/useProjectAutosave.test.js`: failed conflict storage blocks load-latest; changed-editor-during-save preserves the active conflict and reports the saved-copy condition. |
| Loading the latest revision could reset the editor when the recovery copy could not be stored | Recovery storage is checked before autosave revision reset or snapshot application. | `web/tests/presentation/useProjectAutosave.test.js` storage-failure regression. |
| Source persistence marked an unchanged project dirty during media replacement or transitions | `useSubtitleSourceMediaPersistence` compares `sourceAssetId` before/after ensuring persistence. It only calls `markDirty` if that persisted association changed; a clean transition still flushes existing work. | `web/tests/presentation/projectSwitching.test.js`: clean transitions flush without creating a dirty revision. |
| A reloaded conflict copy looked like an ordinary unsaved draft | `DraftRecoveryBanner` now labels preserved conflict copies and their Restore/Discard actions explicitly. | `web/tests/presentation/projectRecovery.test.js`: accessible conflict-specific banner text and actions. |

The resolution code never treats local drafts as remote authority and does not merge competing subtitle snapshots. Restore of a conflict copy applies it as a separate unsaved project; resolving it is an explicit user choice.

## Refactoring completed

- `useVideoSubtitles.js`: 2,501 → 1,386 lines; editing history, transcription/translation/burn-in actions, async helpers, and media selection moved to focused modules. The hook remains the only subtitle state owner and public controller interface remains in place.
- `VideoSubtitleWorkspace.jsx`: 1,781 → 1,536 lines; settings UI moved to `SubtitleSettingsForm.jsx`; cue-ID indexes replace repeated list scans for repeated row lookups. The large workspace component remains cohesive with the existing controller state.
- `Studio.jsx`: 881 → 598 lines; project transition operations moved to `projectTransitions.js` and remain imported/re-exported at the existing interface.
- `TextToSpeechWorkspace.jsx`: only the shared conflict-resolution busy-state wiring and conflict-specific recovery label were added. Unrelated TTS cleanup was deferred.
- `subtitleTiming.js` and `wavValidation.js` now own shared timing/overlap and WAV-format rules. The existing subtitle controller, repositories, project record schema, and services are retained.
- `web/scripts/check-architecture.mjs` plus `npm run check:architecture` checks static relative import direction and cycles. It uses no new package.

The exact metric method, source-wide counts, dependency edges, complexity hotspots, and residual debt are in [ARCHITECTURE-AUDIT.md](ARCHITECTURE-AUDIT.md). System boundaries and ownership are in [SYSTEM-ARCHITECTURE.md](SYSTEM-ARCHITECTURE.md); maintainable extension rules are in [CODE-QUALITY-STANDARDS.md](CODE-QUALITY-STANDARDS.md).

### Follow-up after Phase 06.2

Zustand 5.1.0 now owns subtitle playback time and active cue selection in a store scoped to each mounted subtitle workspace. Subtitle content remains owned by `useVideoSubtitles`; persisted projects and recovery continue through existing repositories and hooks. The follow-up passed all 740 JavaScript tests, lint, the architecture check, and the production build. The architecture audit addendum records the updated source graph and notes that its detailed function metrics are the earlier Phase 06.2 snapshot.

## Algorithm review and measurements

- Overlap timing is computed over sorted interval descriptors and returns pairs in original cue order. Touching endpoints remain non-overlapping. Millisecond rounding and existing timing validation rules remain intact.
- Translation responses are indexed by cue ID, merged against latest editor state, and patched through existing domain policy. Current text, translations, cue IDs, order, timings, speakers, and takes are not overwritten by an unrelated late result.
- The subtitle editor uses a cue-ID-to-index `Map` for repeated row matching. Individual edit commands keep a direct scan. `findActiveSegmentId` remains a linear first-match lookup on seek/time-update events because projects can be unordered or overlapping; no safe hot-path win was established for changing its semantics.
- Two warmed Node microbenchmarks measured the old nested overlap scan vs. the new sweep and repeated ID `find` vs. keyed Map joins. At 2,000 non-overlapping cues the overlap microbenchmark measured 4.202 ms vs. 0.124 ms; at 5,000 IDs repeated `find` measured 23.814 ms vs. 0.323 ms with Map construction included. Full inputs and method are in the audit. These are helper timings, not UI/device performance claims.
- Khmer Unicode remains unchanged and uses the existing grapheme-aware validation paths. No generated voice audio or asset data was rewritten.

## Verification

### Automated checks

| Check | Result |
|---|---|
| `cd web && npm test -- --test-reporter=spec` | **740 passed, 0 failed** |
| `cd web && npm run lint` | **Passed; 230 files checked** |
| `cd web && npm run check:architecture` | **Passed; 128 source files, 394 relative module edges, no static cycles or forbidden layer imports** |
| `cd web && npm run build` | **Passed**; Vite reports a 1,053.83 kB minified JS chunk (303.25 kB gzip), above the existing 500 kB advisory threshold |
| `cd media && .venv/bin/pytest -q tests` | **87 passed**; one Starlette/httpx TestClient deprecation warning |
| Repository root `git diff --check` | Passed after documentation and source updates |

### Isolated browser workflows

These checks used a separate temporary storage directory, isolated browser context, and synthetic media-service responses. The running user stack on ports 8087/8810 was left untouched.

| Scenario | Result |
|---|---|
| Conflict recovery with two tabs and a stale revision | **Passed.** One tab saved a local copy as a new project; the other path loaded the verified latest revision. The conflict copy remained in its separate storage key across a later edit/autosave to revision 12 and after reload. Reopening the saved copy retained its post-conflict edit. |
| Edit after loading latest | **Passed.** The loaded revision accepted a later edit and autosaved; the earlier local conflict copy remained byte-for-byte unchanged in its conflict slot. |
| Same filename, different source bytes | **Passed with synthetic fixtures.** Two files both named `scene.mp4` (12 and 17 bytes) produced different SHA-256 fingerprints and asset IDs. The source-change review gate appeared before transcription. |
| Source-media persistence and reopen | **Passed with synthetic fixtures.** Both asset binary responses returned HTTP 200 and different hashes; the saved project referenced the newer asset. Reopening showed “Source media restored: scene.mp4.” |
| Subtitle regeneration confirmation | **Passed.** The source-change review prompt and destructive transcript-replacement confirmation appeared before the mock transcription ran. |
| Translation retry | **Passed against the isolated mock.** First request returned 503 and left existing subtitles; retry returned fixed Khmer translations. |
| Subtitle export | **Passed against the browser export path.** Download was `scene.srt`; captured UTF-8 SRT included cue timings and Khmer text, and project export history recorded it. |
| MP4 export | **Passed against the isolated burn-in mock.** The UI recorded `scene-subtitled.mp4` and created a `video/mp4` download blob. The fixture was synthetic and is not a playable/quality-checked MP4. |
| Theme/layout | **Passed for geometry checks.** The same subtitle editor was checked in light and dark at 390, 768, 1,024, 1,280, and 1,440 px widths; document width matched viewport with no horizontal overflow. 1,440×900 screenshots in both themes were inspected. Home still displays the existing Create audio and Create subtitles flows. |

### Blocked verification

- **Real VoiceOver: BLOCKED.** The browser automation surface provided DOM/accessibility-tree snapshots, not control of a real VoiceOver session or screen-reader speech output. No real screen-reader test is claimed. A manual VoiceOver pass remains necessary for acceptance of announcements and keyboard reading order.
- **Real media model/export quality: NOT COVERED by isolated browser tests.** Transcribe/translate/burn endpoints were mocks; no model inference, decoded MP4 playback, or generated voice quality claim is made. The Python suite and existing service unit/integration tests pass separately.

## Remaining debt

- The 864-line `VideoSubtitleWorkspace` component remains CC 57/cognitive 56. Additional UI decomposition should preserve controller state ownership.
- The `useSubtitleMediaSelection` callback remains 180 lines and CC 43/cognitive 47; its ordered hash/preserve/epoch lifecycle is guarded but still complex.
- `useSubtitleVoiceover.js` remains 1,947 lines with high-complexity branches. Wider TTS refactoring was deferred per scope.
- `findActiveSegmentId` stays linear for input-order compatibility. Profile a real long-cue workload before introducing an interval index.
- The architecture checker only sees relative static JavaScript/JSX imports under `src/`; its limits are stated in the audit.
- The Vite large-chunk advisory remains open.

## Phase status

**Historical Phase 06.2 result:** safety implementation and requested automated/isolated acceptance were complete; overall Phase 6 acceptance remained conditional on the blocked real VoiceOver pass. The Phase 7 result is recorded below.

## Phase 07 refactoring and acceptance report

**Date:** 2026-12-04 · **Branch:** `stage-phirun` · **Baseline:** `6ffbb94`

### Result

Phase 07 adds a guided seven-stage dubbing path inside the existing subtitle workspace. `useVideoSubtitles` remains the sole project/cue controller, Zustand remains limited to playback state, and dubbing settings reuse the existing subtitle project payload. Pure workflow and narration-planning rules live in the domain; focused presentation components display workflow and speaker assignment; synthesis, asset storage, jobs, media export, and history continue through existing services.

Voiceover planning now applies explicit original/translated dialogue, per-cue voice overrides, speaker maps, language-sensitive take signatures, and current-take reuse. Asynchronous results are rechecked against project, media, transcript epoch, dialogue, and synthesis identity. A browser transition regression found that clearing transient clip state could race persisted-take hydration when the loaded segment array was unchanged. The hydrator now observes clip-map state and re-fetches the saved active take after cleanup. The integration regression and real browser reopen both pass.

### Measured before/after

| Measure | Baseline | Current |
|---|---:|---:|
| Source modules / lines | 129 / 41,550 | 131 / 42,240 |
| Callable nodes | 3,560 | 3,636 |
| Functions CC ≥20 | 37 | 36 |
| Functions cognitive proxy ≥15 | 109 | 113 |
| `useSubtitleVoiceover.js` lines | 1,947 | 2,149 |
| `DubbingWorkflowGuide.jsx` lines | 280 | 298 |
| `VideoSubtitleWorkspace.jsx` lines | 1,529 | 1,581 |
| `subtitleTts.js` lines | 681 | 875 |
| `useVideoSubtitles.js` lines | 1,384 | 1,393 |
| Static relative edges / cycles | 395 / 0 | 398 / 0 |

The local CC and cognitive proxy formulas are documented in the [architecture audit](ARCHITECTURE-AUDIT.md). The guide's largest decision callable fell from 27/42 to 18/17 as stage logic moved into pure rules. `VideoSubtitleWorkspace` increased from 57/56 to 61/60 for its main callable, and voiceover orchestration grew by 202 lines with async guards and planning. These are measured increases, not claimed reductions; the largest functions remain debt.

The performance samples show the richer Phase 07 planner at 0.2896 ms for 1,000 cues and 1.5358 ms for 10,000 cues, compared with the prior loop's 0.0825 ms and 0.9779 ms. It does more work, so this is not a speedup. A repeated-ID Map join measured 0.1296 ms vs. 2.4562 ms at 1,000 cues and 0.2295 ms vs. 26.3567 ms at 5,000 cues, including map construction. These are helper microbenchmarks, not browser/device claims.

### Real local media smoke

A disposable 5-second synthetic color/tone video and two-cue English/Khmer SRT ran through the reachable local engine and media service. The app generated two durable voice assets with built-in Nisa, linked the saved video to a media job without replacing reviewed cues, and exported an aligned WAV and dubbed MP4. FFprobe reported a 5.000-second mono PCM 16-bit/48 kHz WAV and a 5.000-second H.264 640×360 plus AAC 48 kHz stereo MP4. FFmpeg decoded both outputs without errors. The WAV contains audio in the cue windows and silence between/outside them. Voice quality was not subjectively rated.

Responsive geometry was checked at 1024, 1280, 1440, and 1920 CSS pixels in light and dark themes with no horizontal overflow. Real VoiceOver remains blocked because the available browser surface cannot operate a VoiceOver session. Long-media memory/render profiling and the combined generation/export plus revision-conflict race remain partial; details are in the [Phase 07 acceptance matrix](../Voice-Studio-UX-V3-Phase-7-Acceptance.md).

### Verification and scope

The final acceptance record contains actual JavaScript/Python suite, lint, architecture, build, and diff-check results; the 37-scenario matrix; the modified-file inventory; and all remaining limitations. `npm run check:architecture` reports 131 source modules and 398 relative edges with no static cycles or forbidden layer imports. The Vite >500 kB chunk advisory remains.

No Phase 07 dependencies, controllers, processing pipelines, migrations, or upstream engine changes were added. Exactly two Home creation workflows remain. No commit, push, deployment, or Phase 08 work was performed.
