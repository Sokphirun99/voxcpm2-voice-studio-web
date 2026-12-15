# Voice Studio UX V3 — Phase 6 Acceptance Record

**Phase:** Subtitle & Translation  
**Branch:** `stage-phirun`  
**Starting baseline commit:** `5d6d8e3b73a35e320f33018c6a0526bd1b6b3854`
**Verification date:** 2026-12-03  
**Status:** Initial implementation and isolated synthetic-media acceptance review complete; safety follow-up automated checks pass. **Conditional, pending owner review, refreshed browser/responsive/theme checks, and real screen-reader validation.** The live media round-trip, rendered MP4 export, and storage-process-restart reopen are verified for the initial Phase 6 implementation; they were not rerun for the follow-up.
**Scope:** Local source changes, deterministic tests, and synthetic-media browser validation against the existing loopback media service with isolated temporary storage. No commit, push, deployment, engine update, schema migration, dependency installation, or real user-data test was performed.

## Outcome

Phase 6 adds durable source-media persistence during ordinary autosave and before destructive transitions, restores saved asset bytes on project reopen, and keeps failed persistence or stale hydration from replacing/misattaching project state. A live smoke test found that the HTTP project repository normalized away `sourceAssetId`/`sourceAsset`; the normalized save now preserves those references, with a save/reopen regression test. The existing `VideoSubtitleWorkspace` and `useVideoSubtitles` controller remain the single subtitle/translation/dubbing state owner. A state-derived subtitle workflow guide and explicit review/replace confirmations clarify the existing import, transcription, review, translation, preview/export and dubbing actions.

The implementation does **not** establish production readiness. Most automated browser tests use fakes for project storage, assets, media processing, and exports. The live check used only synthetic media and isolated temporary storage: it completed import → ASR → Khmer translation → bilingual SRT export → storage-process restart → browser reload/project reopen, then linked the reopened source and verified a burned-in MP4 export. Real VoiceOver/screen-reader task completion remains unverified.

## Acceptance matrix

“Automated pass” means covered by deterministic frontend/domain/media-service tests; it is not a live-service claim. “Partial” identifies a remaining evidence gap.

