/**
 * @fileoverview Shared subtitle timestamp and overlap rules.
 */

/** Minimum interval used by subtitle timing edits, in seconds. */
export const MIN_SPLIT_GAP_SEC = 0.1;

/**
 * Rounds non-negative seconds to exact millisecond precision.
 * @param {number} seconds - Input timestamp in seconds.
 * @returns {number} Rounded seconds, or zero for non-finite input.
 */
export function roundToMs(seconds) {
  if (!Number.isFinite(seconds)) return 0;
  return Math.round(seconds * 1000) / 1000;
}

function buildOverlapDescriptor(a, b, indexA, indexB) {
  const start = Math.max(roundToMs(a.start), roundToMs(b.start));
  const end = Math.min(roundToMs(a.end), roundToMs(b.end));
  if (end <= start) return null;
  return {
    cueAId: a.id,
    cueBId: b.id,
    indexA,
    indexB,
    overlapStart: start,
    overlapEnd: end,
    overlapDuration: roundToMs(end - start),
  };
}

/**
 * Detects overlapping time intervals across cues and returns pairs in input order.
 * Candidate intervals are found with a start-time sweep; output order matches the
 * former nested index scan so validation messages stay deterministic.
 * @param {Array<object>} segments - Timed subtitle segments.
 * @returns {Array<object>} List of detected overlap descriptors.
 */
export function detectCueOverlaps(segments) {
  if (!Array.isArray(segments) || segments.length < 2) return [];

  const ordered = segments.map((segment, index) => ({
    segment,
    index,
    start: roundToMs(segment.start),
    end: roundToMs(segment.end),
  })).sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);

  let active = [];
  const overlaps = [];
  for (const current of ordered) {
    active = active.filter(candidate => candidate.end > current.start);
    for (const candidate of active) {
      const indexA = Math.min(candidate.index, current.index);
      const indexB = Math.max(candidate.index, current.index);
      const segmentA = segments[indexA];
      const segmentB = segments[indexB];
      const overlap = buildOverlapDescriptor(segmentA, segmentB, indexA, indexB);
      if (overlap) overlaps.push(overlap);
    }
    active.push(current);
  }

  overlaps.sort((a, b) => a.indexA - b.indexA || a.indexB - b.indexB);
  return overlaps;
}

/**
 * Checks whether a subtitle segment's translation is stale relative to its source text.
 * @param {object|null|undefined} segment - Subtitle cue record.
 * @returns {boolean} True when translation is outdated.
 */
export function isSegmentTranslationStale(segment) {
  if (!segment || typeof segment !== 'object') return false;
  const translated = typeof segment.translatedText === 'string' ? segment.translatedText.trim() : '';
  if (!translated) return false;
  if (segment.translationStale) return true;
  if (typeof segment.translatedFromText === 'string') {
    const source = typeof segment.text === 'string' ? segment.text.trim() : '';
    return segment.translatedFromText.trim() !== source;
  }
  return false;
}
