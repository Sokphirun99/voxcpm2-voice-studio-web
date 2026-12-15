# Voice Studio UX V3 — Phase 07: Video Dubbing

**Product Design Specification (PDS), implementation roadmap and acceptance criteria**  
Repository: `Sokphirun99/voxcpm2-voice-studio-web`  
Integration branch: `stage-phirun`  
Reviewed baseline: `6ffbb9415e25ff0b7d86bbc30532f3e7a782cbe0`  
Prepared: 2026-12-03  
Status: ready for implementation planning; not implemented by this document.

## 1. Objective and context

Phases 01–06.2 have been accepted for progression, not certified for production release. Phase 07 improves the existing video dubbing workflow into an understandable, recoverable and maintainable experience for Khmer and English users. Other supported languages retain their existing availability and model limitations. Reuse the existing subtitle project, media controller, voice catalog, TTS engine, local media service, repositories, production jobs and export pipeline. Do not build a new independent dubbing application.

### Baseline and known evidence

- The reviewed Phase 06 final acceptance record reports 742 JavaScript tests, 87 Python media tests, lint, build and architecture check passing. These are historical repository-reported results, not independently rerun by the author of this PDS. Re-run them at the actual implementation HEAD.
- Phase 06 architecture work extracted subtitle editing, async actions, media selection, persistence and project transitions; the scoped Zustand playback store owns playback time and active cue selection only.
- `DubbingWorkflowGuide.jsx` already implements Add media, Transcribe & review, Generate narration, and Preview & export. It delegates to current handlers and has timing/link-video guidance. Improve rather than duplicate it.
- Existing source files include `useSubtitleVoiceover.js`, `domain/subtitleTts.js`, `domain/audioAssembly.js`, `domain/durationMismatch.js`, `domain/videoDubExport.js`, `domain/productionJobs.js`, `useProductionJobs.js`, `ExportProjectModal.jsx` and their tests. The earlier audit measured `useSubtitleVoiceover.js` at 1,947 lines; confirm the current size and complexity before editing.
- Real post-refactoring model inference, playable media export, long-media tests and actual VoiceOver testing remain release acceptance items. Do not present mock browser fixtures as real model or playable export evidence.

## 2. Product scope and non-goals

### In scope

1. Same-project transition from Video to subtitle to video dubbing; clear return to subtitle review.
2. Original-language or translated-language narration, speaker-to-voice assignment, authorized voice profiles and generation controls.
3. Cue-level and batch narration with current/stale/missing/failed states; partial success, cancellation and retry.
4. Timing review, safe alignment, overlap and spill approval, synchronized preview and audio mix controls.
5. Supported exports: dubbed MP4 for eligible video and aligned voiceover WAV; preserve existing subtitle exports, history and supported professional options.
6. Targeted architecture improvements, algorithm tests, documented measurable evidence and local integration verification.

### Non-goals / constraints

- Keep exactly two primary Home creation workflows: Create audio and Create subtitles. Dubbing remains a same-project mode or guided section of the existing media workspace, not a new primary route/controller.
- Preserve React 19, Vite, current colors, local-first operation, existing models, upstream `engine/`, storage contracts, project and asset IDs, voice catalog, project recovery, and Phase 5 voice-deletion protection. Do not perform destructive migrations or introduce a duplicate pipeline.
- Keep Zustand scoped to playback. Do not migrate project content, autosave or voice data to another store merely for uniformity.
- No new model training, unrelated TTS redesign, cloud upload, source separation, lip-sync generation, or guaranteed translation/voice accuracy. If a feature needs a capability the existing engine lacks, document the limitation and defer it.
- Voice profiles must be used with permission. Retain consent guidance for custom recordings, clearly label synthesized voice output where appropriate, avoid identity impersonation workflows, and use only authorized or synthetic test voices.
- Do not install new dependencies without a measured need and owner approval. No commits, pushes, deployment, real user-data changes or Phase 08 work without authorization.

## 3. User experience and workflow

