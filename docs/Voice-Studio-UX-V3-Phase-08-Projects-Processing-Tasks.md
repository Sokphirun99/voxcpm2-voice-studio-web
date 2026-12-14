# Voice Studio — UX V3 Phase 08: Projects & Processing Tasks

**Document:** Product design specification (PDS), engineering plan and acceptance contract  
**Date:** 2026-12-04  
**Repository:** https://github.com/Sokphirun99/voxcpm2-voice-studio-web  
**Integration branch:** `stage-phirun`  
**Reviewed baseline:** `1dceffaa005ddf1fb4da1e1342c043e0d38af7f1`  
**Status:** Ready for implementation; not implemented by this document.  
**Estimated effort:** 5–10 working days, subject to characterization, storage contracts, and available isolated services. No delivery commitment is implied.

## 1. Purpose and scope

Make existing projects and processing tasks trustworthy, discoverable and recoverable. Users must be able to find and reopen their work, understand what is saved, monitor processing, stop supported jobs, retry failed items, and recover after an interruption without losing reviewed content or completed assets. Phase 08 is an incremental reliability and UX phase, not a new project manager, worker platform, cloud service or architecture rewrite.

### 1.1 Preserve existing decisions

- React 19, Vite, existing color palette and local-first deployment; retain existing models, engines, media/storage APIs and dependency conventions.
- Exactly two primary Home creation workflows: Create audio and Create subtitles. Dubbing remains inside the existing media workspace; legacy dubbing project records remain supported.
- Existing authoritative project/cue and TTS controllers; Zustand remains scoped to playback. Do not create a second global job or project store.
- Phase 05 voice deletion fail-closed checks, including speakerVoiceMap, voiceOverrideId, generated takes, soft-deleted/local-only records, active snapshots and recovery drafts.
- Phase 06 durable ordinary/conflict recovery, authoritative reads/writes where required, media fingerprints, source preservation and hydration, revision checks and translation safeguards.
- Phase 07 explicit voice override provenance, full-dialogue versus explicit selected scope, timing checks, asynchronous export protection, existing WAV/MP4/subtitle exports and history.
- Retain all IDs, asset relationships, language settings, user edits, generated take history and project schema compatibility. No destructive migration, upstream engine edit, unnecessary dependency or unapproved cleanup.

### 1.2 Baseline evidence

The latest Phase 07 acceptance record reports 767 JavaScript tests, 87 Python tests, lint over 240 files, 135 source modules / 413 relative import edges, no detected static cycles or forbidden layer imports, and build 1,084.90 kB minified / 312.15 kB gzip. These are repository-reported results, not independently rerun here. Re-establish the baseline before changes. Prior real-media tests used short synthetic English/Khmer fixtures; full long-video/device performance and real VoiceOver remain unverified.

Existing functionality includes Projects search/type filters, create/rename/duplicate/delete dialogs, Home recents, durable job records and item progress, cancel/retry/interrupted recovery, artifact lists, worker heartbeat and job ownership, foreground job registration, background executors and job history. Reuse them. Do not implement a parallel queue.

### 1.3 Source-backed investigation priorities

All paths below refer to the pinned baseline. Confirm with characterization tests before changing behavior.