| ID | Result | Evidence / limitation |
|---|---|---|
| P6-01 | Pass — automated | Empty workflow state is covered by `subtitleWorkflowPresentation.test.js` and mounted workspace tests; browser-checked empty state. |
| P6-02 | Pass — automated and live | Video import, preview setup and durable autosave are covered by `videoSubtitleMounted.test.js`; the live synthetic MP4 imported, previewed, and remained associated with its saved project after reopening. |
| P6-03 | Pass — automated | Audio-only hydration and disabled video-burn behavior are covered by mounted subtitle and dubbing-export tests. |
| P6-04 | Pass — automated | Mounted hydration regression rejects unsupported and >500 MB media while retaining the active project ID, source asset/name, cue text and media kind; subtitle parser tests also cover unsupported/corrupt/oversized caption files. |
| P6-05 | Pass — automated | Subtitle import without media and text/voice workflows are covered by mounted import tests; text export remains available when saved media is missing in the hydration test. |
| P6-06 | Pass — live synthetic fixture | Live ASR processed the synthetic English audio in the imported MP4 and produced two editable, timed English cues. |
| P6-07 | Pass — automated | Failed/cancelled re-extract restoration and stale completion guards are covered by mounted subtitle tests. |
| P6-08 | Pass — automated | Cue editing, stable IDs, timing, speaker changes, playback sync and timeline interactions are covered by mounted tests. |
| P6-09 | Pass — automated | Changed source requires review; edits and stale translations/voiceovers are handled in mounted and release-regression tests. |
| P6-10 | Pass — live synthetic fixture | Live translation produced two Khmer cue translations while retaining original English text and cue timing; both languages appeared in the bilingual preview and SRT. |
| P6-11 | Pass — controlled partial-response fault injection with live translation | A duplicate synthetic project in isolated temporary storage was translated in the browser through a temporary loopback proxy. The real media service returned translations for both cues; the proxy withheld only `seg-2` from the first HTTP 200 response. The UI showed a missing-translation warning and “Translate cue”. After editing `seg-1`, the cue-level retry request contained only `seg-2`; the real service translated it, and the reviewed `seg-1` translation plus both original cue texts/timings remained intact. Autosave completed at revision 6. This validates partial-response handling and retry, but does not claim the model itself naturally returned a partial batch. |
| P6-12 | Pass — automated | Reviewed-translation replacement confirmation and stale-response protections are exercised in mounted translation tests. |
| P6-13 | Pass — automated | Translation is optional; original subtitle export remains available and translation readiness does not block editing/export. |
| P6-14 | Pass — live SRT fixture | Downloaded the 402-byte bilingual `phase6-synthetic.srt`; inspected output contains both English/Khmer lines and the expected `00:00:00,000–00:00:02,780` and `00:00:03,020–00:00:05,580` timing. Export history recorded the SRT. |
| P6-15 | Pass — live synthetic fixture | Exported `phase6-synthetic-subtitled.mp4` (265,534 bytes). FFprobe confirmed H.264 640×360 video, AAC stereo audio at 48 kHz, and 5.959563-second duration; FFmpeg decoded the full file without errors, and an extracted frame visibly contained bilingual burned-in captions. The isolated project’s export history recorded the burned MP4 at revision 12. |
| P6-16 | Pass — automated | `projectSwitching.test.js` covers ordinary project-open media preservation and blocks replacement on persistence failure. |
| P6-17 | Pass — automated | New-project reset preserves source media, recoverable drafts and pending saves; failure prevents reset (`projectSwitching.test.js`, mounted tests). |
| P6-18 | Pass — automated and live | Automated video/audio hydration regressions pass. After a live isolated storage-service restart and browser reload, opening the saved project restored its 84,363-byte MP4 as a playable blob URL and retained both cues, translations and export history. |
| P6-19 | Pass — automated | Audio-only source restoration, correct media-kind state and video-export guard are covered by mounted tests. |
| P6-20 | Pass — simulated crash draft and live restart | The mounted crash-draft recovery regression restores source bytes/blob URL, cues, translation, speaker, take, project ID and export history. Separately, the isolated storage API was stopped cleanly and restarted against the same temporary data directory; after reloading the browser and reopening the project, the asset binary, cues, translations and export history were still available. Ungraceful process termination was not tested. |
| P6-21 | Pass — automated | Upload/save failures, revision conflicts and transition guards retain the current editor (`projectSwitching.test.js`, autosave tests). |
| P6-22 | Pass — automated | Missing, unavailable and empty/corrupt assets show an error; text export remains available; retry/relink persists a new association in the hydration test. |
| P6-23 | Pass — automated | Delayed stale asset response cannot attach to the next project; project-switch hydration and object-URL revocation are covered. |
| P6-24 | Pass — automated | Repeated autosave, reopen and source reuse upload once in the mounted reload test; retry/preservation behavior is covered by source-persistence tests. |
| P6-25 | Pass — regression suite | Existing mounted-workspace and job/navigation regressions pass; the same media controller remains mounted. No second controller was added. |
| P6-26 | Pass — mocked | Existing dubbing handoff/export tests continue to use the current project and cue state; no duplicate project/controller was introduced. |
| P6-27 | Pass — regression suite | Full frontend suite passes, including Phase 5 voice-reference deletion safety coverage. Phase 6 does not change voice deletion logic. |
| P6-28 | Partial | Empty and populated two-cue views checked at 1024/1280/1440/1920 CSS px in light/dark with no horizontal overflow. The bilingual video track was also checked in-browser at 864 CSS px: both English and Khmer lines displayed together with no document overflow. Export dialog focus started on Close, Tab/Shift+Tab stayed within the dialog, and closing restored focus to Export project. Lighthouse accessibility and best-practices scores were 100; prior workflow-label contrast exceeded 4.5:1 in both themes. A real VoiceOver/screen-reader reading-order/task check remains outstanding. |
| P6-29 | Pass — isolated live synthetic fixture | Imported a generated 5.96-second H.264/AAC MP4; live ASR yielded two English cues; live translation added two Khmer cues; bilingual preview and SRT were checked; project and export history were saved. After cleanly restarting the isolated storage service and reloading the browser, reopening the project restored its source MP4 and edits. The reopened video was linked for burn-in and a rendered bilingual MP4 was verified. One earlier same-session reopen produced a stale revision 409; the visible Retry recovered and saved revision 9. The final restart/reload/reopen and MP4 export completed without a conflict. |

