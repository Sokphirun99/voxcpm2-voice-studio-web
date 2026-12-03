# Voice Studio UX V3 — Phase 6 implementation plan

**Branch:** `stage-phirun`  
**Baseline commit:** `5d6d8e3b73a35e320f33018c6a0526bd1b6b3854`  
**Baseline date:** 2026-12-02  
**Status:** Initial implementation and isolated synthetic-media review are complete. The safety follow-up and bounded architecture refactor are implemented; automated checks pass. Acceptance remains conditional pending owner review, refreshed browser/responsive/theme checks, and real screen-reader validation.

## Goal and approved scope

Complete Phase 6 from `docs/Voice-Studio-UX-V3-Phase-06-Subtitle-Translation.md`, with durable subtitle source-media persistence and reopen hydration as the first priority. Improve the existing Video to subtitle workspace using its single mounted controller and existing ASR, translation, cue editing, asset, export, autosave, recovery, voiceover and dubbing services.

Preserve the accepted Phase 1–5 behavior: exactly two Home creation workflows (Create audio and Create subtitles), translation within the existing subtitle workspace, existing project IDs/schema, local-first services, voice catalog and strict voice-reference deletion protection. Keep the existing colors, React 19 and Vite. No upstream engine edits, new model/dependency, destructive migration, commit, push, deployment or Phase 7 work.

The Phase 06 specification (`docs/Voice-Studio-UX-V3-Phase-06-Subtitle-Translation.md`) was already untracked at baseline and is user-provided input; it is intentionally left unchanged.

## Baseline and existing architecture

- `web/package.json` pins React/React DOM `19.3.1` and Vite `8.3.8`; tests use Node’s built-in test runner. `npm run lint` checks the frontend source.
- `VideoSubtitleWorkspace.jsx` is mounted once by `Studio.jsx` and owns the existing subtitle controller (`useVideoSubtitles`) and voiceover controller. Project types `subtitles` and `dubbing` use this same editor/controller.
- `useVideoSubtitles.js` already owns video/audio and SRT/VTT imports, transcription, multilingual translation, bilingual preview, undo/redo cue editing, speaker mapping, timing, terminology, validation and subtitle exports. The workspace already has an export-history-aware export modal and existing dubbing handoff/tools.
- `useProjectAutosave.js` provides revision-aware saves, dirty-state tracking, flush-on-navigation and local draft backup. `useProjectRecovery.js` checks asset metadata and exposes draft/missing-asset/relink actions. `httpAssetRepository.js` already exposes `uploadAsset`, `getAssetMeta` and `getAssetBinary`; no new storage route is planned.
- **Confirmed P0 gap:** `preserveSourceMediaForNewProject()` is currently called on the new-project path only. Normal autosave can persist a filename without durable bytes. `loadProjectFromSnapshot()` restores `sourceAssetId` metadata but sets `videoFile: null`, `videoUrl: ''` and `isAudioOnly: false`; it never calls the existing binary-asset reader.
- `Studio.openWorkspaceProject()` flushes saves before replacing the editor but does not first ensure the current subtitle source is durable. Fresh-project reset does call the preservation helper.
- Existing media replacement clears or resets work in parts of the subtitle/voiceover state. This needs a guarded save and must not silently discard cues, translations, speaker assignments, takes or export history.
- The UI currently shows `DubbingWorkflowGuide` and voiceover controls in the same view as subtitle review. Existing responsive CSS already covers the guide; a state-derived subtitle path should be added without adding a route or controller.
- Project snapshots already retain `sourceAssetId`, `sourceAsset`, subtitle cues/settings, speaker names, terminology and export history. No schema migration is needed for the planned source hydration.

## Baseline verification (executed before implementation)

| Check | Result |
|---|---|
| `cd web && npm test` | **708 passed, 0 failed** |
| `cd web && npm run lint` | Passed; 209 files checked |
| `cd web && npm run build` | Passed; existing 1,013.87 kB main-chunk advisory (>500 kB) |
| `cd media && .venv/bin/pytest -q tests` | **87 passed**; existing Starlette/httpx `TestClient` deprecation warning |
| `git diff --check` | Passed |

The frontend test run emits pre-existing Node `localStorage` and React `act()` warnings. No live service, user project, model or engine was changed during baseline verification.

## Ordered implementation slices

