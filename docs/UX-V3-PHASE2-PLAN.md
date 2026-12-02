# UX V3 Phase 2 — Navigation implementation

**Branch:** `stage-phirun` (Phase 1 commit `5628b05`; Phase 2 work moved here at the user's request)
**Scope:** Navigation and workspace state only; no Home, new processing pipeline, or redesigned task screen.

The Phase 1 PDS is staged as a pre-existing user file and was not committed in the Phase 1 change. Phase 2 follows its acceptance criteria while leaving that file and the user's other staged edits untouched.

## Current state and risks

- `Studio.jsx` mounts all five existing workspaces and hides inactive views. Keep this behavior: unmounting a processing controller on navigation could interrupt work or lose unsaved state.
- Project opening already routes TTS projects to `tts` and subtitle/dubbing projects into the shared `subtitles` controller. Retain persisted project type and identity.
- `Sidebar.jsx` was a flat list. Create navigation exposes only Text to speech and Video to subtitle. Translation and dubbing remain capabilities inside the media editor, not separate Create destinations. Home and a dedicated voice-library screen are deferred.
- Existing app navigation is in-memory, not URL-backed. Adding hash/URL routing now could make reload trigger unsafe project restoration or duplicate active controllers. Defer deep links until their semantics are specified and tested. The final Phase 1–3 acceptance correction disables hidden-workspace latest-project auto-restore; users continue saved work explicitly from Home or Projects.
- The source tree has no new dependency or storage migration. Rollback is a revert of this phase's presentation/registry changes.

## Ordered slices

| Slice | Files | Verification |
|---|---|---|
| 1. Group supported destinations in a registry (Create, Library, System), retain existing IDs and labels, render semantic navigation groups | `web/src/presentation/workspaceRegistry.js`, `components/Sidebar.jsx`, `styles/studio.css` | Registry/SSR navigation test, active `aria-current`, job badge and keyboard-accessible buttons |
| 2. Route existing subtitle and dubbing projects to the single media controller; preserve project type, editor state, and jobs | `components/Studio.jsx`, registry and mounted navigation tests | Switch while processing, reopen TTS/subtitle/dubbing projects, ensure no job cancellation or duplicate controller |
| 3. Review compact sidebar, focus, readiness and regression coverage | Sidebar/Studio tests and real UI on a separate browser origin | Full frontend test/build/lint; inspect navigation and document remaining UI refinements |

No feature flag is needed: the groups are presentational, preserve persisted data and job behavior, and add no API or schema. Home, standalone voice-library, translation, and dubbing destinations remain unavailable until their later phases; existing translation settings and dubbing projects remain accessible through the media editor and Projects.

## Verification and acceptance review

- `npm test`: **662 passed, 0 failed** (includes navigation registry tests and a mounted TTS batch held during workspace switches; completed output and editor state survived navigation).
- `npm run build`: passed; pre-existing ~970 kB chunk-size advisory persists. `npm run lint`: passed (202 files).
- A separate loopback Vite origin was inspected at an 864 CSS-pixel browser viewport: Create/Library/System groups, selected nav state, compact auto-collapse, Escape on the sidebar toggle, and retained script after switching to Batch Jobs and back. Translation settings and the existing guided dubbing workflow were present in the shared media panel. The two extra Create shortcuts observed during inspection were removed after user feedback. No model requests were made.
- The live UI container's Vite process briefly served a stale module and displayed a blank page after the new registry export. After confirming the live storage API had **zero active jobs**, only the UI container was recreated. The live page loaded without browser console errors, and storage was not restarted.
- No URL/hash routing was added; new deep-link semantics remain unspecified. The original Phase 2 review could not resize its browser, so it did not claim desktop-width validation. The final Phase 1–3 acceptance review below supersedes that limitation.

**At Phase 2 sign-off**, the navigation architecture was complete on `stage-phirun`; no Phase 3 Home implementation had started at that stage. The pre-existing staged PDS and other user edits remained untouched.

## Final Phase 1–3 acceptance correction — 2026-12-02

- Project switches now flush pending and in-flight autosaves before loading another project. Save failures and revision conflicts retain the current editor and block the target project from loading or becoming active.
- Home recents load independently of Projects search/filter state, select the four newest non-deleted projects by `updatedAt`, and open through the existing TTS or media controller.
- Latest-project auto-restore is disabled for hidden TTS/media editors. Saved work is continued explicitly from Home recents, the Projects list, or the last-project resume action when the pointer is outside recents. Studio alone updates the resume pointer; background draft recovery does not.
- Final browser validation used a loopback Vite preview at 1024, 1280, 1440, and 1920 CSS px in light and dark color schemes. All widths showed the two Home creation cards with no horizontal document overflow. Keyboard Tab navigation exposed a visible 2 px focus outline; Escape closed the compact sidebar while focus remained on its toggle.
- Validation: `web` `npm test` **681 passed, 0 failed**; `npm run lint` passed; `npm run build` passed with the existing large-main-chunk advisory; `media/.venv/bin/pytest -q tests` **87 passed** (one upstream Starlette/httpx deprecation warning); `git diff --check` passed. The preview showed local services offline; no real project or media was created and the live storage/engine stack was not restarted.
- The original Phase 2 test-count and browser notes above are historical snapshots. Phase 1–3 corrections and documentation remain unstaged and uncommitted; the staged roadmap PDS, Phase 4 work, schemas, and `engine/` were not changed.
