# UX V3 Phase 3 — Home and onboarding plan

**Branch:** `stage-phirun` only. **Status:** implemented and validated; Phase 3 changes are uncommitted. No separate branch, worktree, commit, push, or deployment was used.

## Goal and approved scope

Give first-time and returning creators a useful starting screen without changing existing speech/media processing or storage architecture. The user's clarification supersedes the four-card proposal in the staged roadmap PDS (`docs/Voice-Studio-UX-V3-Roadmap-PDS.md`, Phase 3 item 1): **Home has exactly two primary creation cards: Create audio and Create subtitles.** Translation and dubbing remain within the existing media workflow and saved projects, not separate Home cards or sidebar destinations. Do not edit the staged PDS as part of planning.

Acceptance: each card opens its existing editor in one action; Home shows truthful readiness and recent projects; a recent TTS, subtitle, or dubbing project opens in the correct existing controller; optional samples/guide never replace existing text or media without consent; first-time and returning empty states are distinct; keyboard and compact-layout navigation work; active jobs and unsaved edits survive visits to Home.

## Current state and risks

- The registry defaults to Home. `Studio.jsx` keeps the TTS and media controllers mounted, but hidden-workspace latest-project auto-restore is disabled so Home and Projects provide explicit continuation paths. Home also offers “Resume your last project” when the saved pointer is not among the recent four; creation cards do not create project records.
- Home recents use a separate unfiltered repository query from Projects search/filter state and sort the returned records by `updatedAt`. `ProjectsWorkspace.jsx` retains ownership of the searchable project list and its existing create/rename/delete behavior; dubbing projects remain supported.
- `Studio.jsx` passes the existing `useOfflineReadiness` state to Home. Offline readiness is informational; both workflow cards remain usable.
- Switching to Home flushes editor autosaves before refreshing recents. Opening another project waits for dirty/in-flight saves and blocks on save failure, conflict, or a busy target editor. Project opening continues through `openWorkspaceProject` and the mounted existing controllers. Studio centrally records explicit project activation; background draft recovery does not move the resume pointer. Recovery prompts stay in their editor and samples are rejected when there is a script, saved project, generated output, busy synthesis, or recoverable draft.

## Ordered slices

| # | Outcome and files | Verification and rollback |
|---|---|---|
| 1 — Complete | Add supported `home` ID, sidebar entry, and default landing. Keep Create limited to the two approved workflows. | Registry, SSR and mounted tests cover active state, compact collapse/focus, switching during processing, and returning to the same editor. |
| 2 — Complete | Add Home with two accessible creation cards, Khmer/English sample actions, readiness, and optional guide. Cards navigate to existing mounted editors; they do not create an empty project. | Mounted tests verify only two cards, workflow callbacks, and no project creation. Sample guards cover saved, busy, generated, existing-script, and recoverable work. |
| 3 — Complete | Display independently loaded recent projects, loading/error/empty states, explicit last-project resume, and explicit project continuation through existing controllers. | Mounted tests cover the unfiltered four-project window, navigation, explicit TTS/subtitle reopen, saved export history, and resume-pointer activation. |
| 4 — Complete | Preserve autosave/recovery and readiness; add responsive Home styles and keyboard-focus treatment. | Final browser validation at 1024/1280/1440/1920 CSS px, light and dark; no horizontal overflow; visible keyboard focus and compact-sidebar Escape behavior. |
| 5 — Complete | Run full frontend/backend suites, lint, build, diff check, and inspect browser output without creating real projects or restarting the live stack. | Frontend 681/681 and media backend 87/87 passed; lint/build/diff check passed. Live storage and engine were not changed. |

## Decisions made during implementation

1. **Continuation and recovery:** Home is the default landing; hidden editors do not auto-restore a latest project. Users continue saved projects from Home/Projects or the resume action. Studio updates the active-project pointer after explicit activation; background draft recovery does not. A failed resume does not clear the pointer; deleting that project does.
2. **Recent ordering:** Home makes an independent unfiltered request and orders its result by `updatedAt` descending before selecting four. Projects search/filter state cannot change Home recents.
3. **Sample insertion:** samples require an explicit button action. The shared Khmer sample text is reused; English text is also provided. Existing scripts, saved projects, takes/audio, active synthesis, and recoverable drafts block insertion with a status message.
4. **Navigation scope:** Home has exactly two primary cards and Create navigation has exactly two functions. Translation/dubbing are not Home destinations; Projects may still display and reopen existing dubbing work.

## Verification evidence

- `npm test`: **681 passed, 0 failed**.
- `npm run build`: passed; the existing Vite large-main-chunk advisory remains. `npm run lint` and `git diff --check` passed.
- `media/.venv/bin/pytest -q tests`: **87 passed** with one upstream Starlette/httpx deprecation warning.
- A loopback Vite preview showed Home at **1024, 1280, 1440, and 1920 CSS px**, in light and dark color schemes. Every tested width had exactly two creation cards and no horizontal document overflow. At 1024 px the sidebar began collapsed; keyboard Tab showed a 2 px focus outline on interactive controls, and Escape closed the opened sidebar while focus stayed on its toggle.
- The preview's local services were offline, so readiness showed the offline state. No project or sample was created; the live storage/engine stack was not restarted. No palette, schema, React version, or Phase 4 work was changed.

**Definition of done:** implementation and automated acceptance checks are complete. Phase 4 is preserved as previously committed work. The Phase 1–3 acceptance corrections and documentation remain unstaged and uncommitted.
