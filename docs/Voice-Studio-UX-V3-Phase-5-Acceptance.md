# Voice Studio UX V3 — Phase 5 Acceptance Record

**Phase:** Voice Library  
**Verification date:** 2026-12-02  
**Scope:** Local implementation, automated verification, and isolated browser checks; no deployment or representative-user study.

## Acceptance results

| Criterion | Result | Evidence |
|---|---|---|
| Dedicated **My Voices** workspace is available in Library navigation while Home retains exactly two creation workflows. | Pass | Workspace registry, sidebar/workspace SSR, Home workflow tests. |
| TTS quick selection and the new workspace use one shared catalog and profile identity. Selecting a profile in My Voices is reflected in TTS without replacing its current result. | Pass | Mounted Studio selection regression; shared catalog wiring in `Studio.jsx`. |
| Existing search, source/category filters, favorites, generated Khmer/English previews, profile creation, repositories, and anchors are reused. Profile language availability is not fabricated. | Pass | Existing library tests plus dedicated workspace SSR coverage. Copy distinguishes generated previews from prerecorded samples and describes sample authorization. |
| Profile rows report stored profile/style data and distinguish uploaded references, generated voice locks, and profiles without saved audio. | Pass | Dedicated workspace rendering and shared `VoiceLibrary` row implementation. |
| Reset and delete require explicit confirmation and explain their effects. Reset confirmation is available in Advanced TTS and My Voices, warns future generations may sound different, and preserves generated audio and project records. | Pass | Mounted confirmation/cancellation regression and component rendering coverage for both reset entry points. |
| Deletion is blocked when storage is unavailable or strict reference verification is incomplete, and for references in saved/soft-deleted projects, local-only projects, recoverable drafts, or either mounted editor’s current snapshot. Ordinary cached project browsing remains available offline. | Pass | Repository, domain/use-case, route, and character-action regressions cover offline browsing vs. failed verification, incomplete/corrupt inventories, mixed local/server pagination, deleted and local-only projects, drafts, and missing snapshots. The additive `includeDeleted=true` project list/get option is covered through HTTP tests. |
| Conflicting profile mutations are prevented during reference verification, and current editor references are rechecked immediately before deletion. | Pass | Concurrent-mutation and editor-reference race regressions in the character-action tests. |
| No rename flow, profile-specific language metadata, schema migration, or second catalog was introduced. | Pass | Source and storage-contract review; project compatibility suite passed. |

## Verification

Automated checks run from `web/`:

- `npm test` — **708 passed, 0 failed** across the discovered suite.
- `node --test --test-reporter=spec tests/server/*.test.js` — **67 passed, 0 failed** (backend subset of `npm test`).
- `npm run lint` — passed; 209 files checked.
- `npm run build` — passed. Vite reported the 1,013.87 kB main JavaScript bundle exceeds its 500 kB advisory threshold (293.04 kB gzip).
- `git diff --check` — passed.

The test run emitted non-fatal React `act()` warnings from `WorkspaceHarness` tests. They did not fail the suite.

Browser checks used an isolated local Vite session:

- **Responsive/color-scheme matrix:** My Voices was checked at 1024, 1280, 1440, and 1920 CSS px in both light and dark schemes. All 12 profiles rendered in each of the eight cases; there was no page-level horizontal overflow and no profile row overflow. The 1024 px layout used the full-width workspace; wider layouts retained the 240 px sidebar.
- **Generated previews:** Nisa previews completed in Khmer (3.16 s) and English (3.45 s); both audio elements reached ready state with no UI error. The local Gradio info, generation, and generated-WAV requests returned HTTP 200.

## Limits and preservation

- The isolated browser session could reach the local Gradio engine, but the storage API on port 8090 was unavailable. The UI correctly showed offline readiness; live project persistence was not exercised. Fail-closed deletion behavior and preserved offline browsing were verified by automated tests.
- No representative-user usability study was performed.
- No deployment, push, engine change, or data migration was performed.
- The pre-existing untracked Phase 4 review document was left untouched.
