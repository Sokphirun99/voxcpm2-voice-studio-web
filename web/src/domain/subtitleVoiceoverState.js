/**
 * @fileoverview Pure state transitions and validation rules for subtitle voiceover selection, takes, mismatches, and dub export readiness.
 */

import { SynthesisCancelledError } from './errors.js';
import { pickSegmentText } from './subtitles.js';
import { isSegmentTranslationStale } from './subtitleTiming.js';
import { isSubtitleVoiceoverTargetCurrent } from './subtitleTts.js';
import {
  MIN_SPILL_CUE_DURATION_SEC,
  isSpillApprovalValid,
} from './durationMismatch.js';
import { VIDEO_AUDIO_MODES, VIDEO_SUBTITLE_MODES } from './exportPresets.js';

/**
 * Filters a previous cue selection down to IDs that still exist in the segment list.
 * Inputs: prior selected IDs and current segments.
 * Outputs: the previous array reference when still valid, otherwise a filtered array.
 * Side effects: none.
 * Failure modes: safely handles `null` segment lists.
 * @param {string[]} [previousSelection=[]] - Previously selected cue IDs.
 * @param {Array<{ id: string }>} [segments=[]] - Current subtitle segments.
 * @returns {string[]} Filtered selected IDs.
 */
export function filterSelectionToSegments(previousSelection = [], segments = []) {
  const validIds = new Set((segments || []).map(segment => segment.id));
  const filtered = (previousSelection || []).filter(id => validIds.has(id));
  return filtered.length === (previousSelection || []).length ? previousSelection : filtered;
}

/**
 * Toggles one cue ID in the selection.
 * Inputs: prior selected IDs and the cue ID to toggle.
 * Outputs: a new selection array with the ID removed or appended.
 * Side effects: none.
 * Failure modes: none; appends any provided ID value.
 * @param {string[]} [previousSelection=[]] - Previously selected cue IDs.
 * @param {string} segId - Cue ID to toggle.
 * @returns {string[]} Updated selection array.
 */
export function toggleSegmentSelection(previousSelection = [], segId) {
  return previousSelection.includes(segId)
    ? previousSelection.filter(id => id !== segId)
    : [...previousSelection, segId];
}

/**
 * Resolves select-all behavior: clears a full selection and otherwise selects every current segment.
 * Inputs: prior selected IDs and current segments.
 * Outputs: next selected IDs in timeline order (or an empty array when already fully selected).
 * Side effects: none.
 * Failure modes: returns an empty array for an empty segment list.
 * @param {string[]} [previousSelection=[]] - Previously selected cue IDs.
 * @param {Array<{ id: string }>} [segments=[]] - Current subtitle segments.
 * @returns {string[]} Updated selection array.
 */
export function resolveSelectAllSelection(previousSelection = [], segments = []) {
  const allIds = (segments || []).map(segment => segment.id);
  return previousSelection.length === allIds.length && allIds.length > 0 ? [] : allIds;
}

/**
 * Normalizes explicit selected IDs against the current segments, deduplicating and filtering unknown IDs.
 * Inputs: requested IDs and current segments.
 * Outputs: unique, valid IDs in request order.
 * Side effects: none.
 * Failure modes: returns an empty array for null or non-iterable input fallback.
 * @param {Iterable<string>|null|undefined} ids - Requested cue IDs.
 * @param {Array<{ id: string }>} [segments=[]] - Current subtitle segments.
 * @returns {string[]} Unique valid selected IDs.
 */
export function resolveExplicitSelection(ids, segments = []) {
  const validIds = new Set((segments || []).map(segment => segment.id));
  return [...new Set(ids || [])].filter(id => validIds.has(id));
}

/**
 * Removes one key from a plain record, returning the prior reference when absent.
 * Inputs: prior record and key.
 * Outputs: prior record when the key is missing, otherwise a new record without the key.
 * Side effects: none.
 * Failure modes: treats non-object records as empty objects.
 * @param {Record<string, any>|null|undefined} record - Source record.
 * @param {string} key - Key to remove.
 * @returns {Record<string, any>} Updated record.
 */
