/**
 * @fileoverview Shared subtitle cue, speaker, and default voice precedence rules.
 */

/** Returns the active persisted take record using the project's selection convention. */
export function getActiveSubtitleTakeRecord(segment) {
  const takes = Array.isArray(segment?.takes) ? segment.takes : [];
  return takes.find(take => take?.isSelected) || takes[takes.length - 1] || null;
}

function getTakeVoiceId(take) {
  const value = take?.settings?.voiceId ?? take?.voiceId ?? take?.characterId;
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Finds an explicit cue assignment. New records use `voiceOverrideId`; legacy
 * records are inferred only when their cue voice differs from active take
 * metadata (or the cue has no take metadata to explain its voice).
 */
export function resolveExplicitSubtitleVoiceOverride(segment) {
  if (segment && Object.prototype.hasOwnProperty.call(segment, 'voiceOverrideId')) {
    return typeof segment.voiceOverrideId === 'string' ? segment.voiceOverrideId.trim() : '';
  }
  const override = typeof segment?.voiceOverrideId === 'string' ? segment.voiceOverrideId.trim() : '';
  if (override) return override;
  const cueVoiceId = typeof segment?.voiceId === 'string' ? segment.voiceId.trim() : '';
  if (!cueVoiceId) return '';
  const activeTake = getActiveSubtitleTakeRecord(segment);
  const takeVoiceId = getTakeVoiceId(activeTake);
  return !takeVoiceId || cueVoiceId !== takeVoiceId ? cueVoiceId : '';
}

/**
 * Resolves cue override, speaker assignment, legacy cue assignment, then the
 * selected default. Take voice metadata is provenance, not an assignment.
 */
export function resolveSubtitleVoiceAssignment(segment, {
  speakerVoiceMap = {},
  fallbackVoiceId = '',
} = {}) {
  const explicitOverride = resolveExplicitSubtitleVoiceOverride(segment);
  if (explicitOverride) return explicitOverride;
  const speakerId = typeof segment?.speakerId === 'string' ? segment.speakerId.trim() : '';
  const mapped = speakerId && typeof speakerVoiceMap?.[speakerId] === 'string'
    ? speakerVoiceMap[speakerId].trim()
    : '';
  return mapped || String(fallbackVoiceId || '').trim();
}
