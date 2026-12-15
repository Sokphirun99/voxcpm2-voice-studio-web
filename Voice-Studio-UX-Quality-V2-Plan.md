# Voice Studio — User Experience & Quality V2

**Repository:** https://github.com/Sokphirun99/voxcpm2-voice-studio-web  
**Milestone:** UX & Quality V2  
**Status:** In progress — guided dubbing workflow underway  
**Strategy:** Improve existing workflows first; add features only when they solve a clear user problem.

## 1. Executive summary

Voice Studio should help a non-technical user create natural speech, subtitles and translated videos without having to understand AI models, inference settings or audio engineering. The next release should reduce friction, improve Khmer and multilingual output quality, and make projects reliable and easy to recover.

Do not rebuild working features. Audit the current implementation before starting each task. If a feature already meets the acceptance criteria, retain it and add regression coverage rather than duplicating it.

### Product constraints

- Keep React 19 and the existing application architecture unless a verified defect requires a targeted change.
- Preserve the existing brand colors, visual identity and theme tokens.
- Keep VoxCPM2 as the existing speech engine; evaluate changes using evidence rather than replacing it by default.
- Preserve local-first processing, offline operation after required models are installed, and existing project compatibility.
- Do not introduce mandatory cloud services, subscriptions or API keys.
- Make advanced controls available without exposing them in the default beginner workflow.
- Prefer existing components, routes, APIs and domain services over parallel implementations.
- Use reference voices only with appropriate authorization; make that expectation clear in the UI.

## 2. Target users and jobs to be done

These are proposed target audiences, not validated user-research findings.

| User | Job to be done | Desired outcome |
|---|---|---|
| Khmer content creator | Turn Khmer text into natural narration | Accurate speech with easy correction |
| Video creator | Translate and dub a video | Export a synchronized video without complex audio editing |
| Social media creator | Create voiceovers or subtitles | Quickly generate, preview and export |
| Educator | Convert lessons into audio | Readable, consistent speech and straightforward export |
| Storyteller | Narrate a script with multiple characters | Consistent voices and selective regeneration |
| General user | Convert text to speech | Understand the workflow without technical knowledge |

Primary journeys for this milestone: text-to-speech, subtitle generation, video translation/dubbing, and reopening existing projects. Long-form narration should reuse the text-to-speech/segments workflow where possible.

## 3. Phase 0 — Audit and baseline (P0)

### UX0-01: Inventory the current implementation

- [ ] Record the reviewed branch, commit SHA and review date.
- [ ] Map current routes, components, domain services, API endpoints and persistent data stores to the four primary user journeys.
- [ ] Verify text-to-speech, voice previews, segments, subtitle editing, translation, dubbing, project saving, undo/redo and export in a running application.
- [ ] Record each capability as `complete`, `partially complete`, `missing`, `broken` or `not verified`.
- [ ] Identify redundant entry points, duplicated controls, confusing labels, blocking dialogs and technical settings shown too early.
- [ ] Inventory tests and confirm the actual build, lint and test commands from the repository.
- [ ] Record dependency/model licenses and offline requirements before proposing integrations.

**Deliverable:** A capability matrix with actual file paths, evidence, defects, priority and recommended action (`retain`, `improve`, `add`, `defer`).

### UX0-02: Establish baseline measurements

- [ ] Run the four core workflows on the existing app using representative Khmer and English media/text.
- [ ] Measure time to first successful result, task completion, number of main steps, recoverable errors and user assistance required.
- [ ] Measure generation latency, export time and peak memory on the target Mac, with model versions and input lengths recorded.
- [ ] Preserve test fixtures and anonymized baseline results for before/after comparisons.

**Exit criteria:** Every subsequent implementation task has an identified gap or evidence-backed improvement opportunity. No task is assumed missing solely because it appears in this plan.

## 4. Phase 1 — Simplify existing workflows (P0)

### UX1-01: Task-oriented home and navigation

**Problem:** Technical feature names and too many entry points may make it difficult to decide where to start.

