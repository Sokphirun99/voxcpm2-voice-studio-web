# Voice Studio code quality standards

**Scope:** `web/src/` frontend application and its local tests  
**Status:** working standards for Phase 6 and later maintenance

These standards clarify how to extend the existing application. They do not introduce a framework, change lint rules, or override the workspace's Phase 1–6 acceptance gates.

## Dependency direction

- Keep domain rules independent from React, HTTP, storage, file chooser, browser globals, and presentation.
- Let data adapters depend inward on domain contracts/rules; keep presentation out of data adapters.
- Let presentation use domain functions and injected data ports/adapters. Keep web/server implementations outside domain and presentation.
- Construct concrete services at the existing composition root and provide them through the current context.
- Run `cd web && npm run check:architecture` for relative static imports and cycles. The check does not resolve dynamic imports, bare packages, aliases, CSS, or runtime injection; review those changes directly.

## State ownership and public interfaces

- Give each mutable workflow one authoritative owner. Child UI is controlled by its workspace owner; focused hooks coordinate through injected setters/refs.
- Keep project persistence in existing repositories and browser recovery storage. Do not create a second repository or state cache for the same project data.
- Preserve existing public exports, project record envelopes, IDs/revisions, API payloads, voice profiles, asset behavior, and the two Home creation workflows unless the task explicitly changes them.
- Extract a responsibility when it has a clear lifecycle or domain boundary. Do not split files only to make line counts smaller.

## Function size and complexity review

The audit reports physical function span, a branch-count cyclomatic metric, and a documented local cognitive-complexity proxy. Those values are not fully equivalent to an established vendor tool.

- Prefer focused functions below roughly 80 source lines where the responsibility can be isolated without moving state ownership.
- Review functions above CC 10 or cognitive proxy 15 for independent policies, nested outcomes, and test seams.
- Treat functions above 20 decision points, or a component above 500 lines, as explicit review hotspots. They are review prompts, not automatic failures; large controlled workflows can remain cohesive when decomposition would add state or obscure ordering.
- Do not claim a complexity reduction when code merely moves into another file. Report the current function and file metrics after extraction.

## Business rules and duplicate logic

- Put deterministic validation, identity rules, translation staleness, timing, overlap, and mapping decisions in pure domain functions.
- Keep browser/network work in existing data adapters and service gateways. Use presentation hooks for lifecycle coordination, not to redefine domain policy.
- Reuse one rule for a business decision. If two helpers intentionally differ, document the boundary instead of mechanically merging them.
- Preserve deterministic ordering and Unicode-safe Khmer behavior. Use grapheme-aware operations for displayed Khmer characters and avoid code-unit slicing.

## Asynchronous work and resources

- Give asynchronous work an owner and a stale-result guard: abort signal, epoch, request sequence, project ID/revision, or editor change version as appropriate.
- Check the guard after every await that can outlive the selected project/media/editor state and before committing UI state.
- For media exports, capture the exact request and originating project/settings identity; allow explicit one-off preset values, then reject the response if the project, revision-conflict state, cues/takes, or later persisted settings no longer match. Do not download or record history for a cancelled or obsolete response.
- Do not clear or reset state after a failed persistence step. Show the storage/service failure while keeping recoverable content available.
- Treat a server conflict as an explicit branch. Store ordinary autosave drafts separately from unresolved conflict copies; don't use cached/offline data as the authoritative latest revision.
- Release media resources on replacement and unmount: abort requests, invalidate uploads, revoke object URLs, and stop timers/listeners.
- Debounce repeated work only where the existing contract allows it; ensure cleanup flushes or retains dirty changes as required by the project lifecycle.

## Performance and deterministic algorithms

- Measure the actual work before optimizing. Record input shape, size, warm-up, run count, and median or distribution; do not present synthetic helper timings as UI or device performance.
- Use keyed `Map`/`Set` lookups when a batch repeatedly joins by ID. Keep a simple scan for isolated lookups unless profiling demonstrates a hot path.
- Prefer bounded memory work for large media and avoid copies where the existing Blob/file adapter can stream or slice.
- For timing rules, preserve millisecond precision, cue order, edge-touch semantics, overlap policy, and stable output ordering. Add regression tests for each behavioral change.
- Avoid caching mutable state without clear invalidation and ownership.

## Dubbing-specific rules

- Keep subtitle cues and project persistence under the existing `useVideoSubtitles` controller. A new panel or workflow step is not a reason to add another project store.
- Resolve narration text only from the explicitly selected original or reviewed translation. Resolve voice by cue override, then saved speaker mapping, then the selected default; fail visibly if the selected profile is unavailable.
- Include language, text, voice/profile, anchor, and pronunciation inputs in take identity. Reuse only a matching take. Preserve completed assets on cancellation or partial failure, and retry only the missing, failed, stale, or explicitly selected scope.
- Recheck project, source media, transcript epoch, and dialogue identity after asynchronous synthesis, upload, hydration, and export work. Hydration must rerun after an in-memory clip reset even when project cue references are unchanged.
- Never silently truncate speech or overwrite reviewed dialogue. Timing mismatches must retain an actionable remedy and gate final aligned/dubbed exports where required by the existing contract.
- Keep WAV alignment in existing domain assembly and MP4 work in the existing media gateway/job path. Add a second pipeline only after a measured and documented contract gap.
- Test pure planning and validation rules at the domain seam, async stale-result behavior at the owning hook, and project persistence/reopen in mounted integration tests. Use real FFmpeg/FFprobe media evidence for claims about playable exports.

## Tests, checks, and acceptance evidence

- Every confirmed data-loss, stale-response, contract, or regression issue needs a targeted regression test at its owning seam.
- Do not weaken existing assertions or lint rules to accommodate a refactor.
- Phase acceptance runs `cd web && npm test`, `npm run lint`, `npm run check:architecture`, `npm run build`, `cd media && .venv/bin/pytest -q tests`, and repository-root `git diff --check` when requested.
- Distinguish unit/integration test evidence from isolated browser checks, real local service/model behavior, installed-device behavior, and real VoiceOver use.
- Record blocked checks with the unavailable surface and do not claim a pass based on an accessibility tree snapshot alone.

## Related material

- [Architecture overview](README.md)
- [System architecture](SYSTEM-ARCHITECTURE.md)
- [Architecture audit and metric method](ARCHITECTURE-AUDIT.md)
- [Refactoring report](REFACTORING-REPORT.md)