A progressive guide inside the existing media workspace should derive its stage from current state, not merely a manually advanced counter. Keep professional controls discoverable; do not hide a blocking issue or duplicate existing controls. Users can navigate backward without losing work. Show one primary next action, one optional secondary action if useful, and concise blockers with a recovery action.

| Stage | User action | Completion evidence | Blockers / recovery |
|---|---|---|---|
| 1 Import | Add or restore a video/audio source | Source available and identity known or reviewed | Missing source: retry/relink; audio-only: WAV only; captions-only: review text, no MP4 |
| 2 Review | Generate/import and correct cues | Valid cue text and usable time ranges, review state acknowledged | Existing cues require replacement confirmation; missing/invalid media or timing |
| 3 Language | Select original or translated dialogue | Explicit language choice; selected cues have appropriate text | Missing/stale translation: review/retry or use original; never substitute silently |
| 4 Voices | Assign and preview voice per speaker | Eligible cues have an available, authorized profile and generation settings | Missing/deleted profile: select replacement; preserve previous takes |
| 5 Narration | Generate all eligible cues or selected cues | Current valid takes exist for selected scope | Cancel/retry, failed/missing/stale cue list, offline model readiness |
| 6 Timing & mix | Review synchronized playback and mix | Valid alignment, no unresolved blocking mismatch for chosen output | Explain safe timing changes, allow explicit approved spill only under existing policy |
| 7 Export | Choose output, preview and save | Successful validated result and accurate export history | Missing job link, audio-only MP4, incompatible settings, missing clips or failed export |

The guide is a proposal; inspect current controls and use the minimum cohesive changes to implement it. Translation remains optional. A previously exported project is not automatically ready for another export after changes.

### Recommended presentation

- Same workspace header, project title and autosave status. Clear mode or section title: Video dubbing. Back to subtitles retains cues, settings, clips and project ID.
- Speaker assignment table: speaker, sample/preview availability, chosen profile, applicable language, affected cue count; batch assign one profile or per speaker. Preserve individual overrides where already supported and document precedence. Do not infer model language compatibility from a profile name.
- Cue list: original/translated dialogue, start/end, assigned voice, current take, duration, timing mismatch and actionable status. Filter needs attention without changing cue order or losing selection.
- Generation controls show exactly what scope will be generated, counts of reusable/missing/stale clips and progress based on actual work. Avoid forced select-all when intentional subset WAV/export is supported; full-video export must enforce its actual coverage contract.
- Timing panel: cue window, clip duration, safe available gap, overlap, approved spill and actionable explanations. Preview current vs alternate take. Never claim lip sync.
- Mix panel: reuse available original/duck/replace or other existing modes after verifying the API enum; explain whether original audio remains, is reduced or replaced. Use existing supported controls, not invented DSP features. Preview should reflect actual export settings or explicitly label differences.
- Output summary: format, eligible source, speech language, cue scope, audio mix, subtitle mode, estimated/known duration, unresolved warnings. No unverified file size or progress estimate.

## 4. Functional requirements

### FR-01 Same-project handoff
- Continue to dubbing from `SubtitleWorkflowGuide` without new project ID, new controller, loss of source asset, cue IDs, translation, voice state, export history, terminology or pending saves.
- Backward navigation and reopen restore the appropriate workflow using authoritative saved state. Persist only genuine project changes; never increment revision just for viewing a stage.
- Keep Phase 06 safety guarantees: strict conflict resolution, durable recovery, authoritative revision reads/writes for conflict actions, independent ordinary/conflict drafts, confirmed persistence before destructive transitions.

### FR-02 Source and dialogue validation
- Reuse media fingerprint/source-review policy. A same-name changed file must not inherit old source trust. Check stored source bytes/review requirements and existing relinking behavior.
- Distinguish video, audio-only and captions-only. Never advertise MP4 for sources that cannot produce one. Confirm destructive cue replacement; cancelled or failed extraction leaves old cues and takes.
- Use original/translated text according to explicitly selected speech language. Missing or stale translations must be visible and excluded or blocked according to documented scope; no silent fallback, invented translation, or hidden loss of dialogue.