- [ ] Use clear task labels: Text to Speech, Translate & Dub Video, Generate Subtitles, and Create Narration.
- [ ] Treat Create Narration as an entry to the existing script/segments workflow, not necessarily a separate editor.
- [ ] Make Recent Projects and resume actions easy to find.
- [ ] Keep model management and diagnostics under Settings or an appropriate setup area.
- [ ] Reuse existing layout components and visual tokens; do not change brand colors.
- [ ] Ensure keyboard navigation, visible focus, readable Khmer typography and responsive layouts.

**Acceptance criteria:** A new user can identify the appropriate workspace without instructions; each entry opens the correct existing workflow; there are no dead or duplicate routes introduced.

### UX1-02: Simplify text-to-speech

**Default journey:** Enter text → Choose a voice → Generate → Preview/export.

- [ ] Show one primary Generate action and a clear text editor.
- [ ] Provide sensible generation defaults and move temperature, sampling and model-specific settings into an expandable Advanced section.
- [ ] Show selected voice and language clearly, with an accessible preview where available.
- [ ] Preserve text and selections after generation errors or cancellation.
- [ ] Display meaningful progress, playback and retry states.
- [ ] Allow selective regeneration and comparison of takes using existing segment/take history where available.
- [ ] Disable conflicting actions while generation runs, but keep cancellation available when supported.

**Acceptance criteria:** A user can initiate speech generation in three main steps after setup; existing advanced settings remain accessible; failed generation does not lose the script; regenerated segments do not overwrite a selected take without confirmation.

### UX1-03: Improve voice and character selection

- [ ] Provide a searchable voice picker with language and speaking-style labels supported by actual metadata.
- [ ] Provide playable samples, loading/error states and favorites if useful.
- [ ] Reuse the current character library and voice-locking logic.
- [ ] Clarify the distinction between built-in voices, saved characters and user-provided authorized references.
- [ ] Ensure selecting a character consistently applies its voice settings.

**Acceptance criteria:** Users can locate and preview an available voice without entering settings; a saved character remains consistent when reopening a project; custom voice references have a clear authorization notice.

### UX1-04: Guided subtitle and dubbing workflows

**Subtitle journey:** Import media → Choose language → Generate → Review → Export.

**Dubbing journey:** Import media → Transcribe → Translate/review → Generate narration → Preview/export.

- [x] Display current step, completed steps and the next available action.
- [x] Use existing ASR, translation, speaker and dubbing capabilities rather than rebuilding the pipeline.
- [ ] Detect missing prerequisites (models, storage, supported input formats) before launching jobs. (Model readiness and input validation are surfaced; storage readiness still needs an end-to-end check.)
- [x] Support Back, Resume, Cancel and Retry where valid; retain completed work.
- [ ] Explain errors in plain language and place detailed logs in an optional diagnostics view. (Plain-language status/toasts exist; an optional diagnostics view remains open.)
- [x] Avoid forcing a user through translation when only subtitles are requested.

**Audit update (2026-11-30):** Added a state-derived guide in `web/src/presentation/components/DubbingWorkflowGuide.jsx`, wired to the existing pipeline in `web/src/presentation/components/VideoSubtitleWorkspace.jsx`. The existing transcription, translation, cue editing, timing validation, voice generation, cancellation, resumable batch retry and export paths are retained. Frontend tests/build/lint pass. The Docker UI was live-checked on desktop and at 390px wide: the guide had no horizontal overflow, and step navigation focused its relevant control. Media processing was not run during this check; human listening and real-user workflow review remain outstanding.

**Acceptance criteria:** A user can finish each workflow without reading technical logs; interrupted stages resume or retry without repeating successful stages unnecessarily; no invalid stage transition silently discards edits.

## 5. Phase 2 — Improve output quality and editing (P0/P1)

### UX2-01: Translation and subtitle review (P0)

