# Voice Studio architecture audit

**Audit date:** 2026-12-03  
**Comparison:** reviewed commit `eaa2e75` to the Phase 06.2 acceptance tree. A later Zustand playback pilot is recorded in the addendum below.
**Scope:** JavaScript/JSX modules under `web/src/`; service and browser behavior is described separately where relevant.

This audit records measured structure, dependency direction, state ownership, asynchronous risks, and algorithm review. It supplements the architecture overview and the two accepted ADRs; it does not replace them.

**Snapshot note:** The tables before the addenda are the historical Phase 06.2 and Zustand-pilot measurements. The Phase 07 addendum at the end is the latest measurement for the current tree.

## Measurement method

The source metric pass parsed `.js`, `.jsx`, and `.mjs` files with `@babel/parser` 7.26.7 on Node 26.12.1. At Phase 06.2, the parser was resolved from the machine-level Node modules and was not added to `web/package.json` or its lockfile. The one-off report script was not committed, so these are reproducible only by applying the method below with the same parser version.

- **File lines:** physical source lines, excluding a terminal newline.
- **Function length:** inclusive AST start/end line count for function declarations, expressions, arrow functions, object methods, and class methods. Nested functions are counted independently; their lines are also part of the enclosing function's span.
- **Cyclomatic complexity:** 1 plus `if`, loop, `do/while`, `catch`, conditional-expression, `&&`, `||`, and `??` decision points, plus each non-default `switch` case.
- **Cognitive complexity proxy:** +1 plus nesting depth for `if`, loop, `catch`, and conditional expressions; +1 plus depth for `switch`; +1 for each non-default case and logical operator. Nested callable bodies are excluded from the parent callable's complexity.

The cognitive value is an explicitly defined local proxy, not a Sonar or other vendor score. These rules do not model every language construct or human comprehension cost. Complexity counts are for comparisons and review triage, not a quality grade.

## Source-wide size and function metrics

| Measure | `eaa2e75` | Current tree | Change |
|---|---:|---:|---:|
| Source modules | 119 | 128 | +9 |
| Physical source lines | 41,151 | 41,477 | +326 |
| Callable AST nodes | 3,532 | 3,541 | +9 |
| Functions with cyclomatic complexity ≥20 | 36 | 36 | 0 |
| Functions with cognitive proxy ≥15 | 109 | 109 | 0 |

The current largest source files are `useSubtitleVoiceover.js` (1,947 lines), `VideoSubtitleWorkspace.jsx` (1,536), `useVideoSubtitles.js` (1,386), `TextToSpeechWorkspace.jsx` (1,377), and `productionJobs.js` (1,315). Before the extractions, `useVideoSubtitles.js` was the largest at 2,501 lines. The aggregate grew because nine focused modules were added while the large subtitle controller and related UI files shrank.

### Current longest callables

| Callable | File | Lines | CC / cognitive proxy |
|---|---|---:|---:|
| `useVideoSubtitles` | `useVideoSubtitles.js` | 1,043 | 13 / 12 |
| `VideoSubtitleWorkspace` | `VideoSubtitleWorkspace.jsx` | 864 | 57 / 56 |
| `useTextToSpeechWorkspace` | `TextToSpeechWorkspace.jsx` | 760 | 12 / 11 |
| `useSubtitleVoiceover` | `useSubtitleVoiceover.js` | 697 | 14 / 13 |
| `Studio` | `Studio.jsx` | 402 | 16 / 15 |
| `useSubtitleAsyncActions` | `useSubtitleAsyncActions.js` | 387 | 1 / 0 |
| `useProductionJobs` | `useProductionJobs.js` | 303 | 5 / 4 |
| `useProjectAutosave` | `useProjectAutosave.js` | 287 | 4 / 3 |
| `TerminologyManagerModal` | `TerminologyManagerModal.jsx` | 268 | 11 / 11 |
| `useSubtitleEditingActions` | `useSubtitleEditing.js` | 244 | 1 / 0 |

### Current highest decision counts

| Callable | File | Lines | CC / cognitive proxy |
|---|---|---:|---:|
| `VideoSubtitleWorkspace` | `VideoSubtitleWorkspace.jsx` | 864 | 57 / 56 |
| Anonymous callback | `useSubtitleVoiceover.js` | 45 | 48 / 51 |
| Anonymous selection callback | `useSubtitleMediaSelection.js` | 180 | 43 / 47 |
| Anonymous request callback | `useVideoSubtitles.js` | 71 | 34 / 35 |
| `upgradeProjectSchema` | `projects.js` | 35 | 32 / 33 |
| `execute` | `useCases.js` | 49 | 32 / 38 |

