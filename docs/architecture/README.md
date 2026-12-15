# Voice Studio web architecture

**Scope:** `web/` browser application  
**Status:** Current-state map and Phase 06.2 safety follow-up, 2026-12-03
**Related records:** [Architecture audit](ARCHITECTURE-AUDIT.md), [System architecture](SYSTEM-ARCHITECTURE.md), [Code quality standards](CODE-QUALITY-STANDARDS.md), [Refactoring report](REFACTORING-REPORT.md), [ADR-0001: Resolve revision conflicts explicitly](ADR-0001-project-revision-conflicts.md), [ADR-0002: Identify source media by content](ADR-0002-source-media-identity.md)

This document describes the existing architecture and the narrow changes made for the Phase 6 safety follow-up. It is not a proposal to replace the current application structure. The source code and `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md` remain authoritative for behavior and test evidence.

## Runtime context

```mermaid
flowchart LR
  User[Studio user] --> Browser
  subgraph Browser["React + Vite browser application"]
    UI[Presentation components]
    Hooks[Workspace and lifecycle hooks]
    Domain[Domain rules and use cases]
    Data[Data adapters]
    Local[Browser APIs<br/>File, Web Crypto, Web Storage, IndexedDB]
    UI --> Hooks
    Hooks --> Domain
    Hooks --> Data
    Hooks --> Local
    Data --> Local
  end
  Data --> Storage[Local storage API<br/>projects, assets, jobs]
  Data --> Media[Media service<br/>ASR, translation, subtitle export]
  Data --> Engine[VoxCPM Gradio API<br/>speech synthesis]
```

The root workspace rules keep `engine/` as an untouched upstream clone. The React application calls the existing local services through the configured data adapters. A later Zustand 5.1.0 pilot adds a per-workspace subtitle playback store without changing service endpoints or project persistence.

## Frontend boundaries

| Area | Responsibility | Representative modules |
|---|---|---|
| Composition root | Construct concrete adapters and use cases; provide them to the UI | `web/src/main.jsx`, `web/src/presentation/StudioContext.jsx` |
| Presentation | Render workflows, own interaction state, coordinate lifecycle hooks | `web/src/presentation/components/Studio.jsx`, `VideoSubtitleWorkspace.jsx`, `TextToSpeechWorkspace.jsx`; `web/src/presentation/hooks/` |
| Domain | Project and subtitle invariants, pure transformations, validation, and use cases | `web/src/domain/projects.js`, `projectRecovery.js`, `subtitles.js`, `useCases.js`, `ports.js` |
| Data | Browser persistence, HTTP adapters, media utilities, and gateway protocol handling | `web/src/data/httpProjectRepository.js`, `httpAssetRepository.js`, `subtitleSourceMedia.js`, `projectRecoveryStorage.js`, `mediaSubtitleGateway.js` |

Dependencies are injected through `StudioProvider`. `domain/ports.js` documents service contracts; `main.jsx` is the concrete wiring point. Tests generally exercise pure domain decisions without infrastructure, then exercise adapters and mounted workflows at their respective seams. `npm run check:architecture` resolves static relative JavaScript imports and re-exports under `src/`, checks allowed layer direction, and reports cycles. It does not resolve bare packages or aliases, inspect dynamic imports, or prove runtime-injected dependencies; treat it as a guardrail rather than a complete dependency proof. See the [audit](ARCHITECTURE-AUDIT.md) for the measured current graph and limits.

### Project and media lifecycle

```mermaid
sequenceDiagram
  participant UI as Workspace UI
  participant Hook as Workspace hook
  participant Auto as useProjectAutosave
  participant Repo as Project repository
  participant Assets as Asset repository
  UI->>Hook: edit / open / replace
  Hook->>Assets: preserve selected source bytes when required
  Hook->>Auto: mark dirty / flush before transition
  Auto->>Repo: save(snapshot, expectedRevision)
  Repo-->>Auto: saved revision or conflict
  Auto-->>Hook: status and conflict state
  Hook-->>UI: explicit recovery or conflict choice
```