- [ ] Present source and translated text side by side with timestamps, speaker and playback controls.
- [ ] Let users edit one segment, save it and regenerate only affected downstream audio.
- [ ] Flag stale translations or audio after source/translation edits; preserve previous takes when appropriate.
- [ ] Integrate existing terminology and Khmer pronunciation rules.
- [ ] Add advisory warnings for empty translations, abnormal timing, subtitle overlap and unsuitable reading speed; permit manual override.
- [ ] Add undo/redo for supported text/timeline edits, or improve current behavior if present.

**Acceptance criteria:** Editing a translation does not require retranscribing a video or regenerating unrelated segments; source text remains accessible; saved edits survive reopening; warnings do not silently change the user's text.

### UX2-02: Khmer speech quality (P0)

- [ ] Test common Khmer names, numbers, dates, currencies, mixed Khmer-English text, punctuation and Unicode variations.
- [ ] Improve normalization conservatively; keep original text visible and allow pronunciation corrections.
- [ ] Reuse the existing pronunciation dictionary and QA pipeline where available.
- [ ] Establish a manually reviewed Khmer/English evaluation set, initially 50–100 representative examples, then expand as evidence warrants.
- [ ] Compare baseline and candidate output through listening tests and character error rate (CER) where reliable ASR is available.
- [ ] Treat ASR-based warnings as advisory: they can be wrong and do not independently establish naturalness or pronunciation quality.

**Acceptance criteria:** Measured regressions are investigated; users can correct and regenerate a problematic segment; normalized text does not silently change intended meaning; results are evaluated using human listening as well as automatic checks.

### UX2-03: Simple audio editing (P1)

- [x] Audit existing playback, waveform and editing controls.
- [ ] Provide essential trim, volume, speed and silence-removal controls where missing and technically appropriate.
- [ ] Preview changes before applying them; prefer non-destructive edit metadata.
- [ ] Support reset/undo and prevent clipping or invalid ranges.
- [ ] Reuse existing waveform/audio components before introducing a library.

**Acceptance criteria:** Users can perform basic corrections without an external editor; original audio remains recoverable; playback and export reflect the same applied edits; speed changes do not silently break dubbing synchronization.

**Audio-controls audit (2026-11-30):** `AudioPlayer.jsx` already has play/pause, waveform seeking, elapsed/total time, take selection, download, optional word-check and voice-lock actions. Video preview uses native browser controls. `useSubtitleVoiceover.js` supports explicit trim-to-cue for generated clips and restoring the original clip; this is not general-purpose trimming. The dubbing mix and export panels already expose original-audio, dubbed-voice and ducking-floor gain controls with reset. No general playback-rate or silence-removal control was found. Added a clearly labeled 0–100% **Preview volume** slider to the generated-audio dock; it changes playback only, stays with the player when switching takes, and does not alter exported audio. General trim, playback speed and silence editing remain open pending explicit export/timing semantics.

### UX2-04: Automatic dubbing synchronization (P0)

- [ ] Measure source segment duration against generated speech duration.
- [ ] Flag overlaps, excessive gaps and speech that does not fit the assigned time window.
- [ ] Offer safe pacing adjustments or manual timing correction, previewing the result.
- [ ] Prefer natural speech and preserve meaning; do not silently truncate dialogue to fit.
- [ ] Reuse speaker mapping and timeline logic where already implemented.

**Acceptance criteria:** Users can identify and correct timing conflicts before export; neighboring dialogue is not unexpectedly overwritten; manual overrides are retained; exported audio and preview use consistent timing.

## 6. Phase 3 — Essential new capabilities only (P1)

### UX3-01: Background audio preservation

**User need:** Replace speech with translated narration while retaining music and ambient sound.

- [ ] Audit whether source separation or background mixing already exists.
- [ ] If needed, evaluate local separation models on representative speech/music/noise samples and the target Mac.
- [ ] Verify code and model weight licenses, maintenance status, offline compatibility, memory usage and installation requirements.
- [ ] Integrate a small separation adapter rather than forking another full application.
- [ ] Provide a clear Preserve background audio option, original/translated mix preview and simple volume controls.
- [ ] Keep separation optional and report low-quality or failed separation clearly; allow an alternate export without separation.