| Slice | Work | Intended files | Verification / exit gate |
|---|---|---|---|
| 1 — Durable media before save or replacement | Make source upload part of the ordinary save lifecycle; reuse an in-flight upload for a given file/project; avoid copying large files unnecessarily; confirm the asset association is saved before open/reset/replacement; retain the editor on upload/save/conflict failure. | `web/src/presentation/hooks/useVideoSubtitles.js`, `web/src/presentation/hooks/useProjectAutosave.js` only if required, `web/src/presentation/components/Studio.jsx`, `web/src/presentation/components/VideoSubtitleWorkspace.jsx` | Deterministic upload and save ordering, retry/no-duplicate, failed upload/save/conflict, open/new-project blocked, and replacement-preserves-work tests. |
| 2 — Reopen and recover saved source media | Read the referenced bytes using the existing asset repository; validate name/type/size/content availability; reconstruct a playable `File`/`Blob` and object URL; restore audio-only state; reject stale project/media responses; expose retry/re-link when unavailable; keep text exports usable. | `web/src/presentation/hooks/useVideoSubtitles.js`, `web/src/presentation/components/VideoSubtitleWorkspace.jsx`, existing recovery/banner components only if justified | Video/audio reopen, missing/corrupt/failed asset, rapid project switch, file replacement, URL cleanup, recovery and preserved cue/take/history tests. |
| 3 — Safe import and review | Keep current cues and derived outputs when media is replaced; guard subtitle-file replacement when existing cues need explicit confirmation; keep cue IDs, timing, translations, speaker mappings, voice profiles/takes, terminology and export history. Improve selected cue/review feedback only where current behavior has a verified gap. | `web/src/presentation/components/VideoSubtitleWorkspace.jsx`, `web/src/presentation/components/SubtitleSegmentRow.jsx` only if required, relevant presentation/domain tests | Replace/cancel/import, timing/speaker/edit, stale translation, undo/redo, Unicode and export eligibility regressions. |
| 4 — Guided subtitle and optional translation review | Add a concise, project-state-derived subtitle workflow and clear primary next action. Translation remains optional in the same workspace; preserve supported language selection, bilingual view and existing cue-level retry. Keep the existing dubbing workflow available as an explicit same-project handoff, not a new destination/controller. | Existing `VideoSubtitleWorkspace.jsx` / `DubbingWorkflowGuide.jsx`; a pure `subtitleWorkflowPresentation.js` only if it reduces duplicated state logic; `studio.css` | Selector tests for empty/imported/media-only/translated/stale/exported states; mounted tests for language change, retries, edits during translation, optional skip and handoff without project duplication. |
| 5 — Export, responsive, accessibility and acceptance | Keep current SRT/VTT/TXT/burn-in and dubbing outputs, eligibility and actual export history. Run frontend/backend regression, lint, build and diff checks; check keyboard and available browser behavior at 1024/1280/1440/1920 CSS px in light/dark. Run isolated real-media checks only if configured services and fixtures are available. | Focused tests and `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md` | Record all 29 P6 scenarios as pass, fail or blocked with test/browser/live evidence; no unsupported claim of full acceptance. |

## Data-safety invariants

1. A filename, object URL or local `File` is not proof of durable storage. A saved source association is valid only after the existing asset repository confirms an asset ID and the project save confirms that association.
2. Before replacing/resetting a media editor, upload any local source that is not yet durable and flush the latest project snapshot. Failure, conflict or an obsolete async result blocks replacement.
3. Upload completion is associated only with the same project, selected `File` and media generation that initiated it. A response for an old selection/project cannot attach to current state.
4. Reopening a project restores its saved source bytes using the saved asset ID. Hydration does not initiate transcription or rewrite cues. A missing source leaves cue/text export work accessible and offers a clear recovery path.
5. Subtitle, translation, timing, speaker, voice/take, terminology, settings and export-history data remain in the existing snapshot/controller. No asset is deleted by this phase.
6. Translation retry/replacement must not overwrite newer user edits or unrelated failed-cue results. Skipping translation remains a valid path.

## Rollback

No schema, dependency or engine changes are planned. Reverting only Phase 6 source/UI/test additions returns to the current behavior; existing saved project records and assets remain compatible. Do not use destructive Git operations or modify the pre-existing untracked Phase 06 specification.

## Definition of done

- Durable source media is saved during ordinary autosave and before project open, new-project reset or source replacement.
- Reopened video and audio-only projects hydrate and use their original source; failures are visible and safe.
- Cue/translation/review/export features use the existing controller and processing services; dubbing remains a same-project handoff.
- All applicable suites, lint, build and diff checks have actual recorded outcomes.
- All 29 acceptance scenarios have evidence or explicit blockers; viewport, keyboard and assistive-technology limitations are stated accurately.
- The acceptance record names every modified file and remaining release blocker. Stop before Phase 7. No commit, push or deployment.

## Initial Phase 6 verification and acceptance — 2026-12-03

These results are the evidence for the original Phase 6 implementation. The safety follow-up below has additional checks recorded separately so its results are not conflated with this earlier run.