### FR-03 Voice mapping
- Reuse `My Voices` catalog and existing speaker IDs, mappings, reference/lock settings and per-cue override precedence. Do not create shadow profiles or change IDs.
- Revalidate profile availability before synthesis. Respect existing strict deletion reference checks, including current editors, projects, recoverable drafts and storage availability.
- Voice changes invalidate only dependent clips, with an explanation. Preserve other cues, old takes and existing assets unless explicitly discarded by the user.
- Provide permission guidance before custom/reference voice recording and use synthetic/authorized examples only.

### FR-04 Generation and cancellation
- Reuse existing VoxCPM2 synthesis, media gateways, jobs and configured limits. Do not introduce unbounded parallel inference. Derive progress from completed/eligible counts, not fabricated percentages.
- Generate missing/stale/selected clips as requested. Reuse a clip only when the current fingerprint/key includes the relevant text, speaker/voice profile, voice generation settings, language and other actual synthesis inputs. Confirm deliberate replacement of reviewed takes if appropriate.
- Scope requests by project, media identity, cue ID, text, settings and request generation/epoch. Validate current state after each asynchronous boundary. Late results must not attach to another project or overwrite newer edits.
- A cancelled/failed/partial batch retains completed clips, existing takes and cue edits. Retry only failed/missing/stale requested cues. Background job results update the intended project and preserve revision checks; no silent stale overwrites.
- Save generated assets and their project references through existing repositories. Explain transient vs durable state. Avoid duplicate uploads and redundant saves; do not claim saved until confirmed by the existing contract.

### FR-05 Timing and alignment
- Use milliseconds or clearly documented seconds conversions consistently, preserve stable cue IDs and deterministic ordering.
- Validate finite non-negative start/end times, positive duration, actual source/media duration when known, overlaps and clip duration against cue window. Distinguish hard blockers from advisory warnings.
- Reuse existing duration mismatch, audio assembly and spill-approval policy. Never silently truncate speech or secretly alter speed. If supported, offer safe extension into free gap, existing approved spill, regenerate shorter dialogue, or deliberate adjustment; preserve source text unless user edits it.
- Approval is tied to the relevant current take/timing/source/settings, not reused after a change invalidates it. Prevent overshooting media end or colliding with protected cues unless the existing explicit policy permits a verified outcome.
- For aligned WAV and dubbed MP4, preserve correct timeline offsets, leading silence, ordered clips and mix behavior; handle sample rate/channel mismatches explicitly using the existing validated conversion pipeline. Reject invalid inputs before export.

### FR-06 Preview and mix
- Reuse source playback and scoped Zustand store; separate ephemeral playback from persisted content. Avoid competing playback sources, leaked object URLs, stale play state and overlapping preview audio.
- Preview narration against the source timeline, with clear current cue and playback controls. Support review of individual cue/take and full aligned preview where existing backend supports it.
- Reuse existing audio mix modes and validated values. Explain original audio, dubbing-only/replacement and duck/mix semantics according to actual implementation. No source separation or vocal removal claims unless already supported and verified.
- Handle source with no audio stream, audio-only, missing media, failed preview and unsupported codec with clear guidance. Use existing WAV fallback if applicable.

### FR-07 Export
- Verify current selected project/source association, required media job/link, current narration coverage, timing, mix settings and subtitle mode. Do not force unnecessary transcription solely to link a known source if existing safe link path can be reused.
- MP4: require compatible video and actual export prerequisites for chosen mix; validate generated file is non-empty, decodable, has expected streams, expected duration/timeline tolerance, and selected subtitle/mix behavior in real integration tests. Mock blobs are not playable output evidence.
- Aligned WAV: preserve existing audio-only/caption-derived availability where supported; validate PCM/container/sample rate/channel/duration using the actual output contract. No invented format support.
- Preserve existing SRT/VTT/TXT and subtitle burn-in paths. Avoid duplicate export calls; show in-progress, cancellation if supported, clear failure and retry. Record history only after actual successful export, with truthful metadata.
- Exports do not mutate source or silently overwrite previous project edits/assets. Use existing file naming and history behavior; distinguish current settings from past output.

