# Voice Studio UX V3 — Phase 4: Text-to-Speech Acceptance Review

**Repository:** https://github.com/Sokphirun99/voxcpm2-voice-studio-web  
**Branch:** `stage-phirun`  
**Last reviewed commit:** `728cca3eb04cb4154fd3ebce1093442350f5a770` (2026-12-02)  
**Status:** Review and targeted corrections; not a fresh implementation.  
**Parent specification:** `docs/Voice-Studio-UX-V3-Roadmap-PDS.md`.

## 1. Objective and scope

Make the existing Text-to-Speech (TTS) workspace easy for first-time creators while retaining professional speech-production tools. Phase 4 was already implemented in commit `e7455ac4`; inspect the latest branch before making changes. Do not duplicate the existing Simple/Advanced toggle or four-step workflow. This document specifies review, correction, and acceptance, not a claim that the latest implementation has been independently tested.

Phases 1–3 have been accepted for progression. Preserve their navigation, two Home creation workflows, autosave flush, safe new-project reset, recovery, independent recents, and project-transition concurrency protections. Track subtitle source-media hydration and preservation on ordinary project switching under Phase 6; do not silently drop that follow-up. Do not expand Phase 4 into a new Voice Library (Phase 5), media workflow (Phase 6), or Windows runtime (proposed Phase 11).

## 2. Product design specification

### 2.1 Primary users and goals

- Beginner: enter Khmer or English text, choose a voice, generate audio, listen, and download without reading technical documentation.
- Returning creator: reopen existing work, reuse a voice, regenerate or compare audio, and export without losing history.
- Professional: access script segmentation, pronunciation and terminology, reference voice settings, generation options, batch actions, and take management when needed.

### 2.2 Core journey

1. **Enter text** — write, paste, or explicitly insert a sample into an empty editor.
2. **Choose a voice** — show the selected voice and an accessible voice-library entry point; preview only when an actual playable sample exists or an explicit preview-generation operation is available.
3. **Generate speech** — one prominent primary action; actionable validation, real processing status, and cancellation when supported.
4. **Listen and download** — play the current take and export it; make audio readiness and format clear.

### 2.3 Simple and Advanced modes

| Simple (default for fresh sessions) | Advanced (explicit opt-in) |
| --- | --- |
| Script entry and sample guidance | Segments and per-segment generation |
| Voice selection and supported preview | Voice consistency, authorized reference audio and transcript |
| Generate and cancel | Existing synthesis options, pronunciation and terminology |
| Playback and WAV download | Take comparison, batch, mastering and project export where supported |
| Plain-language status | Technical details and diagnostic status |

Mode switching is presentation-only: preserve input, selected voice, generation options, active project identity, segments, takes, progress and output. Hidden controls must not silently reset settings or change synthesis request semantics. If advanced settings remain active in Simple mode, communicate that clearly when relevant. Preserve existing defaults unless explicitly approved.

### 2.4 Required UI states

Empty, ready, invalid input, model/service not ready, generating (indeterminate if no actual progress), cancelling, cancelled, succeeded, failed, playback unavailable, export in progress, export failed, autosave pending, saved, save failed, revision conflict, and recoverable draft. Use accessible status/alert regions; never invent completion percentages or promise previews that do not exist. Keep user input on failure.

## 3. Ordered review and implementation tasks

| Step | Priority | Task | Why / acceptance |
| --- | --- | --- | --- |
| 4.0 | P0 | Read AGENTS.md, parent roadmap, Phase 3 and Phase 4 plans; inspect git status and current source/tests. | Establish actual baseline; preserve unrelated user edits; avoid redundant implementation. |
| 4.1 | P1 | Audit existing Simple and Advanced mode toggle and four-step guide. | Fresh sessions are understandable; advanced controls are discoverable; mode changes preserve all editor state. |
| 4.2 | P1 | Audit script editing, samples, counts and validation. | Khmer Unicode input, paste and editing work; whitespace-only and over-limit text receive actionable messages; never overwrite existing/recoverable content. |
| 4.3 | P1 | Audit voice selection and preview. | Voice name, selection and relevant consistency status are clear; preview has honest availability and no autoplay; only use authorized reference audio. |
| 4.4 | P0 | Audit generation state, readiness and cancellation. | No duplicate requests or misleading progress; errors preserve input; cancel/retry behavior reflects the actual engine contract. |
| 4.5 | P1 | Audit audio playback, takes and volume. | Selected take and played audio match; switching versions does not lose history; object URLs and playback resources are cleaned up safely. |
| 4.6 | P1 | Audit WAV download and project export. | Clear action, valid output, correct selected take, meaningful filename, no misleading success; preserve existing export history and supported formats. |
| 4.7 | P0 | Audit persistence and mode/workspace transitions. | Existing Phase 1–3 protections remain effective with dirty drafts, in-flight saves, recovery, concurrent project requests and busy generation. |
| 4.8 | P2 | Assess performance, keyboard, responsive layout and accessibility. | No unnecessary model loading or repeated generation on mode switch; test both themes and desktop widths; focus remains usable. |
| 4.9 | P0 | Run regression suites and targeted live smoke tests where available. | Report actual results, blockers, and evidence; no public-release claim based only on mocked tests. |
| 4.10 | P1 | Record Phase 4 acceptance and remaining risks. | Owner can approve before Phase 5; no unrelated scope expansion. |