- `cd web && npm test -- --test-reporter=spec` — **718 passed, 0 failed**.
- `cd web && npm run lint` — passed; 212 files checked.
- `cd web && npm run build` — passed; Vite reports the 1,041.46 kB main chunk exceeds its 500 kB advisory threshold.
- `cd media && .venv/bin/pytest -q tests` — **87 passed**; one Starlette/httpx deprecation warning.
- `cd web && node --test tests/data/httpProjectAndAssetRepository.test.js` — **7 passed**, including the source-asset save/reopen regression.
- `git diff --check` — passed after implementation, tests and acceptance-document updates.
- Browser-checked empty and populated subtitle workflow views at 1024/1280/1440/1920 CSS px in light/dark with no horizontal overflow. The live bilingual video caption was also checked at 864 CSS px. Keyboard checks verified visible focus, timeline interval semantics, and export-dialog focus containment/restoration. Lighthouse accessibility scored 100; this is not a WCAG conformance claim. Real VoiceOver/screen-reader reading order and task completion remain unverified.
- Isolated synthetic fixture completed import → live ASR → Khmer translation → bilingual SRT export → storage-process restart → browser reload/project reopen. The source MP4, two cues, translations and export history were restored. A second pass linked the reopened video for burn-in, exported `phase6-synthetic-subtitled.mp4`, inspected its H.264/AAC streams and bilingual frame, and fully decoded the file with FFmpeg. The project’s export history recorded the MP4.
- One same-session reopen produced a revision conflict (`expected 7, found 8`) and Visible Retry recovered at revision 9 without data loss. Review confirmed the autosave hook’s in-flight guard and the storage queue’s serialized expected-revision check. A controlled parallel-write race against a separate disposable synthetic fixture returned one `200`/revision 2 and one `409 REVISION_CONFLICT` (`expected 1, found 2`). This confirms expected stale-writer protection but not the historical writer; no code change was justified. The final restart/reload/reopen and MP4 export completed without conflict.
- The 29-scenario evidence and explicit blockers are in `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md`. P6-11 passed with a controlled partial-response fault injected after the live translator returned a complete batch; the cue-only retry went through the real translator and preserved the edited cue. The model’s natural partial-failure behavior was not induced. P6-28 remains partial pending screen-reader validation, and the recovered revision conflict remains under investigation. This is conditional acceptance, not production readiness.
- No commit, push, deployment, engine modification, migration, live user-data test, or Phase 7 work occurred.

## Safety follow-up and bounded architecture refactor — 2026-12-03

The follow-up addresses evidence-backed data-loss and stale-state risks without changing the application’s project/repository/service structure:

- Project opens now fetch the current snapshot rather than trusting list-card payloads. Overlapping opens and editor changes while a fetch is pending cannot activate a stale snapshot.
- A revision conflict stops automatic retries against a newly fetched revision. The user can save local edits as a separate project or preserve a recoverable local draft before loading the verified latest project.
- Source-media identity and selection-state policy use a versioned chunked content fingerprint, not a filename. Same, different and uncertain identity are pure-domain outcomes; uncertain media requires review.
- Re-transcribing existing cues requires explicit confirmation, including for the current source. Cancellation and failure retain reviewed cues.
- Source upload/restoration moved to `data/subtitleSourceMedia.js`; upload deduplication and save-before-transition logic moved to `useSubtitleSourceMediaPersistence`; media-selection policy is now a pure `sourceMediaIdentity` decision. The shared `useProjectConflictResolution` hook remains the common conflict-action seam. The existing workspace controllers, project repository, project IDs and record envelope remain in use.
- This is a bounded reduction, not a controller rewrite: `useVideoSubtitles.js` decreased from 2,711 lines before the extraction to 2,501 lines (210 fewer). It is also 59 lines smaller than the 2,560-line file at `HEAD`; source-selection orchestration stays in the existing controller.
- Architecture context, boundaries, and the two safety decisions are recorded in `docs/architecture/`.

Verification on the uncommitted follow-up working tree:

- `cd web && npm test -- --test-reporter=spec` — **732 passed, 0 failed**.
- `cd web && npm run lint` — passed; 220 files checked.
- `cd web && npm run build` — passed. Vite reports the main JavaScript chunk at 1,050.25 kB, above its 500 kB advisory threshold.
- `cd media && .venv/bin/pytest -q tests` — **87 passed**; one Starlette/httpx `TestClient` deprecation warning.
- `git diff --check` — passed.
- `./studio.sh status` — engine, media service, storage and studio report healthy; the two studio proxy probes returned HTTP 200. This was a status/health check only; no live project or asset data was read or changed.
- The in-app browser was paired-offline. Post-follow-up viewport/theme checks and browser interaction checks could not be repeated; the initial Phase 6 results above remain historical and are not evidence for the new conflict UI or fingerprint flow. VoiceOver remains unverified and requires a person.

No commit, push, deployment, engine modification, migration, live user-data test, or Phase 7 work occurred.
