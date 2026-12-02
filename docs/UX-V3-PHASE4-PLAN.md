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

## Current review and acceptance record — 2026-12-02

**Reviewed commit:** `728cca3eb04cb4154fd3ebce1093442350f5a770` on `stage-phirun`. At review start, the only worktree item was the untracked `docs/Voice-Studio-UX-V3-Phase-4-TTS-Review.md`; it was left unchanged. No application source, tests, engine files, service configuration, or project data were changed. This record is the only tracked change.

### Findings

- **No confirmed P0/P1 defect requiring a product-code correction.** The Simple/Advanced switch and four-step guide are present. The mounted-workspace regression test verifies that switching modes preserves the script, selected character, advanced segment-view selection, and mounted audio element (`web/tests/presentation/videoSubtitleMounted.test.js:2691-2779`).
- **Khmer and English sample insertion is covered without adding a duplicate editor control.** The TTS editor has its Khmer example (`web/src/presentation/components/ScriptEditor.jsx:81-85`); Home provides explicit Khmer and English actions (`web/src/presentation/components/HomeWorkspace.jsx:180-195`) and routes them into TTS (`web/src/presentation/components/Studio.jsx:777-781`). `canInsertSampleIntoDraft` and `insertSampleIfEmpty` reject saved, non-empty, segmented, busy, recoverable, or already-generated work (`web/src/presentation/components/TextToSpeechWorkspace.jsx:88-100, 1100-1113`). The script also states supported languages, the 10,000-character limit, and actionable empty/over-limit guidance (`ScriptEditor.jsx:117-129`).
- A live browser keyboard check focused each mode button and pressed Enter in both directions. `aria-pressed` updated, focus remained on the activated control, and the script stayed empty.
- Desktop viewport checks used the local Chrome studio at **1024, 1280, 1440, and 1920 CSS px × 900 px**, with both Simple and Advanced modes and both light and dark color schemes (16 combinations). In every combination, document/body scroll width matched the viewport; no horizontal page overflow was measured. Screenshots at 1024 light and 1920 dark showed the TTS controls within the layout without visible collisions. At 1024 px the sidebar is a closeable overlay; it was closed for the compact-layout screenshot.
- No project was opened or edited. The browser displayed the existing Home recents while navigating to TTS, but no recent item was selected and no project was created.

### Verification results

- `cd web && npm test -- --test-reporter=tap`: **693 passed, 0 failed**.
- `cd web && npm run lint`: passed, **208 files checked**.
- `cd web && npm run build`: passed. Vite reports a **998.22 kB** main JavaScript chunk, above its existing 500 kB advisory threshold.
- `cd media && .venv/bin/pytest -q tests`: **87 passed**. Existing Starlette/httpx `TestClient` deprecation warning remains.
- `./setup.sh --check`: passed. `./studio.sh status`: engine, media, storage, and studio were up/healthy; studio-to-engine and studio-to-media proxy checks returned HTTP 200. Read-only `GET /gradio_api/info` and `GET /health` also returned HTTP 200; media health reported the required models ready.
- Real, short requests were sent directly to the local Gradio engine, outside the project/storage API, using a temporary test directory that was removed afterward:
  - Khmer: **3.84 s**, **368,684-byte** WAV.
  - English: **3.68 s**, **353,324-byte** WAV.
  - Both files were retrieved from the Gradio file endpoint, parsed as mono **48 kHz** WAV, copied to temporary export files, and accepted by macOS `afplay` (exit code 0). The requests used seed `104729`, guidance `2.0`, and 10 steps.
- The integrated TTS UI Generate/Download buttons were not used for the live smoke test: entering text in the mounted workspace can autosave a project to the shared local store. The live test therefore validates the real engine, file endpoint, WAV structure, and OS playback path, while the existing frontend tests cover the UI controls. No human/perceptual voice-quality review or VoiceOver/screen-reader test was performed.
- `git diff --check`: passed after this record was added. No engine update or service restart was performed.

**Acceptance status: conditional, pending owner review.** No confirmed P0/P1 issue was found; automated regression checks, responsive checks, and direct Khmer/English engine smoke tests passed. This is not a claim of complete assistive-technology or integrated UI-export verification, nor approval to proceed to Phase 5 or public release. Keep the Phase 6 subtitle source-media hydration follow-up unchanged.
