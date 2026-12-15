# Voice Studio UX V3 — Phase 1 Baseline

**Status:** Phase 1 complete; acceptance review recorded
**Reviewed:** 2026-12-02
**Branch:** `stage-phirun`
**Baseline commit:** `c4c7645ccde7c142f8439390ab18b6ca042000cb`
**Specification:** [Voice-Studio-UX-V3-Roadmap-PDS.md](./Voice-Studio-UX-V3-Roadmap-PDS.md)
**Workflow inventory:** [UX-V3-FEATURE-MATRIX.md](./UX-V3-FEATURE-MATRIX.md)

This is a source/runtime baseline, not a usability study or a claim of WCAG conformance. The branch commit matches the PDS's previously reviewed tree, but the working tree was already modified before this Phase 1 work.

## Phase 1 implementation plan

1. Record the branch, commit, local changes, package/runtime versions, setup status and baseline checks; review the prior [`UX-V2-PHASE0-BASELINE.md`](./UX-V2-PHASE0-BASELINE.md).
2. Trace the five current sidebar workspaces and shared dialogs from presentation through hooks, domain use cases, repositories and local services.
3. Back up the live project volume and verify restoration only in a disposable Docker volume.
4. Capture current workspace screenshots without editing saved projects; record unavailable dynamic states honestly.
5. Document shared UI conventions based on the current CSS and components; do not introduce a new palette or UI framework.
6. Add a feature-preservation checklist and synthetic project snapshots for TTS, subtitles and dubbing.

**Phase 1 deliverables:** this baseline, `docs/UX-V3-FEATURE-MATRIX.md`, synthetic project fixtures and preservation regression, loopback-binding configuration/regression tests, and synthetic dynamic-state screenshots under `docs/ux-v3-phase1-evidence/`. No React workflow, API contract, model, storage schema, or storage behavior was changed. The only runtime configuration change narrows host UI exposure to loopback by default; `VOICE_STUDIO_BIND` remains an explicit opt-in for other bindings.

## Repository and working-tree state

- `git branch --show-current`: `stage-phirun`.
- `git rev-parse HEAD`: `c4c7645ccde7c142f8439390ab18b6ca042000cb`.
- The branch was **not clean** at inspection. These pre-existing user changes were preserved and not staged, reverted or overwritten:
  - `web/src/domain/presets.js`
  - `web/src/presentation/components/VideoSubtitleWorkspace.jsx`
  - `web/tests/domain/pronunciationRules.test.js`
  - `web/tests/domain/scriptSegmentation.test.js`
  - `web/tests/presentation/videoSubtitleMounted.test.js`
  - untracked `docs/Voice-Studio-UX-V3-Roadmap-PDS.md`
- Work therefore stayed on `stage-phirun`; no branch switch, commit, push or merge was performed. The new test fixture is synthetic and contains no production project content.
- `engine/` was not edited.

## Confirmed stack and runtime

| Component | Observed version / status |
|---|---|
| React / React DOM | `19.3.1` |
| Vite | `8.3.8` |
| Node / npm | `v26.12.1` / `11.20.0` |
| Media virtual environment | Python `3.12.15`, pytest `8.4.2` |
| `./setup.sh --check` | Passed; engine clone at `300e426`; engine/media environments and web dependencies present; FFmpeg `libass` found |
| `./studio.sh status` | Engine and media launchd services loaded; storage and studio containers healthy; Gradio and media proxy HTTP checks returned `200` |
| Runtime endpoints | Engine `127.0.0.1:8808`; media `127.0.0.1:8810`; storage API `8090` inside Docker; UI `8087` |

The browser reported **Offline Ready** and all services online. This verifies diagnostics/readiness, not a real inference or export run.

## Project backup and isolated restore evidence

The documented `./studio.sh backup <output.tar.gz>` command was used against the live `voxcpm_voice_studio_data` volume. The resulting verified archive is retained outside Git at:

`backups/voice-studio-20261202-045813.tar.gz` (680 MB; `backups/` is ignored by Git)

SHA-256: `b7d07871ff605de9c001d9b5765e955bce9626aba829e7bd8a46594e527abd87`

The archive passed `tar -tzf`. Restore was run using a temporary copy of the documented helper pointed at a **new isolated volume**, `voxcpm_voice_studio_data_uxv3_phase1_restore`; no live volume or running storage container was restored or stopped. A read-only comparison of the source and restored volumes produced identical SHA-256 manifests for **1,364 files** (`diff` had no output). The disposable volume was then removed. The verified archive remains available for recovery.