export function removeRecordEntry(record, key) {
  const base = record || {};
  if (!(key in base)) return base;
  const { [key]: _removed, ...rest } = base;
  return rest;
}

/**
 * Removes record entries whose keys are not present among current segments.
 * Inputs: prior record and current segments.
 * Outputs: `{ next, removedIds, changed }`; `next` reuses `record` when unchanged.
 * Side effects: none.
 * Failure modes: treats invalid records as empty objects.
 * @param {Record<string, any>|null|undefined} record - Source record keyed by segment ID.
 * @param {Array<{ id: string }>|null|undefined} segments - Current subtitle segments.
 * @returns {{ next: Record<string, any>, removedIds: string[], changed: boolean }} Pruned record result.
 */
export function pruneRecordToSegments(record, segments) {
  const base = record || {};
  const validIds = new Set((segments || []).map(segment => segment.id));
  const removedIds = Object.keys(base).filter(id => !validIds.has(id));
  if (!removedIds.length) return { next: base, removedIds, changed: false };
  const next = Object.fromEntries(Object.entries(base).filter(([id]) => validIds.has(id)));
  return { next, removedIds, changed: true };
}

/**
 * Stores one cue clip record in the segment-clip map.
 * Inputs: prior map, segment ID, and clip record.
 * Outputs: a new map containing the clip at `segId`.
 * Side effects: none.
 * Failure modes: treats null maps as empty objects.
 * @param {Record<string, any>|null|undefined} segmentClips - Prior segment clip map.
 * @param {string} segId - Segment ID.
 * @param {object} clip - Clip record to store.
 * @returns {Record<string, any>} Updated segment clip map.
 */
export function upsertSegmentClip(segmentClips, segId, clip) {
  return { ...(segmentClips || {}), [segId]: clip };
}

/**
 * Selects the pre-trim backup record, preserving an existing backup or snapshotting the active clip.
 * Inputs: active clip record.
 * Outputs: prior pre-trim snapshot when present, otherwise a snapshot of the current clip.
 * Side effects: none.
 * Failure modes: returns `null` for a null clip.
 * @param {object|null|undefined} clip - Active clip record.
 * @returns {{ blob: Blob, durationSeconds: number|undefined, audioAssetId: string|null }|null} Pre-trim snapshot.
 */
export function resolvePreTrimClipSnapshot(clip) {
  if (!clip) return null;
  return clip.preTrimClip || {
    blob: clip.blob,
    durationSeconds: clip.durationSeconds,
    audioAssetId: clip.audioAssetId || null,
  };
}

/**
 * Resolves the safe trim duration (seconds) for one cue without colliding with the next cue or media end.
 * Inputs: ordered segments, cue index, media duration, and optional explicit target duration.
 * Outputs: non-negative maximum trim duration in seconds.
 * Side effects: none.
 * Failure modes: returns `0` for an out-of-range cue index.
 * @param {Array<{ start?: number, end?: number }>} segments - Ordered subtitle cues.
 * @param {number} idx - Cue index within `segments`.
 * @param {number} mediaDuration - Total media duration in seconds.
 * @param {number|null} [targetDurationSec=null] - Optional explicit duration override.
 * @returns {number} Safe trim duration in seconds.
 */
export function resolveSafeTrimSeconds(segments, idx, mediaDuration, targetDurationSec = null) {
  if (!Array.isArray(segments) || idx < 0 || idx >= segments.length) return 0;
  if (Number.isFinite(targetDurationSec) && targetDurationSec > 0) return targetDurationSec;
  const seg = segments[idx];
  const start = Math.max(0, Number(seg.start) || 0);
  const cueDur = Math.max(0, (Number(seg.end) || 0) - start);
  const nextSeg = idx < segments.length - 1 ? segments[idx + 1] : null;
  const nextCap = nextSeg ? Math.max(0, (Number(nextSeg.start) || 0) - start) : Infinity;
  const mediaCap = Number.isFinite(mediaDuration) && mediaDuration > 0 ? Math.max(0, mediaDuration - start) : Infinity;
  return Math.min(cueDur, nextCap, mediaCap);
}

