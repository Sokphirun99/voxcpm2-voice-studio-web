# Voice Studio UX V3 — Feature Preservation Matrix

**Baseline:** `stage-phirun` at `c4c7645ccde7c142f8439390ab18b6ca042000cb`
**Reviewed:** 2026-12-02
**Purpose:** Inventory current workspaces, important user actions, inputs, outputs, prerequisites, architecture traces and regression evidence before UI changes.

This matrix describes the current implementation, not the proposed V3 navigation. It intentionally distinguishes “available within an existing workspace” from “a dedicated workspace exists.”

## Current information architecture

`web/src/presentation/components/Sidebar.jsx` defines five active workspace IDs: `projects`, `tts`, `subtitles`, `jobs`, and `models`. `Studio.jsx` mounts all five workspaces and switches visibility with `hidden`; the shared `useProductionJobs` controller, voice catalog and terminology are owned above the workspaces. The default workspace is Projects.

| Current destination | Current actions | Inputs and prerequisites | Outputs and persistence | Trace and evidence |
|---|---|---|---|---|
| **Projects** | Quick-create TTS/subtitle/dubbing projects; create a titled project; search/filter; open; rename; duplicate; soft-delete; open terminology | Project title/type for modal creation; existing project repository and storage API for durable projects; open action flushes dirty TTS/subtitle autosaves before switching | Stable UUID/type/revision, project settings, payload, segments, export history and asset relationships | `ProjectsWorkspace.jsx` → `useProjects.js` → project repository (`httpProjectRepository.js`) → `/api/v1/projects` → `server/projectStore.js`; assets through `httpAssetRepository.js` / `server/assetStore.js`. Tests: `projectsWorkspace.test.js`, `projectApi.test.js`, `projectStore.test.js`, `release1Regression.test.js` |
| **Text to speech** | Edit script or segments; insert Khmer example; choose built-in/saved character; manage character/reference; configure pronunciation, terminology and advanced synthesis; generate/cancel; generate individual segments or batches; listen, compare takes, verify speech, lock voice, export WAV/project | Script or segments, selected voice and optional authorized reference WAV/transcript; VoxCPM2 `/generate` on `127.0.0.1:8808`; storage for projects, anchors, audio/cache and durable jobs (local fallback paths exist for some repositories); optional media verifier for word checking | 48 kHz WAV; segment/chunk takes and history; locked voice anchor/seed; saved project and export history | `TextToSpeechWorkspace.jsx` / `ScriptEditor.jsx` / `VoiceControls.jsx` / `AudioPlayer.jsx` → `useSpeechSynthesis.js`, `useVoiceLibrary.js`, `useVoiceAnchors.js`, `useProjectAutosave.js`, `useProductionJobs.js` → domain use cases (`domain/useCases.js`, `domain/audioAssembly.js`, `domain/takeHistory.js`) → `gradioSpeechGateway.js`, repositories and `/gradio_api/*`. Tests: `studioMounted.test.js`, `segmentEditor.test.js`, `multiSpeakerSynthesis.test.js`, `gradioSpeechGateway.test.js`, `audioAssembly.test.js` |
| **Video to subtitle** (also hosts translation and dubbing) | Upload video/audio; import SRT/VTT; select language; optionally diarize, double-check Khmer or translate; generate/review/edit cues; find/replace, split/merge, timing and speaker edits, undo/redo; generate cue voiceover; preview, validate and export | Video/audio or caption file; Media service on `127.0.0.1:8810` for transcription/translation/burn/dub; storage for media/project/assets/jobs; VoxCPM2 and storage for generated narration; FFmpeg/libass for hard-subtitle burn-in; source video required for MP4, while audio-only supports suitable WAV paths | Editable cue text/timing/speakers/translations; subtitle exports (SRT/VTT/TXT), voiceover WAV and supported MP4 modes; project/asset/export history | `VideoSubtitleWorkspace.jsx` / `DubbingWorkflowGuide.jsx` / `SubtitleTimeline.jsx` → `useVideoSubtitles.js`, `useSubtitleVoiceover.js`, `useProductionJobs.js` → subtitle/timeline/export domains → `mediaSubtitleGateway.js`, `/media_api/*`, speech gateway and storage APIs. Tests: `videoSubtitleMounted.test.js`, `subtitleTimeline.test.js`, `subtitleValidationUi.test.js`, `durationMismatchUi.test.js`, `media/tests/test_server.py`, `media/tests/test_video_io.py` |
| **Batch Jobs** | Filter all/active/interrupted/failed/completed/cancelled; refresh; cancel/retry where supported; inspect items and preserved outputs; download output; open related project; remove job or clear history | Durable job repository and storage API; each job type additionally needs its relevant engine/media capability; interruption/retry state is persisted | Real completed/total units where known, status, project relation, output asset references; interrupted work can recover or retry remaining work | `BatchJobsWorkspace.jsx` → shared `useProductionJobs.js` → `httpJobRepository.js`, project/asset repositories → `/api/v1/jobs*` and storage job store. Tests: `batchJobsWorkspace.test.js`, `batchJobsPersistence.test.js`, `jobApi.test.js`, `jobStore.test.js` |
| **Models & Setup** | Refresh diagnostics; inspect service status, model/cache readiness, speech workflow stages and storage/catalog capacity | Diagnostic probes to Gradio, Media and storage; local model/cache state; no task input required | Ready/missing/downloading/offline/error state and actionable setup diagnostics; no project content is transformed | `ModelsSetupWorkspace.jsx` → `useEngineStatus.js`, `useModelDiagnostics.js`, `useOfflineReadiness.js` → `diagnosticsGateway.js`, `gradioSpeechGateway.js`, `mediaSubtitleGateway.js`, storage health/stats. Tests: `modelsSetupWorkspace.test.js`, `offlineReadiness.test.js`, `modelDiagnostics.test.js`, `release1Regression.test.js` |

