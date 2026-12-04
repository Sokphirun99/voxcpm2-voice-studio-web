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

At the initial acceptance snapshot, responsive geometry was checked at 1024, 1280, 1440, and 1920 CSS pixels in light and dark themes with no horizontal overflow. Real VoiceOver remains blocked because the available browser surface cannot operate a VoiceOver session. Large-cue profiling and revision-conflict tests were subsequently completed in the final-corrections addendum; long-video/device profiling remains unmeasured. See the [Phase 07 acceptance matrix](../Voice-Studio-UX-V3-Phase-7-Acceptance.md).

### Verification and scope

The final acceptance record contains actual JavaScript/Python suite, lint, architecture, build, and diff-check results; the 37-scenario matrix; the modified-file inventory; and all remaining limitations. `npm run check:architecture` reports 131 source modules and 398 relative edges with no static cycles or forbidden layer imports. The Vite >500 kB chunk advisory remains.

No Phase 07 dependencies, controllers, processing pipelines, migrations, or upstream engine changes were added. Exactly two Home creation workflows remain. No commit, push, deployment, or Phase 08 work was performed.

## Final corrections addendum — 2026-12-04

The final-corrections follow-up preserved the accepted Phase 01–07 work and made narrowly scoped changes to assignment provenance, translation readiness, and asynchronous MP4 export safety. `voiceOverrideId` now distinguishes a user cue override from a generated take's voice metadata while retaining legacy project interpretation. A shared pure scope resolver identifies missing/stale translated cues. Full MP4 narration remains all-dialogue by default; selected-cue scope is explicit. Original-language output remains independent from translation state.

The validated export request is built in `domain/subtitleDubExport.js`; `useSubtitleDubExport.js` owns the gateway request, cancellation, post-response identity check, download, and history completion. The hook uses the existing controller's refs and gateways. It captures project/revision, source/job, cues/takes, timing, conflict state, and a stable persisted-settings key; the selected preset request remains immutable. Cancelled or obsolete results do not auto-download or record successful history. The integration tests caught a timing edge where preset settings were being applied at the same time as the request. The guard now accepts either the captured editor settings or the persisted settings corresponding to that request, then rejects subsequent changes.

### Before and after, reviewed baseline `99eb718`

| Measure | Baseline | Current | Change |
|---|---:|---:|---:|
| Source modules / lines | 131 / 42,240 | 135 / 42,742 | +4 / +502 |
| Callable AST nodes | 3,636 | 3,679 | +43 |
| Functions CC ≥20 / cognitive proxy ≥15 | 36 / 113 | 40 / 116 | +4 / +3 |
| Relative edges / static cycles | 398 / 0 | 413 / 0 | +15 / 0 |
| `useSubtitleVoiceover.js` | 2,149 lines; main 763 at 14/13 | 2,149; main 900 at 23/22 | Main hook +137 lines, +9/+9 |
| `DubbingWorkflowGuide.jsx` | 298 lines; main 183 at 18/17 | 319; main 204 at 21/20 | +21 lines, +3/+3 |
| `VideoSubtitleWorkspace.jsx` | 1,581 lines; main 908 at 61/60 | 1,604; main 919 at 67/66 | +23 lines, +6/+6 |
| `useVideoSubtitles.js` | 1,393 lines; main 1,039 at 13/12 | 1,395; main 1,039 at 13/12 | +2 lines; same controller complexity |

The new export hook is 176 lines with a 95-line asynchronous callback at CC 38 / cognitive proxy 49. The domain request validator is 152 lines with an 84-line function at 28/30. These measurements show the export responsibility has a focused test seam, but overall complexity moved into additional callables rather than disappearing. The workspace and voiceover hook remain high-risk review hotspots. See [the architecture audit](ARCHITECTURE-AUDIT.md) for full target and dependency measurements.

### Final verification

| Check | Result |
|---|---|
| JavaScript suite | **766 passed, 0 failed**; 24.04 s |
| Focused mounted workflow regression after live UI fix | **22 passed, 0 failed** |
| Python media suite | **87 passed** in 67.64 s; one Starlette/httpx deprecation warning |
| Lint | **Passed; 240 files checked** |
| Architecture check | **Passed; 135 source modules, 413 edges, no static cycles or forbidden layer imports** |
| Production build | **Passed; 197 modules; 1,084.79 kB minified JS / 312.12 kB gzip; existing chunk advisory** |
| `git diff --check` | **Passed after final source and report edits** |

### Final corrections acceptance and remaining debt

- P7-30 passes: a delayed generation after revision conflict is neither uploaded nor attached; a delayed MP4 response after revision change is neither downloaded nor written to history. The full suite also passes Phase 06 durable conflict recovery. The races are tested at their owning lifecycles, not in one browser timeline.
- P7-33 passes for large cues: production Chromium rendered/imported a synthetic 5,000-cue project in 3,532.5 ms, with 316,777 DOM nodes and about 103 MiB used heap. Long-video and device profiling remain unmeasured.
- P7-34 passes: the 1024/1280/1440/1920 CSS-pixel light/dark layout sweep found no horizontal overflow, and keyboard-only navigation opened the export dialog and completed an aligned MP4 export.
- P7-35 remains blocked: no real VoiceOver session was available; an accessibility-tree snapshot is not a substitute.
- P7-36 passes: the isolated 8-second project generated English and Khmer narration with built-in profiles; the saved source, override, translations, takes, and export history reopened. FFprobe/FFmpeg verified the 768,044-byte aligned WAV and 199,415-byte dubbed H.264/AAC MP4.
- The final isolated project's project, five assets, and completed synthesis job were deleted through supported storage APIs. Earlier synthetic records in the prior storage environment were outside this temporary API and could not be verified or removed; storage files and user records were not touched.

The final browser run found and fixed a cue-voice handler `ReferenceError` by reading state from the authoritative subtitle controller; the mounted regression now covers override behavior. Remaining architectural debt is concentrated in `useSubtitleVoiceover` and `VideoSubtitleWorkspace`, view/execution readiness overlap, repeated linear readiness scans, and the existing Vite large-chunk advisory. No performance speedup is claimed. No dependency, migration, upstream engine edit, commit, push, deployment, or Phase 08 work was performed.
