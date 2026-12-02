# UX V3 Phase 3 — Home and onboarding plan

**Branch:** `stage-phirun` only. **Status:** implemented and validated; Phase 3 changes are uncommitted. No separate branch, worktree, commit, push, or deployment was used.

## Goal and approved scope

Give first-time and returning creators a useful starting screen without changing existing speech/media processing or storage architecture. The user's clarification supersedes the four-card proposal in the staged roadmap PDS (`docs/Voice-Studio-UX-V3-Roadmap-PDS.md`, Phase 3 item 1): **Home has exactly two primary creation cards: Create audio and Create subtitles.** Translation and dubbing remain within the existing media workflow and saved projects, not separate Home cards or sidebar destinations. Do not edit the staged PDS as part of planning.

Acceptance: each card opens its existing editor in one action; Home shows truthful readiness and recent projects; a recent TTS, subtitle, or dubbing project opens in the correct existing controller; optional samples/guide never replace existing text or media without consent; first-time and returning empty states are distinct; keyboard and compact-layout navigation work; active jobs and unsaved edits survive visits to Home.

## Current state and risks

- The registry now defaults to Home. `Studio.jsx` keeps the TTS and media controllers mounted, and the existing hooks still auto-restore the latest project in the background. This behavior was retained after reopen tests proved existing users rely on it. Home also offers recent projects and a “Resume your last project” action; neither creates a project.
- `ProjectsWorkspace.jsx` owns the shared project-list controller. Home receives its loaded/loading/error state and refresh action rather than making a duplicate list request or adding a storage format. Existing create/rename/delete behavior and dubbing project support remain intact.
- `Studio.jsx` passes the existing `useOfflineReadiness` state to Home. Offline readiness is informational; both workflow cards remain usable.
- Switching to Home flushes dirty editor autosaves before refreshing recents. Project opening continues through `openWorkspaceProject` and the mounted existing controllers. Recovery prompts stay in their editor and samples are rejected when there is a script, saved project, generated output, busy synthesis, or recoverable draft.

## Ordered slices

| # | Outcome and files | Verification and rollback |
|---|---|---|
| 1 — Complete | Add supported `home` ID, sidebar entry, and default landing. Keep Create limited to the two approved workflows. | Registry, SSR and mounted tests cover active state, compact collapse/focus, switching during processing, and returning to the same editor. |
| 2 — Complete | Add Home with two accessible creation cards, Khmer/English sample actions, readiness, and optional guide. Cards navigate to existing mounted editors; they do not create an empty project. | Mounted tests verify only two cards, workflow callbacks, and no project creation. Sample guards cover saved, busy, generated, existing-script, and recoverable work. |
| 3 — Complete | Share ProjectsWorkspace's existing list and refresh action; display recent projects, loading/error/empty states, and explicit last-project resume. | Mounted tests cover loaded recent state, refresh, opening a recent project, and resume callback; existing tests cover TTS/subtitle/dubbing routing. |
| 4 — Complete | Preserve autosave/recovery and readiness; add responsive Home styles and keyboard-focus treatment. | Browser review at 819 CSS px; keyboard sidebar Escape/focus check; Lighthouse accessibility score 100. Desktop-width visual review remains unverified because the connected browser could not be resized. |
| 5 — Complete | Run full suite, build, lint, diff check, and inspect browser output without creating real projects or restarting the live stack. | All commands passed; no live storage or engine changes. |

## Decisions made during implementation

1. **Restoration:** Home is the default landing, but the editor hooks' existing latest-project restore remains enabled. Home also shows the last active project when it is not in the four recent entries. A failed resume does not clear the saved pointer; only the existing delete flow clears it.
2. **Recent ordering:** project repository already returns results newest-first; Home shows the first four without changing repository semantics.
3. **Sample insertion:** samples require an explicit button action. The shared Khmer sample text is reused; English text is also provided. Existing scripts, saved projects, takes/audio, active synthesis, and recoverable drafts block insertion with a status message.
4. **Navigation scope:** Home has exactly two primary cards and Create navigation has exactly two functions. Translation/dubbing are not Home destinations; Projects may still display and reopen existing dubbing work.

## Verification evidence

- `npm test`: **666 passed, 0 failed**.
- `npm run build`: passed; existing Vite advisory remains for the ~979 kB main chunk.
- `npm run lint`: passed (204 files). `git diff --check`: passed.
- Browser at **819 × 914 CSS px** showed Home as the active default, exactly two Create cards, recent projects, local readiness, samples and optional guide. The storage/model services returned HTTP 502 in this isolated preview; readiness showed the offline state. No projects or samples were created during browser review.
- Sidebar inspection confirmed Create contains only Text to speech and Video to subtitle. Escape closed the sidebar and restored focus to its toggle. Lighthouse: **Accessibility 100%, Best Practices 100%**. Remaining SEO warnings (missing meta description and robots.txt) are outside this local application phase.
- No desktop-width visual inspection was possible with the connected browser's fixed viewport. No palette, AI engine, storage schema, React framework, or live user project data was changed. The live app/storage stack was not restarted.

**Definition of done:** implementation and automated acceptance checks are complete. Phase 4 should wait for Phase 3 review. This change set is not committed.
