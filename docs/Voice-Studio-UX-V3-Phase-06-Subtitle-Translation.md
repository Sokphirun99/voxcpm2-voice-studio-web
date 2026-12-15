# Voice Studio UX V3 — Phase 06: Subtitle & Translation

**Document type:** Product Design Specification (PDS), implementation roadmap and acceptance review  
**Repository:** `Sokphirun99/voxcpm2-voice-studio-web`  
**Integration branch:** `stage-phirun`  
**Reference baseline:** `5d6d8e3b73a35e320f33018c6a0526bd1b6b3854` (Phase 5 review, December 2, 2026)  
**Status:** Proposed specification; implementation and test results must be verified on the current branch.

## 1. Goal and approved scope

Make it easy for a first-time user to import a video or audio file, generate or import subtitles, correct the transcript, optionally translate it, and export the result. Keep the existing professional controls available without forcing a beginner to understand the AI pipeline.

Phase 6 also closes the media-preservation and restoration follow-up from Phase 3. Saving a media asset ID is not sufficient: a reopened project must be able to retrieve and use its saved media.

### Product decisions

- Keep exactly two primary creation workflows: Create audio and Create subtitles. Translation is an optional stage inside the existing Video to subtitle workspace, not a new top-level destination.
- Keep one mounted media controller for subtitle and dubbing projects. Do not create another independent transcription or translation pipeline.
- Preserve Phase 1–5 functionality, React 19, Vite, existing colors, voice catalog, project IDs, assets, existing storage contracts, and local-first operation.
- Reuse existing ASR, translation, terminology, FFmpeg, subtitle styling, verification, speaker and job services. No new model or dependency is required by default.
- Phase 7 owns the full guided dubbing redesign. Retain access to existing dubbing capabilities; a handoff from Phase 6 must reuse the current project and cue state without duplication.
- No silent text replacement, fake processing progress, automatic external upload, destructive schema migration, or edits to the upstream engine.

## 2. User experience and navigation

### 2.1 Primary workflow

```mermaid
flowchart TD
  A[Import video, audio, or subtitle file] --> B[Generate subtitles or use imported cues]
  B --> C[Review and correct transcript]
  C --> D{Translate?}
  D -->|Yes| E[Choose target language and review translation]
  D -->|No| F[Preview and validate]
  E --> F
  F --> G[Export subtitles or supported media]
  F --> H[Continue to existing dubbing workflow]
  C --> B
  E --> C
```

Use existing components and styling. A step indicator is derived from actual project state, not an unrelated wizard state. Users can go back to available earlier stages without losing input. They can export original subtitles without translating. Imported subtitle files can bypass transcription and work without a video for text-only exports.

| Stage | Primary action | Supporting controls | Completion condition |
|---|---|---|---|
| 1. Import | Select media or import subtitles | Supported formats, file details, source language, replace media safely | Valid media or valid imported cues available |
| 2. Generate | Generate subtitles | Source language/auto where supported, optional speaker detection and verification, cancel/retry | Nonempty valid cue list; imported cues can skip |
| 3. Review | Review and correct subtitles | Timeline, cue editor, search/replace, speaker labels, timing validation | User can inspect cues and resolve blocking issues |
| 4. Translate (optional) | Translate subtitles | Target language, glossary, bilingual review, retry failed cues | Valid translation for chosen export scope, or explicitly skipped |
| 5. Preview | Preview and validate | Media playback, subtitle overlay, original/translated/bilingual views, style settings | Export-specific validation succeeds |
| 6. Export | Export subtitles | SRT/VTT/TXT and existing supported video outputs; export history; existing dubbing handoff | Successful export confirmed by actual output |

### 2.2 Example layout (conceptual, not a visual mandate)

```text
Video to subtitle                        [Project status] [Help]
Import > Generate > Review > Translate (optional) > Preview > Export

+---------------------------+--------------------------------+
| Video/audio preview       | Review subtitles               |
| Play / pause / seek       | Search cues | Source/Target    |
| Timeline and active cue   | 00:00–00:04  Original text     |
|                           |             Translation (if any)|
| Source / target controls  | 00:04–00:08  Original text     |
| Advanced settings         |             Translation (if any)|
+---------------------------+--------------------------------+
| Contextual status             [Back] [Next meaningful action]|
+------------------------------------------------------------+
```