| Priority | Source | Risk / investigation |
|---|---|---|
| P1 | `web/src/presentation/hooks/useProductionJobs.js`, around 188–226 | `saveProjectMutationWithRetry` reads a snapshot, applies a callback and retries on 409. Rebuilding a mutation from a fresh revision is necessary but insufficient when the job's original input is stale; authoritative reads and semantic preconditions are needed. |
| P1 | same, around 343–436 | Background subtitle synthesis attaches a take and translation maps text by cue ID; confirm source text, translation freshness, target language, speaker/cue override, current project/media and deletion state before applying results. Preserve manual corrections. |
| P1 | same, around 579–619 | Background dubbed export uploads an artifact and records history after a gateway response. Audit post-response cancellation, job ownership, immutable export input identity, stale history and parity with Phase 07 foreground validation. |
| P1 | `web/src/presentation/hooks/useProjects.js`, around 263–344 | Rename, duplicate and delete use existing repository operations; verify coordination with active unsaved editors, authoritative revisions, pending processing and recovery. Do not claim a defect until reproduced. |
| P2 | same, around 99–118 | List query requests a fixed page at offset zero and consumes only items. Provide complete navigation through results while keeping search/filter and Home recents independent. |
| P2 | `web/src/presentation/hooks/useProductionJobs.js` (~1,193 physical lines), `web/src/domain/productionJobs.js` (~1,315 physical lines) | Review responsibilities and measured complexity. Existing domain status transitions and worker limits must remain authoritative. |
| P2 | Phase 07 performance record | 5,000 synthetic cues produced 316,777 DOM nodes, ~103 MiB used heap and 3.53 s import/render. Treat as a profiling baseline, not a speed guarantee. |

## 2. Product experience

### 2.1 Projects workspace

Use the current visual system. Keep the existing navigation and component conventions. The primary action is New project; a user can continue the existing editor, find saved work, or recover work from supported storage. Distinguish empty library, zero matching results, loading, offline cached results, local-only records, storage errors and deleted/recoverable records. Do not claim cached inventory is complete.

Recommended layout: heading and create action; search, type/status filters and sort; project list/cards with title, type, last saved time, save/recovery state and active processing summary; pagination or load more; contextual actions (Open, Rename, Duplicate, Delete/Restore where supported). Use accessible action menus if space is constrained. Keep Home recents independent of Projects filters. Do not add an independent Dubbing creation workflow; retain compatibility with legacy type values.

### 2.2 Batch Jobs / processing tasks workspace

Keep existing workspace ID and routes. A friendlier visible label such as Processing tasks is optional; retain accessible names and navigation compatibility, and avoid unnecessary terminology churn. Show summary counts for active, needs attention and completed tasks. Every row/card should expose meaningful job type/title, project, state, actual progress, last update, completed/failed/remaining items, and an appropriate next action. Details expand on demand (items, artifacts, errors, retry reason). No fake percentages or indefinite silent spinners. Distinguish queued from running, cancellation requested from cancelled, interrupted from failed, completed from merely generated, and offline/unverified from empty.

Do not imply work runs while the app/browser is closed. Audit actual worker lifetime: if current jobs are browser-owned, describe that honestly, preserve durable checkpoint records, and support recovery upon reopening. Unattended OS/cloud background processing is outside this phase.

## 3. Functional requirements

### 8.0 — Audit and characterization

1. Read AGENTS.md, original roadmap, Phases 05–07 acceptance records, architecture standards and this PDS. Inventory project CRUD, source/asset storage, job types, job transitions, ownership, foreground/background integration, repository fallback behavior, retry, reconciliation and cleanup. Identify contracts used by TTS/subtitle/dubbing.
2. Record baseline tests, lint/build, architecture checks, physical lines, callable lengths, CC and documented cognitive proxy. Use reproducible measurement methods, not arbitrary file-size limits. Capture current empty/loading/error views and job scenarios with synthetic data.
3. Add characterization tests for the confirmed gaps. Log actual outcomes and blockers. Prioritize data safety before cosmetic changes.

### 8.1 — Complete, usable project discovery

- Implement complete paginated discovery using existing repository list contract. Preserve search/filter/sort when refreshing and when returning from an editor. Use stable ordering with deterministic tie-breaks; deduplicate by ID. Keep request sequence guards and reject stale responses after search changes. Display accurate totals only when confirmed, and indicate incomplete cached results. No assumption that the first page contains all records.
- Support title search including Khmer Unicode; reuse existing normalization and do not destructively transform titles. Add useful existing type/status/sort choices only where supported. Do not request every full project snapshot merely to render a list.
- Show independent Home recents and last active project; refresh after confirmed changes. Provide clear no-results, empty, loading, offline and error states with actionable retry. Preserve current results on transient errors where safe.
- Verify keyboard navigation, focus restoration, labels, responsive layout, both themes and status text in addition to color.