## 5. Architecture, algorithms and maintainability

Read `docs/architecture/README.md`, `SYSTEM-ARCHITECTURE.md`, `ARCHITECTURE-AUDIT.md`, `CODE-QUALITY-STANDARDS.md`, `REFACTORING-REPORT.md` and ADRs first. Honor AGENTS.md. Establish current baseline metrics with the same documented methodology, including scope/limitations. The prior 1,947-line voiceover hook is a review hotspot, not proof every line is faulty.

### Target responsibility boundaries

```
Existing media workspace / DubbingWorkflowGuide
  -> existing subtitle controller (authoritative project state)
       -> focused voiceover lifecycle coordination (existing public API)
          -> speaker mapping / generation plan
          -> generation & job lifecycle / cancellation / retries
          -> current take and alignment review
          -> preview & export coordination
       -> existing project autosave / recovery / source-media lifecycle
  -> pure domain rules (timing, identity, generation eligibility, mix/export validation)
  -> existing data adapters and local services
```

This is a responsibility map, not a mandated new folder hierarchy or a demand to create every listed module. Extract only cohesive responsibilities, keep one source of truth, and preserve compatibility with existing imports and tests. Existing state ownership matters more than file size. Keep domain independent of React and concrete network/storage. Infrastructure uses existing contracts. No circular dependencies or new forbidden static layer edges.

### File-by-file worklist (inspect before changes)

| Existing file / seam | Review and targeted work |
|---|---|
| `presentation/components/DubbingWorkflowGuide.jsx` | Pure state-derived stage/action selection; clear missing/stale/failed prerequisites; optional translation and correct audio-only behavior. Extract selector only if useful. |
| `presentation/components/VideoSubtitleWorkspace.jsx` | Same-project dubbing mode/guide, focus/navigation, compose existing controls. Extract cohesive speaker/timing/mix sections if needed; don't duplicate controller state. |
| `presentation/hooks/useSubtitleVoiceover.js` | Characterize behavior with regression tests; separate generation planning, asynchronous lifecycle, take alignment, preview and export only where separable. Maintain public API and project ownership. |
| `presentation/hooks/useVideoSubtitles.js` | Existing cue/language/media ownership and safe handoff; minimal integration changes only. |
| `domain/subtitleTts.js` | Cue eligibility, voice input identity and deterministic generation plan; avoid duplicate rules. |
| `domain/durationMismatch.js`, `domain/subtitleTiming.js` | Reuse canonical timing rules; validate overlap/spill and media-boundary edge cases. |
| `domain/audioAssembly.js`, `domain/wavValidation.js` | Alignment, format compatibility, memory/resource bounds, deterministic audio assembly. |
| `domain/videoDubExport.js` | Explicit export eligibility and mix/subtitle options using existing contracts. |
| `domain/productionJobs.js`, `presentation/hooks/useProductionJobs.js` | Accurate job state, partial success, cancellation, retry, safe project-specific completion; only targeted changes. |
| `presentation/components/ExportProjectModal.jsx` | Output summary, disabled-state explanations, accessible focus, actual history and failure states. |
| `data/` existing gateways/repositories | Preserve current API contracts and service injection. Change only demonstrated integration gaps. |
| Python media service | Inspect actual routes, FFmpeg/audio behavior, caps and cancellation if implicated; no upstream engine modification. |

### Algorithm review