Keep current media preview, editable cue list and timeline visible where useful. Use progressive disclosure for less-common settings; do not impose a modal per step. Maintain familiar keyboard operation and preserve prior project state when switching to Home, My Voices, TTS, Projects or Jobs.

### 2.3 UX states and terminology

| Situation | Required user feedback |
|---|---|
| No file | Explain that video/audio or a subtitle file can start the workflow |
| Unsupported or oversized file | Explain the existing supported limit and formats; keep current work intact |
| AI model missing | Identify the specific required model, link to existing setup; allow manual/imported subtitle work |
| Transcribing/translating | Show actual job/stage, cancel where supported, avoid invented percentages |
| Service unavailable | Explain affected operation, preserve cues and edits, allow retry |
| Partial translation | Show failed/missing cues; allow targeted retry and original export |
| Source changed | Identify stale cues/translations/voiceovers; require review instead of silently declaring them current |
| Missing saved media | Show a clear restore/relink action; keep text-only export available if valid |
| Export complete | Display actual format, file/download action and success status |

Use plain labels such as Generate subtitles, Review subtitles, Translate subtitles, Original text, Translated text, Preview, and Export. Advanced terminology stays available for users who need it.

## 3. Ordered implementation plan

### 6.0 — Inspect current baseline (before modifying anything)

1. Read `AGENTS.md`, the UX V3 roadmap, Phase 3/4/5 documents, and the current media architecture. Record current commit, clean/dirty state, and existing test commands.
2. Inspect actual repository paths and existing source-media upload/download contracts, project snapshot schema, recovery behavior, job controller, media service and export APIs.
3. Identify which features already meet this specification; avoid duplicates. Capture isolated fixture-based baseline tests and screenshots if available.
4. Record approved scope in `docs/UX-V3-PHASE6-PLAN.md` and the test baseline. Use the owner-approved `stage-phirun` workflow; do not switch, commit, push or deploy without authorization. Do not overwrite unrelated working changes.

**Why:** The current editor already has many features. Phase 6 should reorganize and repair the existing workflow, not replace it.

### 6.1 — Durable source-media preservation (P0)

The Phase 3 review observed that `preserveSourceMediaForNewProject()` uploads media before a new-project reset, while ordinary project-open paths do not consistently protect source media. The previously inspected `loadProjectFromSnapshot()` restored asset metadata but initialized `videoFile: null`, `videoUrl: ''`, and `isAudioOnly: false`. Verify these findings against HEAD before changing code.

1. Extract or extend one reusable source-media preservation operation. Use the existing asset repository and stable project identity; avoid inventing a second media store.
2. Apply the operation to every transition that replaces a media editor, including opening another existing project and starting fresh. Preserve local media before releasing it, alongside pending autosaves and recoverable drafts. Also establish durable media persistence in the normal save/recovery lifecycle; do not rely solely on a new-project button.
3. Ensure project snapshots contain the confirmed durable `sourceAssetId` and existing compatible metadata. Never treat a local filename, object URL, or metadata-only save as proof that source bytes are durable.
4. Reuse a confirmed asset for the same source. If the media changes, correctly invalidate the old association; repeated save/retry should not create unnecessary duplicates. Never delete assets referenced by saved projects or recovery drafts.
5. A failed upload, failed association save, revision conflict or pending write must block destructive editor replacement. Keep the original local file and edits accessible; explain retry/relink choices. Preserve the established request sequencing and change-version checks.
6. Respect the existing file-size limits. Avoid unnecessary whole-file copies and data URLs, especially for large videos; use existing streaming/blob interfaces where supported. Do not make unbounded uploads or automatically install models.

**Why:** Without this, a saved project may look intact while its original video/audio is missing, preventing preview or export.

**Acceptance:** Import a fixture video/audio, edit cues, switch to a different project, and reopen the first. Its project ID, source asset, cue IDs, speaker mappings, take references, settings and export history must remain intact. Simulated upload/storage failure must retain the current editor. Test ordinary open, new-project reset, and reload/recovery separately.

### 6.2 — Hydrate saved media on reopen (P0)