### 8.2 — Safe project lifecycle

- Create/open: use existing transition coordinator; flush dirty editors and preserve source media/drafts first, abort transition on failed preservation. Fetch authoritative target after required flush; distinguish local-only browsing from operations that need server confirmation. Prevent overlapping transitions and stale callbacks. Clean projects must not receive needless revision bumps.
- Rename: use revision-aware targeted updates; preserve content, IDs, assets and timestamps according to existing semantics. If the active project has unsaved edits, coordinate with editor/autosave rather than saving an unrelated stale snapshot. Explicitly handle conflicts and offline behavior.
- Duplicate: create independent ID and revision; preserve source/take references only according to current repository ownership contract. Explain copied contents; do not copy active worker leases or job identity. Verify original and copy remain independently editable. If sharing asset IDs is supported, ensure neither deletion invalidates the other; otherwise use supported copy semantics. Require confirmed result before navigating or claiming success.
- Delete: use existing soft-delete semantics if available, never silently hard-delete. Confirm named project and impact; block or explicitly coordinate active jobs and unsaved work before deletion. Do not discard drafts, orphan assets or allow stale workers to resurrect deleted projects. Add restore/trash UI only if the current storage API supports it or a small backward-compatible change is justified and tested; otherwise document limitation. Permanent purge/bulk destructive cleanup is out of scope.
- Recovery: preserve ordinary and conflict copies independently; require durable readback or authoritative copy confirmation for destructive transitions. Test concurrent updates and stale local drafts, including storage unavailable/quota. Do not silently resolve conflicts with stale whole-snapshot overwrites.

### 8.3 — Task status and user actions

- Reuse `JOB_STATUS`, existing allowed transition graph, item statuses and job progress computation in `domain/productionJobs.js`. Do not store contradictory duplicated UI status. Derive labels, permitted actions and counts from authoritative state.
- Render real per-item progress with truthful total and completed counts; where no measurable progress exists use an indeterminate state and descriptive phase. A completed artifact means persistence succeeded or is explicitly marked unpersisted, not merely model inference returned.
- Open project via existing guarded coordinator. Show missing/deleted-project or unavailable-artifact states with remedies rather than dead-end buttons. Preserve historical records; do not attach an unrelated current project.
- Cancellation, retry, retry interrupted and history removal must reflect allowed state transitions. Add confirmation for history cleanup and explain it does not delete project content or required media. Do not allow removal of active work or recoverable records by accident. Render concise actionable errors, with technical detail on demand; never leak secrets, paths containing unnecessary private data, or full scripts in diagnostic logs.

### 8.4 — Durable job execution

- Existing job types include TTS and subtitle voiceover, subtitle translation/extraction and video exports. Inventory actual registered types; preserve all supported handlers. Use one shared worker/controller, existing job repository, server transitions and bounded concurrency. Do not launch a second worker from hidden workspace mounting. Keep default concurrency conservative for local hardware; no speculative parallel inference.
- Worker ownership: use server-validated claims, worker session IDs, heartbeat and legal transitions. Prevent two tabs from both running one item. Verify stale worker takeover, late response from old owner, heartbeat failure, cancellation races, and duplicate claims. Existing heartbeat interval/staleness threshold and caps are starting contracts, not arbitrary values to change.
- Persist completed item outputs, item input signature, job checkpoint and artifact references using supported APIs. Make retries idempotent at commit boundaries. Reuse only matching, verifiable assets, never only a completed label; when an artifact is missing, report it and regenerate only when safe. Explicitly handle partial success: if asset saved but item/project update fails, retain recoverable artifact and reconcile before rerun. Do not invent exactly-once distributed execution guarantees.
- Check cancellation and worker ownership before expensive requests, after each await that changes external state, and before attach/download/history/item completion. A cancellation request is not terminal until confirmed. Preserve completed work; never start another item after confirmed cancellation. Abort signals alone do not prove remote compute stopped.
- Enforce current limits and show actionable errors before queue creation if exceeding them. Baseline constants include MAX_STORED_JOBS=100, MAX_ACTIVE_QUEUED_JOBS=25, MAX_JOB_ITEMS=500; audit real server behavior and do not increase without evidence. Large jobs beyond a supported limit may be explicitly divided only if parent/child progress and retry semantics can be maintained without introducing another queue; otherwise communicate limit.