**Acceptance criteria:** A translated video can retain usable background sound where separation succeeds; users can audition the mix before export; failed separation does not destroy original media; no source separation is represented as guaranteed perfect.

### UX3-02: Simple export presets

- [ ] Reuse existing export pipeline and expose only supported format/codec combinations.
- [ ] Offer task-based presets for audio, subtitles and dubbed video; add creator platform presets only if they genuinely simplify a supported output.
- [ ] Show format, quality, output location and estimated size when available.
- [ ] Provide advanced export options separately and indicate progress/cancellation.
- [ ] Validate output existence, duration, readability and relevant streams before reporting success.

**Acceptance criteria:** Standard export takes no more than two or three main interactions after content is ready; failed exports can be retried without recreating content; unsupported formats are not offered.

## 7. Phase 4 — Reliability and release readiness (P0/P1)

Begin reliability work alongside earlier phases when needed; do not defer critical data-loss defects until the end.

### UX4-01: Project autosave and recovery (P0)

- [ ] Audit persistence schema, autosave, recovery, existing migrations and project lifecycle.
- [ ] Improve save status (`Saving`, `Saved`, `Save failed`) and distinguish saved from unsaved changes.
- [ ] Make relevant writes atomic or transactional where supported.
- [ ] Persist enough job state to resume or safely retry interrupted work.
- [ ] Verify backup/restore and project schema migration with representative existing projects.
- [ ] Consider portable project packages only if users need transfer/backup beyond the existing mechanism.

**Acceptance criteria:** Closing and reopening an app/project restores saved work; simulated failures surface clear recovery actions; existing projects load after upgrade; backup restoration is tested.

### UX4-02: Local performance and setup (P1)

- [ ] Improve model/setup readiness indicators and expose missing model requirements before a job starts.
- [ ] Measure memory pressure and avoid unsafe simultaneous model loads on supported hardware.
- [ ] Improve queue, cancel and retry behavior using existing services where possible.
- [ ] Cache only outputs with correct invalidation keys (input, voice, model version and relevant settings).
- [ ] Ensure progress feedback remains responsive during long jobs.
- [ ] Keep local APIs restricted appropriately; validate uploaded files and avoid collecting media/voice data without user permission.

**Acceptance criteria:** No unexplained UI freeze in representative workflows; no silent job failure; installed-model offline workflow works without network calls; performance changes do not regress baseline quality or reliability.

### UX4-03: Regression testing and release gate

- [ ] Unit tests: text normalization, edit invalidation, timeline calculations, export options and state transitions.
- [ ] Integration tests: generate/retry/cancel, project save/reopen, translation edits, job recovery and export validation.
- [ ] End-to-end tests: four main user journeys, offline readiness and representative failure paths.
- [ ] Accessibility checks: keyboard, focus, contrast, form labels, status announcements and Khmer rendering.
- [ ] Security and dependency review: upload handling, local service exposure, code/model licenses and dependency vulnerabilities.
- [ ] Run applicable repository lint, type-check, build and test commands; record results and unresolved failures.
- [ ] Document upgrade/rollback procedures and back up user data before migration.

**Release gate:** Core workflows pass; no known critical data-loss/security defects; unresolved limitations documented; usability targets evaluated; existing projects remain compatible or have a tested migration.

## 8. Usability testing and success metrics

Recruit 5–10 representative users if feasible, including Khmer speakers and non-technical creators. Ask them to complete realistic tasks without instruction. Obtain permission before recording feedback; do not collect private media unnecessarily. A small test identifies friction, not population-wide demand.

| Task | Proposed target (not a measured result) |
|---|---|
| Identify the right workspace | Within 5 seconds of seeing home |
| Start speech generation | At most 3 main steps after setup |
| Find and preview an installed voice | Within 10 seconds |
| Start video translation | Within 30 seconds using a ready system and local input |
| Correct one generated segment | No full-project regeneration required |
| Recover an interrupted job | Resume or clearly retry without unnecessary work |
| Export completed work | 2–3 main interactions for standard presets |
| Recover from a normal error | Understand next action without reading logs |