### Requested-file before/after measurements

| File | Lines before → after | Callable nodes before → after | Longest callable before → after | Maximum CC / cognitive proxy before → after |
|---|---:|---:|---|---|
| `useVideoSubtitles.js` | 2,501 → 1,386 | 268 → 131 | `useVideoSubtitles`: 1,221 → 1,043 lines | 43 / 47 → 34 / 35 |
| `VideoSubtitleWorkspace.jsx` | 1,781 → 1,536 | 173 → 143 | `VideoSubtitleWorkspace`: 863 → 864 | 57 / 56 → 57 / 56 |
| `Studio.jsx` | 881 → 598 | 75 → 57 | `Studio`: 402 → 402 | 18 / 22 → 16 / 15 |
| `TextToSpeechWorkspace.jsx` | 1,371 → 1,377 | 158 → 158 | `useTextToSpeechWorkspace`: 755 → 760 | 25 / 25 → 25 / 25 |

The previous maximum in `Studio.jsx` was `startNewWorkspace` (75 lines, CC 18, cognitive 22); it now lives in `projectTransitions.js` with the same 18 / 22 complexity. The subtitle workspace's main render function remains 864 lines and CC 57; extracting the settings form reduced its file by 245 lines but did not reduce the central component's decision count. The TTS change is limited to shared conflict-resolution busy state as requested.

### New responsibility modules

| Module | File lines | Longest callable | Highest CC / cognitive proxy |
|---|---:|---|---:|
| `useSubtitleEditing.js` | 312 | `useSubtitleEditingActions`, 244 lines | 6 / 5 |
| `useSubtitleAsyncActions.js` | 435 | hook wrapper, 387 lines | 23 / 24 (`run`, 66 lines) |
| `subtitleAsyncSupport.js` | 252 | `applyExtractedSubtitleResult`, 35 lines | 16 / 15 |
| `useSubtitleMediaSelection.js` | 220 | hook wrapper, 202 lines | 43 / 47 (selection callback, 180 lines) |
| `SubtitleSettingsForm.jsx` | 266 | `SubtitleSettingsForm`, 120 lines | 18 / 18 |
| `projectTransitions.js` | 302 | `openWorkspaceProject`, 87 lines | 18 / 22 (`startNewWorkspace`, 75 lines) |
| `subtitleTiming.js` | 84 | `detectCueOverlaps`, 28 lines | 8 / 8 |
| `wavValidation.js` | 38 | `assertMatchingWaveFormats`, 15 lines | 3 / 2 |
| `subtitleHistoryState.js` | 18 | `commitUndoableState`, 12 lines | 4 / 3 |

## Dependency analysis

`npm run check:architecture` resolves relative static imports and re-exports across the 128 files under `web/src`. The current graph has 394 unique relative module edges and no static cycles. The checker also reports the following importing-module → dependency-module edges:

| Layer edge | Module edges |
|---|---:|
| `root → presentation` | 3 |
| `root → data` | 19 |
| `root → domain` | 1 |
| `presentation → presentation` | 143 |
| `presentation → domain` | 95 |
| `presentation → data` | 14 |
| `domain → domain` | 86 |
| `data → data` | 9 |
| `data → domain` | 24 |

There are no frontend imports into the `server` layer. The root composition modules construct and provide concrete services. Presentation coordinates UI and lifecycle, domain contains business rules and transformations, and data modules own HTTP/browser persistence and protocol details. Data adapters depend on domain types/rules where needed; the domain does not depend on presentation or infrastructure.

Two cycles existed at the reviewed commit:

1. `domain/subtitles.js ↔ domain/subtitleValidation.js`
2. `domain/audioAssembly.js ↔ domain/subtitleTts.js`

Timestamp/overlap rules now live in `domain/subtitleTiming.js`; WAV-format checks now live in `domain/wavValidation.js`. The graph check reports neither cycle after the move.

The check is intentionally small and dependency-free. It inspects JavaScript/JSX static relative imports and re-exports under `src/`; it does not resolve bare package imports, Vite aliases, dynamic imports, CSS imports, runtime injection, or files under `web/server/`. A pass proves only the checked graph and rules, not the entire runtime architecture.

## Business logic, state ownership, and asynchronous lifecycle