- Batch cue/profile/take joins: prefer keyed Map/Set when measured repeated scans warrant them; preserve first-match/duplicate-ID semantics or reject invalid IDs explicitly. Target expected O(n+m) for keyed joins, not quadratic repeated scans.
- Timeline validation: reuse sorted interval sweep and canonical millisecond rules, preserving input-order result pairs. Dense overlap output may itself be quadratic; don't claim all overlap workloads are O(n log n).
- Alignment: document interval bounds, sample/time rounding, frame/channel assumptions, permitted spill, and behavior for clip longer/shorter than cue. Test empty, unsorted, adjacent, overlapping and end-boundary cues. Avoid needless large copies; measure memory with realistic media and clips within current supported caps.
- Request lifecycle: use abort signals, project/media epochs, cue input identity and editor version guards. Stale async errors should not reset unrelated current state. Scope deduplication by actual inputs. Cancellation should not imply server cancellation if backend doesn't support it; report truthfully.
- Playback: verify cleanup of listeners, timers, audio elements and object URLs. Profile playback render frequency before claiming Zustand performance wins; scoped store only.
- Performance evidence: measure actual before/after workload with input size, device/runtime, warmup and repeated runs. Do not present synthetic helper benchmarks as full application speed or real-time inference claims. No speculative optimization, mechanical splitting or arbitrary file-line target.

### Refactoring acceptance

- Baseline test and architecture check before changes; characterization tests before moving risky logic.
- Incremental extraction in each slice, with focused tests and full suite at stable checkpoints. No broad rewrite, unrelated TTS cleanup, new framework or weakening lint/tests.
- Document before/after file and function size, complexity method, dependency graph, duplication changes, behavior, known debt and rationale. If an extraction only moves complexity, say so. Prefer committing a reproducible metrics script only if safe and justified; defer unrelated governance improvements.
- `npm run check:architecture` must pass; state that it checks only relative static imports. Review dynamic/package dependencies separately. Preserve architecture quality standards for future phases.

## 6. Ordered delivery slices

| Slice | Work | Exit gate |
|---|---|---|
| 7.0 Baseline | Read docs, inspect latest branch, inventory existing UX and API capabilities, measure hotspots, run baseline tests | Written plan, current source and test evidence, feature gaps and risks identified |
| 7.1 Guidance | Same-project dubbing entry/back, state-derived guide, language and source validation | Empty, video/audio-only, original/translated, stale and saved-project workflow tests |
| 7.2 Assignment | Speaker mapping, profile previews, current take identity, override precedence | Correct mapping/invalidation tests, voice reference safeguards preserved |
| 7.3 Narration | Generation plan, reuse, progress, partial failures and retry; targeted voiceover lifecycle extraction | Deterministic request/epoch/cancel/job tests; no lost takes or duplicated generation |
| 7.4 Alignment | Timing review, mismatch resolution, safe approved spill, preview alignment | Pure algorithm tests, accurate timing and no truncation |
| 7.5 Mix and preview | Actual supported mix options and playback controls; error/resource handling | Preview tests, no-audio paths, resource cleanup, mix contract checks |
| 7.6 Export | MP4/WAV eligibility, job linking, output preview, history and recovery | Real output validation where available; automated format and failure tests |
| 7.7 Architecture review | Review each refactoring slice, metrics, dependencies, performance evidence and debt | Architecture check, report, no second controller; no mandatory mechanical splits |
| 7.8 Acceptance | Full suites, browser checks, isolated real media and model smoke tests | Acceptance matrix, explicit blockers, owner review before Phase 08 |

Estimated 5–10 working days subject to baseline discovery and local service availability; not a delivery promise. Integrate architecture improvements throughout slices.

## 7. Acceptance scenarios

Record each as passed (automated / mocked / live / manual as appropriate), failed, partial or blocked. Include actual command, test name, fixture and evidence. Do not count mock MP4 data as playable output or an accessibility tree as VoiceOver.

