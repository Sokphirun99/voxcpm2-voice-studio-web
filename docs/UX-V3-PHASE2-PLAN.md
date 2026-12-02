# UX V3 Phase 2 — Navigation implementation

**Branch:** `stage-phirun` (Phase 1 commit `5628b05`; Phase 2 work moved here at the user's request)
**Scope:** Navigation and workspace state only; no Home, new processing pipeline, or redesigned task screen.

The Phase 1 PDS is staged as a pre-existing user file and was not committed in the Phase 1 change. Phase 2 follows its acceptance criteria while leaving that file and the user's other staged edits untouched.

## Current state and risks

- `Studio.jsx` mounts all five existing workspaces and hides inactive views. Keep this behavior: unmounting a processing controller on navigation could interrupt work or lose unsaved state.
- Project opening already routes TTS projects to `tts` and subtitle/dubbing projects into the shared `subtitles` controller. Retain persisted project type and identity.
- `Sidebar.jsx` was a flat list. Create navigation exposes only Text to speech and Video to subtitle. Translation and dubbing remain capabilities inside the media editor, not separate Create destinations. Home and a dedicated voice-library screen are deferred.
- Existing app navigation is in-memory, not URL-backed. Adding hash/URL routing now could make reload trigger unsafe project restoration or duplicate active controllers. Defer deep links until their semantics are specified and tested; existing saved-project recovery remains unchanged.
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
- No URL/hash routing was added: reload already restores the last active project through existing recovery, while new deep-link semantics are not specified. At the compact browser width there were no observed navigation defects after the Escape/focus fix. The browser viewport could not be resized by its tooling; 1024/1280/1440 CSS-pixel measurements and dedicated layout/usability evaluation remain future UI validation, not Phase 2 claims.

**Phase 2 navigation architecture is complete on `stage-phirun` as an uncommitted change set.** No Phase 3 Home implementation was started. The pre-existing staged PDS and other user edits remain untouched; no commit or push of this phase was requested.