### 8.5 — Project/job consistency (highest priority)

Define immutable job-input identity (project ID, source fingerprint/asset ID where relevant, cue/segment ID, original/reviewed text and revision or semantic signature, source/target/speech language, voice override/speaker mapping/anchor/seed and pronunciation settings where relevant, timing/export scope/mix/subtitle options and active take identities). Store only the metadata needed to validate the actual executor. Reuse existing signature/validation functions rather than duplicate Phase 07 rules. Avoid exposing data in logs.

For every background project-writing job, establish explicit preconditions at enqueue/start/retry and again before each irreversible commit. Retrieve authoritative project state for safety-critical mutations. If an unrelated edit changes revision, a bounded retry may reapply a targeted mutation only after rechecking semantic input and current ownership. If target content/settings changed, project is deleted, or storage cannot verify state, fail closed: do not overwrite reviewed work, do not report success, retain legitimate completed artifacts and show regenerate/review guidance. Use expectedRevision for the actual write; never merely change revision number on an old snapshot. Check operation success response/identity and project revision. Server enforcement is required for invariants that cannot be guaranteed by client checks alone; document cross-tab limits.

Specific cases:

- TTS and subtitle voiceover: compare current text, selected language, voice intent and relevant synthesis configuration. Reuse Phase 07 explicit override and current take signature rules. A missing profile is an actionable error; never silently substitute default. Do not attach stale takes or change user-selected take unexpectedly. Preserve other cues, take history and current editor state.
- Translation: compare source text, target/source language, terminology and existing reviewed translation provenance. Apply only the target cue if still valid, update freshness metadata using existing domain rules, and preserve manual edits. Missing/empty result must not become successful translation. Stale results may be retained as detached artifacts only where existing supported semantics permit it.
- Extraction: verify source identity and transcript revision; do not replace existing reviewed transcript without the Phase 06 explicit confirmation/authorization contract. Re-linking must be non-destructive. Handle expired media-job IDs via existing durable source rehydration; do not silently re-transcribe to recover an export.
- Video burn/dub: reuse domain/subtitleDubExport validation where applicable (full or explicit selected scope, fresh translations, timing, clip coverage, mix, output format). Capture request identity, confirm current source/project/takes/settings, check cancellation and worker ownership after gateway result and asset persistence. Attach history only after validated durable output; stale/cancelled jobs must not record success. Separate retained historical outputs from current-editor output. Do not silently ignore missing clips or truncate speech.
- Foreground/background synchronization: active editor never replaced by background snapshot while dirty. Use existing revision-conflict recovery, targeted synchronization, or a clear notification/reopen action. Deduplicate completion events. Job progress and editor save state are distinct.

### 8.6 — Restart, interruption, and storage failure recovery