| ID | Scenario | Expected result |
|---|---|---|
| P7-01 | Existing Phase 06 project → Continue to dubbing → back | Same project ID, source, cues, settings, translations and takes |
| P7-02 | Empty workspace | Clear import action, no invalid generation/export |
| P7-03 | Video, audio-only, subtitles-only | Correct capability and output eligibility; no unsupported MP4 |
| P7-04 | Saved project reopened | Source, cue edits, speaker mapping and take references restore |
| P7-05 | Original-language dubbing | No translation prerequisite; uses original dialogue |
| P7-06 | Translated-language dubbing | Uses explicitly selected reviewed translation, not hidden fallback |
| P7-07 | Missing/stale translated cue | Visible blocker or explicit selection policy; retry only affected cue |
| P7-08 | Multiple speakers and overrides | Deterministic voice selection and stable cue/speaker IDs |
| P7-09 | Missing/unavailable voice profile | Safe actionable error, old takes retained; no unauthorized profile substitution |
| P7-10 | Change voice or synthesis input | Only dependent takes become stale, other clips reused |
| P7-11 | Generate all eligible cues | Truthful progress and correctly associated current takes |
| P7-12 | Generate intentional subset | Scope shown; full MP4 coverage gate respects existing contract |
| P7-13 | Partial generation failure and retry | Successful clips retained; retry only failed/missing/stale scope |
| P7-14 | Cancellation during generation | Completed work retained, no misleading status, old output safe |
| P7-15 | Edit text/voice while request pending | Obsolete result rejected; newer edit remains |
| P7-16 | Switch project or source while job pending | Stale results cannot attach to wrong project/media |
| P7-17 | Repeat generation with identical inputs | Current clips reused where safe; no duplicate requests/uploads |
| P7-18 | Clip shorter than cue | Correct offset, silence/alignment, no invented timing |
| P7-19 | Clip longer than cue | Actionable mismatch; never silently truncate or speed up |
| P7-20 | Safe extension/approved spill | Existing policy honored; stale approval invalidated |
| P7-21 | Adjacent/overlapping/unsorted cues and media end | Deterministic validation and correct boundary handling |
| P7-22 | Invalid timestamps or incompatible audio formats | Explicit validation error; no corrupt output |
| P7-23 | Preview individual take and aligned narration | Current audio and cue state coherent, clean stop/replacement |
| P7-24 | Supported mix modes | Correct original/generated audio semantics, preview matches or labels limitations |
| P7-25 | Source without audio | Safe supported output, clear unsupported options |
| P7-26 | WAV export | Valid container, channels/rate and aligned duration according to existing contract |
| P7-27 | Dubbed MP4 export | Playable file, correct video/audio streams, duration, chosen mix/subtitle settings |
| P7-28 | Reopen source requiring export job link | Non-destructive verified link preserves edits |
| P7-29 | Export failure/cancel/retry | No false history entry or duplicate export; retry safe |
| P7-30 | Revision conflict during generation/save/export | No silent overwrite; existing durable conflict recovery intact |
| P7-31 | Ordinary and conflict drafts coexist | Independent recovery/discard remains correct after reload |
| P7-32 | Voice profile deletion checks | Phase 5 strict reference and offline fail-closed behavior preserved |
| P7-33 | Long media / large cue list | Measure memory/render/generation behavior; no unsupported performance claims |
| P7-34 | Responsive and keyboard | 1024, 1280, 1440, 1920 CSS px both themes; inspect smaller widths as supported; focus/labels/status controls |
| P7-35 | Real VoiceOver | Actual screen-reader task: select voice, review timing, generate and export; record blocked if unavailable |
| P7-36 | Real end-to-end isolated smoke | Real source → reviewed cues → authorized Khmer/English narration → aligned preview → WAV and playable dubbed MP4 → save/reopen; document limitations |
| P7-37 | Architecture and tests | Baseline comparison, no duplicate state owner/new cycles, all applicable regression suites pass |

## 8. Verification commands and evidence

Run from the appropriate directory; first inspect package scripts and configured environment. Do not reinstall, modify or restart the user's live stack without approval. Use isolated temporary storage, a disposable project and synthetic media with authorized voices. Never upload private media to third-party services.

```sh
cd web
npm test -- --test-reporter=spec
npm run lint
npm run check:architecture
npm run build
# From repository root:
git diff --check
# From media/ with its existing configured virtual environment:
.venv/bin/pytest -q tests
```

Target existing tests `videoDubExportMounted.test.js`, `voiceoverAlignmentUi.test.js`, `durationMismatchUi.test.js`, `audioAssembly.test.js`, `durationMismatch.test.js`, `subtitleTts.test.js`, `videoDubExport.test.js`, `productionJobs.test.js`, `projectSwitching.test.js`, `useProjectAutosave.test.js` and relevant Phase 5/6 regressions. Add new focused tests only where behavior needs protection. Do not weaken existing assertions. Report actual counts, warnings and failures.