## Verification

Commands run on this working tree:

- `cd web && npm test -- --test-reporter=spec` — **718 passed, 0 failed**.
- `cd web && npm run lint` — passed; 212 files checked.
- `cd web && npm run build` — passed. Vite reports the main JavaScript chunk exceeds its 500 kB advisory threshold (1,041.46 kB).
- `cd media && .venv/bin/pytest -q tests` — **87 passed**; one Starlette/httpx `TestClient` deprecation warning.
- `cd web && node --test tests/data/httpProjectAndAssetRepository.test.js` — **7 passed**; includes the new source-asset save/reopen regression (the test failed before the repository fix).
- `git diff --check` — passed.
- The full frontend suite includes the targeted partial-translation retry and simulated crash-draft recovery regressions, plus the non-focusable timeline-interval regression.
- Lighthouse accessibility and best-practices scores for the populated dark-mode preview: **100** each. This is automated evidence, not a WCAG conformance claim.

### Browser and service checks

- Empty and populated subtitle workflow browser previews: 1024, 1280, 1440 and 1920 CSS px; light and dark themes; no document horizontal overflow observed. The populated test had two synthetic Khmer cues, including one long cue that displayed line-length and reading-speed warnings. The live bilingual preview was additionally checked at 864 CSS px; the combined English/Khmer caption displayed in the video track and document `scrollWidth` equaled the viewport width.
- Workflow progress/status text contrast was measured above WCAG AA's 4.5:1 threshold in both themes (lowest measured ratio: **5.46:1**). Keyboard Tab and Shift+Tab moved between the subtitle text field and voice action with visible focus. Timeline interval visuals are non-focusable `div`s inside `aria-hidden`; cue editing controls remain exposed. Clicking an interval still selected its matching cue.
- Export dialog keyboard check: focus entered the labeled dialog on its Close button, Shift+Tab/Tab remained inside the modal, and Close returned focus to the Export project trigger.
- Lighthouse accessibility and best-practices scores on the populated live bilingual preview were **100** each. VoiceOver/screen-reader reading order and task completion were not tested; Lighthouse is not a WCAG conformance claim.
- Live fixture: system speech synthesized the English test phrase; FFmpeg wrapped it in a 640×360 black H.264 video with AAC audio (5.96 s, 84,363 bytes). The existing loopback media service and Gradio endpoint were healthy; only the storage API used an isolated temporary data directory. Browser network showed `POST /media_api/transcribe` returned 200; the UI showed two recognized English cues and two Khmer translations. The downloaded 402-byte bilingual SRT was inspected.
- The asset (`ed09b8fe-c519-4b61-9b89-b9ec97c73825`) and project (`07afa2cb-e60d-4b39-b371-b7aea2c6ae56`) were stored only under a fresh temporary `DATA_DIR`. The saved project referenced the asset; binary GET returned 200/84,363 bytes after the storage process restart. Browser reload and project reopen restored the MP4, cues, translations and one SRT export-history entry.
- After reopening, the synthetic source was linked to the existing burn-in service, and the burned MP4 was downloaded. FFprobe reported H.264 640×360 video, AAC stereo 48 kHz audio, duration 5.959563 s and 265,534 bytes. FFmpeg decoded the complete file without errors; a frame at 1.5 s visibly showed the original English and Khmer translation together. The storage record advanced to revision 12 and contained both SRT and burned-MP4 history entries.
- One same-session reopen surfaced an expected-revision conflict (`expected 7, found 8`) after a competing save; Retry succeeded and saved revision 9 without losing the media/cues/export. The subsequent storage restart + browser reload + project reopen completed without a conflict. This recovered conflict is recorded, not hidden.
- Partial-translation retry check: on duplicate fixture `2a5ad244-d76c-4045-88cd-a9319c934d85`, the first browser `POST /media_api/translate` returned HTTP 200 with only `seg-1` because the temporary loopback proxy withheld `seg-2` after the real backend returned both. The UI exposed a cue-level retry. The second HTTP 200 request body contained only `seg-2`, and its Khmer result filled that cue while the edited `seg-1` translation and original cue text/timing stayed unchanged. Proxy log confirmed one injected omission followed by one pass-through retry; storage readback showed revision 6 with both translations. The fixture was synthetic and shared no user data. No application or media-service code was changed for fault injection.
- No private project or real user media was opened. The shared stack was not restarted. Temporary test data remained outside the repository.