/**
 * Resolves take deletion targets: the removed take, remaining takes, and fallback selected take.
 * Inputs: cue take list and take ID to delete.
 * Outputs: `{ targetTake, remaining, nextActiveTake }`; missing target returns `targetTake: null`.
 * Side effects: none.
 * Failure modes: returns empty lists for invalid take arrays.
 * @param {Array<object>|null|undefined} takes - Cue takes list.
 * @param {string} takeId - Take identifier to delete.
 * @returns {{ targetTake: object|null, remaining: Array<object>, nextActiveTake: object|null }} Take deletion resolution.
 */
export function resolveTakeDeletion(takes, takeId) {
  const list = Array.isArray(takes) ? takes : [];
  const targetTake = list.find(take => take?.id === takeId || take?.takeId === takeId) || null;
  if (!targetTake) return { targetTake: null, remaining: list, nextActiveTake: null };
  const remaining = list.filter(take => take?.id !== takeId && take?.takeId !== takeId);
  const nextActiveTake = remaining.find(take => take?.isSelected) || remaining[remaining.length - 1] || null;
  return { targetTake, remaining, nextActiveTake };
}

/**
 * Evaluates whether a speech spill approval is allowed for a cue and returns the user-facing block message when not.
 * Inputs: cue approval, cue/clip/neighbors, media duration, and cue index.
 * Outputs: `{ valid, message }`; message is empty when valid.
 * Side effects: none.
 * Failure modes: treats missing segment/clip as invalid.
 * @param {{ approval?: object, segment?: object, clip?: object, nextSegment?: object|null, mediaDuration?: number, index?: number }} params - Spill validation context.
 * @returns {{ valid: boolean, message: string }} Spill approval result.
 */
export function resolveSpillApprovalDecision({
  approval,
  segment,
  clip,
  nextSegment = null,
  mediaDuration = 0,
  index = 0,
} = {}) {
  if (!segment || !clip) return { valid: false, message: 'Cannot allow spill for this cue.' };
  if (isSpillApprovalValid(approval, { segment, clip, nextSegment, mediaDuration })) {
    return { valid: true, message: '' };
  }
  const cueSpan = (Number(segment.end) || 0) - Math.max(0, Number(segment.start) || 0);
  const message = cueSpan < MIN_SPILL_CUE_DURATION_SEC
    ? `Cannot allow spill: extend Cue #${index + 1} to at least ${MIN_SPILL_CUE_DURATION_SEC.toFixed(2)}s first.`
    : 'Cannot allow spill: speech collides with the next cue or video end.';
  return { valid: false, message };
}

/**
 * Checks whether a pending synthesis target still matches the current segment and synthesis context.
 * Inputs: plan target and resolved generation context.
 * Outputs: boolean indicating the target is still current.
 * Side effects: none.
 * Failure modes: returns false when the segment lookup is missing.
 * @param {object} target - Voiceover plan target.
 * @param {object|null|undefined} current - Current generation context.
 * @returns {boolean} True when the target remains current.
 */
export function isVoiceoverTargetCurrentInContext(target, current) {
  const segment = current?.segmentsById?.get(target?.segmentId);
  return isSubtitleVoiceoverTargetCurrent({ target, segment, current });
}

/**
 * Returns true when an error represents a rate-limited storage request.
 * Inputs: thrown error-like value.
 * Outputs: boolean indicating HTTP 429 or `RATE_LIMIT_EXCEEDED`.
 * Side effects: none.
 * Failure modes: returns false for null/non-object values.
 * @param {unknown} err - Thrown error.
 * @returns {boolean} True for rate-limit errors.
 */
