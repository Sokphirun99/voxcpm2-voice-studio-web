# UX V3 Phase 3 — Home and onboarding plan

**Branch:** `stage-phirun` only. **Status:** implemented and validated; Phase 3 changes are uncommitted. No separate branch, worktree, commit, push, or deployment was used.

## Goal and approved scope

Give first-time and returning creators a useful starting screen without changing existing speech/media processing or storage architecture. The user's clarification supersedes the four-card proposal in the staged roadmap PDS (`docs/Voice-Studio-UX-V3-Roadmap-PDS.md`, Phase 3 item 1): **Home has exactly two primary creation cards: Create audio and Create subtitles.** Translation and dubbing remain within the existing media workflow and saved projects, not separate Home cards or sidebar destinations. Do not edit the staged PDS as part of planning.

Acceptance: each card opens its existing editor as a fresh project when that editor is blank; if saved, unsaved, generated, or recoverable work is present, the user chooses **Continue current project** or **Start a new project**. A new-project reset flushes pending autosaves and preserves recoverable drafts, linked media, and generated output first; failures leave the editor intact. Home also shows truthful readiness and recent projects; a recent TTS, subtitle, or dubbing project opens in the correct existing controller; optional samples/guide never replace existing text or media without consent; first-time and returning empty states are distinct; keyboard and compact-layout navigation work; active jobs and unsaved edits survive visits to Home.

## Current state and risks

- The registry defaults to Home. `Studio.jsx` keeps the TTS and media controllers mounted, but hidden-workspace latest-project auto-restore is disabled so Home and Projects provide explicit continuation paths. Home also offers “Resume your last project” when the saved pointer is not among the recent four. Create actions reset the selected mounted editor into a blank project session; they do not create an empty project record until the user adds persistable work.
- Home recents use a separate unfiltered repository query from Projects search/filter state and sort the returned records by `updatedAt`. `ProjectsWorkspace.jsx` retains ownership of the searchable project list and its existing create/rename/delete behavior; dubbing projects remain supported.
- `Studio.jsx` passes the existing `useOfflineReadiness` state to Home. Offline readiness is informational; both workflow cards remain usable.
- Switching to Home flushes editor autosaves before refreshing recents. Opening another project waits for dirty/in-flight saves and blocks on save failure, conflict, or a busy target editor. A shared request sequence rejects stale overlapping opens, and a change-version check refuses to replace an editor that changed while details loaded; the workspace is inert during the transition. Project opening continues through `openWorkspaceProject` and the mounted existing controllers. Studio centrally records explicit project activation; background draft recovery does not move the resume pointer. Before a new-project reset, recoverable drafts are copied to a separate saved project, local subtitle source media is uploaded as a durable asset, and autosave is flushed; any preservation or persistence failure leaves the editor intact. Recovery prompts stay in their editor and samples are rejected when there is a script, saved project, generated output, busy synthesis, or recoverable draft.

## Ordered slices

| # | Outcome and files | Verification and rollback |
|---|---|---|
| 1 — Complete | Add supported `home` ID, sidebar entry, and default landing. Keep Create limited to the two approved workflows. | Registry, SSR and mounted tests cover active state, compact collapse/focus, switching during processing, and returning to the same editor. |
| 2 — Complete | Add Home with two accessible creation cards, Khmer/English sample actions, readiness, and optional guide. Cards start a blank project session in the existing mounted editor; existing work requires an explicit Continue or Start new choice. No empty project record is created until work is added. | Mounted and coordination tests verify the confirmation choices, safe blank reset, preservation of saved TTS output and subtitle source media, and no reset after persistence failure. Sample guards cover saved, busy, generated, existing-script, and recoverable work. |
| 3 — Complete | Display independently loaded recent projects, loading/error/empty states, explicit last-project resume, and explicit project continuation through existing controllers. | Mounted tests cover the unfiltered four-project window, navigation, explicit TTS/subtitle reopen, saved export history, and resume-pointer activation. |
| 4 — Complete | Preserve autosave/recovery and readiness; add responsive Home styles and keyboard-focus treatment. | Home layout was browser-checked at 1024/1280/1440/1920 CSS px, light and dark; no horizontal overflow; visible keyboard focus and compact-sidebar Escape behavior. The later project-confirmation correction was checked in SSR and mounted DOM tests. |
| 5 — Complete | Run full frontend/backend suites, lint, build, diff check, and inspect browser output without creating real projects or restarting the live stack. | Final correction verification: frontend 693/693 and media backend 87/87 passed; lint, build, and diff check passed. The existing Vite large-main-chunk advisory and one upstream Starlette/httpx deprecation warning remain. Live storage and engine were not changed. |

## Decisions made during implementation

1. **Continuation and recovery:** Home is the default landing; hidden editors do not auto-restore a latest project. Users continue saved projects from Home/Projects or the resume action. Studio updates the active-project pointer after explicit activation; background draft recovery does not. A failed resume does not clear the pointer; deleting that project does.
2. **Recent ordering:** Home makes an independent unfiltered request and orders its result by `updatedAt` descending before selecting four. Projects search/filter state cannot change Home recents.
3. **Sample insertion:** samples require an explicit button action. The shared Khmer sample text is reused; English text is also provided. Existing scripts, saved projects, takes/audio, active synthesis, and recoverable drafts block insertion with a status message.
4. **Navigation scope:** Home has exactly two primary cards and Create navigation has exactly two functions. Translation/dubbing are not Home destinations; Projects may still display and reopen existing dubbing work.
5. **Starting fresh:** Home Create actions now mean a fresh editor session, not a simple workspace switch. If the destination editor has work, the accessible confirmation lets the user return to it or start fresh. Starting fresh first protects current autosaves, recoverable drafts, subtitle source media, and project-linked generated output; failed persistence blocks the reset.
6. **Project-open races:** A monotonic transition request ID prevents an older project request from winning after a newer one. Autosave change versions protect edits made during asynchronous project-detail loading, and the workspace is inert while a transition is pending.

## Verification evidence

- `npm test`: **693 passed, 0 failed**. This includes mounted Home confirmation/continue/start-new coverage, preservation of saved TTS script and generated takes, subtitle source-media persistence before reset, overlapping-open ordering, edit-during-load protection, and autosave/recovery regressions.
- `media/.venv/bin/pytest -q tests` from `media/`: **87 passed**; one upstream Starlette/httpx deprecation warning remains.
- `npm run build`: passed; the existing Vite large-main-chunk advisory remains. `npm run lint` and `git diff --check` passed.
- The frontend suite also logs existing Node localStorage and React `act(...)` test-environment warnings; these do not fail tests.
- A loopback Vite preview showed Home at **1024, 1280, 1440, and 1920 CSS px**, in light and dark color schemes. Every tested width had exactly two creation cards and no horizontal document overflow. At 1024 px the sidebar began collapsed; keyboard Tab showed a 2 px focus outline on interactive controls, and Escape closed the opened sidebar while focus stayed on its toggle. The final confirmation/reset correction was verified by SSR and mounted DOM tests; it was not separately rechecked in a live browser preview.
- The preview's local services were offline, so readiness showed the offline state. No project or sample was created; the live storage/engine stack was not restarted. No palette, schema, React version, or Phase 4 work was changed.

**Definition of done:** implementation and automated acceptance checks are complete. Phase 4 is preserved as previously committed work. The Phase 1–3 acceptance corrections and documentation remain unstaged and uncommitted.