## Shared flows not represented by separate sidebar entries

| Flow | Current placement and preservation notes |
|---|---|
| **Voice library** | `VoiceLibrary.jsx` is a modal launched from speech controls, not a dedicated “My Voices” workspace. It uses the shared voice repository/preferences and anchor APIs; voice IDs remain shared across projects and dubbing. |
| **Translation** | Translation is a subtitle/dialogue action inside `VideoSubtitleWorkspace`; source cue IDs, text and timestamps remain available. There is no general-purpose document translator or dedicated Translation workspace. |
| **Dubbing** | `DubbingWorkflowGuide.jsx` is embedded in the video/subtitle workspace and derives its four-step guide from current state. It is not a separate sidebar route or backend pipeline. |
| **Terminology/pronunciation** | Global and project terminology dialogs reuse the existing terminology/glossary repositories and stage-specific domain rules. Do not merge spelling, translation and TTS pronunciation semantics. |
| **Export** | `ExportProjectModal.jsx` is shared by project workflows and exposes supported outputs, blockers, progress/cancel, output history and advanced settings. Preserve existing exports rather than adding duplicate pipelines. |
| **Recovery and save feedback** | `ProjectAutosaveBadge.jsx`, `DraftRecoveryBanner.jsx`, `MissingAssetBanner.jsx`, job recovery banners and revision conflicts report current persistence state. Keep recovery tied to the same project ID/revision and asset IDs. |

## PDS requirement coverage at baseline