- **Subtitle content owner:** `useVideoSubtitles` remains authoritative for subtitle cues, media file/URL, language/options, export history, busy state, and the project snapshot. A scoped Zustand store owns only playback time and active cue selection for its mounted workspace. `useSubtitleEditing`, `useSubtitleAsyncActions`, and `useSubtitleMediaSelection` coordinate content operations through injected state/ref operations. `SubtitleSettingsForm` remains controlled by the content owner.
- **Project lifecycle:** `Studio` owns screen composition. Shared project open/new/duplicate transition procedures live in `projectTransitions.js`; repositories remain the source of persisted project data. TTS retains its existing owner and only consumes the shared conflict busy flag.
- **Conflict recovery:** ordinary autosave drafts and preserved conflict drafts use different keys. The original/local conflict slot and the local snapshot kept while loading the remote latest revision are separate from ordinary draft cleanup. Loading latest requires an authoritative repository result with the expected project ID and a valid server revision. Change-version checks prevent an asynchronous copy/load operation from clearing edits made while it is pending.
- **Media selection:** candidate fingerprinting and source-preservation awaits are guarded by both selection and source-media epochs and the current file identity. A stale selection does not commit. Replacing media aborts an active request and invalidates pending upload work. Object URLs are revoked on replacement, clear, and unmount.
- **Transcription/translation/burn-in:** request lifecycles use abort signals and shared task cleanup. Translation results are matched by cue ID against latest state and applied through the existing segment patch policy; this prevents a late response from replacing newer edits. Request errors keep the existing cue list available for retry.
- **Draft durability:** if conflict-draft storage fails, load-latest is blocked and the editor remains active. The code cannot guarantee local recovery if the browser denies all storage; it reports the failure instead of clearing the editor.

## Duplicate logic, repeated scans, and algorithm review

- The duplicate overlap/timing support used by subtitle validation was extracted into `subtitleTiming.js`. `subtitleValidation.js` calls that source of truth. `durationMismatch.js` retains a private millisecond-rounding helper for spill-timing policy; it was not mechanically redirected because that module's interval constraints are distinct.
- WAV format validation used by subtitle voice assembly is shared through `wavValidation.js`, removing the `audioAssembly.js` / `subtitleTts.js` cycle.
- Translation-presence and translation-flag helpers are shared in `subtitleAsyncSupport.js`. Translation response application builds a `Map` by cue ID, then walks the current cue list once. The workspace builds a cue-ID-to-index map for repeated row lookups; one-off edit commands still use direct searches.
- Overlap detection now sorts cue interval descriptors by start/end/index, sweeps active intervals, and sorts the emitted overlaps back by original cue indexes. This keeps cue order, stable pair ordering, millisecond rounding, and the rule that cues touching at an endpoint are not overlapping.
- `findActiveSegmentId` remains an input-order `Array.find` on media `timeupdate` and explicit seek events. A binary lookup would need to preserve the current first-in-input-order result for overlapping or unsorted cues; no runtime profile or reliable workload evidence justified adding an index/cache. It remains a measured follow-up candidate if real long-cue projects show it on the hot path.

## Repeated network requests and computations

- The media health hook makes one initial `checkHealth` request. If that request reports the service offline, it retries every 10 seconds and on browser focus/visibility changes. It removes the interval and listeners when health becomes online or the hook unmounts. A sequence token prevents stale responses from replacing newer health state.
- Model diagnostics refresh immediately and every 5 seconds only while the owning readiness/setup view is active; hidden-tab timer checks are skipped. Returning to a visible tab also triggers a refresh. An in-flight guard prevents scheduled refreshes from overlapping, and the timer/listener are cleared on deactivation or unmount.
- The code paths above are bounded by view/lifecycle state and were not changed for request reduction. No browser network profiler measurements were collected in this pass, so request volume under a real model load is not claimed.
- Repeated cue-to-result scans in translation application and workspace row lookup were replaced with ID maps; overlap validation now uses the sorted sweep described above. The timing tables below compare those helper algorithms, including map construction, rather than React render or end-to-end latency.

### Pure Node microbenchmarks

The algorithm comparisons used Node 26.12.1, generated ordered non-overlapping cues, two warm-up runs, and the median of seven timed runs. They measure helper work only; they do not include React rendering, network, storage, or device media decoding.

| Cue count | Nested overlap scan (ms) | Sorted sweep (ms) |
|---:|---:|---:|
| 100 | 0.080 | 0.016 |
| 500 | 0.248 | 0.052 |
| 1,000 | 1.029 | 0.066 |
| 2,000 | 4.202 | 0.124 |

The comparison for repeated keyed translation joins included map construction in the Map case:

| Cue count | Repeated `find` join (ms) | Map join (ms) |
|---:|---:|---:|
| 250 | 0.181 | 0.016 |
| 500 | 0.695 | 0.028 |
| 1,000 | 2.790 | 0.058 |
| 2,000 | 3.130 | 0.114 |
| 5,000 | 23.814 | 0.323 |

