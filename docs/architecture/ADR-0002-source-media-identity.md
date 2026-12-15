# ADR-0002: Identify subtitle source media by content

- Status: Accepted
- Date: 2026-12-03
- Owners: Voice Studio maintainers
- Supersedes: —
- Superseded by: —

## Context

Subtitle cues, translations, speaker assignments, timing, and voice takes are associated with source media. A filename can be reused for different content, and a browser object URL is temporary; neither establishes that a newly selected file is the source used for the saved cues. Older project payloads do not have content identity metadata.

Identity comparison must not require a new service or model, must keep memory use bounded for large media files, and must continue to load older project records.

## Options considered

1. **Compare filenames and metadata.** Fast, but can silently accept different bytes with the same name.
2. **Hash the entire file in one buffer.** Strong content comparison, but it can require a large transient memory allocation.
3. **Compute a versioned chunked content fingerprint and require review when unavailable.** Reads the entire file in bounded slices and keeps identity policy pure and testable.
4. **Always treat reselected media as different.** Safe but unnecessarily prevents direct relinking when content is demonstrably identical.

## Decision

Compute a versioned SHA-256 fingerprint over ordered file chunks; classify only equal, valid fingerprints as the same source. Unequal valid fingerprints are different. Missing or invalid fingerprints are uncertain and require review instead of silently relinking.

## Consequences

- **Positive:** Same-name replacement no longer inherits trust from the filename; identical bytes can be safely recognized.
- **Positive:** Hashing uses bounded chunks, and domain classification is independent of browser APIs.
- **Negative:** Selecting or restoring media requires asynchronous reads and hashing; very large media may take noticeable time.
- **Risk:** If Web Crypto or file reads are unavailable, safe automatic relinking is unavailable and review remains necessary.
- **Compatibility:** `sourceMediaFingerprint` is optional metadata within the existing subtitle payload. Existing project IDs, asset IDs, record envelope, and older payloads remain supported; no migration is required.
- **Follow-up:** If hash cost becomes measurable on supported devices, profile before changing the fingerprint format or trust policy. A format change must use a new version prefix.

## References

- `web/src/data/mediaFingerprint.js`
- `web/src/domain/sourceMediaIdentity.js`
- `web/src/presentation/hooks/useVideoSubtitles.js`
- `web/tests/data/mediaFingerprint.test.js`
- `web/tests/domain/sourceMediaIdentity.test.js`