## 4. File-by-file review map

Paths below are known from earlier source review; verify names and responsibilities in the latest branch before editing. Only change files justified by findings.

| File (relative to `web/src/presentation/`) | Review responsibility |
| --- | --- |
| `components/TextToSpeechWorkspace.jsx` | Orchestration, mode state, action guards, editor state, persistence, reset and recovery |
| `components/Toolbar.jsx` | Existing SpeechModeSwitch, primary actions and mode accessibility |
| `components/SpeechCreationFlow.jsx` | Existing four-step user-facing workflow, stage state and progress |
| `speechWorkflowPresentation.js` | Pure presentation rules for generation stages and messages |
| `components/ScriptEditor.jsx` | Input, samples, limits, segmentation and accessible labels |
| `components/VoiceControls.jsx` | Selected voice, simple vs advanced settings and preview entry point |
| `components/VoiceLibrary.jsx` | Existing selection/preview behavior only; leave library redesign for Phase 5 |
| `components/AudioPlayer.jsx` | Playback controls, selected take, downloading and accessible status |
| `components/ChunkSegmentsPanel.jsx`, `components/SegmentEditor.jsx` | Advanced editing and take history preservation |
| `components/ExportProjectModal.jsx` | Export options, feedback and confirmation |
| `components/Studio.jsx` | Shared services, mounted workspaces and transition guards; avoid unnecessary changes |
| `hooks/useSpeechSynthesis.js` | Existing generation lifecycle, cancellation, take handling and error propagation |
| `hooks/useProjectAutosave.js`, `hooks/useProjectRecovery.js` | Verify Phase 1–3 behavior; do not weaken save/recovery guarantees |
| `styles/studio.css` | Existing theme tokens, responsive layout, keyboard focus and reduced motion |

Review actual domain limits (including the existing 10,000-character script limit if still current), voice settings, storage and gateway contracts before changing any behavior. Prefer small pure presentation helpers over duplicating business logic. Do not move directories merely for architectural appearance.

## 5. Regression and acceptance test matrix

| ID | Scenario | Expected outcome |
| --- | --- | --- |
| T01 | Fresh editor opens | Simple mode and clear primary workflow |
| T02 | Empty/whitespace script | No invalid generation request; understandable validation |
| T03 | Khmer and English sample | Explicit insertion only in eligible empty editor |
| T04 | Khmer mixed with Latin, numbers and punctuation | Text remains intact; existing normalization contract preserved |
| T05 | At and beyond configured script length limit | Correct count/validation without silent truncation |
| T06 | Switch Simple → Advanced → Simple | Script, options, voice, segments and takes unchanged |
| T07 | Switch modes while generation runs | No duplicate/cancelled request unless explicit action; accurate status |
| T08 | Select voice and preview | Correct voice; playable preview or honest unavailable state |
| T09 | Reference audio/voice locking | Existing authorization guidance and validation retained |
| T10 | Engine/model unavailable | Actionable readiness message; existing text retained |
| T11 | Generate succeeds | Correct take, playable output, no fake progress |
| T12 | Cancel and retry / engine failure | Stable state; no silent loss of prior audio or script |
| T13 | Compare takes and play selected version | Correct audio and selection; take history retained |
| T14 | Download WAV/export project | Correct selected audio, metadata and export status/history |
| T15 | Dirty project switch / save failure / conflict | Existing editor protected; target not silently loaded |
| T16 | New project confirmation | Continue or safely start fresh; previous work remains accessible |
| T17 | Rapid open requests / edit during load | Latest valid transition wins; edits preserved |
| T18 | Reload and recover saved draft | Existing recovery remains functional |
| T19 | Keyboard and screen reader | Labeled controls, mode announcement, logical focus, usable dialog |
| T20 | 1024/1280/1440/1920 CSS px, both themes | No overlapping controls or unintended horizontal page overflow |
| T21 | Repeated mode changes and playback | No avoidable memory leaks, stale audio URLs or duplicate generation |
| T22 | Real short Khmer and English generation and WAV export | Actual audio generated, listened to and exported using test data |

