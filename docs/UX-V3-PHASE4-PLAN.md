# UX V3 Phase 4 — Text-to-Speech redesign

**Branch:** `stage-phirun`. Phase 3 was reviewed by the owner; preserve its existing state. Phase 4 implementation stays unstaged unless requested. No commit, push, deployment, engine change, or storage/schema change is authorized.

## Goal and acceptance criteria

Make the existing speech workspace approachable as a simple flow — **Enter text → Choose voice → Generate speech → Listen and download** — while keeping every advanced operation available in a presentation-only Advanced mode.

- Keep the script editor and Generate action prominent.
- Explain supported input and character limits; make validation actionable.
- Allow the Khmer sample only in a new, empty, ready draft; never replace text, saved/recoverable work, or generated output.
- Offer a concise voice choice and access the existing voice-preview flow without implying every voice has prerecorded audio.
- Present generation progress in plain language; keep cache/reference internals in optional details.
- Preserve current defaults, engine parameters, voice consistency, generated takes, downloads/exports, project state, and active jobs when switching modes.
- Keep segments, multi-speaker controls, pronunciation/terminology, mastering, takes, and engine settings reachable in Advanced mode.

Source: `docs/Voice-Studio-UX-V3-Roadmap-PDS.md`, Phase 4. Do not alter synthesis behavior or storage semantics.

## Current state and risks

- `TextToSpeechWorkspace.jsx` already owns stable script, segments, synthesis, project, and recovery state; `ScriptEditor.jsx`, `VoiceControls.jsx`, `Toolbar.jsx`, and `AudioPlayer.jsx` provide existing controls.
- Before this phase, the speech hook reported stage IDs and elapsed status for Models & Setup, but the TTS output did not use those stages.
- `ScriptEditor.jsx` currently replaces any script when “Khmer example” is clicked. Fix this unsafe path as part of sample safety.
- Conditional unmounting can stop playback or discard transient component state. Prefer hiding advanced presentation without resetting workspace-owned data.
- Existing tests assert detailed success/error status copy and current export behavior. Keep errors actionable and metrics/details available.

## Work breakdown

| # | Slice | Files/areas | Verification |
|---|---|---|---|
| 1 | Add simple/advanced mode toggle and four-step flow; keep the selected mode presentation-only and workspace state mounted. | `Toolbar.jsx`, `TextToSpeechWorkspace.jsx`, `ScriptEditor.jsx`, `VoiceControls.jsx`, `studio.css` | Mounted tests switch modes while preserving script, selected voice, segment view, generated audio, and take history. |
| 2 | Improve script guidance, limit/validation feedback, and make the editor sample safe. | `ScriptEditor.jsx`, TTS workspace view model, presentation tests | Empty/sample, non-empty/saved/recoverable/generated, whitespace, Khmer and over-limit cases. |
| 3 | Simplify voice selection while retaining access to existing preview and advanced voice/profile controls. | `VoiceControls.jsx`, `TextToSpeechWorkspace.jsx`, `VoiceLibrary.jsx` only if required | Test named selection/browse action, locked-voice status, and no unsupported prerecorded-preview claim. |
| 4 | Add plain-language generation stages and optional advanced details for cache/reference work. | `Studio.jsx`, `AudioPlayer.jsx`, TTS workspace, `studio.css` | Tests for preparing/generating/finishing/ready/cancelled/failed; preserve existing error text and WAV actions. |
| 5 | Run full frontend tests, build, lint, `git diff --check`; inspect the rendered UI and keyboard behavior at the available browser viewport. | Relevant test files and this plan | Record results and limitations below. Do not restart the live stack or access real project data. |

## Sequencing and rollback

Use test-first vertical slices. Do not alter defaults or engine request construction. If a slice regresses, revert only the Phase 4 working-tree edits for that slice; do not reset or unstage the reviewed Phase 3 index. No feature flag is needed because the existing editor remains the sole TTS workspace and the mode switch only controls presentation.

## Execution record

- [x] Confirm Phase 4 scope from the reviewed roadmap.
- [x] Implement simple/advanced presentation and workflow guidance.
- [x] Make the editor sample and validation safe/actionable.
- [x] Simplify voice choice and generation feedback while retaining advanced controls.
- [x] Run automated and browser verification.

## Verification evidence

- `cd web && npm test`: **673 passed, 0 failed**.
- `cd web && npm run lint`: passed (207 files).
- `cd web && npm run build`: passed. Vite retains the existing advisory that the main JavaScript chunk exceeds 500 kB (985.56 kB).
- `git diff --check`: passed.
- Browser review on a fresh origin at **819×914 CSS px** confirmed the default Simple flow, simple/advanced switch, hidden advanced-only actions in Simple, and correct grid sizing in Advanced. `Shift+Tab` then `Enter` successfully switched modes. The voice-storage API and VoxCPM2 engine were unreachable, so live generation, playback/download, and voice preview could not be exercised; VoiceOver/screen-reader testing was not performed.
- A first `localhost:5173` preview reused an origin with existing browser-local recents visible on Home. The app's project/asset API requests failed (502); no project was opened or changed. I closed that tab and used an isolated fresh origin for the remaining review.