These results justify removing the quadratic overlap search and repeated ID scans from the measured batch paths. They are not product performance guarantees. Khmer text remains Unicode text throughout; no code-unit slicing or cue reordering was introduced by the index changes.

## Remaining technical debt and limits

- `VideoSubtitleWorkspace` still has an 864-line component with CC 57 and cognitive proxy 56. More UI extraction should keep the controller as the sole state owner and preserve the current event and keyboard behavior.
- `useVideoSubtitles` is smaller, but its 1,043-line top-level hook still owns many stateful relationships. The extracted media-selection callback remains 180 lines and CC 43; additional decomposition should follow a measured lifecycle boundary and preserve stale-request guards.
- `useSubtitleAsyncActions` remains a 435-line file with a 387-line coordinator wrapper. Its highest individual request callback is 66 lines, CC 23, cognitive 24.
- The existing `useSubtitleVoiceover.js` remains 1,947 lines; its highest measured anonymous callable is 45 lines with CC 48 and cognitive proxy 51. Broad TTS refactoring was explicitly deferred; only shared conflict state was changed.
- The static import check does not cover dynamic/aliased/bare package edges or runtime dependency injection. No automated real VoiceOver test is available through the browser test surface; the Phase 06.2 report marks that verification blocked.
- The production bundle still emits Vite's existing large-chunk advisory; bundle splitting was outside this safety-focused change.

Related records: [system architecture](SYSTEM-ARCHITECTURE.md), [quality standards](CODE-QUALITY-STANDARDS.md), [refactoring report](REFACTORING-REPORT.md), [ADR-0001](ADR-0001-project-revision-conflicts.md), and [ADR-0002](ADR-0002-source-media-identity.md).

## Post-acceptance addendum: Zustand playback pilot

The scoped Zustand pilot adds `presentation/subtitles/subtitlePlaybackStore.js` and pins `zustand` 5.1.0 in the web package manifest and lockfile. The store is created per mounted subtitle workspace and owns `currentTime` and `activeSegmentId`; project content, autosave, conflict recovery, and durable assets retain their existing owners. `npm run check:architecture` now reports 129 source modules and 395 relative module edges with no detected static cycles or forbidden layer imports. The Phase 06.2 file/function and complexity tables above remain the measured snapshot from before this pilot. The 740-test JavaScript suite, lint, architecture check, and production build passed after the integration.

## Phase 07 addendum: guided dubbing and recovery lifecycle

**Measured:** 2026-12-04, using the same AST metric script and rules above, Node 22.23.4, and machine-installed `@babel/parser` 7.26.7. The metric script is a one-off tool under `/tmp`, not a project dependency. Counts cover `.js`, `.jsx`, and `.mjs` files under `web/src/`.

### Source-wide and target-file before/after

| Measure | Phase 07 baseline (`6ffbb94`) | Current tree | Change |
|---|---:|---:|---:|
| Source modules | 129 | 131 | +2 |
| Physical source lines | 41,550 | 42,240 | +690 |
| Callable AST nodes | 3,560 | 3,636 | +76 |
| Functions with cyclomatic complexity ≥20 | 37 | 36 | -1 |
| Functions with cognitive proxy ≥15 | 109 | 113 | +4 |

| Target | File lines | Callable nodes | Longest callable (lines; CC / proxy) | Highest CC callable |
|---|---:|---:|---|---|
| `useSubtitleVoiceover.js` | 1,947 → 2,149 | 204 → 228 | `useSubtitleVoiceover` 697 → 763; 14/13 → 14/13 | anonymous callback 45; 48/51 → 54; 51/59 |
| `DubbingWorkflowGuide.jsx` | 280 → 298 | 9 → 17 | component 136 → 183; 7/6 → 18/17 | `resolveStepContent` 27/42 was replaced by smaller rules; current maximum is the component at 18/17 |
| `VideoSubtitleWorkspace.jsx` | 1,529 → 1,581 | 143 → 156 | component 857 → 908; 57/56 → 61/60 | component: 57/56 → 61/60 |
| `subtitleTts.js` | 681 → 875 | 66 → 81 | `buildSubtitleVoiceoverPlan` is new at 59; 12/15 | `isSubtitleVoiceoverTargetCurrent` 30; 16/15 |
| `useVideoSubtitles.js` | 1,384 → 1,393 | 131 → 131 | hook 1,039 → 1,039; 13/12 unchanged | largest request callback 34/35 unchanged |