## Decisions and preservation

- Keep exactly two Home creation workflows; translation remains inside Video to subtitle.
- Reuse the existing subtitle controller, asset repository, project schema, autosave/recovery and dubbing handoff. No new dependency, endpoint, model or migration was added. Fix the existing HTTP project serializer to retain `sourceAssetId`/`sourceAsset` when normalizing subtitle project saves.
- Require confirmation before replacing cues or reviewed translations. A changed source marks the existing transcript for review and requires explicit transcription confirmation.
- Preserve cue IDs, original/translated text, timing, speaker assignments, voice/take state, project identity and export history when hydrating source media.
- `docs/Voice-Studio-UX-V3-Phase-06-Subtitle-Translation.md` was pre-existing untracked user input and remains unchanged.

## Changed files

Implementation:

- `web/src/domain/projects.js`
- `web/src/domain/subtitleValidation.js`
- `web/src/data/httpProjectRepository.js`
- `web/src/presentation/components/Studio.jsx`
- `web/src/presentation/components/SubtitleSegmentRow.jsx`
- `web/src/presentation/components/SubtitleTimeline.jsx`
- `web/src/presentation/components/SubtitleWorkflowGuide.jsx` (new)
- `web/src/presentation/components/VideoSubtitleWorkspace.jsx`
- `web/src/presentation/hooks/useProjectAutosave.js`
- `web/src/presentation/hooks/useProjectRecovery.js`
- `web/src/presentation/hooks/useVideoSubtitles.js`
- `web/src/presentation/styles/studio.css`
- `web/src/presentation/subtitleWorkflowPresentation.js` (new)

Tests:

- `web/tests/domain/projects.test.js`
- `web/tests/domain/subtitleValidation.test.js`
- `web/tests/data/httpProjectAndAssetRepository.test.js`
- `web/tests/integration/release3Regression.test.js`
- `web/tests/presentation/batchJobsWorkspace.test.js`
- `web/tests/presentation/projectSwitching.test.js`
- `web/tests/presentation/studioComponents.test.js`
- `web/tests/presentation/subtitleTimeline.test.js`
- `web/tests/presentation/subtitleValidationUi.test.js`
- `web/tests/presentation/subtitleWorkflowPresentation.test.js` (new)
- `web/tests/presentation/useProjectAutosave.test.js`
- `web/tests/presentation/videoDubExportMounted.test.js`
- `web/tests/presentation/videoSubtitleMounted.test.js`

Phase documentation:

- `docs/UX-V3-PHASE6-PLAN.md`
- `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md` (this record)

The user-provided Phase 06 specification is not included in the changes above and was not edited.

## Safety follow-up and architecture refactor

The follow-up adds focused protections without replacing the existing workspace controllers or changing project IDs, asset IDs, the record envelope, repositories, or local media services:

