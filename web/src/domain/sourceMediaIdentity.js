/**
 * @fileoverview Pure decisions for comparing saved and selected media identities.
 */

const MEDIA_FINGERPRINT_PATTERN = /^sha256-chunks-v1:[a-f0-9]{64}$/i;

export const SOURCE_MEDIA_IDENTITY = Object.freeze({
  SAME: 'same',
  DIFFERENT: 'different',
  UNCERTAIN: 'uncertain',
});

/**
 * Classifies source media by content fingerprint. A filename is deliberately not identity evidence.
 *
 * @param {{ savedFingerprint?: string|null, candidateFingerprint?: string|null }} [options] - Fingerprints to compare.
 * @returns {'same'|'different'|'uncertain'} Identity assessment for review and relinking decisions.
 */
export function classifySourceMediaIdentity({
  savedFingerprint,
  candidateFingerprint,
} = {}) {
  if (
    typeof savedFingerprint !== 'string'
    || typeof candidateFingerprint !== 'string'
    || !MEDIA_FINGERPRINT_PATTERN.test(savedFingerprint)
    || !MEDIA_FINGERPRINT_PATTERN.test(candidateFingerprint)
  ) {
    return SOURCE_MEDIA_IDENTITY.UNCERTAIN;
  }
  return savedFingerprint.toLowerCase() === candidateFingerprint.toLowerCase()
    ? SOURCE_MEDIA_IDENTITY.SAME
    : SOURCE_MEDIA_IDENTITY.DIFFERENT;
}

/**
 * Resolves the state policy for a newly selected source without performing I/O or mutating workspace state.
 *
 * @param {{ current?: object, savedFingerprint?: string|null, candidateFingerprint?: string|null }} [options] - Current editor and content evidence.
 * @returns {{ identity: string, isSameSource: boolean, relinkSourceMedia: boolean, keepExistingWork: boolean, sourceMediaChanged: boolean }} Selection policy.
 */
export function resolveSourceMediaSelection({
  current = {},
  savedFingerprint,
  candidateFingerprint,
} = {}) {
  const identity = classifySourceMediaIdentity({ savedFingerprint, candidateFingerprint });
  const isSameSource = identity === SOURCE_MEDIA_IDENTITY.SAME;
  const hasSegments = Array.isArray(current.segments) && current.segments.length > 0;
  const keepExistingWork = Boolean(
    current.projectId
    || current.videoFile
    || current.videoFileName
    || current.sourceAssetId
    || hasSegments
    || current.exportHistory?.length
  );
  const hasSavedSourceOrTranscript = Boolean(
    current.projectId
    || current.videoFileName
    || current.sourceAssetId
    || hasSegments
  );
  const isReattachingMedia = Boolean(
    !current.sourceMediaChanged
    && !current.videoFile
    && hasSavedSourceOrTranscript
    && isSameSource
  );
  const isExpiredSessionRelink = Boolean(
    !current.sourceMediaChanged
    && current.relinkSourceMedia
    && current.videoFile
    && isSameSource
  );

  return Object.freeze({
    identity,
    isSameSource,
    relinkSourceMedia: isReattachingMedia || isExpiredSessionRelink,
    keepExistingWork,
    sourceMediaChanged: Boolean(
      current.sourceMediaChanged
      || (hasSegments && keepExistingWork && !isSameSource)
    ),
  });
}