Live smoke: use small known-duration video/audio fixtures, known English/Khmer text, authorized voice profile; verify actual synthesis, aligned playback, export via configured local services. Inspect WAV metadata and decode the full output; inspect MP4 with existing FFprobe/FFmpeg if available (codec/streams/duration and full decode), verify timing and selected mix/subtitle behavior by listening/viewing appropriate test fixture. Define duration tolerance based on media frame rate/sample rate/backend contract before comparison. Test at least one failure/retry and save/reopen. Do not call mock output real. Longer fixture tests and perceptual quality assessment remain release work if unavailable.

Browser: test both themes, normal desktop widths, keyboard flow, dialog focus restore, visible focus, live status and disabled action reasons. Actual screen-reader check requires real interaction; record unavailable as blocked, not passed. The prior VoiceOver release gate remains open unless actually completed.

## 9. Documentation, deliverables and definition of done

Create/update:

- `docs/UX-V3-PHASE7-PLAN.md` (baseline, implementation slices, actual decisions, files, rollback approach)
- `docs/Voice-Studio-UX-V3-Phase-7-Acceptance.md` (P7-01–37 evidence matrix, actual test results, known limitations, release blockers)
- Existing `docs/architecture/ARCHITECTURE-AUDIT.md`, `SYSTEM-ARCHITECTURE.md`, `REFACTORING-REPORT.md` and ADRs only as required for actual decisions and measured changes. Preserve existing standards; don't duplicate historical records.

Definition of done: same-project workflow is usable, source/translation/voice state is preserved, narration and timing are safe, export eligibility is accurate, targeted module decomposition is supported by tests/metrics, existing Phase 1–6.2 functionality passes regression, real-service evidence and any blocked checks are accurately reported, and no unresolved critical data-safety regressions remain. Owner may accept for progression with explicitly tracked non-critical release gates; never label production-ready without complete release evidence. Stop before Phase 08 and request review. No repo changes, commits or pushes performed by the author of this specification.

## 10. Copyable implementation prompt

Act as a senior software architect, React engineer, audio/media-processing engineer and QA engineer. Work on `stage-phirun` of `Sokphirun99/voxcpm2-voice-studio-web`. Read AGENTS.md, the UX V3 roadmap, Phase 06 acceptance record, architecture documents and `docs/Voice-Studio-UX-V3-Phase-07-Video-Dubbing.md` in full. Audit the actual latest HEAD before changing code; the reviewed baseline is `6ffbb94`.

Implement Phase 07 in the ordered slices above. Reuse the existing video dubbing functionality and same subtitle project; do not build a new controller, route or pipeline. Improve stage guidance, speaker/voice assignment, original/translated dialogue selection, narration generation/reuse/cancellation/retry, timing review, preview/mix and valid WAV/MP4 export. Preserve all data-safety rules and previously accepted features. Make focused refactors of `useSubtitleVoiceover.js` and implicated UI/domain modules while preserving public interfaces and single authoritative state. Use measured algorithm improvements, safe request guards and appropriate resource cleanup. Keep React 19, Vite, colors, scoped Zustand playback, existing models, local services, voice catalog, storage contracts and exactly two primary Home creation workflows.

Run baseline and targeted tests throughout; at acceptance run complete JavaScript/Python suites, lint, architecture check, build and diff check. Complete P7-01 through P7-37 with truthful evidence types. Use isolated synthetic fixtures and authorized voices, real configured local services where available; validate actual playable WAV and MP4 with existing tooling. Record blocked real model, browser, or VoiceOver checks honestly. Update Phase 7 plan, acceptance matrix and relevant architecture evidence; provide before/after metrics, actual modified files, risks and deferred debt. No unnecessary dependency, migration, engine modification, live user-data change, commit, push, deployment or Phase 08 work without owner authorization. Stop at Phase 07 acceptance review.