- Project openings fetch the current project snapshot. A failed fetch or an obsolete overlapping request leaves the current editor active.
- `useProjectAutosave` no longer fetches a newer revision and silently retries a stale snapshot. It records a conflict draft and blocks further saves until the user saves local edits as a new project or saves a recoverable draft and loads a verified latest project.
- Subtitle source matching is based on a versioned, bounded-memory content fingerprint. Equal valid fingerprints establish a match; different bytes are different; unavailable evidence is uncertain and requires review. Filename equality is not trusted.
- Re-transcription with existing cues requires explicit confirmation even if the selected file is the same source. Cancel/failure paths retain existing cue work.
- The bounded refactor extracts file hashing and source-asset transfer/restoration to the data layer, source-selection policy to the pure domain layer, and conflict/source-persistence coordination to presentation hooks. The existing TTS and subtitle workspace state owners remain in place.
- `useVideoSubtitles.js` is 2,501 lines, down from 2,711 in the pre-extraction working tree (210 fewer). It is also 59 lines smaller than the 2,560-line file at `HEAD`. This is a measurable, bounded reduction; the callback that commits a media selection remains in the existing controller rather than introducing another workspace controller.
- Architecture boundaries and rationale are documented in `docs/architecture/README.md` and ADR-0001/ADR-0002.

### Follow-up files

Implementation:

- `web/src/data/mediaFingerprint.js` (new)
- `web/src/data/subtitleSourceMedia.js` (new)
- `web/src/domain/sourceMediaIdentity.js` (new)
- `web/src/domain/projectRecovery.js`
- `web/src/domain/projects.js`
- `web/src/presentation/components/ProjectAutosaveBadge.jsx`
- `web/src/presentation/components/Studio.jsx`
- `web/src/presentation/components/TextToSpeechWorkspace.jsx`
- `web/src/presentation/components/VideoSubtitleWorkspace.jsx`
- `web/src/presentation/hooks/useProjectAutosave.js`
- `web/src/presentation/hooks/useProjectConflictResolution.js` (new)
- `web/src/presentation/hooks/useSubtitleSourceMediaPersistence.js` (new)
- `web/src/presentation/hooks/useVideoSubtitles.js`
- `web/src/presentation/styles/studio.css`

Tests:

- `web/tests/data/mediaFingerprint.test.js` (new)
- `web/tests/data/subtitleSourceMedia.test.js` (new)
- `web/tests/domain/projectRecovery.test.js`
- `web/tests/domain/projects.test.js`
- `web/tests/integration/release3Regression.test.js`
- `web/tests/domain/sourceMediaIdentity.test.js` (new)
- `web/tests/presentation/projectSwitching.test.js`
- `web/tests/presentation/useProjectAutosave.test.js`
- `web/tests/presentation/videoDubExportMounted.test.js`
- `web/tests/presentation/videoSubtitleMounted.test.js`

Architecture:

- `docs/architecture/README.md` (new)
- `docs/architecture/ADR-0001-project-revision-conflicts.md` (new)
- `docs/architecture/ADR-0002-source-media-identity.md` (new)
- `docs/UX-V3-PHASE6-PLAN.md`
- `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md`

### Follow-up verification

- `cd web && npm test -- --test-reporter=spec` — **732 passed, 0 failed**. This includes project-open freshness, conflict preservation/resolution, media fingerprint and selection policy, source-asset adapter behavior, and transcript-replacement regressions.
- `cd web && npm run lint` — passed; 220 files checked.
- `cd web && npm run build` — passed. Vite emitted its large-chunk advisory: the main bundle is 1,050.25 kB against a 500 kB threshold (302.13 kB gzip).
- `cd media && .venv/bin/pytest -q tests` — **87 passed**; one Starlette/httpx `TestClient` deprecation warning.
- `git diff --check` — passed.
- `./studio.sh status` — engine, media service, storage and studio reported healthy; studio proxy probes returned HTTP 200. This was a read-only health/status check, not a follow-up end-to-end workflow, and no project/asset data was accessed or changed.
- Browser extension status was `paired-offline`; therefore post-follow-up browser interaction and viewport/theme checks could not be performed. The responsive/theme and synthetic live media results in the initial Phase 6 record predate these changes and are not claimed as verification of the new conflict UI, project-load guards, or fingerprint flow.
- VoiceOver/screen-reader validation remains unverified and requires a person.