| PDS requirement | Existing evidence | Baseline assessment |
|---|---|---|
| FR-01 Task-oriented navigation | Five accessible sidebar entries, active state, project quick-create | **Partial:** no Home; subtitles/translation/dubbing are not separate destinations |
| FR-02 Home/first-use guidance | Projects is default; quick-create exists | **Gap:** no dedicated Home or first-use guide |
| FR-03 Simple speech creation | Text editor, voice selection, generate, result player/export exist | **Partial:** technical/advanced controls remain prominent; no V3 simple mode |
| FR-04 Advanced controls preserved | Segments, multi-speaker, terminology, pronunciation, takes, audio assembly and engine settings exist | **Present; preservation required** |
| FR-05 Voice library | Searchable character modal, saved voices, favorites and preview paths exist | **Partial:** not a destination; reference authorization notice and preview availability need UX review |
| FR-06 Subtitles | Import/generate, editable cue/timing UI, validation and supported exports exist | **Present within shared media workspace; end-to-end real-media status not freshly run** |
| FR-07 Translation | Existing multilingual cue translation and review are integrated | **Present within subtitle flow; no dedicated view** |
| FR-08 Guided dubbing | Four-step guide and shared synthesis/export pipeline exist | **Partial:** guide is embedded in subtitle workspace; stage-state and real export need continued regression validation |
| FR-09 Project safety | UUID/type/revision, persistent assets, schema version 1, autosave and export history exist | **Present; no destructive schema changes** |
| FR-10 Recovery/tasks | Durable job state, interruption recovery, retry/cancel and draft/missing-asset handling exist | **Present in tests; no live interrupted/recovery state active during screenshots** |
| FR-11 Setup readiness | Feature readiness and local service/model diagnostics exist | **Present; readiness is not a real inference test** |
| FR-12 Khmer/English UI | Khmer fonts/examples and multilingual workflow data exist | **Partial:** UI localization resources/preferences are not present as a full Khmer/English UI |
| FR-13 Accessible controls | Labels, live status/alert roles, native dialogs and visible focus styles are present | **Partial:** no WCAG 2.2 AA audit performed |
| FR-14 Export clarity | Supported export modal, validation blockers, progress/cancel and history exist | **Present in tests; not all output types were produced in this baseline** |
| FR-15 Contextual help | Existing guided dubbing and inline labels | **Partial:** no consistent contextual help system |

## Project/data preservation checklist

Use these invariants for every later UI phase. No project storage schema or API contract change is included in Phase 1.

- [ ] Keep existing project IDs, project `type` values (`tts`, `subtitles`, `dubbing`), schema version, revision conflicts and deleted/restore semantics.
- [ ] Keep TTS script, segments/order, voice IDs, locked anchor references, synthesis settings, segment/chunk takes, audio asset IDs and export history.
- [ ] Keep subtitle source asset IDs, cue IDs, source/translated text, timestamps, speaker mapping, voice clips/takes, terminology and undo/redo state.
- [ ] Keep dubbing source media, translated/current dialogue, assigned voice IDs, generated clips, alignment state and audio/subtitle export modes.
- [ ] Keep binary assets and metadata linked to the original project; never silently delete or replace original media/audio when editing presentation.
- [ ] Keep autosave revisions, draft recovery, missing-asset relinking, job IDs/status/progress/artifacts and supported retry/cancel/resume semantics.
- [ ] Preserve active controllers and current inputs/results during workspace/mode changes; do not start a second job as a side effect of rendering/navigation.
- [ ] Confirm destructive actions; distinguish hiding/removing a job from deleting stored project assets.

**New deterministic fixture:** `web/tests/fixtures/uxV3ProjectSnapshots.js` covers a TTS project, translated subtitle project and dubbing project with stable synthetic IDs, revisions, settings, cue data, takes/audio-asset references and export history. `web/tests/integration/uxV3ProjectPreservation.test.js` writes and reopens them using a temporary project store. Existing regression coverage remains in `release1Regression.test.js`, `release2Regression.test.js`, `release3Regression.test.js`, `projectStore.test.js`, `assetStore.test.js`, `projectRecovery.test.js`, `useProjectAutosave.test.js` and `batchJobsPersistence.test.js`.

## Architecture and implementation guardrails

- Composition root: `web/src/main.jsx` wires data adapters into domain use cases and injects them through `StudioProvider` (`StudioContext.jsx`).
- Presentation state: `Studio.jsx` owns workspace selection, shared voice/terminology/jobs and project switching. It flushes dirty TTS/subtitle autosaves before opening a different project.
- Domain behavior: preserve the current hooks, use cases, domain modules and repository interfaces; avoid a duplicate controller for the same project.
- Persistence: the Node storage API owns project/job/asset files on the existing Docker volume. Voice anchors and caches use existing local/remote adapters. Keep the current API and storage architecture.
- Runtime: use the current React 19 + Vite app, local Gradio VoxCPM2 engine, Media API and storage API. Do not edit `engine/`, change AI models/parameters, add cloud services or introduce a framework/dependency migration.
- Privacy variance: current Compose/Vite defaults bind the UI/dev server to `0.0.0.0`, while the PDS requires local-only exposure. See the triage in `UX-V3-BASELINE.md`; do not claim the current default is loopback-only.