- Recover jobs from durable server records after reload and service restart; detect stale ownership with existing heartbeat contract. Do not mark another live tab's job interrupted. Offer supported resume/retry with explicit remaining work and missing prerequisites. Do not promise execution while app is closed.
- Restore project references and completed artifacts after reload. Use authoritative inventory where needed and validate identity/availability before reusing assets. Handle storage/media/model offline, expired sessions, missing assets and unavailable voice profiles. Keep user's unsaved local edits and preserved conflict copies.
- Poll with bounded, lifecycle-aware timers, in-flight guards and stale-response protection; do not multiply polling by mounting hidden workspaces or changing filters. Backoff on failures where appropriate. Clean up timers, controllers, subscriptions and object URLs. Use deterministic fake clocks for tests.
- Preserve ordinary cached browsing during outages, but prevent cache fallback from being treated as authoritative job claim, destructive write or durable recovery. Test process crash between each persistence step. No direct storage-file cleanup of real user data.

### 8.7 — Architecture and algorithms

Keep existing architecture (domain/data/presentation/server) and contracts. Plan cohesive extractions only after audit. The following are proposed boundaries, not required filenames:

- Project discovery/query state, project mutations and existing guarded transitions.
- Job lifecycle coordinator (claim/run/heartbeat/stop/reconcile), job-type executors (TTS, subtitle voice, translation, extraction, video), artifact persistence/commit reconciliation, pure input/commit validation and progress presentation.
- Keep domain state-transition rules pure and framework-independent; use existing ports/adapters for HTTP/storage/AI. Keep server-only implementations outside frontend imports. One owner for project content and one shared job coordinator; no competing stores.
- Prioritize `useProductionJobs.js` and `productionJobs.js`; extract high-risk lifecycle responsibilities from `useSubtitleVoiceover.js` only where shared job/export behavior benefits. Avoid unrelated TTS or UI rewrites. Use explicit lifecycle invariants, guard clauses and testable pure functions. Avoid mechanical file splitting, speculative memoization or excessive abstraction.
- Use Set/Map indexes for repeated ID lookups where workload demonstrates benefit, stable ordering, bounded batches and pagination, and deduplicated network requests. Keep existing timing semantics and Khmer text. Measure before/after with identical workloads including map construction, dense/sparse cases, render and heap where feasible.
- Evaluate virtualizing the 5,000-cue list only if it can be isolated safely within this phase; otherwise document a specific Phase 09 follow-up. Preserve keyboard focus, selected cue, scroll-to-cue, editing, undo and accessibility. Do not hide rows from accessibility without a viable interaction strategy. Profile playback subscriptions and job history rendering; do not claim a speedup without measurements.
- Run `npm run check:architecture` throughout. It checks relative static imports, not all runtime or package dependencies. Record file/function lengths, CC, local cognitive proxy, dependency direction and remaining debt; aim to reduce complexity in touched high-risk paths rather than total LOC. Commit reproducible measurement script if safe, or document exact procedure. Do not weaken checks or tests.

### 8.8 — Acceptance and evidence

Full regression, isolated browser testing and actual local-service smoke tests. Record which checks are unit, integration, mock, actual inference/media, manual or blocked. Do not treat passing tests as proof of all runtime cases. Use authorized built-in voice profiles and synthetic fixtures only; do not modify shared services or real user projects. Clean up only identified disposable fixtures via supported APIs, report anything left behind.

## 4. File-by-file implementation guide

All paths relative to repository root; inspect actual tree before editing. Preserve public exports and current test contracts.