No commit, push, deployment, engine modification, schema migration, dependency installation, real user-data test, or Phase 7 work occurred.

## Remaining issues and acceptance status

1. Complete a real VoiceOver/screen-reader pass for reading order, labels/states, live status announcements, and the import→edit→export task.
2. The initial live same-session reopen produced one revision conflict (`expected 7, found 8`) that recovered via Retry. Code review found a per-hook in-flight save guard and a serialized server write queue with expected-revision checks. A controlled two-writer race on a separate disposable synthetic project produced one `200` at revision 2 and one `409 REVISION_CONFLICT` (`expected 1, found 2`), confirming normal optimistic-concurrency behavior. This does not identify which writer advanced the original project, so its source remains unresolved. The follow-up now blocks automatic saves after a conflict and offers explicit preservation choices; it mitigates silent overwrite risk but does not explain the historical writer. The original final restart/reload/reopen and MP4 export did not conflict.

**Acceptance status: conditional, pending owner review.** P6-11 passed with controlled partial-response fault injection against the live translator; the model’s natural partial-failure behavior was not induced. P6-15 and P6-29 passed with synthetic media after fixing source-asset serialization. P6-28 remains partial pending refreshed browser checks and real screen-reader testing. The historical revision-conflict writer remains unidentified, although the new policy preserves local edits and prevents silent conflict retries. Do not treat Phase 6 as production-ready or begin Phase 7 without owner approval.

## Phase 06.2 — Final safety and architecture acceptance

**Run date:** 2026-12-03
**Checkout:** `stage-phirun` at reviewed baseline `eaa2e75`; changes remain uncommitted.

This section updates the Phase 6 follow-up evidence above. The earlier post-follow-up note that browser/theme checks could not be repeated is historical for that run; the isolated browser scenarios below were completed for Phase 06.2. The real VoiceOver and real-model limitations remain open.

### Safety and architecture outcomes

- Conflict copies now use separate `conflict_origin` and `conflict_latest` storage slots. Ordinary autosaves and cleanup do not overwrite or delete them. A reload surfaces a conflict-specific “Preserved conflict copy” banner with explicit restore/discard labels.
- “Load latest” requires a matching authoritative repository response with a valid server revision. Offline cached project data cannot satisfy that resolution.
- Conflict actions keep editor changes recoverable through asynchronous waits. Save-as-new checks the editor change version; load-latest stores the local snapshot before applying the remote snapshot; storage failure keeps the editor active.
- Clean source/project transitions no longer mark unchanged projects dirty merely because source media was checked or already persisted.
- The subtitle controller remains authoritative. Editing, async operations, media selection, settings UI, and project transitions have focused boundaries. Unrelated TTS refactoring was deferred.
- The two baseline static import cycles were removed. `npm run check:architecture` now checks relative static imports and allowed dependency direction.
- Measured file/function lengths, complexity method, actual dependency edges, algorithm benchmarks, lifecycle risks, and remaining debt are documented in [ARCHITECTURE-AUDIT.md](architecture/ARCHITECTURE-AUDIT.md). See also [SYSTEM-ARCHITECTURE.md](architecture/SYSTEM-ARCHITECTURE.md), [CODE-QUALITY-STANDARDS.md](architecture/CODE-QUALITY-STANDARDS.md), and [REFACTORING-REPORT.md](architecture/REFACTORING-REPORT.md).

### Final verification

