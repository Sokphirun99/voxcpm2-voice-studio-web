# Voice Studio system architecture

**Scope:** local Voice Studio runtime and its existing service boundaries  
**Status:** current implementation, 2026-12-03

This page maps where application state and requests live. The [architecture README](README.md) remains the shorter frontend overview; revision conflicts and source identity decisions are recorded in [ADR-0001](ADR-0001-project-revision-conflicts.md) and [ADR-0002](ADR-0002-source-media-identity.md).

## Runtime topology

```mermaid
flowchart LR
  User[User] --> Browser[Browser]
  Browser --> Web[Voice Studio web<br/>React 19 + Vite]
  Web --> LocalStorage[Browser localStorage<br/>recovery drafts]
  Web --> AudioCache[Browser IndexedDB<br/>audio cache]
  Web --> Adapters[Data adapters]
  Adapters --> Storage[Local storage API<br/>projects, assets, jobs]
  Adapters --> Media[Local media API<br/>ASR, translation, SRT/VTT and MP4]
  Adapters --> Engine[VoxCPM Gradio API<br/>speech synthesis]
```

### Local endpoints and proxying

The checked-in Vite and Compose configuration sets these defaults:

| Service | Local development target | Compose target | Responsibility |
|---|---|---|---|
| Studio web | Vite dev server; host default `127.0.0.1:8087` in Compose maps to container `5173` | `http://web:5173` internally | React interface and API proxy |
| Storage API | `http://127.0.0.1:8090` | `http://storage:8090` | Versioned project records, durable media/audio assets, jobs, and health |
| Media API | `http://127.0.0.1:8810` | host service via `host.docker.internal:8810` | Subtitle transcription, translation, verification, and media export/burn-in |
| VoxCPM engine | `http://127.0.0.1:8808` | host service via `host.docker.internal:8808` | Gradio synthesis API for generated speech |

Environment variables can override these targets. The engine checkout remains upstream and untouched. The browser talks to repositories/gateways through the app's existing configured proxy routes; it does not embed model or storage implementation logic in the domain layer.

## Frontend dependency direction

```mermaid
flowchart TD
  Root[Composition root<br/>main.jsx + StudioProvider] --> Presentation[Presentation<br/>Studio, workspaces, hooks]
  Root --> Domain[Domain<br/>projects, subtitles, timing, validation]
  Root --> Data[Data<br/>HTTP, media gateways, browser storage]
  Presentation --> Domain
  Presentation --> Data
  Data --> Domain
  Data --> BrowserApi[Browser APIs]
  Data --> LocalServices[Local service endpoints]
```

`domain` has no dependency on React, storage, HTTP, or presentation. Presentation owns user interaction and coordinates lifecycle. Data adapters own network serialization, browser persistence and file transfer. The root composes concrete adapters and injects them through the existing provider. The current static graph counts and its scan limits are in the [architecture audit](ARCHITECTURE-AUDIT.md).

## State ownership

| State | Authoritative owner | Persistence / lifetime |
|---|---|---|
| Screen/workspace selection and opened project transitions | `Studio` plus `projectTransitions.js` | In-memory UI; project snapshots use repositories |
| TTS editor state, voice profile selection, takes | Existing TTS workspace hooks/components | Project repository and audio asset repository |
| Subtitle cues, translations, speaker labels, timing, source `File`/URL, options, export history | `useVideoSubtitles` | In-memory authoritative state; saved project via `projectRepository`; source bytes via `assetRepository` |
| Subtitle playhead time and active cue | Zustand playback store owned by `useVideoSubtitles` | One in-memory store per mounted subtitle workspace. Playback position resets when loading a project, clearing the workspace, or replacing source media. |
| Subtitle narration plans, transient takes, hydration, preview/playback, and aligned WAV | `useSubtitleVoiceover` | In-memory hook lifecycle; project takes and audio bytes persist through the existing project/asset repositories |
| Dubbed MP4 request, cancellation, and stale-result guard | `useSubtitleDubExport`, coordinated by `useSubtitleVoiceover` | One request per export action through the existing media gateway; history is written only after a current successful response |
| Subtitle editing history | Subtitle editing hook and pure history helpers | In-memory undo/redo; included in project state where applicable |
| Ordinary crash/autosave draft | `useProjectAutosave` / `projectRecoveryStorage` | Browser local storage; cleared after a successful ordinary save |
| Preserved unresolved conflict versions | `projectRecoveryStorage` conflict slots | Separate browser local-storage keys; ordinary saves/clears do not delete them |
| Project records and durable media/audio assets | HTTP repositories | Local storage API and its configured persistent volume |
| Cached generated audio | Audio repository | Browser IndexedDB plus existing asset/repository path |

The subtitle settings form and rows are controlled by the subtitle owner. Focused hooks accept refs, setters, gateways, and persistence callbacks; they do not start duplicate state stores. MP4 export captures an immutable request and stable project/settings identity, then checks cancellation, revision-conflict state, and current editor identity again after the media response. A single project revision from the repository is the concurrency authority.

## Project open, autosave, and conflict lifecycle