export function isRateLimitedError(err) {
  return err?.status === 429 || err?.statusCode === 429 || err?.code === 'RATE_LIMIT_EXCEEDED';
}

/**
 * Returns true when an error represents user cancellation or abort.
 * Inputs: thrown error-like value.
 * Outputs: boolean indicating a synthesis cancellation/abort error.
 * Side effects: none.
 * Failure modes: returns false for unrelated errors.
 * @param {unknown} err - Thrown error.
 * @returns {boolean} True for cancellation errors.
 */
export function isVoiceoverCancellationError(err) {
  return err instanceof SynthesisCancelledError
    || err?.name === 'SynthesisCancelledError'
    || err?.name === 'AbortError';
}

/**
 * Produces the user-facing reason narration export is blocked for a scope, or an empty string when ready.
 * Inputs: narration readiness summary, clip map, and stale-clip predicate.
 * Outputs: blocking message string or `''`.
 * Side effects: none.
 * Failure modes: returns blocking text for missing selection or empty scope.
 * @param {{ readiness: object, segmentClips: Record<string, any>, isClipStale: (segment: object) => boolean }} params - Export readiness context.
 * @returns {string} Blocking message or empty string.
 */
export function resolveNarrationReadinessMessage({ readiness, segmentClips, isClipStale }) {
  if (readiness.selectionRequired) return 'Select one or more dialogue cues before exporting selected-cue narration.';
  if (!readiness.segments.length) return 'The narration scope contains no dialogue cues.';
  if (readiness.missingTranslationIds.length || readiness.staleTranslationIds.length) {
    return `Translated narration is incomplete: ${readiness.missingTranslationIds.length} missing and ${readiness.staleTranslationIds.length} stale cues in the ${readiness.scope} scope.`;
  }
  const missing = readiness.segments.filter(segment => !segmentClips?.[segment.id]?.blob || isClipStale(segment)).length;
  return missing ? `Generate current narration for all ${missing} cues in the ${readiness.scope} scope.` : '';
}

/**
 * Compares a combined or aligned clip's ordered segment IDs with the current narration scope.
 * Inputs: clip record and scoped segment IDs.
 * Outputs: boolean indicating an exact ordered match.
 * Side effects: none.
 * Failure modes: returns false when the clip has no segment ID list.
 * @param {{ segmentIds?: string[] }|null|undefined} clip - Combined or aligned clip record.
 * @param {string[]} scopedIds - Ordered current narration scope IDs.
 * @returns {boolean} True when the clip matches the scope exactly.
 */
export function doesClipMatchScopedIds(clip, scopedIds) {
  return Boolean(clip?.segmentIds)
    && clip.segmentIds.length === scopedIds.length
    && scopedIds.every((id, index) => clip.segmentIds[index] === id);
}

/**
 * Validates whether the aligned WAV representation matches the current narration scope.
 * Inputs: aligned clip record and readiness summary.
 * Outputs: boolean indicating scope and ordered segment ID match.
 * Side effects: none.
 * Failure modes: returns false when clip or readiness is missing.
 * @param {{ alignedClip?: object|null, readiness?: object|null }} params - Aligned clip scope context.
 * @returns {boolean} True when aligned clip matches the scope.
 */
export function doesAlignedClipMatchReadiness({ alignedClip, readiness }) {
  if (!alignedClip || !readiness) return false;
  return alignedClip.scope === readiness.scope
    && doesClipMatchScopedIds(alignedClip, readiness.segments.map(segment => segment.id));
}

/**
 * Computes the scope mismatch message for a combined WAV download, or an empty string when matching.
 * Inputs: combined clip record and ordered current scope IDs.
 * Outputs: user-facing mismatch message or `''`.
 * Side effects: none.
 * Failure modes: treats missing clip as matching (caller checks blob separately).
 * @param {{ combinedClip?: { segmentIds?: string[] }|null, scopedIds: string[] }} params - Scope comparison context.
 * @returns {string} Mismatch message or empty string.
 */