The new `domain/dubbingWorkflow.js` is 127 lines; `deriveDubbingWorkflow` is 52 lines at 3/2 and `resolveReadiness` is 23 lines at 9/8. The new `DubbingSpeakerAssignments.jsx` is 70 lines; its component is 64 lines at 4/3. The guide moved state-derived readiness into pure domain rules, but the workspace and voiceover hook grew. Their large render/orchestration responsibilities remain explicit debt rather than being split mechanically.

### Dependency direction, ownership, and duplicate logic

The current `npm run check:architecture` pass inspected 131 source modules and 398 relative static import/re-export edges. It found no static cycles and no forbidden layer imports. Importer → dependency edge counts are: root → presentation 3; root → data 19; root → domain 1; presentation → presentation 145; presentation → domain 97; presentation → data 14; domain → domain 86; data → data 9; and data → domain 24. The checker does not resolve dynamic imports, bare packages, aliases, runtime injection, CSS, or modules outside `web/src/`.

`useVideoSubtitles` remains the only subtitle/project-content controller. The dubbing guide and speaker assignments are controlled presentation components; `dubbingSpeechMode`, `speakerVoiceMap`, mix settings, and cue take records use the existing project options/segment schema. `useSubtitleVoiceover` owns transient synthesis, clip hydration, playback, and export coordination. Zustand remains limited to playback time and active cue. Existing synthesis use cases, asset/job repositories, and media gateway continue to perform infrastructure work; no second controller or pipeline was added.

The new pure planning rules resolve cue text and voice deterministically, calculate language-sensitive signatures, and identify reusable current clips. Request guards compare the active project, transcript epoch, media-file identity, dialogue, language, voice, and synthesis inputs before a generated result can be attached. A mounted regression found and fixed a transition race: when a project load cleared in-memory clips while retaining the same segment array, the persisted-take hydrator could observe the old clip map and skip its only fetch. Hydration now observes the clip-map state and retries after cleanup; the regression reopens the same project and asserts the saved asset is fetched again.

Business rules for workflow readiness, speaker assignment, speech selection, current-take reuse, timing validation, and export mode remain in domain modules. No parallel synthesis or export implementation was introduced. The static scan and regression suites show no new cyclic imports; runtime-injected service edges are outside the static graph.

### Algorithm and computation measurements

The one-off synthetic voiceover-planning benchmark used 7 warm-ups and the median of 31 runs. It compares the prior planning loop with the Phase 07 planner, which performs additional language, voice-map, signature, and reuse work; it is not an equivalent-work speedup claim.

| Cue count / selected count | Prior loop median | Phase 07 planner median |
|---|---:|---:|
| 1,000 / 500 | 0.0825 ms | 0.2896 ms |
| 10,000 / 5,000 | 0.9779 ms | 1.5358 ms |

The keyed-lookup benchmark used 5 warm-ups and the median of 15 runs, with `Map` construction included. It measured four repeated lookups per selected cue.

| Cues / repeated lookups | Repeated `Array.find` | Build/use `Map` |
|---|---:|---:|
| 1,000 / 800 | 2.4562 ms | 0.1296 ms |
| 5,000 / 4,000 | 26.3567 ms | 0.2295 ms |

The same run measured speaker-assignment construction at 0.1941 ms / 0.8908 ms for 1,000 / 5,000 cues. A final-cue active-time lookup remained linear at 0.0148 ms / 0.0224 ms. Input-order behavior for unsorted or overlapping cues is preserved; no binary-search interval index was added. These are local Node helper microbenchmarks, not browser, memory, device, end-to-end, or user-perceived latency measurements.

Repeated media-health, diagnostics, and local-service polling remain bounded by the existing active-view and visibility rules documented above. The Phase 07 smoke used live local services but was not a network profiler run; request volume on long projects was not measured.

### Remaining debt at the initial Phase 07 snapshot

The following observations describe the initial Phase 07 snapshot. P7-30, the large-cue portion of P7-33, P7-34, and P7-36 were rerun in the final correction snapshot below; P7-35 remains blocked.

- `VideoSubtitleWorkspace` now measures 1,581 lines with a 908-line callable at CC 61 / cognitive proxy 60. Further work should reduce responsibility at a measured state boundary while keeping `useVideoSubtitles` authoritative.
- `useSubtitleVoiceover` now measures 2,149 lines. Its main hook is 763 lines; one anonymous callback reaches CC 51 / cognitive proxy 59. Generation planning, hydration, playback, and export remain distinguishable inside the hook, but their asynchronous lifecycle is still difficult to audit.
- The new planner costs more absolute work than the old loop because it does more. The repeated keyed lookup is substantially faster in the synthetic benchmark, but no large-cue browser profile was run.
- `DubbingWorkflowGuide` grew 18 lines and 8 callable nodes to provide explicit workflow and speaker controls. Its prior largest rule was 83 lines at 27/42; current highest is 183 lines at 18/17.
- Existing large-bundle advisory remains; Phase 07 added no dependency or bundle-splitting change.
- VoiceOver and long-media browser memory/render profiling remain unverified; the acceptance record marks them blocked or partial.