| Existing file | Phase 08 responsibility |
|---|---|
| `web/src/presentation/components/ProjectsWorkspace.jsx` | Discovery, paging, statuses, safe action dialogs, empty/error/offline and focus behavior |
| `web/src/presentation/hooks/useProjects.js` | Query state, stable requests, CRUD orchestration, authoritative confirmation; extract where justified |
| `web/src/presentation/projectTransitions.js` | Reuse guarded switch/new/reopen contracts; no duplicate coordinator |
| `web/src/presentation/components/Studio.jsx` | Shared job ownership and editor-safe synchronization; Home/Projects/Jobs consistency |
| `web/src/presentation/components/BatchJobsWorkspace.jsx` | Real status/progress, details, contextual actions, failure/recovery UI |
| `web/src/presentation/hooks/useProductionJobs.js` | Lifecycle, job executors, semantic preconditions, cancellation/ownership checks, reconciliation; incremental decomposition |
| `web/src/domain/productionJobs.js` | Authoritative state graph, progress, limits, immutable inputs and pure validation |
| `web/src/domain/projects.js`, `projectSegments.js`, `projectRecovery.js` | Preserve serialization, revision safety, voice references and project invariants |
| `web/src/domain/subtitleTts.js`, `subtitleVoiceAssignment.js`, `subtitleDubExport.js` | Reuse Phase 07 generation/assignment/translation/export rules |
| `web/src/presentation/hooks/useSubtitleVoiceover.js`, `useSubtitleDubExport.js` | Share safe job lifecycle rules only where needed; preserve foreground interfaces |
| `web/src/presentation/hooks/useProjectAutosave.js`, `useProjectConflictResolution.js`, `useProjectRecovery.js` | Preserve durable independent recovery and conflict handling; avoid unnecessary saves |
| `web/src/data/httpProjectRepository.js`, `httpJobRepository.js`, `projectRecoveryStorage.js` | Authoritative operations, pagination contract, typed failure handling and durable storage |
| `web/src/domain/ports.js` | Additive compatible contract updates only when justified |
| `web/server/projectRoutes.js`, `projectStore.js`, actual existing job routes/store | Server-side optimistic concurrency and worker invariants where required; no parallel storage service |
| `web/src/presentation/styles/studio.css` and existing styles | Reuse palette, responsive and accessible layouts |
| `web/tests/domain`, `data`, `server`, `integration`, `presentation` | Characterization and regression tests at correct boundaries |

## 5. Acceptance matrix (42 scenarios)

Mark each Pass / Fail / Partial / Blocked with exact evidence (test names, command output, fixture IDs where appropriate, screenshots or profiler results). The final release remains separate from acceptance for progression.