- JavaScript suite: **740 passed, 0 failed**.
- Lint: **passed, 230 files checked**.
- Architecture check: **passed, 128 source modules and 394 relative module edges; no static cycles or forbidden layer imports**.
- Production build: **passed**. The existing Vite chunk-size advisory remains at 1,053.83 kB minified / 303.25 kB gzip versus the 500 kB advisory threshold.
- Python media suite: **87 passed**, with one Starlette/httpx `TestClient` deprecation warning.
- `git diff --check`: **passed** after implementation and documentation updates.

### Isolated browser acceptance

All project/media browser data was created in a temporary storage directory and isolated browser context. Existing user services on ports 8087 and 8810 were not changed.

- Two-tab revision conflict: saved stale local edits as a new project, loaded the authoritative latest revision, then made and autosaved a later edit. The separate conflict copy remained intact across successful autosave and browser reload; the saved copy also reopened with its latest edit.
- Same-name source replacement: synthetic 12-byte and 17-byte files both named `scene.mp4` produced different content fingerprints and asset IDs. The UI asked for source review and required transcript replacement confirmation.
- Source-media persistence: both asset binaries were retrievable, the project referenced the newer asset, and reopening showed the restored source-media message.
- Translation retry: isolated translator returned 503 first; existing subtitles remained. Retry returned fixed Khmer test translations.
- Subtitle export created a Khmer UTF-8 `scene.srt` download and history entry. The MP4 burn-in mock created a `video/mp4` download blob and history entry; it was synthetic and not decoded as a playable output.
- Light/dark subtitle editor layout was inspected at 1440×900 and geometry-checked at 390, 768, 1024, 1280, and 1440 px widths. No horizontal document overflow was found. Home still shows Create audio and Create subtitles.

### Blocked verification and status

- **Real VoiceOver testing: BLOCKED.** Browser accessibility snapshots are not a real screen-reader session, and no screen-reader speech/keyboard interaction was available in this run. Do not count it as passed.
- Real model inference and playable MP4 quality were not part of the isolated browser test; its media responses were synthetic. Existing Python media tests passed separately.

**Phase 06.2 implementation and requested automated/isolated acceptance: complete. Overall Phase 6 acceptance remains conditional on the real VoiceOver pass.** No commit, push, deployment, engine edit, data migration, or Phase 7 work occurred.

## Phase 06 final recovery safety

Run on December 3, 2026, on `stage-phirun` against reviewed commit `12da2c9`.

- **Load latest** requires a verified server revision and a successful write and readback of the local conflict copy in browser storage. Unavailable storage, rejected writes, readback mismatches, and the in-memory fallback leave the active editor and its edits in place.
- **Save local edits as new project** requires a confirmed server write with the new project ID and revision. Offline fallback and incomplete responses cannot switch the active editor. Existing recovery entries for the source project remain available.
- Both editors show separate controls when an eligible autosave draft and a preserved conflict copy coexist. A preserved conflict copy stays discoverable after newer server saves. Restoring a conflict copy keeps its backup available for explicit discard. Restoring an ordinary draft retains its backup until autosave succeeds. The first autosave backup uses the restored editor state, which protects any draft belonging to the previous project.

### Verification

| Check | Result |
| --- | --- |
| Full JavaScript regression suite | 742 passed, 0 failed |
| Python media suite | 87 passed with one existing Starlette TestClient deprecation warning |
| Lint | Passed, 231 files checked |
| Architecture check | Passed, 129 source files and 395 relative edges with no static import cycles or forbidden layer imports |
| Production build | Passed with Vite's existing chunk size advisory |
| `git diff --check` | Passed |

An isolated Chrome session used a disposable TTS project and the real local storage API. Both draft types appeared after a page reload and reopening the project. Restoring the conflict copy preserved the ordinary draft. Discarding the conflict copy left the ordinary draft visible, and restoring the ordinary draft cleared its backup after autosave. With browser storage access blocked during a real revision conflict, Load latest kept the local text in the editor. Restoring storage access allowed the switch and produced a verified conflict copy with the local text.

This browser check covered recovery only. The real VoiceOver check remains blocked as recorded above.