## Final correction snapshot: Phase 07 safety follow-up

**Measured:** 2026-12-04. Baseline is the reviewed `99eb718` tree; current is the final-corrections working tree. Baseline source was materialized from that commit with `git archive`, then both trees were parsed with the same one-off `/tmp` AST script, Node 22.23.4, and machine-installed `@babel/parser` 7.26.7. The script is not a project dependency. Counts cover `.js`, `.jsx`, and `.mjs` files under `web/src/`; function spans and the local CC/cognitive-proxy formulas are defined in the measurement method above.

### Source-wide and target-file measurements

| Measure | `99eb718` | Final corrections | Change |
|---|---:|---:|---:|
| Source modules | 131 | 135 | +4 |
| Physical source lines | 42,240 | 42,742 | +502 |
| Callable AST nodes | 3,636 | 3,679 | +43 |
| Functions with cyclomatic complexity ≥20 | 36 | 40 | +4 |
| Functions with cognitive proxy ≥15 | 113 | 116 | +3 |
| Relative static import edges / cycles | 398 / 0 | 413 / 0 | +15 / 0 |

| Target | File lines | Callable nodes | Longest callable (lines; CC / proxy) | Highest CC callable |
|---|---:|---:|---|---|
| `useSubtitleVoiceover.js` | 2,149 → 2,149 | 228 → 231 | `useSubtitleVoiceover`: 763 → 900; 14/13 → 23/22 | anonymous callback: 54; 51/59 → 54; 51/59 |
| `DubbingWorkflowGuide.jsx` | 298 → 319 | 17 → 19 | component: 183 → 204; 18/17 → 21/20 | component: 18/17 → 21/20 |
| `VideoSubtitleWorkspace.jsx` | 1,581 → 1,604 | 156 → 156 | component: 908 → 919; 61/60 → 67/66 | component: 61/60 → 67/66 |
| `useVideoSubtitles.js` | 1,393 → 1,395 | 131 → 131 | hook: 1,039 → 1,039; 13/12 unchanged | request callback: 34/35 unchanged |
| `subtitleTts.js` | 875 → 895 | 81 → 84 | `buildSubtitleVoiceoverPlan`: 59 lines; 12/15 unchanged | `isSubtitleVoiceoverTargetCurrent`: 30 → 32; 16/15 → 18/17 |

New focused modules measure as follows: `useSubtitleDubExport.js` is 176 lines with 14 callable nodes; its asynchronous callback is 95 lines at CC 38 / cognitive proxy 49. `domain/subtitleDubExport.js` is 152 lines with 10 callables; `prepareValidatedDubExportRequest` is 84 lines at 28/30. `domain/subtitleVoiceAssignment.js` is 49 lines with 5 callables; its explicit-override resolver is 12 lines at 10/10. `SubtitleCueVoiceAssignment.jsx` is 29 lines with 5 callables; its component is 22 lines at 4/3. Extracting the export lifecycle created a test seam, but did not reduce measured total decision complexity: the voiceover hook, export callback, pure export validator, guide, and workspace remain hotspots. No complexity reduction is claimed from moving code between files.

### Dependency direction, ownership, and duplicate policy

The final architecture check examined 135 source modules and 413 relative static import/re-export edges. It found no static cycles and no forbidden layer imports. Importer → dependency-module counts are: root → presentation 3; root → data 19; root → domain 1; presentation → presentation 147; presentation → domain 102; presentation → data 14; domain → domain 94; data → data 9; and data → domain 24. New policy remains inside domain modules; the new export hook and cue-assignment component depend inward, while the media gateway and repositories remain injected infrastructure.

`useVideoSubtitles` remains the sole owner of project and cue state. `useSubtitleVoiceover` coordinates narration planning, generated-take hydration, playback resources, and narration preview/WAV state. `useSubtitleDubExport` owns one MP4 request lifecycle but receives the existing owner's busy, cancel, identity, and project context refs; it introduces no project store. `subtitlePlaybackStore` remains limited to playback time and active cue. Existing asset/job repositories and the media gateway remain the only persistence and MP4 execution paths.

`subtitleVoiceAssignment.js` is the shared rule for explicit cue override → speaker map → selected default. New records persist the optional `voiceOverrideId`; legacy records infer an override only when the cue voice is not explained by active-take provenance. Take records remain provenance, so generating or selecting a take does not silently rewrite the user's assignment.