| ID | Scenario / expected outcome |
|---|---|
| P8-01 | Home retains exactly two creation workflows; legacy dubbing projects open in media workspace. |
| P8-02 | Project list traverses more than one page without duplicate or omitted IDs on stable dataset. |
| P8-03 | Khmer/English title search and type/sort filters work; empty and no-results states differ. |
| P8-04 | Slow old search/page response cannot replace current results. |
| P8-05 | Home recents unaffected by Projects filters; confirmed project change refreshes both. |
| P8-06 | Offline cached list is explicitly incomplete/unverified; failure is not empty success. |
| P8-07 | New project and switching preserve unsaved source/media/drafts; failed save blocks destructive switch. |
| P8-08 | Reopen unchanged active project does not advance revision unnecessarily. |
| P8-09 | Rename active dirty project and concurrent rename preserve newer content or report conflict. |
| P8-10 | Duplicate project has unique ID/revision, preserves expected asset/take references and no copied worker ownership. |
| P8-11 | Original/copy edits are independent; deletion cannot break shared assets or unrelated project. |
| P8-12 | Cancel deletion leaves all records unchanged; soft-delete and restore tested where supported. |
| P8-13 | Active jobs and unsaved editors prevent or safely coordinate project deletion; late worker cannot resurrect it. |
| P8-14 | Ordinary and conflict drafts independently recoverable after reload, including unavailable/quota-limited storage. |
| P8-15 | Task UI displays truthful queued/running/cancelling/interrupted/failed/completed states and counts. |
| P8-16 | Job details show actual item status/artifacts and actionable errors; no fake percent. |
| P8-17 | Open linked project uses guard; missing/deleted project/artifact handled visibly. |
| P8-18 | Queue limits enforced with actionable errors; no silent dropped items. |
| P8-19 | Two tabs claim same job: only valid owner can execute/commit; stale owner rejected. |
| P8-20 | Live worker heartbeat not interrupted by another tab; stale lease recovered after threshold. |
| P8-21 | Cancel queued job; no inference invoked. |
| P8-22 | Cancel running job; completed items retained, no later items start, no late commit. |
| P8-23 | Partial failure/retry reuses only matching durable completed artifacts. |
| P8-24 | Asset upload succeeds but project/item write fails: recover/reconcile without duplicate attachment or false completion. |
| P8-25 | Missing/corrupt artifact or unavailable voice produces explicit remedy; no silent default substitution. |
| P8-26 | TTS edit during delayed synthesis prevents stale attachment while preserving current text. |
| P8-27 | Subtitle voice override, speaker assignment or language changes during synthesis prevent obsolete take attachment. |
| P8-28 | Source/target/terminology change or manual translation edit during delayed translation prevents overwrite. |
| P8-29 | Background extraction cannot replace reviewed cues without valid explicit authorization; source change rejected. |
| P8-30 | Background MP4 rejects missing/stale translation, invalid timing, incomplete scope and missing assets using shared validation. |
| P8-31 | Delayed export after cancellation, ownership loss, source/project/settings change or deletion produces no success history. |
| P8-32 | Unrelated revision conflict allows only semantically valid targeted mutation with revalidation; otherwise preserves both versions. |
| P8-33 | Dirty active editor receives safe notification/conflict recovery rather than remote replacement. |
| P8-34 | Reload/restart restores durable job state, completed outputs and remaining work; no claim of closed-app execution. |
| P8-35 | Storage/media/model outage and expired media job recover through supported APIs or fail closed with remedy. |
| P8-36 | Clear terminal history preserves active jobs, recoverable work and project assets; confirm scope. |
| P8-37 | Voice deletion guard still blocks speaker-only, cue overrides, generated takes, local-only/deleted/draft/current references. |
| P8-38 | No duplicate workers, overlapping polls, leaked timers or object URLs across mount/unmount/filter changes. |
| P8-39 | Profile representative large project/job fixtures and compare before/after metrics; document long-media limits. |
| P8-40 | Light/dark desktop widths 1024/1280/1440/1920, keyboard-only create/open/retry/cancel/recover tasks and focus; real VoiceOver where available. |
| P8-41 | Real local synthetic Khmer/English job, interruption/retry/reopen and actual WAV/MP4 export verified with FFprobe/FFmpeg where services available. |
| P8-42 | Full regression, lint, architecture, build, git diff checks pass; documentation, actual metrics and known limitations recorded. |

## 6. Verification commands and evidence rules

Run from the repository root using the existing supported environment (do not upgrade dependencies just for this review):

```sh
git status --short --branch
git rev-parse HEAD
(cd web && npm test)
(cd web && npm run lint)
(cd web && npm run check:architecture)
(cd web && npm run build)
(cd media && .venv/bin/pytest -q tests)
git diff --check
```

Use targeted tests before each extraction and full suites after major slices. Existing tests include `projectSwitching.test.js`, `useProjectAutosave.test.js`, `projectRecovery.test.js`, `projectsWorkspace.test.js`, `batchJobsWorkspace.test.js`, `batchJobsPersistence.test.js`, `uxV3ProjectPreservation.test.js`, `jobApi.test.js`, `jobStore.test.js`, `projectApi.test.js`, `projectStore.test.js`, `httpJobRepository.test.js`, `subtitleDubExportSafety.test.js` and `useCases.test.js`. Add focused server/domain and mounted regressions for semantic stale-write, worker lease, cancellation, paging and recovery. Mock gateway responses for deterministic races, use actual isolated services for real media tests; label each clearly. Test local service health using existing supported read-only commands if needed. Never restart shared services, download models or alter user data without approval. If services/VoiceOver are unavailable, mark blocked and state exact reason.