export function resolveCombinedScopeMismatchMessage({ combinedClip, scopedIds }) {
  if (doesClipMatchScopedIds(combinedClip, scopedIds)) return '';
  return 'The combined WAV does not match the current narration scope. Rebuild the voice preview and try again.';
}

/**
 * Determines whether aligned WAV export is currently available.
 * Inputs: aligned clip, mismatch report, narration readiness, and count of stale/missing clips.
 * Outputs: boolean indicating export availability.
 * Side effects: none.
 * Failure modes: returns false when any readiness requirement is unmet.
 * @param {{ alignedClip: object|null, voiceoverMismatchReport: { hasUnresolved?: boolean }, voiceoverReadiness: object, missingVoiceoverCount: number }} params - Aligned export readiness context.
 * @returns {boolean} True when aligned WAV export is available.
 */
export function resolveAlignedVoiceExportAvailability({
  alignedClip,
  voiceoverMismatchReport,
  voiceoverReadiness,
  missingVoiceoverCount,
}) {
  return Boolean(alignedClip?.blob)
    && !voiceoverMismatchReport?.hasUnresolved
    && !voiceoverReadiness?.selectionRequired
    && !voiceoverReadiness?.missingTranslationIds?.length
    && !voiceoverReadiness?.staleTranslationIds?.length
    && missingVoiceoverCount === 0;
}

/**
 * Validates whether dubbed MP4 export is available for the current modes, media state, readiness, and subtitle context.
 * Inputs: dub export requirements and option flags.
 * Outputs: boolean indicating export availability.
 * Side effects: none.
 * Failure modes: returns false when any required capability, readiness, or subtitle check fails.
 * @param {object} params - Dub export validation context.
 * @returns {boolean} True when dubbed MP4 export is enabled.
 */
export function resolveDubExportAvailability({
  jobId,
  isAudioOnly,
  hasExportGateway,
  hasRevisionConflict,
  dubAudioMode,
  hasAudioStream,
  dubNarrationReadiness,
  missingDubNarrationCount,
  dubMismatchReport,
  dubSubtitleMode,
  burnInSupported,
  subtitleContext,
  segments = [],
} = {}) {
  if (!jobId || isAudioOnly || !hasExportGateway) return false;
  if (hasRevisionConflict) return false;
  if (dubAudioMode !== VIDEO_AUDIO_MODES.REPLACE && hasAudioStream === false) return false;
  if (dubAudioMode !== VIDEO_AUDIO_MODES.ORIGINAL) {
    if (
      !dubNarrationReadiness?.segments?.length
      || dubNarrationReadiness.selectionRequired
      || dubNarrationReadiness.missingTranslationIds.length
      || dubNarrationReadiness.staleTranslationIds.length
      || missingDubNarrationCount > 0
      || dubMismatchReport?.hasUnresolved
    ) return false;
  }
  if (dubSubtitleMode !== VIDEO_SUBTITLE_MODES.NONE) {
    if (dubSubtitleMode === VIDEO_SUBTITLE_MODES.BURNED && burnInSupported === false) return false;
    const useTrans = Boolean(subtitleContext?.useTranslation);
    const biling = Boolean(subtitleContext?.bilingual);
    const rendered = (segments || []).filter(segment => Boolean(pickSegmentText(segment, useTrans, biling)));
    if (!rendered.length) return false;
    if (rendered.some(segment => !(Number(segment?.end) > Number(segment?.start)) || Number(segment?.start) < 0)) return false;
    if ((useTrans || biling) && (segments || []).some(segment => (
      String(segment?.text || '').trim()
      && (!String(segment?.translatedText || '').trim() || isSegmentTranslationStale(segment))
    ))) return false;
  }
  return true;
}
