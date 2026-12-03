# Voice Studio architecture audit

**Audit date:** 2026-12-03  
**Comparison:** reviewed commit `eaa2e75` to the Phase 06.2 acceptance tree. A later Zustand playback pilot is recorded in the addendum below.
**Scope:** JavaScript/JSX modules under `web/src/`; service and browser behavior is described separately where relevant.

This audit records measured structure, dependency direction, state ownership, asynchronous risks, and algorithm review. It supplements the architecture overview and the two accepted ADRs; it does not replace them.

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
