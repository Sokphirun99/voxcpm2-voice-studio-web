# ADR-0001: Resolve project revision conflicts explicitly

- Status: Accepted
- Date: 2026-12-03
- Owners: Voice Studio maintainers
- Supersedes: —
- Superseded by: —

## Context

Project saves use optimistic concurrency: an editor sends the revision it loaded, and the repository can reject a stale write with `409 REVISION_CONFLICT`. A conflict means both the editor and the stored project may contain valuable changes. Fetching the new revision and retrying the old snapshot would make the request succeed by overwriting the concurrent edit.

The editor already has a local draft-recovery path, project repositories, and workspace-specific snapshot/application logic. The required behavior is to preserve both sides without adding a merge schema or silently selecting a winner.

## Options considered

1. **Fetch the latest revision and retry the local snapshot.** Simple and transparent to the implementation, but silently overwrites remote edits and gives false assurance that the conflict was resolved.
2. **Automatically merge snapshots.** Could keep non-overlapping changes, but there is no defined merge policy for segments, translation, audio takes, settings, export history, or asset references.
3. **Block autosave and offer explicit choices.** Keep the local editor and remote project separate until the user saves local changes as a new project or first stores a recoverable local draft and loads a verified latest snapshot.

## Decision

On a revision conflict, stop automatic saves against that project and require an explicit resolution. Never retry the local snapshot against a newly fetched revision without user action.

## Consequences

- **Positive:** No blind last-writer-wins behavior; local edits remain available, and the remote project is not overwritten by a hidden rebase.
- **Positive:** Save-as-new and load-latest reuse current project repositories, snapshots, and recovery storage.
- **Negative:** The user must decide how to proceed; automatic conflict-free editing is not guaranteed.
- **Risk:** Browser recovery storage can be unavailable or full. If storing the local draft fails, loading the latest version is blocked and the local editor remains active.
- **Risk:** This is conflict preservation, not semantic merging. The user may need to compare and manually reconcile the separate versions.
- **Compatibility:** Project IDs, revision checks, record envelopes, and server APIs are unchanged.
- **Follow-up:** Investigate the earlier synthetic-session `expected 7, found 8` event separately; this policy prevents destructive retries but does not identify which writer advanced the revision.

## References

- `web/src/presentation/hooks/useProjectAutosave.js`
- `web/src/presentation/hooks/useProjectConflictResolution.js`
- `web/src/presentation/components/ProjectAutosaveBadge.jsx`
- `web/tests/presentation/useProjectAutosave.test.js`
- `docs/Voice-Studio-UX-V3-Phase-6-Acceptance.md`