## Workspace screenshot record

Screenshots of the existing workspaces were captured in the in-app browser from `http://127.0.0.1:8087`, with no project mutation. Those live screenshots remain in the OpenCode browser-export cache and were **not** added to the repository because they include local project names and user-authored Khmer text.

| Current workspace | Observed state |
|---|---|
| Projects | 3 saved projects; search, type filters, quick-create, open/rename/duplicate/delete and terminology entry points visible |
| Text to speech | Existing active Khmer project, 14 segments, locked voice; no generated audio in the player |
| Video to subtitle | No media or cues; 0/4 guided dubbing steps; import and generation actions disabled until input is supplied |
| Batch Jobs | Queue idle; one completed 10-segment TTS job with preserved downloadable outputs |
| Models & Setup | Fully ready offline; local services and model readiness visible |

Dynamic states were captured separately using a disposable Compose project on `127.0.0.1:18087`, an explicitly named isolated volume (`voxcpm_voice_studio_data_uxv3_phase1_screenshots`), synthetic project/job data, and no model requests:

| State | Evidence |
|---|---|
| Running/busy job (0 of 1 items) | `docs/ux-v3-phase1-evidence/batch-jobs-running.png` |
| Failed job with a synthetic, non-model error | `docs/ux-v3-phase1-evidence/batch-jobs-failed.png` |
| Interrupted job and resume guidance after a synthetic browser reload | `docs/ux-v3-phase1-evidence/batch-jobs-interrupted.png` |
| Recovered unsaved synthetic TTS draft | `docs/ux-v3-phase1-evidence/draft-recovery.png` |
| Service-unavailable diagnostics | `docs/ux-v3-phase1-evidence/services-offline.png` |

The service-error state was induced only in the isolated screenshot runtime by pointing engine/media checks at unused local ports; it is not a claim that the live services were offline. Synthetic project/job records were stored in the disposable volume, which was removed after capture. The isolated-origin localStorage recovery fixture was also cleared. No state was fabricated against live user data. The screenshot browser viewport's CSS dimensions were not independently measured.

## Existing shared UI conventions recorded

These are the current conventions to reuse; they do not change the palette or define new brand colors.

- **Palette and type:** `web/src/presentation/styles/studio.css` owns light/dark tokens (`--window`, `--sidebar`, `--control`, `--line`, `--text`, `--muted`, `--accent`, `--action`, `--error`, etc.) and system/Noto Sans Khmer font fallback. Preserve these tokens.
- **Actions:** `.button` is the common control; `.generate` is the dominant action, `.button-primary` is a primary form action, `.subtle-button` is secondary, and `.cancel-button` is a neutral/cancel action. Keep disabled state visible and do not make multiple actions visually primary.
- **Forms:** use native inputs/selects/textareas with a visible `<label>` or a meaningful accessible name; retain native required/disabled validation and nearby error text.
- **Dialogs:** use native `<dialog>` with `showModal()`/`close()`, `aria-labelledby` and, where needed, `aria-describedby`; keep destructive confirmation explicit and preserve entered values on recoverable errors.
- **Feedback:** use `role="status"` / polite live regions for progress and non-urgent changes; `role="alert"` for blocking/actionable errors; use `ToastRegion` for transient feedback. Report real progress or indeterminate status, never simulated percentages.
- **Keyboard/focus:** retain visible `:focus-visible` outlines using `--accent`, semantic buttons/links, `aria-current="page"` for selected workspace and existing keyboard behavior for filter controls.
- **Layout:** keep the existing CSS grid, responsive breakpoints, scroll ownership and reduced-motion behavior. Validate the PDS target widths (1024, 1280, 1440 CSS px) in a later UI phase; no responsive conformance claim is made by this baseline.

Relevant source patterns include `ProjectsWorkspace.jsx` native dialogs and status/error roles, `ToastRegion.jsx`, `LiveStatusText.jsx`, `DraftRecoveryBanner.jsx`, `MissingAssetBanner.jsx`, `ProjectAutosaveBadge.jsx`, `studio.css` focus rules and existing modal/workspace tests.

## Baseline commands and outcomes

Commands were run on the inspected working tree (including the pre-existing local edits).