1. Inspect the existing asset repository methods and HTTP endpoints. Retrieve the saved source using its asset ID. If existing interfaces cannot support a necessary operation, propose the smallest additive contract with tests; do not change existing schemas or invent endpoints without inspecting them.
2. Validate returned media metadata/content using the current media validation rules. Reconstruct a `File` or equivalent supported input when required by transcription/export services and an object URL when required by preview. Do not persist temporary blob URLs.
3. Restore the correct audio-only/video state and media details. Media duration and track information must come from actual media or verified saved metadata. Ensure the restored source works for playback and operations that require the original file, not only a visually displayed filename.
4. Tie hydration to project ID, source asset ID and current transition/epoch. Cancel or ignore stale results when projects change, media is replaced, or the component is disposed. Revoke superseded object URLs only when no longer needed.
5. Preserve edited subtitles, translations, timing, speaker assignments and generated takes during hydration. Loading media must not automatically start transcription or reset the user's work.
6. If the asset is missing, inaccessible or corrupt, show actionable missing-media state and reuse existing recovery/relink mechanisms. Validate a relink before replacing the saved association. No silent substitute file or empty project reset.
7. Ensure storage readiness checks distinguish media retrieval problems from ASR/translation model readiness.

**Why:** A durable asset is valuable only if the app can actually use it after reopening.

**Acceptance:** Reopen projects with video and audio-only assets; confirm preview/seek, correct active cue, export input and existing edits. Exercise offline/missing media, failed retrieval, stale response, rapid switching and URL cleanup.

### 6.3 — Guided import and transcription

1. Introduce a lightweight workflow presentation model derived from existing media state, cue list, translation state and job status. Prefer pure selectors and unit tests.
2. Make Import and Generate subtitles visually prominent when applicable. Reuse existing file chooser and subtitle import validation, media duration and source language controls.
3. Support the existing manual subtitle import path (e.g., SRT/VTT only where currently implemented). If cues already exist, show confirmation before any operation that would replace them; reuse safe existing undo/recovery behavior.
4. Display source language and supported auto-detection truthfully. Use existing Khmer ASR/verification and multilingual model routing; do not hardcode a different engine or make unsupported language promises.
5. Show actual progress, cancellation, retry and error messages. Maintain the existing job and editor state across navigation; preserve previously completed cues on cancelled or failed work.

**Why:** The user should understand the next step without learning model names or backend details.

### 6.4 — Subtitle review and correction

1. Reuse cue list and timeline; keep stable cue IDs, original timestamps, speaker names, translation and take relationships.
2. Improve selected-cue visibility and keyboard focus. Seek/play to the selected cue using existing synchronization logic; support editing without unexpectedly jumping playback.
3. Keep find/replace, speaker controls, existing timing edits and Khmer verification tools accessible. Avoid automatically changing user-reviewed text.
4. Show actionable validation for invalid times, missing/blank required text, timing outside known media duration and existing renderer/export constraints. Treat overlaps according to the actual format/renderer rules rather than universally rejecting intentional overlaps.
5. When original text or timings change, mark only the affected downstream translation/voiceover output stale where applicable. Preserve old versions until the user chooses to regenerate; never silently clear generated assets.

**Why:** Correcting the transcript is the most important quality-control step before translation or dubbing.

### 6.5 — Optional translation and bilingual review

1. Keep translation inside the same media project and controller. Preserve source and target language IDs, original text and timing; avoid creating a duplicate project when translating.
2. Use existing supported language catalog and translation gateway. Verify actual model capabilities and required setup; keep unsupported targets disabled or explain limitations. Do not claim per-language accuracy.
3. Make target language selection clear. Preserve existing terminology/glossary workflows and existing Khmer-specific validation. Reuse existing batch and cue-level retry operations where available; if targeted retry is missing, implement it through the same service with bounded requests and tests.
4. Show original and translated text in an accessible bilingual review. Keep user edits when retrying unrelated failed cues. If target language changes or the user retranslates, confirm before replacing reviewed translations; prevent stale responses from overwriting newer edits.
5. Provide clear skip/continue path for users who only need original-language subtitles. Translation readiness must not block original subtitle editing or export.
6. Verify the license of the configured translation model before any public/commercial release. Prior README review identified NLLB-200 as non-commercial; confirm the exact current artifact and terms. No model replacement is mandated in this phase.