```mermaid
sequenceDiagram
  participant User
  participant Studio
  participant Hook as Workspace owner
  participant Auto as useProjectAutosave
  participant Repo as projectRepository
  participant Recovery as projectRecoveryStorage
  User->>Studio: Open saved project
  Studio->>Repo: Get project detail
  Repo-->>Studio: Authoritative record and revision
  Studio->>Hook: Apply snapshot and loaded revision
  User->>Hook: Edit project
  Hook->>Auto: Mark changed content dirty
  Auto->>Repo: Save with expected revision
  alt revision accepted
    Repo-->>Auto: Saved project and new revision
    Auto->>Recovery: Clear ordinary draft only
  else revision conflict
    Repo-->>Auto: REVISION_CONFLICT
    Auto->>Recovery: Preserve origin/local draft separately
    Auto-->>Hook: Block further saves and show explicit choices
    User->>Hook: Save local copy OR load latest
    alt save local copy
      Hook->>Repo: Create project with new ID
      Repo-->>Hook: Confirmed copy ID and revision
    else load latest
      Hook->>Repo: Get project(requireAuthoritative)
      Repo-->>Hook: Verified matching ID and server revision
      Hook->>Recovery: Store preserved local copy in latest slot
      Hook->>Hook: Apply remote snapshot if editor version is unchanged
    end
  end
```

Conflict handling preserves both project versions; it does not semantically merge cue text, timings, translations, takes, or settings. If recovery storage fails, the latest revision is not applied. If the editor changes during a resolution await, the action keeps the editor active and reports the unresolved condition.

## Subtitle media and request lifecycle

1. A selected media file is validated against the existing extension/type/size limits and fingerprinted in bounded chunks.
2. The media identity domain policy returns same, different, or uncertain from fingerprints. The filename is display metadata only.
3. If prior project work exists, the source-media persistence hook confirms the current state can be safely retained before the selected source is committed.
4. A changed/uncertain source retains existing cue text, translations, timing, speakers, takes, and export history but requests review. Replacing the transcript requires explicit confirmation.
5. Transcription, translation, and burn-in go through the existing media gateway. Abort signals, media epochs, and latest-state checks prevent stale responses from applying to newer project or media state.
6. Source media and generated results use the existing asset repository. Object URLs are temporary and revoked on replacement, clear, or owner cleanup.

## Home workflows and invariants

- Home continues to provide the two existing creation workflows: create speech and create subtitles. Subtitle translation stays inside the subtitle workspace.
- React 19, Vite, existing colors, models, voice profiles, project records, and local-first storage remain in place.
- Project IDs/revisions, record envelopes, and payload compatibility are preserved; no destructive migration or new service was introduced.
- `engine/` remains an untouched upstream clone.
- A media service failure is recoverable: existing editor content is retained and the user can retry or continue with available export paths.

## Phase 07 guided dubbing path

Video dubbing remains a view inside the existing subtitle workspace and keeps the same subtitle project ID. The guide exposes import, dialogue review, language choice, speaker voices, narration, timing/mix, and export as state-derived stages. It does not create a dubbing controller, project type, or processing pipeline.

| Concern | Owner | Persisted form / boundary |
|---|---|---|
| Cue text, translations, timing, IDs, speakers, source media, project revisions, export history | `useVideoSubtitles` and existing project/asset repositories | Existing subtitle project envelope and segment records |
| Original/translated narration selection, speaker-to-voice map, mix and subtitle mode | `VideoSubtitleWorkspace` callbacks controlled by the subtitle controller | Existing `subtitleOptions` payload |
| Per-cue voice override and generated take history | Subtitle segment records | Existing `voiceId` and `takes`/asset references |
| Workflow readiness and voiceover planning | Pure `domain/dubbingWorkflow.js` and `domain/subtitleTts.js` functions | Derived values; no second store |
| In-flight synthesis, transient clip URLs, previews, alignment and progress | `useSubtitleVoiceover` | Memory for playback; completed audio is stored through the existing asset/job repositories |
| Speech synthesis | Existing synthesis use case and VoxCPM gateway | Existing engine API contract |
| Media linking, MP4 mix/burn, SRT/VTT export | Existing media gateway and export modal | Existing local media service and project export history |
| Playback time and active cue | Scoped Zustand playback store | Store lifetime is one mounted subtitle workspace |

For each selected cue, the planner chooses reviewed source/translated text, resolves the cue override → speaker assignment → selected default, and includes language/voice inputs in the signature. The hook rechecks project, transcript epoch, media identity, dialogue, language, and synthesis identity after asynchronous boundaries before attaching an output. Completed assets remain available when a later cue fails or generation is cancelled.

On project open, saved takes are hydrated from the asset repository before they can be previewed or reused. The hydrator watches the transient clip map as well as cue state so a project transition that clears old memory will trigger a fresh asset read even when the loaded cue array is referentially unchanged. This preserves persisted clips without making the playback store an owner of project content.

Aligned WAV assembly remains in the existing domain audio assembly path. Dubbed MP4 creation remains in the existing local media service. Export history is updated only after the export returns successfully. Real local smoke evidence and format checks are recorded in the [Phase 07 acceptance record](../Voice-Studio-UX-V3-Phase-7-Acceptance.md).

## Related material

- [Architecture overview](README.md)
- [Architecture audit](ARCHITECTURE-AUDIT.md)
- [Code quality standards](CODE-QUALITY-STANDARDS.md)
- [Refactoring report](REFACTORING-REPORT.md)
- [ADR-0001: project revision conflicts](ADR-0001-project-revision-conflicts.md)
- [ADR-0002: source-media identity](ADR-0002-source-media-identity.md)