| Command | Result |
|---|---|
| `./setup.sh --check` | Pass |
| `./studio.sh status` | Pass; services healthy, both proxy checks `200` |
| `(cd web && npm test)` — before the new Phase 1 fixture | Pass: **656 tests, 656 passed, 0 failed** |
| `(cd web && npm run build)` | Pass; Vite built successfully. Existing warning: minified JS chunk is about 969 kB, above the 500 kB advisory threshold |
| `(cd web && npm run lint)` | Pass: 197 files checked |
| `media/.venv/bin/pytest -v media/tests` | Pass: **87 passed**, 1 upstream Starlette/httpx deprecation warning |
| `node --test tests/integration/uxV3ProjectPreservation.test.js` (from `web/`) | Pass: 1 synthetic preservation regression |

The first targeted fixture run failed because the fixture used an array where the project contract requires `{ overrides, projectTerms }`; the fixture was corrected and the targeted test then passed. This was a fixture-shape correction, not a production defect.

### Final Phase 1 verification

These checks were rerun after the loopback-binding change and dynamic-state capture:

| Command | Final result |
|---|---|
| `./setup.sh --check` | Pass |
| `(cd web && npm test)` | Pass: **659 tests, 659 passed, 0 failed** (includes preservation and loopback-binding regressions) |
| `(cd web && npm run build)` | Pass; existing chunk-size advisory remains: `index-*.js` is 969.37 kB minified, above the 500 kB warning threshold |
| `(cd web && npm run lint)` | Pass: **200 files checked** |
| `(cd media && ./.venv/bin/pytest -q tests)` | Pass: **87 passed** in 56.08 s; one Starlette/httpx deprecation warning |
| `shasum -a 256 backups/voice-studio-20261202-045813.tar.gz` and `tar -tzf ...` | Pass; checksum matches the recorded SHA-256 and archive listing succeeds |
| Compose/live binding validation | Pass: effective host publish is `127.0.0.1:8087->5173`; container Vite binds `0.0.0.0`; loopback UI and storage health return HTTP 200; a probe to `172.16.5.198:8087` is refused; storage reports 0 active/queued jobs |
| `./studio.sh status` after UI-only recreation | Pass: engine/media loaded, studio healthy, Gradio and media proxy checks return HTTP 200 |

Frontend tests also emit existing React `act(...)` and experimental Node `localStorage` warnings; they do not fail the suite.

## Baseline risks and triage

1. **Local-service exposure variance (resolved and verified):** the initial Compose defaults published UI port `8087` on all host interfaces. Both Compose files now default to `127.0.0.1`; `VOICE_STUDIO_BIND` remains an explicit opt-in for deliberate alternate binding. Direct Vite runs now default to `127.0.0.1`. The dev container binds Vite to `0.0.0.0` only inside its container, while Compose publishes the host port on loopback. The live UI container was recreated by itself only after the storage API reported zero active/queued jobs; its storage dependency and persistent volume were not restarted or changed. The effective publish mapping, successful loopback request, and refused LAN-address probe were verified.
2. **Dirty worktree:** existing source/test edits and the untracked PDS were present before work. They remain untouched. A clean feature branch/PR cannot be claimed.
3. **Dynamic screenshots:** busy, service-error, interrupted-job and draft-recovery views are captured against synthetic data in a separate disposable runtime. They are not live user states and do not contain user project content.
4. **Human validation and real inference:** no formative user testing, listening test, live speech generation or export timing was performed.

## Phase 1 acceptance review

| Criterion | Result |
|---|---|
| Baseline commands and outcomes documented | Pass |
| Backup verified without overwriting live data | Pass |
| Critical workflows inventoried and traced | Pass — see feature matrix |
| Feature-preservation checklist and regression fixture added | Pass |
| Shared UI patterns recorded using existing CSS/palette | Pass |
| No core workflow/data behavior changes required for baseline work | Pass; the only runtime change narrows default host exposure, with no React workflow, API, model, or storage-contract change |
| All-workspace screenshots captured | Pass; captures remain in the private browser-export cache |
| Busy/error/recovery screenshots captured | Pass; synthetic captures are included under `docs/ux-v3-phase1-evidence/` |
| Baseline variance triaged | Pass; loopback-only host publish verified on the live UI container |

**Phase 1 is complete and ready for acceptance. Phase 2 was not started.** This is source/runtime and synthetic-fixture validation, not a usability study, accessibility conformance audit, or claim of real model inference/export. The user-content workspace screenshots remain private in the browser-export cache.