Use existing test harnesses and extend relevant presentation/domain/integration tests, including `studioMounted.test.js`, `speechWorkflowPresentation.test.js`, `segmentEditor.test.js`, `projectSwitching.test.js`, `useProjectAutosave.test.js`, `projectRecovery.test.js`, and existing export/audio tests as appropriate. Locate current files before editing. Use mocks for deterministic failure paths and actual services for the separate live smoke check. Never use private user projects as fixtures or delete existing data.

## 6. Verification commands

From the repository root (existing environments must already be available):

```sh
git status --short --branch
git rev-parse HEAD
(cd web && npm test)
(cd web && npm run lint)
(cd web && npm run build)
(cd media && ./.venv/bin/pytest -q tests)
git diff --check
```

On the currently supported macOS setup, read-only readiness checks can be run with `./setup.sh --check` and `./studio.sh status` when appropriate. Do not restart the live stack, install or download models, or change configuration without authorization. If dependencies or services are unavailable, state the precise blocker and do not invent results. Use a disposable test project/isolated storage for live smoke tests, and leave existing data intact.

Historical evidence: Phase 3 documentation at `728cca3` reports 693 frontend and 87 media tests passing, lint/build/diff checks passing, and existing Vite bundle-size and upstream deprecation warnings. These are prior reported results, not a guaranteed result for the current tree. Existing desktop Home checks do not prove TTS layout accessibility or live inference.

## 7. Release gate and reporting

- **P0:** data loss, generation corruption, crash, unsafe project transition or incorrect audio output — must be resolved before Phase 4 acceptance.
- **P1:** core workflow not understandable or usable — resolve before acceptance, or document an explicit owner-approved exception.
- **P2:** non-blocking polish/performance — record follow-up with evidence and scope.

Acceptance requires no unresolved P0 issues, supported core TTS flow, preservation of advanced functionality, passing applicable regression checks and explicit documentation of untested behavior. Live model and export checks should be completed before public release; if blocked, mark acceptance conditional rather than claiming full verification.

Record reviewed commit, dirty worktree status, source findings (file/line and severity), changes actually made, test commands and counts, browser sizes/themes, live inference/export outcomes, known warnings, and outstanding risks. Update `docs/UX-V3-PHASE4-PLAN.md` with evidence rather than replacing historical records. Request owner review before advancing to Phase 5.

## 8. Non-negotiable constraints

- Keep React 19, Vite, existing theme/color tokens, local-first architecture, current VoxCPM2 integration and media/storage contracts.
- Preserve the two primary Home creation workflows and all Phase 1–3 data-protection improvements.
- Do not edit the upstream `engine/`, introduce unrelated features, migrate schemas, remove advanced controls, or reset/delete existing user data.
- Do not overwrite unrelated working-tree changes, switch branches, commit, push or deploy without authorization.
- Keep Windows runtime changes separate; this review does not certify Windows compatibility.

## 9. Copy-ready Codex / OpenCode prompt

> Review `AGENTS.md`, `docs/Voice-Studio-UX-V3-Roadmap-PDS.md`, `docs/UX-V3-PHASE3-PLAN.md`, `docs/UX-V3-PHASE4-PLAN.md`, and `docs/Voice-Studio-UX-V3-Phase-4-TTS-Review.md` on `stage-phirun`.
>
> Phase 4 is already implemented. Audit the current code against this specification first. Report findings with severity and file/line evidence; do not reimplement working features. Then make only the targeted corrections required to satisfy the acceptance criteria, using regression tests for each defect. Preserve Simple/Advanced state, Khmer/English scripts, voice settings, generated takes, playback/export, autosave and project-transition safety.
>
> Run the frontend/backend suites, lint, build and diff checks. Validate both modes, keyboard/focus, both themes and desktop widths. If safe isolated services are available, perform short Khmer and English generation, playback and WAV export smoke tests. Clearly distinguish real checks from mocked tests and report any unavailable services or untested behavior.
>
> Update the Phase 4 plan with actual results and remaining risks. Keep React 19, Vite, the existing palette, local AI engines, storage contracts and two Home creation workflows. Do not change upstream engine files, user data, unrelated code or the Phase 6 media recovery follow-up. Do not commit, push, deploy or proceed to Phase 5 without owner approval.