Profile with repeatable synthetic datasets within supported limits, e.g. multiple pages of project summaries, jobs with up to supported item cap, and 1,000/5,000 cue editor workloads. Use same runtime, fixtures, warmups, median runs and metric definitions. Measure import/render, task interactions, DOM nodes, heap, request counts and key pure helper performance as appropriate. No blanket speed target or claim from a single synthetic timing. FFprobe stream/container metadata and full FFmpeg decode are required for real output evidence; subjective voice quality and long-video behavior remain distinct checks.

## 7. Required documents and delivery gates

Create/update `docs/UX-V3-PHASE8-PLAN.md` and `docs/Voice-Studio-UX-V3-Phase-8-Acceptance.md`. Update existing `docs/architecture/ARCHITECTURE-AUDIT.md`, `SYSTEM-ARCHITECTURE.md`, `CODE-QUALITY-STANDARDS.md`, `REFACTORING-REPORT.md` only for actual changes. Add an ADR if ownership or commit semantics materially change. Include baseline/current commit, actual changed files, test totals and commands, before/after complexity, dependency graph, algorithm measurements, 42-row acceptance matrix, live vs mock evidence, blockers and cleanup status. Preserve original PDS unchanged. Record unresolved release checks in backlog with priority, owner/recommended phase and reproduction steps. No invented metrics.

**Definition of done for progression:** confirmed P1 stale-write/ownership/data-loss hazards fixed and regression tested; existing phases preserved; project and job workflows reliable with explicit failure/recovery paths; full applicable suites/lint/build/architecture checks pass; actual evidence and remaining debt documented. Blockers that prevent validating critical invariants require conditional acceptance, not a pass. VoiceOver, subjective voice quality and full long-media/device validation can remain explicit release gates if not available. Do not begin Phase 09 or release automatically. Owner approves progression after review.

## 8. Implementation prompt (copy into Codex or OpenCode)

Act as a senior software architect, React engineer, distributed-state/reliability engineer, audio/media engineer and software quality engineer. Repository `Sokphirun99/voxcpm2-voice-studio-web`, branch `stage-phirun`, reviewed baseline `1dceffa`.

Read AGENTS.md, the UX V3 roadmap, the Phase 05–07 acceptance records, existing architecture documents and `docs/Voice-Studio-UX-V3-Phase-08-Projects-Processing-Tasks.md` in full. Inspect current HEAD and preserve any newer accepted work; do not reset the branch to the reviewed baseline.

Implement Phase 08 incrementally in the specified order. Establish baseline and characterization tests, fix background job stale-write/ownership/cancellation safety first, then improve project discovery/lifecycle and processing-task UX, checkpoint/retry/restart recovery, and targeted architecture/performance work. Reuse the existing job queue, state transitions, repositories, media services and project coordinator. Validate semantic job-input identity before and after asynchronous operations and before every project/history commit; use authoritative state and expected revisions where necessary. Preserve completed assets and local edits, never silently overwrite or resurrect projects. Reuse Phase 07 voice and export validation. Do not represent browser-owned processing as unattended background execution.

Review `useProductionJobs.js`, `productionJobs.js`, `useProjects.js`, `BatchJobsWorkspace.jsx` and related modules; extract cohesive responsibilities with regression tests and documented before/after measurements. Keep one authoritative owner for each state, avoid duplicate controllers, and preserve existing ports and UI behavior. Preserve React 19, Vite, colors, engines, exactly two Home creation workflows, scoped Zustand playback, all accepted Phase 01–07 features, durable recovery and strict voice reference protection. No unrelated features, destructive migrations, new frameworks, unnecessary dependencies, upstream engine edits or weakened checks.

Complete all 42 acceptance scenarios with actual evidence. Run full JS and Python suites, lint, architecture check, production build and git diff check. Verify real local synthetic media/job flows when available, distinguish mock tests and blocked checks, and use only isolated data. Update the required Phase 08 plan, acceptance record and relevant architecture documentation. Provide a concise implementation report with test results, source changes, metrics, limitations and deferred debt. Stop after Phase 08 acceptance review. Do not commit, push, deploy or begin Phase 09 without owner authorization.