**Why:** Translation is optional and should not disrupt the original transcript or the user's ability to finish a subtitle project.

### 6.6 — Preview, validation and exports

1. Reuse existing original/translated/bilingual preview controls and subtitle style presets. Keep rendering and export consistent with the supported format; do not imply SRT stores visual styling.
2. Present export options according to actual capabilities: SRT, VTT, TXT and existing rendered media outputs. Separate original, translated and bilingual options only where the renderer supports them. Audio-only or subtitle-only projects must not offer unsupported video export.
3. Validate the chosen export format before processing. Missing media blocks exports that require it, not text-based exports. Preserve cue order, valid timings, Unicode Khmer text, language selection and export history.
4. Ensure export failure leaves current project data and media available. Show real completion only when the output is confirmed; use existing download/export paths.
5. Retain access to the existing dubbing workflow from a reviewed project. Handoff uses the same project, original/translated cues, speaker assignments and voice data. Do not implement a second dubbing controller or redesign the full dubbing workflow before Phase 7.

**Why:** The user's outcome is a correct usable file, not simply completion of an AI job.

### 6.7 — Responsive, accessibility and final acceptance

1. Verify 1024, 1280, 1440 and 1920 CSS-pixel widths in both existing themes, including long Khmer cues, bilingual review, missing-media state and progress/error states. No document overflow or obscured critical actions.
2. Test keyboard-only import, cue selection/editing, stage navigation, modal confirmation, playback controls and export. Use accessible names, labels, focus order and status announcements. Record screen-reader limitations honestly.
3. Run the full test suite, lint, production build and diff check. Run media backend tests if available. Investigate regressions, including Phase 1–5 and shared Voice Library reference protections.
4. With isolated storage and authorized fixtures, exercise live import → transcription → edit → optional translation → preview → export → reopen on existing configured models. Keep real user projects separate. Do not claim live checks when services/models are offline; record blockers.
5. Update `docs/UX-V3-PHASE6-PLAN.md` and `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md` with actual commits, tests, viewport results, limitations, and remaining risks.

**Why:** A guided UI is not accepted until the underlying project, media and output are reliable.

## 4. Source-file mapping

Paths below are based on prior branch inspection. Verify current names and interfaces before edits. Prefer small changes to existing components rather than a wholesale folder reorganization.

| File / area | Planned responsibility |
|---|---|
| `web/src/presentation/components/VideoSubtitleWorkspace.jsx` | Coordinate guided stages, preview, existing cue list, primary actions and media handoff |
| `web/src/presentation/hooks/useVideoSubtitles.js` | Source persistence/hydration, request epochs, state, existing ASR and translation coordination |
| `web/src/presentation/components/Studio.jsx` | Protect media when opening or resetting projects; preserve transition locking, autosave and activation |
| `web/src/presentation/hooks/useProjectAutosave.js` | Verify persistence and safe flush; avoid regression to clearing pending work |
| `web/src/presentation/hooks/useProjectRecovery.js` | Reuse recovery, asset verification and safe relink |
| `web/src/domain/projects.js` | Existing media project snapshot helpers and compatible asset references |
| `web/src/data/httpProjectRepository.js` and existing asset repository | Persist project association and retrieve durable asset bytes; preserve strict voice-reference inventory |
| Existing subtitle settings, cue list, timeline, preview, export and `DubbingWorkflowGuide.jsx` | Reuse existing UI and export/dubbing capabilities; locate actual paths first |
| Proposed `web/src/presentation/subtitleWorkflowPresentation.js` | Pure state-derived stage labels/status/next-action selectors, only if useful |
| Existing `studio.css` and media styles | Responsive layout and focus treatment; preserve palette |
| Existing media ASR, translation and FFmpeg services | Reuse current contracts; only fix proven integration issues, not change engine or models |
| `web/tests/presentation/projectSwitching.test.js` | Ordinary open/new project preservation, failure and stale request tests |
| `web/tests/presentation/videoSubtitleMounted.test.js` | Media round-trip, review, translation, previews, exports and navigation |
| Existing data/domain/server tests | Asset retrieval and project snapshot contracts, offline failure, Unicode/timing validation |

## 5. Acceptance test matrix