Record task success, time, errors, assistance, user-reported ease and feedback. Separate processing time from interaction time. Compare with Phase 0 baseline. Prioritize repeated or high-impact friction, not the loudest single feature request. Keep measurements local or collect explicitly consented feedback.

## 9. Priority and scope decisions

| Priority | Scope |
|---|---|
| P0 — Must resolve | Audit, core workflow clarity, subtitle/translation correction, Khmer quality, dubbing timing, project recovery and critical defects |
| P1 — Add if justified | Voice-picker refinements, basic audio editing, background preservation, simple export presets, performance/setup improvements |
| P2 — Defer | Full multitrack editor, advanced effects, standalone model training studio, complex analytics, cloud collaboration |

Proposed effort allocation (guidance, not a schedule): UX 40%, existing feature quality 30%, essential new capabilities 20%, maintenance/performance 10%. Adjust using the audit and user feedback. No fixed delivery estimate is assumed.

## 10. Open-source evaluation shortlist

These are candidates or design references from the prior discussion, not approved dependencies. Check current maintenance, license and integration fit before use.

| Project | Evaluate for |
|---|---|
| [WaveSurfer.js](https://github.com/katspaugh/wavesurfer.js) | Waveform playback, regions and simple editing |
| [Subtitle Edit](https://github.com/SubtitleEdit/subtitleedit) | Subtitle correction and validation UX patterns |
| [pyVideoTrans](https://github.com/jianchang512/pyvideotrans) | End-to-end dubbing workflow and separation/mixing concepts; review GPL obligations before copying code |
| [Demucs](https://github.com/facebookresearch/demucs) | Source separation reference; evaluate maintained alternatives before adoption |
| [VoxCPM](https://github.com/OpenBMB/VoxCPM) | Existing engine capabilities and supported voice-generation controls |
| [MLX Audio](https://github.com/Blaizzy/mlx-audio) | Potential Apple Silicon inference optimization if benchmarking justifies it |

Review the existing NLLB translation model's non-commercial restrictions before distributing a commercial product; confirm the exact weight license and alternatives. Verify all model-weight licenses separately from source-code licenses.

## 11. Implementation instructions for developers or coding agents

1. Start from the latest intended branch and record commit SHA; inspect actual files before naming implementation targets.
2. Complete Phase 0 and identify the smallest meaningful improvement to a primary user journey.
3. For each task, document the existing behavior, exact affected files, implementation approach, tests and acceptance criteria before changing code.
4. Reuse existing frontend, domain and backend abstractions. Do not rewrite the architecture, add unnecessary dependencies or change the brand palette.
5. Make small, reviewable changes on feature branches. Use targeted tests and verify the full workflow before merging.
6. Preserve existing user data, API contracts and model compatibility; add tested migrations only when needed.
7. Report implemented, already satisfied, deferred and blocked tasks separately. Include evidence, test results and known limitations. Never mark untested functionality as verified.
8. Stop and reevaluate new features that do not address observed user needs.

### Task report template

```markdown
## Task ID and title
- Status: Planned / In progress / Verified / Already satisfied / Blocked / Deferred
- User problem:
- Baseline evidence:
- Files changed:
- Implementation summary:
- Tests run and results:
- Acceptance criteria results:
- Known limitations / follow-up:
```

## 12. Definition of done

A feature is complete when it solves a documented user problem, follows the existing design system, behaves correctly during normal and failure scenarios, preserves project data, works within the local-first architecture, passes relevant tests, and meets its acceptance criteria or has explicitly documented exceptions.

**Recommended development order:** Audit → simplify existing workflows → improve language and dubbing quality → add validated essentials → confirm reliability and release readiness.

**Review limitation:** This plan synthesizes the prior product and UX discussion. It is not a fresh file-by-file audit, runtime test, user interview study or confirmed inventory of missing functionality. Priorities, usability targets and candidate integrations are proposed decisions. No repository files have been changed by preparing this document.