`resolveSubtitleDubNarrationScope` is shared by narration planning, preview/WAV readiness, and MP4 validation. `prepareValidatedDubExportRequest` is the execution-time gate, while `canExportDub` and the workflow guide derive disabled/attention states. Those view and execution checks overlap by design; tests cover both surfaces, but drift between them remains a maintenance risk. Full and selected narration scopes are distinct; selected MP4 scope is opt-in, and original-audio export does not require translations.

The MP4 action captures the request plus project/revision, source/job, cue/take, timing, conflict, and stable persisted-setting identity. Preset-only overrides remain captured as request values. After the gateway resolves, cancellation, conflict, project changes, cue/take changes, or later setting changes prevent download/history. Only the current successful response can record history. Narration generation retains its transcript/media/dialogue/voice identity guard. Final mounted/integration regressions now place a project revision conflict during pending synthesis and pending MP4 export: the late generation response is not uploaded or attached, and the late export response is not downloaded or recorded. Existing Phase 06 durable recovery tests also pass. P7-30 is accepted on these lifecycle-specific race tests; no single browser test combines both in-flight operations in one timeline.

### Algorithm, repeated work, and runtime limits

Translation scope and staleness use deterministic cue-order scans. Scope construction and view readiness make multiple linear passes to collect dialogue, selected cues, missing/stale translations, clips, and timing issues. Speaker assignment groups cues with per-speaker scans. These paths were reviewed and retain cue order and Khmer Unicode; no index or cache was added without a current representative profile. Prior helper benchmarks for overlap and keyed lookup are historical Phase 07 evidence, not a current long-media measurement.

The export hook makes one media-gateway request per accepted export action. A production-Chromium profile of a synthetic 5,000-cue project measured 3,532.5 ms render/import, 316,777 DOM nodes, and about 103 MiB used heap. This is a large-cue browser profile, not a long-video or device measurement; it does not support a performance improvement claim. Responsive checks at 1024/1280/1440/1920 CSS px in both themes found no horizontal overflow. A keyboard-only task exported a time-aligned dubbed MP4 and produced successful history. Real English and Khmer synthesis, source-media reopen, aligned WAV and dubbed MP4 were verified with local services; FFprobe and FFmpeg decoded both outputs. Real VoiceOver remains blocked because the available browser automation surface could not operate a real VoiceOver session. The final isolated project's API records were cleaned through supported routes; older records from the earlier smoke were outside that temporary store and could not be verified. The Vite chunk advisory remains.

## Phase 08 snapshot: Projects & Processing Tasks

**Measured:** 2026-12-08. Baseline is `1dceffa`; current is the Phase 08 working tree. Baseline source was materialized with `git archive 1dceffa web/src`, and both trees were parsed with the same one-off AST script, Node 26.12.1, and machine-installed `@babel/parser` 7.26.7. Counts, function spans, and the CC/cognitive-proxy formulas follow the measurement method above. The script is not a project dependency.

### Source-wide measurements

| Measure | `1dceffa` | Phase 08 | Change |
|---|---:|---:|---:|
| Source modules | 135 | 139 | +4 |
| Physical source lines | 42,748 | 44,145 | +1,397 |
| Callable AST nodes | 3,679 | 3,780 | +101 |
| Functions with cyclomatic complexity ≥20 | 40 | 43 | +3 |
| Functions with cognitive proxy ≥15 | 116 | 120 | +4 |
| Relative static import edges / cycles | 413 / 0 | 424 / 0 | +11 / 0 |

The phase adds lifecycle validation, mutation guards, project-list query state, and job-card rendering. Source-wide complexity rises slightly; no reduction is claimed for the move-only extraction itself. The new `BatchJobsCards.jsx` progress section is now one of the CC ≥20 callables (CC 20 / cognitive proxy 21), so moving code changed the location of complexity, not the total.

### Requested-file measurements

| Target | File lines | Callable nodes | Longest callable (lines) | Highest CC / cognitive proxy |
|---|---:|---:|---|---|
| `BatchJobsWorkspace.jsx` | 397 → 280 | 37 → 32 | `BatchJobsWorkspace`: 63 → 94 | `JobCardActions` 13/12 → anonymous callback 8/11 |
| `BatchJobsCards.jsx` (new) | — → 306 | — → 25 | `JobProgressSection`: 38 | `JobProgressSection`: 20/21 |
| `useProjects.js` | 433 → 314 | 44 → 28 | `useRecentProjects`: 31 → `useProjects`: 52 | `resolveProjectType` 8/7 → anonymous callback 9/9 |
| `useProjectList.js` (new) | — → 381 | — → 28 | `useDeletedProjectListState`: 72 | anonymous callback: 14/14 |
| `ProjectsWorkspace.jsx` | 526 → 761 | 70 → 81 | `ProjectsWorkspace`: 72 → 98 | anonymous 8/11 → `ProjectsFilterBar` 13/16 |
| `useProductionJobs.js` | 1,193 → 1,297 | 97 → 112 | `useProductionJobs`: 303 → 309 | `finalizeJobFailure` 25/29 unchanged |
| `Studio.jsx` | 598 → 667 | 57 → 64 | `Studio`: 402 → 464 | `Studio` 16/15 unchanged |