Use isolated temporary stores and fixtures. Add deterministic mocked/service-level tests where real AI inference is not needed; separately record actual live smoke tests. No private recordings or unauthorized reference audio.

| ID | Scenario | Required outcome |
|---|---|---|
| P6-01 | Start Create subtitles with empty editor | Clear import prompt; no unnecessary draft or job |
| P6-02 | Import valid video | Source preview and metadata available |
| P6-03 | Import audio-only file | Correct audio state; unsupported video export not offered |
| P6-04 | Import invalid or oversized file | Actionable error; existing editor unchanged |
| P6-05 | Import valid subtitle file without media | Editable cues and supported text export; transcription skipped |
| P6-06 | Generate Khmer/English subtitles with existing ASR | Valid cues; existing language routing and timings preserved |
| P6-07 | Cancel/fail transcription | Prior work remains; retry available |
| P6-08 | Review/edit cue and speaker assignment | Correct stable cue ID, timing and playback synchronization |
| P6-09 | Edit original after translation | Affected derived output marked stale; unaffected work retained |
| P6-10 | Translate selected supported target | Original text and timing unchanged; separate translated text |
| P6-11 | Translation partially fails | Honest partial state; retry does not overwrite unrelated edits |
| P6-12 | Change target/retranslate reviewed cues | Explicit replacement choice; stale responses rejected |
| P6-13 | Skip translation | Original subtitle export works |
| P6-14 | Export SRT/VTT/TXT (supported formats) | Parseable outputs, correct cue order/times and Khmer Unicode |
| P6-15 | Supported media export | Uses saved source; actual output verified; export history updated |
| P6-16 | Save source then open another existing project | Durable source association confirmed before editor replacement |
| P6-17 | Start new media project from existing work | Source, cues, recoverable draft, takes protected; fresh editor |
| P6-18 | Reopen saved video project | Video restored and playable; cues/takes/settings intact |
| P6-19 | Reopen saved audio-only project | Audio restored and correct export eligibility |
| P6-20 | Reload/crash-recovery fixture | Saved source and recoverable edits accessible |
| P6-21 | Upload or project save failure/conflict | Destructive transition blocked; current work retained |
| P6-22 | Missing/unavailable/corrupt source | Honest error and safe relink; valid text export still available |
| P6-23 | Rapidly switch projects while hydration is pending | Stale media never attaches to wrong project; URLs released |
| P6-24 | Repeat save/reopen same source | No unnecessary duplicate assets; references intact |
| P6-25 | Navigate away while processing | Mounted state and jobs preserved; no duplicate controller |
| P6-26 | Continue to existing dubbing | Same project and cues, no new duplicate project |
| P6-27 | Voice Library deletion safety after Phase 6 | Strict verification and shared catalog behavior unchanged |
| P6-28 | Desktop/theme/accessibility checks | Usable layouts, visible focus, status and controls |
| P6-29 | Real fixture end-to-end smoke test | Actual media → cues → optional translation → export → reopen |

## 6. Verification commands and release gates

Inspect current scripts before running. The following commands are based on documented repository workflows, not executed as part of this specification.

```bash
git status --short --branch
git rev-parse HEAD
# From repository root; existing read-only diagnostics if available:
./setup.sh --check
./studio.sh status
# From web/:
npm test
npm run lint
npm run build
# From media/ (if current virtual environment exists):
.venv/bin/pytest -q tests
# From repository root:
git diff --check
```

Do not restart shared/live services or create projects in the user's real storage merely to run a test. Use isolated browser origin, test storage and fixtures. Do not download new model weights, install dependencies or change local services without appropriate approval.

### Definition of done

- [ ] Phase 6 plan records actual current baseline and scoped changes.
- [ ] All existing Phases 1–5 remain operational; exactly two Home creation workflows remain.
- [ ] Ordinary project opens, new-project resets and reload/recovery protect durable media and edits.
- [ ] Saved video/audio hydrates correctly and can be used by existing media operations.
- [ ] Missing assets, failed persistence and stale requests cannot silently discard or misattach media.
- [ ] Guided subtitle and optional translation workflows operate through the existing controller.
- [ ] Existing manual cue edits, timing, speaker labels, terminology and export history remain intact.
- [ ] Export eligibility and validation reflect actual media/format capabilities.
- [ ] Existing dubbing handoff remains available without duplicate state.
- [ ] Regression tests cover all relevant P6 scenarios; full suites, lint, build and diff check pass or limitations are explicitly recorded.
- [ ] Responsive checks cover four widths and both themes; accessibility limitations recorded.
- [ ] Live end-to-end fixture round-trip verified, or documented as outstanding before release.
- [ ] Acceptance record distinguishes automated checks, real engine checks and untested paths; no invented results.
- [ ] Owner reviews Phase 6 before Phase 7.

