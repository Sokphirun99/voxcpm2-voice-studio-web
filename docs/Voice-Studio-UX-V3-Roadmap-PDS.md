# Voice Studio · VoxCPM2 — UX V3 Development Roadmap & PDS

**Document:** Product Design Specification (PDS) and implementation roadmap  
**Status:** Proposed — ready for engineering review, not yet implemented  
**Repository:** https://github.com/Sokphirun99/voxcpm2-voice-studio-web  
**Integration branch:** `stage-phirun`  
**Reviewed tree:** `c4c7645ccde7c142f8439390ab18b6ca042000cb` (previous source review)  
**Target:** Local-first AI speech, subtitles, translation and video dubbing studio  
**Document date:** 2026-12-02

> **Implementation principle:** Easy for beginners. Powerful for professionals. Private by design.
>
> This specification is based on the previous source review, not a newly executed build or live usability test. Verify the current branch, package versions, capabilities, and baseline tests before implementation. Proposed files, labels, targets and milestones are not claims about current functionality.

## Contents

1. [Product design specification](#1-product-design-specification)
2. [Information architecture and UX standards](#2-information-architecture-and-ux-standards)
3. [Development roadmap](#3-development-roadmap)
4. [Detailed implementation phases](#4-detailed-implementation-phases)
5. [Technical architecture](#5-technical-architecture)
6. [Feature preservation and data compatibility](#6-feature-preservation-and-data-compatibility)
7. [Quality assurance and release gates](#7-quality-assurance-and-release-gates)
8. [Git and AI-assisted implementation workflow](#8-git-and-ai-assisted-implementation-workflow)
9. [Risks and open decisions](#9-risks-and-open-decisions)
10. [Final delivery checklist](#10-final-delivery-checklist)

---

## 1. Product design specification

### 1.1 Problem statement

Voice Studio already has a substantial feature set, but a new user may struggle to understand where to start, which controls are required, and what action to perform next. The source review identified these issues:

| ID | Observed implementation | UX implication | Source |
|---|---|---|---|
| OBS-01 | Projects is the default workspace; the empty state asks users to create a project or clear filters. Quick-create buttons already exist. | New users need more outcome-oriented guidance. | `Studio.jsx`, `ProjectsWorkspace.jsx` |
| OBS-02 | Sidebar contains Projects, Text to speech, Video to subtitle, Batch Jobs, Models & Setup. Dubbing is a project type but not a sidebar item. | Dubbing and translation are less discoverable. | `Sidebar.jsx`, `ProjectsWorkspace.jsx` |
| OBS-03 | Speech editor includes segments, takes, restitching, terminology, and voice locking. Some secondary controls are already collapsed. | Technical vocabulary and competing actions may overwhelm beginners. | `ScriptEditor.jsx`, `VoiceControls.jsx` |
| OBS-04 | Media workspace contains preview, timeline, subtitle settings, speakers, cue editing, voiceover and export. A four-step dubbing guide already exists. | The interface mixes different user goals and stages. | `VideoSubtitleWorkspace.jsx`, `DubbingWorkflowGuide.jsx` |
| OBS-05 | Setup uses Git, uv, Node.js, Homebrew and Docker Desktop. Models may download on first use. | Installation and troubleshooting remain developer-oriented. | `README.md`, `ModelsSetupWorkspace.jsx` |
| OBS-06 | Projects, autosave, recovery, batch jobs, model diagnostics and tests already exist. | Reuse these capabilities rather than rebuilding them. | Repository tree and `README.md` |

Source base: [stage-phirun](https://github.com/Sokphirun99/voxcpm2-voice-studio-web/tree/stage-phirun). Component paths above are relative to `web/src/presentation/components/`. Observations are source-derived; UX implications are hypotheses to validate with representative users.

### 1.2 Product vision

A content creator should be able to choose an outcome, provide input, let the local AI process it, review the result, and export it without understanding model internals. Professional users should retain access to the complete existing production toolset.

### 1.3 Target users

| Persona | Primary need | Design response |
|---|---|---|
| Beginner creator | Generate a first voiceover quickly | Samples, clear defaults, one primary action, short guidance |
| Khmer content creator | Create natural Khmer narration or translated content | Khmer examples, readable Khmer typography, pronunciation and terminology controls |
| Video creator | Produce captions, translations and dubbed videos | Outcome-specific workflows, preview, cue editing and clear exports |
| Professional editor | Fine control of audio, speakers, timing and output | Advanced settings, reusable voices, audio versions, batch processing |
| Local-first user | Understand readiness, storage and offline behavior | Feature readiness, model download status and transparent local processing |

### 1.4 Goals and non-goals

**Goals:**

- Make first-use navigation and primary actions self-explanatory.
- Simplify speech creation into enter text → choose voice → generate → listen/export.
- Separate subtitle, translation and dubbing experiences without duplicating backend processing.
- Preserve advanced controls, projects, voice samples, history, recovery and offline operation.
- Make progress, errors and setup issues actionable.
- Improve keyboard accessibility, responsive desktop layouts and Khmer/English localization.

**Non-goals for V3:**

- Replacing React 19, Vite, VoxCPM2, ASR, translation or storage engines.
- Changing the existing visual color palette or brand identity.
- Rewriting the entire application or moving every source file at once.
- Introducing cloud dependencies, accounts, paid services or unrelated AI features.
- Replacing Docker/native services with Electron or Tauri without a separate packaging decision.
- Promising universal hardware or language quality, commercial model licensing, or new export formats that have not been verified.

### 1.5 Functional requirements

Priority: P0 = release-critical; P1 = required for planned stable V3; P2 = optional follow-up if scope permits.

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-01 | P0 | Task-oriented navigation | Home and core creation goals are reachable directly; active page is evident. |
| FR-02 | P0 | Home and first-use guidance | User can start a creation flow without naming a project first. |
| FR-03 | P0 | Simple speech creation | Enter text, choose a voice, generate, play and download a WAV. |
| FR-04 | P0 | Advanced speech controls | Existing controls and results remain accessible; toggling presentation mode preserves state. |
| FR-05 | P1 | Voice library | Search, preview where available, select and manage reusable voices; explain reference sample consent. |
| FR-06 | P1 | Subtitle workflow | Import media/captions, generate or review captions, validate timing and export. |
| FR-07 | P1 | Translation workflow | Translate existing dialogue, review original/translated text, retain timestamps and export. |
| FR-08 | P1 | Guided dubbing | Import, transcribe, optionally translate, assign voices, generate, preview and export. |
| FR-09 | P0 | Project safety | Existing project IDs, types, revisions, assets, settings and histories survive reopening. |
| FR-10 | P0 | Recovery and tasks | Real progress, cancel/retry/resume as supported, recovery after interruption. |
| FR-11 | P1 | Setup readiness | Show feature availability, missing models/services and relevant remedies. |
| FR-12 | P1 | Localization | Core labels, messages and workflows available in Khmer and English. |
| FR-13 | P0 | Accessible controls | Keyboard access, visible focus, meaningful names and announced status/error messages. |
| FR-14 | P0 | Export clarity | Explain output format, prerequisites and disabled states; preserve existing export behavior. |
| FR-15 | P1 | Help | Contextual explanations and examples without forcing a tutorial. |

### 1.6 Non-functional requirements

- **Reliability:** No known critical regressions, data loss or broken recovery at release. Test with copies of representative existing projects.
- **Responsiveness:** Validate layouts at proposed widths 1024, 1280 and 1440 CSS px; verify smaller supported widths and overflow behavior. Avoid horizontal page scrolling except within intentionally scrollable timelines or editors.
- **Accessibility:** Target WCAG 2.2 AA where applicable. Verify labels, keyboard operation, focus order, dialog focus restoration, text contrast, reduced-motion preferences and live regions. Do not claim conformance without audit.
- **Performance:** Measure initial rendering, interaction responsiveness and long-list behavior against the baseline. Avoid unnecessary expensive work when switching workspaces; preserve active processing. Measure inference separately from UI responsiveness.
- **Privacy:** Keep content local under the existing architecture. Explain that initial model downloads require connectivity. Do not add telemetry, third-party requests or cloud upload without explicit product review and user consent. Support voice references only with appropriate authorization; discourage deceptive impersonation.
- **Maintainability:** Keep presentation separate from domain logic and data gateways. Reuse existing hooks and services. Do not change storage schema unless necessary and reviewed.
- **Localization:** Use translation keys rather than hard-coded new UI labels; handle Khmer line breaking, fonts and longer labels. Keep source content independent of UI language.

### 1.7 Success metrics (proposed, not measured)

| Metric | Target / measurement |
|---|---|
| Understand product purpose | Within 10 seconds of opening Home |
| Find Text-to-Speech | Within 5 seconds |
| Initiate first speech generation | Within 30 seconds after model readiness; exclude inference and downloads |
| Core task completion | At least 90% in a sufficiently sized validation cohort |
| Need for assistance | Below 10% in a sufficiently sized validation cohort |
| Critical regressions | 0 known at release |
| Existing project data loss | 0 in migration/reopen/recovery tests |

Run an initial formative usability test with at least five representative first-time users. Record observed task completion, time, errors and assistance; do not treat a small sample as proof of population-wide rates. Use a larger sample before making statistical claims. No tracking is required in production to perform these tests.

---

## 2. Information architecture and UX standards

### 2.1 Proposed navigation

```text
Voice Studio
├── Home
├── CREATE
│   ├── Text to Speech
│   ├── Subtitles
│   ├── Translation
│   └── Video Dubbing
├── LIBRARY
│   ├── My Voices
│   └── My Projects
└── SYSTEM
    ├── Processing Tasks
    └── Settings & Models
```

Use a dedicated navigation entry for each outcome, not an independent backend for each page. Translation in V3 means subtitle/dialogue translation through the existing pipeline, not a general-purpose document translator.

Proposed workspace IDs: `home`, `tts`, `subtitles`, `translation`, `dubbing`, `voices`, `projects`, `jobs`, `models`. Retain existing IDs and project types (`tts`, `subtitles`, `dubbing`) where possible. Translation can use a subtitle project with a translation view; do not add a storage project type merely to match navigation. Deep links and refresh restoration should be designed deliberately; a router dependency is optional.

### 2.2 Screen-level specifications

| Screen | Primary action | Secondary content | Empty state |
|---|---|---|---|
| Home | Start a creation task | Recent projects, feature readiness, help | Examples and creation cards |
| Text to Speech | Generate speech | Voice preview, simple/advanced settings, audio results | Paste text or try Khmer/English sample |
| My Voices | Choose or create voice | Search, favorites, metadata, preview | Explain available defaults and how to create a voice |
| Subtitles | Import / generate subtitles | Preview, cue list, timing, validation | Import media or SRT/VTT |
| Translation | Translate dialogue | Source/target languages, original and translated cues | Import captions or open a project |
| Video Dubbing | Continue current stage | Stage-specific controls and preview | Add video, explain required input |
| My Projects | Open project | Search, filters, rename, duplicate, delete | Start a new task |
| Processing Tasks | View or resume task | Actual progress, retry, cancel, details | No active tasks; link to creation |
| Settings & Models | Resolve readiness issue | Language, model/service details, diagnostics | Explain missing requirements |

### 2.3 Interaction standards

- One visually dominant action per active stage. Secondary actions should not compete with it.
- Keep primary actions visible near their relevant input or result.
- Explain unavailable actions with nearby text, not only a disabled button or tooltip.
- Preserve text, selected voice, media, cue edits, project identity and processing state when switching views or modes.
- Show loading, empty, ready, success, error, cancelled and recovery states. Use real stage or unit progress; show indeterminate status when totals are unknown.
- Confirm destructive actions and explicitly distinguish removing an item from deleting stored assets.
- Never silently discard user input, overwrite translations or replace existing audio.
- Display a safe error message with a clear remedy; expose diagnostic details separately.
- Make tutorials optional, dismissible and available again through Help.
- Keep current colors and design tokens; examples in the prior conversation were illustrative wireframes, not new brand colors.

### 2.4 Terminology

| Existing label | Suggested user-facing label | Notes |
|---|---|---|
| Character | Voice profile | Keep domain IDs unchanged |
| Voice anchor | Reference voice | Explain what is stored |
| Voice locked | Consistent voice enabled | Explain whether generated or reference-based |
| Locks on 1st take | Keep this voice after generation | Preserve actual locking semantics |
| Exact transcript match | Match reference transcript | Advanced option with short explanation |
| Takes / take history | Audio versions | Preserve version selection and deletion |
| Restitch audio | Rebuild combined audio | Explain effect on segment output |
| Batch Jobs | Processing Tasks | Technical job details remain available |
| Models & Setup | Settings & Models | Feature readiness shown before internals |
| Terminology | Preferred words & pronunciation | Keep stage-specific rule types available |

Do not change internal API keys, IDs, persisted values or technical behavior as part of renaming labels.

---

## 3. Development roadmap

| Phase | Priority | Scope | Proposed effort |
|---|---|---|---|
| 1 | Critical | Baseline, protection and shared UX standards | 1–2 working days |
| 2 | Critical | Navigation and workspace state | 2–3 days |
| 3 | Critical | Home and onboarding | 2–4 days |
| 4 | Critical | Simplified Text-to-Speech | 3–5 days |
| 5 | High | Voice library | 2–4 days |
| 6 | High | Subtitle and translation workflows | 4–6 days |
| 7 | High | Dedicated guided video dubbing | 4–7 days |
| 8 | High | Projects and processing tasks | 2–4 days |
| 9 | High | Setup, localization, accessibility | 3–5 days |
| 10 | Critical | Usability testing and release | 3–5 days |
| **Total** | | **Sequential indicative effort** | **26–45 working days** |

Estimates are planning assumptions, not commitments. They exclude a native installer migration, major backend changes, external review delays and unexpected defects. Accessibility, privacy and regression testing apply throughout, not only in Phases 9–10.

### Milestones

| Milestone | Phases | Exit condition |
|---|---|---|
| V3.0 Alpha | 1–3 | Baseline protected; Home and navigation usable |
| V3.0 Beta 1 | 4–5 | Speech creation and voice library work end to end |
| V3.0 Beta 2 | 6–7 | Subtitle, translation and dubbing flows work end to end |
| V3.0 RC | 8–9 | Projects, recovery, setup and accessibility validated |
| V3.0 Stable | 10 | Release gates passed, no known critical regressions |

---

## 4. Detailed implementation phases

Paths in this section are relative to the repository root unless specified. Existing names come from the reviewed tree; proposed additions are marked **new**. Re-check the current branch before editing. Each phase requires tests, a small pull request and an explicit acceptance review.

### Phase 1 — UX foundation and project protection

**Branch:** `feature/ux-v3-foundation`  
**Why:** A large UI redesign can break project identity, storage, audio anchors, recovery and asynchronous jobs. Establish a baseline before making structural changes.

1. Inspect the clean working tree, current `stage-phirun` commit, `AGENTS.md`, existing V2 plan, and `docs/UX-V2-PHASE0-BASELINE.md`.
2. Inventory every workspace, user action, input, output and prerequisite. Trace workflows from presentation to existing hooks, repositories and services.
3. Back up local project data using documented backup tooling; test restore only on an isolated copy or disposable environment.
4. Run baseline frontend tests, build, lint if defined, and backend tests. Record failures without hiding them.
5. Capture current screenshots of all workspaces and key empty, busy, error and recovery states.
6. Define shared UI patterns for buttons, dialogs, forms, feedback, focus and status, using the existing palette and CSS.
7. Add a feature-preservation checklist and regression fixtures. Record usability baseline for key tasks if feasible.

**Files:** `AGENTS.md`, `web/package.json`, `web/src/presentation/styles/studio.css`, `web/src/presentation/styles/voiceLibrary.css`, `web/tests/`, `media/tests/`; **new** `docs/UX-V3-BASELINE.md` and feature matrix.

**Acceptance:** Baseline commands and outcomes documented; data backup verified safely; critical workflows inventoried; no behavior changes required. Unresolved baseline failures are triaged before proceeding.

### Phase 2 — Navigation architecture

**Branch:** `feature/ux-v3-navigation`  
**Why:** Users should find a task directly rather than discover it hidden inside a different feature.

1. Introduce a workspace registry that defines IDs, labels, icons, groups and capability requirements.
2. Refactor sidebar into Create, Library and System groups. Keep navigation keyboard accessible and responsive.
3. Add app-level navigation state and map existing workspaces to the registry. Start with current views behind new entries; defer full redesign to their phases.
4. Decide whether URL/hash routing is warranted; if introduced, support refresh, invalid routes and backward/forward navigation.
5. Keep existing workspace controllers alive or persist their state safely; explicitly test navigation during processing.
6. Preserve project type routing and existing project opening logic. Do not create duplicate media pipelines.
7. Add navigation tests for each entry, active state, collapse, focus, project opening and return to in-progress work.

**Files:** `Studio.jsx`, `Sidebar.jsx`, `StudioContext.jsx`, `studio.css` under `web/src/presentation/` (components in `components/`); **new** workspace registry and optional `app/WorkspaceRouter.jsx`, `app/AppShell.jsx`.

**Acceptance:** All proposed task destinations are discoverable, existing workspaces open correctly, unsaved state survives switching, and active jobs are not cancelled unintentionally. Incomplete future destinations must not appear as nonfunctional public features.

### Phase 3 — Home and onboarding

**Branch:** `feature/ux-v3-home`  
**Why:** A first-time creator needs a clear answer to “What can I do here?” rather than a project management screen.

1. Build Home with four primary creation cards: Create audio, Create subtitles, Translate subtitles, Dub a video.
2. Include recent projects, optional contextual help, and readiness indicator derived from existing readiness hooks.
3. Route creation cards into the correct workflow. Allow an unnamed draft with automatic safe project creation at a defined persistence point; do not create duplicate empty projects on every click.
4. Add Khmer and English sample text and a short optional first-use guide. Avoid replacing existing user text without consent.
5. Show different empty states for new users versus users with projects; keep Projects accessible in the sidebar.
6. Test keyboard access, first launch, returning users, setup unavailable and project restoration.

**Files:** **new** `HomeWorkspace.jsx`, optional `CreationCard.jsx`, `FirstUseGuide.jsx`; update `Studio.jsx`, `ProjectsWorkspace.jsx`, `useProjects.js`, `useOfflineReadiness.js`, styles and tests.

**Acceptance:** Home starts each supported workflow in one action; recent projects reopen correctly; sample use does not overwrite user data; a first-time user understands the product without documentation.

### Phase 4 — Text-to-Speech redesign

**Branch:** `feature/ux-v3-speech`  
**Why:** Speech creation is the simplest core workflow and the best place to prove the new UX approach.

**Default simple workflow:**

```text
Enter text → Choose voice → Generate speech → Listen and download
```

1. Organize the workspace around these four stages. Keep the script editor and primary generate action prominent.
2. Provide clear input guidance, safe sample insertion, character limits and actionable validation.
3. Add a concise voice selector with preview where an existing sample or authorized preview is available. Do not imply every voice has prerecorded preview audio.
4. Use current synthesis hooks and options; preserve defaults and voice consistency behavior. Do not alter engine parameters silently.
5. Consolidate generation feedback into plain-language stages (Preparing text, Generating audio, Finishing, Ready). Move cache/reference internals into optional details.
6. Improve result player: playback, duration, error recovery, WAV download and understandable versions. Retain all current export formats/actions where applicable.
7. Add Advanced mode (or expandable sections) for segments, multi-speaker generation, pronunciation, terminology, mastering, takes and engine settings. Switching mode is presentation-only and must not reset state.
8. Test blank/long/Khmer text, generate/cancel/retry, locked voice, segment generation, multiple speakers, playback, downloads, and failed engine calls.

**Files:** `TextToSpeechWorkspace.jsx`, `ScriptEditor.jsx`, `VoiceControls.jsx`, `Toolbar.jsx`, `AudioPlayer.jsx`, `SpeechWorkflow.jsx`, `SegmentEditor.jsx`, `ChunkSegmentsPanel.jsx`; reuse `useSpeechSynthesis.js`, `useSpeechVerification.js`, `useVoiceAnchors.js`, domain presets and audio assembly. **New** simple/advanced presentation subcomponents if needed.

**Acceptance:** User can produce WAV via the simple flow when ready; existing advanced operations still pass tests; repeated generation, cancellation, errors and switching modes do not lose input or outputs.

### Phase 5 — Voice library

**Branch:** `feature/ux-v3-voice-library`  
**Why:** Creators select voices by language, sound and purpose, not by internal voice IDs or anchor terminology.

1. Expose the existing library as a dedicated workspace while retaining quick selection inside speech/dubbing.
2. Design cards/list rows with name, available language/style metadata, sample availability, favorite and select actions.
3. Add search, filters and favorites using existing preferences where supported. Do not invent language/style tags; derive or let users explicitly assign them.
4. Guide users through creating a voice profile from an authorized reference or supported existing generation flow. Explain whether a voice becomes consistent after its first generation.
5. Keep reference replacement, transcript matching and reset in secondary controls, with clear consequences and confirmation where needed.
6. Reuse existing data repositories, saved characters, anchors and samples; maintain one shared voice identity across workspaces.
7. Validate search, preview, selection, create, rename if supported, favorite, reset, deletion and project references. Prevent orphaned references or provide a safe replacement path.

**Files:** `VoiceLibrary.jsx`, `VoiceControls.jsx`, `useVoiceLibrary.js`, `useCharacterActions.js`, `useVoiceAnchors.js`, `domain/voiceLibrary.js`, `data/voiceLibraryPreferences.js`, `data/httpVoiceRepository.js`, `data/localVoiceRepository.js`, `voiceLibrary.css`; **new** `VoiceLibraryWorkspace.jsx` and optional card/creation components. Paths abbreviated relative to `web/src/` layer directories.

**Acceptance:** Existing voices remain selectable and compatible; user can find, preview when available, select and manage profiles without learning engine terminology. Reference use is authorized and transparent.

### Phase 6 — Subtitles and translation

**Branch:** `feature/ux-v3-media-workflows`  
**Why:** Subtitle creators should not encounter unrelated dubbing and audio mixing controls.

**Subtitle flow:** Import media/captions → Generate or import subtitles → Review text and timing → Style if desired → Export.

**Translation flow:** Open/import subtitles → Select target language → Translate → Compare/edit → Export or continue to dubbing.

1. Extract media import, preview, settings, cue list, timeline, validation and export presentation sections from the large `VideoSubtitleWorkspace.jsx` incrementally.
2. Keep `useVideoSubtitles.js` and media gateways as shared processing owners. Do not fork separate controllers with competing state.
3. Add subtitle-focused view with primary action based on current stage: import, generate, review or export.
4. Add translation-focused view with source and target selection, original/translated side-by-side or stacked responsive display, and safe rerun behavior.
5. Preserve original text, cue IDs, timestamps, speaker mapping, edited translations and terminology. Explicitly confirm replacement of edited results.
6. Keep timing/overlap issues actionable; hide unrelated dubbing controls in subtitle/translation views.
7. Preserve subtitle export, video burn-in and existing style controls; document which formats need source media.
8. Test media import, SRT/VTT import, Khmer ASR/correction, multilingual translation, cue editing, split/merge, undo/redo, speaker edits, style and exports.

**Files:** `VideoSubtitleWorkspace.jsx`, `SubtitleSegmentRow.jsx`, `SubtitleTimeline.jsx`, `SubtitleExportDock.jsx`, `TerminologyManagerModal.jsx`, `useVideoSubtitles.js`, `useTerminology.js`, `data/mediaSubtitleGateway.js`, subtitle/terminology domain modules; **new** `SubtitleWorkspace.jsx`, `TranslationWorkspace.jsx` and shared media UI sections as needed.

**Acceptance:** Users complete caption and translation tasks independently, with existing engine integrations and exports preserved. Switching into dubbing shares the same project and edited dialogue rather than copying or losing it.

### Phase 7 — Dedicated video dubbing

**Branch:** `feature/ux-v3-dubbing`  
**Why:** Dubbing is a multi-stage process; users need clear prerequisites, current progress and a direct path to export.

| Stage | UI and action | Exit condition |
|---|---|---|
| 1. Import | Choose video; optionally import captions | Media attached or clear media-link requirement shown |
| 2. Transcribe | Generate/import and review original dialogue | Valid dialogue cues exist |
| 3. Translate | Select language or explicitly keep original | Intended dialogue language confirmed |
| 4. Voices | Map speakers to voice profiles and preview | Eligible speakers have valid voice selection/defaults |
| 5. Generate | Generate missing/current narration, preview and resolve timing issues | Required current audio ready; blocking issues resolved or explicitly approved where allowed |
| 6. Export | Preview, choose audio/subtitle mode and export | Actual export completes and output is accessible |

1. Reuse and expand the existing four-stage `DubbingWorkflowGuide.jsx` rather than creating disconnected workflow logic.
2. Derive stage status from real project state, media linkage, dialogue, translation selection, voice readiness, timing and export status. Do not equate viewing a stage with completing it.
3. Provide Back/Next, direct navigation to valid stages and helpful blockers; allow earlier edits without deleting completed work unnecessarily.
4. Support original-language dubbing as a valid path; translation is optional. Explain audio-only input supports appropriate WAV output but not dubbed MP4 without video.
5. Use existing voice generation, batch/recovery, timeline alignment and duration mismatch handling.
6. Invalidate only stale audio affected by changes to dialogue, speaker assignment or relevant settings. Preserve prior versions where existing behavior permits.
7. Provide preview and existing export options: original/replacement/duck/mix audio, gain/ducking and none/burned/soft subtitles as supported. Advanced options remain accessible.
8. Test partial generation, interrupted/resumed jobs, edits after generation, alignment, missing media, audio-only behavior and dubbed MP4 output.

**Files:** **new** `VideoDubbingWorkspace.jsx`; update `DubbingWorkflowGuide.jsx`, `VideoSubtitleWorkspace.jsx`, `SubtitleVoiceControls.jsx`, `SubtitleTimeline.jsx`, `ExportProjectModal.jsx`, `SubtitleExportDock.jsx`, `useSubtitleVoiceover.js`, `useProductionJobs.js`; reuse `domain/videoDubExport.js`, `durationMismatch.js`, `timeline.js`, `audioAssembly.js` and storage APIs.

**Acceptance:** End-to-end video dubbing can be completed from one workspace; every stage is state-derived; current audio and export validation remain correct; progress is recoverable.

### Phase 8 — Projects and processing tasks

**Branch:** `feature/ux-v3-projects-tasks`  
**Why:** Creators need confidence that their work is saved and recoverable, especially during long-running local AI processing.

1. Improve My Projects with clear type labels, last modified time where available, search and recent sorting. Keep rename, duplicate and delete behavior.
2. Formalize draft-to-project persistence, autosave visibility, revision conflicts and recovery; do not invent new storage semantics without a reviewed design.
3. Improve task list with human-readable action, related project, actual completed/total units, status, and available actions.
4. Display indeterminate progress when no reliable total is available. Do not simulate percentages or claim precise time remaining without evidence.
5. Expose cancel, retry and resume only where supported; distinguish cancelled, failed and interrupted work. Make completed output discoverable.
6. Improve missing asset/relink and draft recovery messages. Confirm destructive actions and retain existing safeguards.
7. Test reopening, autosave, duplicate, delete, interrupted jobs, app restart, missing assets and failed persistence with isolated data.

**Files:** `ProjectsWorkspace.jsx`, `BatchJobsWorkspace.jsx`, `DraftRecoveryBanner.jsx`, `MissingAssetBanner.jsx`, `ProjectAutosaveBadge.jsx`, `useProjects.js`, `useProjectAutosave.js`, `useProjectRecovery.js`, `useProductionJobs.js`; existing project/job repositories and server stores only if a justified gap is found.

**Acceptance:** Existing projects open with assets intact; recovery preserves valid work; users can understand job status and reach the relevant project without technical logs.

### Phase 9 — Setup, localization and accessibility

**Branch:** `feature/ux-v3-setup-accessibility`  
**Why:** Users need feature availability and actionable setup instructions, not internal port or environment details.

1. Show readiness per feature (ready, setup required, downloading, unavailable) based on actual model/service diagnostics and dependencies. Dubbing readiness must account for required speech/media capabilities; translation is required only when selected.
2. Explain missing components, disk/model requirements and local vs internet-dependent operations using verified data. Show unknown values honestly.
3. Preserve technical diagnostics as an expandable section; retain refresh and existing setup guidance.
4. Add Khmer/English UI language preference with fallback, localized labels, validation and accessible typography. Do not change user-authored content.
5. Audit keyboard navigation, dialogs, focus, semantic labels, screen-reader status, contrast, reduced motion and responsive layouts.
6. Improve README and first-run help. Evaluate a simpler installer/launcher in a separate design decision; do not introduce a new desktop framework in this phase without approval.
7. Test offline operation with installed models, missing models, service unavailable, first-run downloads where practical, localization and accessibility.

**Files:** `ModelsSetupWorkspace.jsx`, `OfflineReadinessBadge.jsx`, `useOfflineReadiness.js`, `useModelDiagnostics.js`, `useEngineStatus.js`, `data/diagnosticsGateway.js`, `domain/offlineReadiness.js`, `domain/modelDiagnostics.js`, styles and README; **new** localization resources (`en.json`, `km.json`) and language preference UI.

**Acceptance:** Users understand whether features are ready and how to resolve failures. Both UI languages support core workflows. Accessibility issues are documented and critical blockers resolved.

### Phase 10 — Quality assurance and release

**Branch:** `feature/ux-v3-quality-assurance`  
**Why:** A visually improved app is not ready if existing production workflows or user data break.

1. Execute full frontend, backend, integration and mounted presentation test suites; run production build and available lint checks.
2. Test on supported Apple Silicon macOS environments with real models and representative Khmer/English samples. Record hardware, model versions and test conditions.
3. Validate all exports, offline readiness, job recovery, and existing project compatibility using isolated fixtures and backups.
4. Conduct formative tests with at least five first-time users; observe without coaching, then collect feedback and prioritize blocking issues.
5. Run accessibility and responsive audits; document remaining limitations.
6. Update user documentation, release notes, known issues, compatibility and model licensing disclosures.
7. Merge only after release gates are met, with rollback instructions and a tested backup strategy.

**Files:** `web/tests/`, `media/tests/`, `README.md`, `web/README.md`, `media/README.md`; **new** `docs/UX-V3-TEST-REPORT.md`, release notes and evidence checklist.

**Acceptance:** All release gates in Section 7 satisfied, test evidence recorded, unresolved issues explicitly disclosed, no known critical regressions or project data loss.

---

## 5. Technical architecture

### 5.1 Target architecture

```mermaid
flowchart TD
    A[React 19 App Shell] --> B[Home and onboarding]
    A --> C[Creation workspaces]
    A --> D[Library and system workspaces]
    B --> E[Shared presentation components and workflow hooks]
    C --> E
    D --> E
    E --> F[Existing domain logic]
    E --> G[Existing data repositories and gateways]
    F --> G
    G --> H[VoxCPM2 speech engine]
    G --> I[Media API: ASR and translation]
    G --> J[Storage API: projects assets and jobs]
```

Architecture diagram describes logical responsibilities; it is not a requirement to add dependencies or rewrite existing layers. Mermaid is optional; the Markdown remains readable in editors without Mermaid support.

### 5.2 Proposed incremental frontend organization

```text
web/src/
├── data/                     # Preserve existing repositories and gateways
├── domain/                   # Preserve existing business logic
├── presentation/
│   ├── app/                  # Proposed shell and workspace registry/router
│   ├── workspaces/           # Incrementally extract workflow-specific UI
│   │   ├── home/
│   │   ├── speech/
│   │   ├── voices/
│   │   ├── subtitles/
│   │   ├── translation/
│   │   ├── dubbing/
│   │   ├── projects/
│   │   ├── tasks/
│   │   └── settings/
│   ├── components/           # Retain existing imports; extract only when useful
│   │   ├── ui/
│   │   ├── workflow/
│   │   ├── feedback/
│   │   └── media/
│   ├── hooks/                # Reuse existing hooks; shared processing ownership
│   ├── localization/
│   │   ├── en.json
│   │   └── km.json
│   └── styles/               # Existing palette and design tokens
└── main.jsx
```

New folder names are proposed, not an instruction to move everything. Keep React 19 as the agreed direction; confirm the actual version in `web/package.json` before implementation.

### 5.3 State and processing contracts

- Keep navigation/UI preferences separate from durable project content and job state.
- Use existing project IDs and revisions. Navigation must not create independent duplicate controllers for the same project.
- Separate draft edits, persisted data and generated assets. Maintain existing autosave and recovery behavior.
- Derive workflow stage and export eligibility from validated data, not an independent step counter.
- Reuse existing service contracts, cancellation mechanisms and durable queue handling.
- Do not run duplicate generation on navigation, render or double-click. Preserve existing idempotency and busy guards; add regression tests where needed.
- Prefer existing processing pipelines; no new API endpoints, packages or storage migrations unless a concrete gap is documented and reviewed.
- Do not edit the upstream `engine/` clone; follow `AGENTS.md` and the existing update contract.

### 5.4 Existing runtime boundary (README-derived)

| Component | Existing role / documented port |
|---|---|
| React/Vite frontend | User interface; nginx proxy at 8087 |
| VoxCPM upstream engine | Local TTS service at 8808 |
| Media FastAPI service | Local transcription, translation and media processing at 8810 |
| Node storage API | Persistent projects, assets, jobs at 8090 |
| Docker volume | Documented persistent studio data |

Verify current port/config values before launch. Keep local-only exposure and existing privacy boundaries; avoid opening local services publicly.

---

## 6. Feature preservation and data compatibility

Do not remove these capabilities just because they are hidden behind advanced controls:

| Capability | Required preservation check |
|---|---|
| VoxCPM2 Khmer/multilingual TTS | Same validated inputs, generation and WAV output |
| Voice profiles, samples and anchors | Saved IDs, references and consistency behavior retained |
| Script segmentation and multi-speaker generation | Editing, ordering, generation and combined audio retained |
| Pronunciation, terminology, Khmer number expansion | Existing rule application and stage semantics retained |
| Speech verification/mastering | Existing optional QA and mastering behavior retained |
| Subtitle ASR, correction and diarization | Existing supported language/model paths and speakers retained |
| Translation | Existing supported target languages and reviewed cue data retained |
| Timeline and validation | Timing, overlap, duration and editing tools retained |
| Dubbing and export | Existing time-aligned WAV, dubbed MP4 and audio/subtitle modes retained |
| Projects and assets | IDs, revisions, metadata, audio, history and media linkage retained |
| Jobs, autosave and recovery | Existing durable state, cancel/retry/restart and missing-asset behavior retained |
| Offline and diagnostics | Existing readiness checks and local operation retained |

**Compatibility rule:** No destructive migration. If a schema change is genuinely necessary, create a separate migration plan with versioning, validated backup, fixture migration tests, rollback limitations and user approval. Test restore against a disposable volume rather than overwriting real user data.

**Licensing:** The reviewed README identifies NLLB-200 model weights as CC-BY-NC-4.0. Do not assume the custom application's MIT license grants commercial rights to all model weights or dependencies. Verify actual model versions, licenses and distribution requirements before any commercial or public packaging decision.

---

## 7. Quality assurance and release gates

### 7.1 Baseline and verification commands

Run from the repository root after confirming prerequisites and the current scripts. These commands are documented/illustrative and have not been executed for this specification.

```sh
git status --short --branch
git rev-parse HEAD
./setup.sh --check
./studio.sh status
(cd web && npm test && npm run build)
media/.venv/bin/pytest -v media/tests
```

Inspect `web/package.json` for the current lint command. Run tests with installed dependencies and supported environments. Do not automatically start services, install/update models, overwrite data or run cleanup just to make tests pass. Use isolated fixtures where tests write files.

### 7.2 End-to-end test matrix

| ID | Scenario | Expected outcome |
|---|---|---|
| QA-01 | Clean first launch with models ready | Home gives clear starting actions; no forced tutorial |
| QA-02 | Khmer and English speech | Generate, listen, download; correct input and settings retained |
| QA-03 | Switch Simple/Advanced and navigate during generation | No lost text, settings, output or duplicated job |
| QA-04 | Existing voice profile/reference | Same profile and anchor selected after reopening |
| QA-05 | Import media and generate subtitles | Editable cue text/timing and valid export |
| QA-06 | Import captions and translate | Original cues retained, reviewed target text persists |
| QA-07 | Video dub with/without translation | Voice assignment, current narration, preview and playable export |
| QA-08 | Audio-only media | WAV workflow works; MP4 blocker explained |
| QA-09 | Edit dialogue after generation | Relevant stale audio identified; valid assets preserved |
| QA-10 | Interrupt batch processing and restart | Recover/resume as supported; no duplicated completed work |
| QA-11 | Open representative older projects | Same data, IDs, media/asset relationships and output history |
| QA-12 | Missing asset/service/model | Clear error, remedy and safe recovery action |
| QA-13 | Offline with all required models installed | Applicable local workflows complete without internet |
| QA-14 | Khmer/English UI, different widths, keyboard | Readable, accessible, functional layout and focus |
| QA-15 | Exports | Actual files open/play, expected subtitle timing and audio modes |
| QA-16 | Cancel, retry, double-click and failure | Correct status, no duplicate jobs, input/output preserved |
| QA-17 | Destructive actions | Confirmation and documented effects; no unrelated data loss |
| QA-18 | First-time user observation | Record task outcomes, time, errors and feedback without coaching |

### 7.3 Release gates

- [ ] Baseline and final test commands, environment, commit and outcomes recorded.
- [ ] Existing frontend/backend suites and build pass (or any noncritical exception is explicitly accepted with evidence).
- [ ] Home, navigation and first-use flow tested.
- [ ] Khmer and English speech generation verified on supported hardware.
- [ ] Voice profile and reference compatibility verified.
- [ ] Subtitle generation, editing and translation verified.
- [ ] Dubbing and exports validated against actual output files.
- [ ] Existing project fixtures reopen without data loss.
- [ ] Autosave, missing assets, interruption recovery and task cancellation tested.
- [ ] Offline readiness and applicable offline processing verified.
- [ ] Accessibility and responsive checks completed; no critical blockers.
- [ ] Formative usability observations reviewed and blocking issues addressed.
- [ ] No known critical regression, privacy or data-integrity defect.
- [ ] Model licensing and platform limitations documented.
- [ ] Backup and rollback strategy verified in isolation; release notes updated.

---

## 8. Git and AI-assisted implementation workflow

### 8.1 Branch strategy

```text
main                                  # Stable releases (proposed policy)
└── stage-phirun                      # Integration and testing
    ├── feature/ux-v3-foundation
    ├── feature/ux-v3-navigation
    ├── feature/ux-v3-home
    ├── feature/ux-v3-speech
    ├── feature/ux-v3-voice-library
    ├── feature/ux-v3-media-workflows
    ├── feature/ux-v3-dubbing
    ├── feature/ux-v3-projects-tasks
    ├── feature/ux-v3-setup-accessibility
    └── feature/ux-v3-quality-assurance
```

Create branches sequentially from updated `stage-phirun` after the preceding milestone is accepted. Independent tasks may run in parallel only when ownership and dependencies are clear. Review changes before merging. No direct pushes to `main`, force pushes or destructive resets as part of this plan.

Example first branch commands (only after confirming a clean or safely saved working tree):

```sh
git fetch origin
git switch stage-phirun
git pull --ff-only origin stage-phirun
git switch -c feature/ux-v3-foundation
```

If local changes or divergent history exist, stop and reconcile deliberately; do not discard user work. Branch names and PR policy are recommendations, not verified existing protections.

### 8.2 Definition of done for each phase

1. Read this PDS, `AGENTS.md`, existing code and baseline evidence.
2. Produce a concise phase-specific implementation plan and file list.
3. Identify existing capabilities to reuse; document any new dependency or contract change.
4. Implement only the selected phase using small, reviewable changes.
5. Add/update focused tests and run relevant regression checks.
6. Review real UI where possible; capture screenshots and outcomes.
7. Report files changed, commands, results, known limitations and follow-up risks.
8. Open a PR against `stage-phirun` when authorized; merge only after review and acceptance.

### 8.3 Reusable prompt for Codex / OpenCode

Copy the following prompt after saving this Markdown file in the repository (for example, `docs/Voice-Studio-UX-V3-Roadmap-PDS.md`). Replace `PHASE_NUMBER` with the desired phase.

```text
Act as a senior frontend engineer, UX engineer and software quality engineer.

Repository: Sokphirun99/voxcpm2-voice-studio-web
Integration branch: stage-phirun
Specification: docs/Voice-Studio-UX-V3-Roadmap-PDS.md
Task: implement Phase PHASE_NUMBER only.

Before modifying files:
- Read AGENTS.md, the specification, existing V2 plan and baseline documents.
- Inspect the current branch, git status, package versions, source and tests.
- Explain the current implementation, affected files, dependencies, risks and
  acceptance criteria. If the spec differs from the current code, report it.
- Verify a clean or safely saved working tree. Do not discard local changes.

Implementation constraints:
- Keep React 19 (verify installed version), Vite, current color palette and
  local-first architecture. Do not perform a framework migration.
- Reuse existing domain logic, hooks, gateways and persistence contracts.
- Preserve all existing workflows, advanced features, projects, voice anchors,
  audio assets, histories, autosave, recovery and background job state.
- Never edit upstream engine/ or change model behavior without explicit review.
- No destructive migrations, hidden data uploads, fake progress or dummy
  production controls. Do not expose local services publicly.
- Prefer small, accessible, responsive changes and clear Khmer/English labels.
- Do not implement later phases, push to main, merge, install new models, or
  overwrite real data without authorization.

Execution:
1. Establish the phase baseline and proposed file-by-file changes.
2. Implement the selected phase in its feature branch when authorized.
3. Add focused regression tests, then run relevant tests and build.
4. Review actual UI if the environment supports it; report anything untested.
5. Compare results against every acceptance criterion for the phase.
6. Return a final report with summary, changed files, test commands/results,
   screenshots or reproduction steps where available, risks and next phase.

Do not claim tests, builds, UI checks, merges or functionality succeeded unless
verified. If blocked, preserve existing work and explain the blocker.
```

---

## 9. Risks and open decisions

| Risk / decision | Mitigation / recommendation |
|---|---|
| New navigation duplicates active media controllers | One shared controller/project identity; test view switching during jobs |
| Simple mode hides or changes professional behavior | Presentation-only mode; compare outputs/settings and retain all advanced actions |
| Large refactor creates regressions | Extract incrementally with tests; avoid blanket file moves |
| Draft auto-creation creates duplicates | Define persistence trigger and idempotent draft creation |
| New labels misrepresent technical features | Verify actual behavior, add concise help, retain internal IDs |
| Inaccurate model readiness or progress | Derive from real dependencies and completed units; show unknown explicitly |
| Voice reference misuse | Require authorized samples and explain local storage/usage |
| Data/schema incompatibility | Prefer no schema changes; fixture tests and isolated backup/restore |
| Khmer localization quality | Native-language review, typography tests and translation-key fallback |
| Commercial model license constraints | Verify all model and dependency licenses before distribution |
| Installer scope expansion | Separate product decision and roadmap, not a V3 prerequisite |
| User research limitations | Validate hypotheses with actual first-time users; document sample size and bias |

**Open decisions:** exact Home return behavior, URL routing mechanism, default draft persistence point, simple/advanced mode preference persistence, preview strategy for voices without samples, supported viewport minimum, localization tooling and installer scope. Resolve these during the relevant phase before committing to implementation. The current document chooses no new backend dependency, no palette change, and no mandatory framework migration.

---

## 10. Final delivery checklist

- [ ] Phase 1: Foundation and protection accepted.
- [ ] Phase 2: Navigation accepted.
- [ ] Phase 3: Home and onboarding accepted.
- [ ] Phase 4: Text-to-Speech accepted.
- [ ] Phase 5: Voice Library accepted.
- [ ] Phase 6: Subtitle and translation workflows accepted.
- [ ] Phase 7: Video Dubbing accepted.
- [ ] Phase 8: Projects and Processing Tasks accepted.
- [ ] Phase 9: Setup, localization and accessibility accepted.
- [ ] Phase 10: QA and release gates accepted.
- [ ] `stage-phirun` release candidate reviewed before any merge into `main`.

**Start here:** Phase 1, then Phase 2, then Phase 3. Do not begin the complete redesign in one change. The first practical milestone is a protected baseline and a clearer starting experience; then validate speech creation before expanding the same approach to media workflows.

**Document limitations:** No new live app testing, test execution, code modifications or GitHub pushes were performed while preparing this document. The roadmap is based on the previously reviewed branch. Effort estimates, usability goals, labels, navigation and proposed file organization require implementation validation. PDS is interpreted here as Product Design Specification.