Before extraction, W6 had grown `BatchJobsWorkspace.jsx` to 574 lines and `useProjects.js` to 677 lines. The W7 move reduced those files to 280 and 314 lines; the table's baseline column compares against `1dceffa`, which is why the final line counts still differ from the pre-extraction shape. `ProjectsWorkspace.jsx` and `Studio.jsx` grew because this phase added sort/search states, Trash/Restore, delete confirmation, and rename/delete gates; their largest callables grew but their maximum decision counts did not rise materially (`Studio` is unchanged at CC 16 / proxy 15).

### New responsibility modules

| Module | File lines | Callable nodes | Longest callable | Highest CC / cognitive proxy |
|---|---:|---:|---|---|
| `domain/jobCommitValidation.js` | 271 | 16 | `validateSubtitleVoiceCommit`: 28 | `validateSubtitleVoiceCommit`: 11/11 |
| `presentation/projectMutationGuards.js` | 175 | 14 | `assessProjectMutation`: 67 | `assessProjectMutation`: 9/13 |

`jobCommitValidation.js` holds pure commit preconditions for TTS, subtitle voice, translation, extraction, and export history. `projectMutationGuards.js` holds pure rename/delete/restore gate rules and blocker descriptions; neither owns state or performs I/O. `useProductionJobs` remains the single job coordinator, and `useProjects`/`useProjectList` together remain the single project-list owner.

### Duplicate-path and ownership review

The phase adds no second queue, job store, project store, synthesis pipeline, or export path. `useProductionJobs` still owns claim/run/heartbeat/stop/reconcile and calls the existing executors; `projectStore` and `httpProjectRepository` still own persistence. The extraction moved rendering and query state only. Dependency direction remains root → presentation/data/domain, presentation → domain/data, data → domain, with 424 relative edges and zero static cycles.

Commit paths now re-read the authoritative project inside `saveProjectMutationWithRetry`, run the pure validator, and use `expectedRevision`; retry happens once only after revalidation. Worker ownership is asserted on item and job completion only when both the record and caller supply differing IDs, so legacy records without an owner remain completable. Soft-deleted projects fail closed on save (`PROJECT_DELETED`) and cannot be recreated under the same ID (`PROJECT_ALREADY_EXISTS`).

### Algorithm and computation measurements

A one-off synthetic fixture benchmark (Node 22, Vite SSR module loading, 7 warm-ups, median of 7 runs) measured the extracted helpers and their inputs. It is not a browser, memory, or end-to-end latency measurement, and the fixtures are synthetic.

| Helper | Fixture | Median |
|---|---|---:|
| `mergeProjectPages` | 100 pages × 50 → 5,000 unique records | 5.709 ms |
| `toProjectSummary` | 5,000 Khmer-titled records | 0.064 ms |
| `summarizeJobs` | 2,000 jobs | 0.057 ms |
| `toJobSummary` | 2,000 jobs | 0.028 ms |
| `computeJobProgress` | 5,000 items | 0.152 ms |

Page merging stays linear and deduplicates by ID; sorting uses `updated`/`title` with an ID tie-break. No index or memoization was added without a representative profile. A Phase 08 browser heap/DOM profile of a 5,000-cue project and long-video/device profiling were not run; the Phase 07 numbers (316,777 DOM nodes, about 103 MiB used heap, 3,532.5 ms) remain the latest browser baseline, not a Phase 08 guarantee.

### Acceptance evidence limits

The Phase 08 acceptance record labels mounted-DOM tests separately from real-browser and real-service evidence. Live local engine/media smoke tests generated English and Khmer WAVs and burned Khmer subtitles into a synthetic MP4; FFprobe/FFmpeg validated the outputs. A real VoiceOver session and the 1024/1280/1440/1920 light/dark browser sweep were not executed in this phase and are recorded as blocked/partial rather than inferred from SSR. Full app-level interruption/retry/reopen against live model/media services was not repeated; automated restart/retry integration tests cover that flow.