**Acceptance policy:** P0 data protection/media restoration defects block Phase 6 acceptance. Do not waive them merely because frontend tests pass. Live-service blockers may permit owner-approved development progression only if explicitly tracked before release; no production-readiness claim. Existing large bundle and upstream deprecation warnings should be recorded, not automatically expanded into unrelated refactors.

## 7. Estimated implementation sequence

Planning estimate, not a promise or measured schedule: 6–10 engineering days, depending on current implementation, media repository contract and available isolated model/storage tests. Media persistence and hydration are the first priority.

| Slice | Estimate | Exit gate |
|---|---:|---|
| Baseline and durable media | 1–3 days | P0 protection and persistence tests |
| Reopen/hydrate and recovery | 1–2 days | Video/audio round-trip and failure cases |
| Guided import/review/translate | 2–3 days | Existing controller and cue-state tests |
| Preview/export and acceptance | 2 days | Regression suite, responsive and live fixture checks |

## 8. Ready-to-use Codex / OpenCode prompt

```text
Act as a senior React, media-workflow and software-quality engineer.
Repository: Sokphirun99/voxcpm2-voice-studio-web
Branch: stage-phirun

Read AGENTS.md, docs/Voice-Studio-UX-V3-Roadmap-PDS.md, the Phase 3–5 plans/acceptance records, and docs/Voice-Studio-UX-V3-Phase-06-Subtitle-Translation.md completely. If any document is missing, report it and use the remaining specification; do not invent contents. Inspect current HEAD, working tree, existing code and tests first.

Implement Phase 06 only, in the order defined in the specification. First close the Phase 3 source-media protection gap: durable media persistence on normal save, ordinary project switches and new-project resets; safe asset retrieval/hydration on reopen/recovery, including audio-only state, stale-request protection and actionable relink errors. Confirm successful persistence before replacing an editor. Test failure and real media round-trip cases.

Then improve the existing Video to subtitle workflow: import video/audio or supported subtitles, generate or import cues, review and edit, optionally translate, preview/validate, export, and retain the existing dubbing handoff. Use the existing media controller and AI services. Do not create separate Translation or Dubbing destinations, duplicate controllers, or new project identities merely to translate. Preserve cue IDs, timing, original/translated text, speaker assignments, voice IDs, takes, project settings, export history, autosave and recovery.

Use test-first incremental implementation. Preserve Phase 1–5, React 19, Vite, existing colors, two Home creation workflows, voice-reference deletion safety, local-first operation and existing compatible storage contracts. No destructive migrations, upstream engine edits, invented progress, external uploads, unrelated features, or unapproved model installations. Do not overwrite existing working changes.

Run the applicable frontend and backend test suites, lint, production build and git diff check. Check 1024/1280/1440/1920 CSS px in both themes; test keyboard and accessibility. Where isolated storage and existing models are ready, run real fixture transcription, translation, export and media reopen checks; document actual output and failures. Do not use real user data or restart the shared live stack without permission.

Create/update docs/UX-V3-PHASE6-PLAN.md and docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md. Report the baseline commit, files changed, tests actually executed, pass/fail results, acceptance matrix, remaining issues and explicit release blockers. If the spec requires a capability not present, make the smallest justified compatible change and document the decision; do not claim completion without evidence.

Stop after Phase 6 acceptance review. Do not commit, push, deploy or start Phase 7 without owner approval.
```

## 9. Review limitations and pending decisions

This is a proposed plan derived from previous source-code reviews and the user's revised two-workflow scope. It is not an implementation, a fresh GitHub audit, or a report of executed tests. Verify current repository paths, storage and media interfaces, available export formats and model licenses against HEAD. Reuse existing features rather than duplicating them. No repository files, services, assets or user data were modified to create this document.