- `Studio` fetches project details before activating a project, and serializes overlapping open requests so a stale response cannot replace a newer selection.
- `useVideoSubtitles` remains the subtitle/translation controller and owns cues, the in-memory media `File`, source-asset association, and asynchronous project/media guards. Its scoped Zustand store owns only playhead time and active cue selection.
- `useSubtitleSourceMediaPersistence` owns the reusable upload/deduplication, persistence-status and save-before-transition lifecycle; `useVideoSubtitles` delegates to it while retaining workspace state ownership.
- `useProjectAutosave` owns dirty tracking, revision-aware persistence, flushes, and local recovery drafts. A 409 conflict blocks further saves until the user chooses a resolution.
- `useProjectConflictResolution` owns the shared conflict actions used by the TTS and subtitle workspaces. It delegates snapshot construction, repositories, and workspace-specific application to the existing owners.
- `useProjectRecovery` and `projectRecoveryStorage` retain the existing crash-draft and missing-asset recovery paths.

### Source-media identity

`data/mediaFingerprint.js` computes a versioned SHA-256 fingerprint in bounded chunks. `domain/sourceMediaIdentity.js` makes the pure identity and source-selection decisions: matching fingerprints mean `same`, valid unequal fingerprints mean `different`, and missing/invalid evidence means `uncertain`. Filenames are display metadata, not proof of media identity. `data/subtitleSourceMedia.js` owns source-asset upload and restoration adapters, including Blob pass-through to avoid an unnecessary whole-file copy.

Subtitle project payloads may store `sourceMediaFingerprint`; the project ID, record envelope, asset IDs, and existing payload fields remain intact. Older projects without a fingerprint remain loadable. If Web Crypto or readable file bytes are unavailable, identity stays uncertain and the UI requires review rather than assuming a match.

### Revision conflict resolution

The repository receives the revision the editor actually loaded as `expectedRevision`. On conflict, the autosave hook does not fetch a newer revision and silently retry. Local edits are backed up separately from the remote project, and the user chooses to:

1. Save the local snapshot as a new project, leaving the remote project unchanged; or
2. Store local edits as a recoverable draft, then load and apply a verified latest snapshot.

Ordinary persistence failures still expose the existing Retry action. See [ADR-0001](ADR-0001-project-revision-conflicts.md).

## Bounded Phase 6 refactor

The refactor follows the current component/controller/repository structure and extracts only responsibilities with a clear boundary:

1. Content hashing is a data utility with no UI or project policy.
2. Source-media byte transfer and restoration are data utilities, while persistence lifecycle coordination is a focused presentation hook.
3. Same/different/uncertain identity and selection-state decisions are pure domain policies with unit tests.
4. Conflict resolution actions are shared presentation lifecycle logic, while each workspace retains its own snapshot builder and state application callback.
5. Editing, async subtitle actions, source-media selection, and settings UI are split into focused modules, but `useVideoSubtitles` remains the only subtitle state owner.
6. `Studio` delegates project transition operations to `projectTransitions.js`; route selection and screen composition remain in `Studio`.
7. The subtitle workflow continues to use its existing project schema, repositories, services, and export path.

No second subtitle controller, repository abstraction, project schema migration, or new dependency was introduced. Further decomposition should be driven by measured complexity or repeated responsibilities, with tests at the affected boundary before moving code.

## Verification seams

- Pure rules: `web/tests/domain/sourceMediaIdentity.test.js`, `projectRecovery.test.js`.
- File utilities and bounded source-media transfer: `web/tests/data/mediaFingerprint.test.js`, `subtitleSourceMedia.test.js`.
- Revision handling and actions: `web/tests/presentation/useProjectAutosave.test.js`.
- Project transitions and mounted persistence/recovery: `web/tests/presentation/projectSwitching.test.js`, `videoSubtitleMounted.test.js`.
- Source-media persistence hook behavior is covered through autosave, replacement, project-transition, and mounted reopen paths above.
- Adapter contract: `web/tests/data/httpProjectAndAssetRepository.test.js`.
- Project-wide commands: `cd web && npm test`, `npm run lint`, `npm run build`, and repository-root `git diff --check`.

## Explicit constraints

- Preserve Phase 1–5 user-visible behavior and Phase 5 voice-reference deletion protection.
- Keep exactly the existing two Home creation flows; translation remains within the subtitle workspace.
- Do not modify `engine/`, introduce a new service/model/dependency, or change asset ownership semantics as part of this refactor.
- Treat real VoiceOver/screen-reader validation and the historical source of the earlier `expected 7, found 8` race as open evidence items; see the Phase 6 acceptance record.
