# Phase 5 — Voice Library implementation plan

## Goal and acceptance criteria

Implement the Phase 5 scope in `docs/Voice-Studio-UX-V3-Roadmap-PDS.md` without replacing existing voice flows or introducing a second catalog.

- Add an implemented **My Voices** workspace in the existing Library navigation group.
- Reuse the shared voice catalog, preferences, preview synthesis, create form, repositories, and anchors. Keep quick selection in Text to Speech and dubbing.
- Show existing profile name, category, speaking style/description, and whether a reference or generated voice lock is saved. Previews remain on-demand Khmer/English synthesis; do not invent per-profile language tags or imply prerecorded samples.
- Explain authorized reference use and the existing first-generation consistency behavior.
- Confirm reset and delete consequences. Block profile deletion while any saved or recoverable project, or current unsaved editor snapshot, references the profile. If reference verification fails, retain the profile and show an actionable error.
- Preserve existing IDs, persistence schemas, Home’s two creation workflows, project content, and all current quick-selection behaviors.

## Baseline at planning time

- `VoiceLibrary.jsx` already provides search, source/category filters, favorites, generated Khmer/English previews, profile creation with an authorization note, and select/reset/delete actions.
- `useVoiceLibrary.js`, the local/HTTP voice repositories, and `useVoiceAnchors.js` already provide the shared catalog, persistence, favorites, and samples.
- `Studio.jsx` owns shared character selection and keeps TTS and media editors mounted. `workspaceRegistry.js` currently has no `voices` destination.
- `useCharacterActions.js` currently deletes a custom profile before removing its anchor and does not inspect saved projects. Reset and delete are immediate.
- Project list summaries omit payload details. The project API currently filters soft-deleted projects from list queries and does not expose the existing store-level `includeDeleted` option through its routes.
- Rename and per-profile language metadata are not currently supported; this increment will not add either.

## Risks and decisions

- **Reference integrity:** Project summaries do not include voice IDs. The delete guard must page project summaries, fetch their full snapshots, include soft-deleted projects and local crash-recovery drafts, and inspect live unsaved snapshots from both mounted editors. Bound detail-fetch concurrency. Treat repository errors, malformed drafts, or incomplete pagination as unverifiable and block deletion.
- **List/get compatibility:** Add the optional `includeDeleted` query option to the existing project list/get contract and pass it through the storage route/repository. This is additive, requires no migration, and is limited to the deletion safety check.
- **Metadata accuracy:** The app has no profile-specific language assignment or recorded preview library. Identify Khmer/English as generated preview languages, and derive style/sample state only from saved profile/anchor data.
- **Rollback:** Changes are UI and additive query handling only; no data migration or engine change. Reverting the code restores the previous UI and contracts.

## Work breakdown

| # | Slice | Files/areas | Steps | Verification | Rollback |
|---|---|---|---|---|---|
| 1 | Reference-safe project lookup | `web/src/domain/projects.js`, `web/src/domain/useCases.js`, `web/src/domain/ports.js`, `web/src/data/httpProjectRepository.js`, `web/server/projectRoutes.js`, `web/src/presentation/hooks/useCharacterActions.js`, TTS/media action refs | Add a project voice-reference predicate and paginated lookup; include recoverable projects; expose current persistable editor snapshots; fail closed before remote/local profile deletion. | Unit tests for nested voice IDs, all pages, deleted-project lookup, current unsaved references, and lookup failures; repository/server route tests for `includeDeleted`. | Revert these code changes; no stored data changes. |
| 2 | Dedicated shared Voice Library | `web/src/presentation/workspaceRegistry.js`, `Sidebar.jsx`, `Studio.jsx`, new `VoiceLibraryWorkspace.jsx`, `VoiceLibrary.jsx`, `voiceLibrary.css` | Add `voices` navigation entry and full-page workspace; reuse browse, preview, and create components; keep the TTS modal mounted and operational; show truthful profile metadata and status. | Workspace registry and mounted render/interaction tests; confirm TTS quick selector and subtitle voice catalog still use the same IDs and shared selection. | Revert navigation/workspace changes; no migration. |
| 3 | Safe profile actions and acceptance evidence | `VoiceLibrary.jsx`, `useCharacterActions.js`, shared catalog status wiring, focused presentation tests, this plan | Add explicit confirmation for reset/delete with clear consequences; surface blocked deletion and reset outcomes; record Phase 5 acceptance results. | Test confirmed and cancelled actions, busy states, used-profile block, failed lookup, unreferenced deletion, anchor cleanup; run `npm test`, `npm run lint`, and `npm run build` from `web/`. | Revert UI/action changes; profile/project records remain unchanged by the plan. |

## Dependencies and sequencing

Complete Slice 1 before enabling delete in the dedicated workspace. Slices 2 and 3 can then use the shared catalog/actions. No new package, schema migration, model, engine, or backend storage is planned.

## Rollout

No feature flag or deployment is included. The new workspace is local UI over existing services. Do not start services, modify real user data, push, or deploy as part of this implementation.

## Outcome

Phase 5 implementation and automated acceptance are recorded in [Voice Studio UX V3 — Phase 5 Acceptance Record](./Voice-Studio-UX-V3-Phase-5-Acceptance.md). No deployment, push, engine change, or data migration was performed.

## Definition of done

- Phase 5 acceptance criteria above are covered by focused regression tests.
- Existing quick selection, sample handling, favorites, and preview behaviors remain available.
- Project and unsaved editor references prevent deletion; verification failure is safe.
- Frontend tests, lint, and production build results are recorded alongside the Phase 5 acceptance review.
- No engine files or the pre-existing untracked Phase 4 review document are changed or staged.
