/**
 * @fileoverview Pure helpers for locked voice match checks, retry decisions, and result summaries.
 */

export const DEFAULT_VOICE_SIMILARITY_THRESHOLD = 0.62;
export const DEFAULT_MAX_VOICE_ATTEMPTS = 3;
export const MIN_RECOMMENDED_ANCHOR_SEC = 2.0;
export const MAX_RECOMMENDED_ANCHOR_SEC = 15.0;

/**
 * Returns gentle guidance when a locked reference clip is outside the recommended duration range.
 * @param {number} durationSeconds - Measured reference duration in seconds.
 * @returns {{ status: 'good'|'short'|'long', warning: string|null }} Duration quality summary.
 */
export function evaluateAnchorDurationQuality(durationSeconds) {
  if (Number.isFinite(durationSeconds) && durationSeconds < MIN_RECOMMENDED_ANCHOR_SEC) {
    return { status: 'short', warning: 'A clearer 3–10 second sample can help preserve this voice.' };
  }
  if (Number.isFinite(durationSeconds) && durationSeconds > MAX_RECOMMENDED_ANCHOR_SEC) {
    return { status: 'long', warning: 'A shorter 3–10 second sample can make this voice easier to match.' };
  }
  return { status: 'good', warning: null };
}

function hasUnhealthyAudio(audioHealth) {
  return Boolean(audioHealth?.isTooShort || audioHealth?.isMostlySilent || audioHealth?.durationAnomaly);
}

/**
 * Determines whether a verified candidate should trigger another synthesis attempt.
 * @param {object|null} verification - `/verify-voice` response for one candidate.
 * @param {{ minSimilarity?: number }} [options] - Retry threshold settings.
 * @returns {boolean} True when a candidate failed voice or audio-health checks.
 */
export function shouldRetryVoiceCandidate(verification, { minSimilarity = DEFAULT_VOICE_SIMILARITY_THRESHOLD } = {}) {
  if (!verification || typeof verification !== 'object') return false;
  const similarityValue = verification.speakerSimilarity;
  const similarity = similarityValue == null || similarityValue === '' ? NaN : Number(similarityValue);
  return verification.verdict === 'fail'
    || (Number.isFinite(similarity) && similarity < minSimilarity)
    || hasUnhealthyAudio(verification.audioHealth);
}

function candidateHasHealthyAudio(candidate) {
  const health = candidate?.verification?.audioHealth;
  return !hasUnhealthyAudio(health) && !health?.isClipped;
}

function candidateScore(candidate) {
  const combinedValue = candidate?.verification?.combinedScore;
  const combined = combinedValue == null || combinedValue === '' ? NaN : Number(combinedValue);
  if (Number.isFinite(combined)) return combined;
  const similarityValue = candidate?.verification?.speakerSimilarity;
  const similarity = similarityValue == null || similarityValue === '' ? NaN : Number(similarityValue);
  return Number.isFinite(similarity) ? similarity : 0;
}

/**
 * Selects the strongest candidate, preferring healthy audio before comparing verification scores.
 * @param {Array<object>} candidates - Candidates shaped as `{ blob, seed, verification }`.
 * @returns {object|null} Best candidate, preserving input order when scores tie.
 */
export function selectBestVoiceCandidate(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  return candidates.reduce((best, candidate) => {
    if (!best) return candidate;
    if (candidateHasHealthyAudio(candidate) !== candidateHasHealthyAudio(best)) {
      return candidateHasHealthyAudio(candidate) ? candidate : best;
    }
    return candidateScore(candidate) > candidateScore(best) ? candidate : best;
  }, null);
}

/**
 * Formats a voice similarity result for a compact player badge.
 * @param {object|null} verification - Voice verification summary.
 * @returns {{ tone: 'pass'|'warn'|'fail', percent: number, attempts: number, label: string }} Badge data.
 */
export function formatVoiceMatchSummary(verification) {
  const metric = verification?.speakerSimilarity ?? verification?.combinedScore;
  const raw = metric == null || metric === '' ? NaN : Number(metric);
  const percent = Math.round(Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0)) * 100);
  const attempts = Number.isInteger(verification?.attempts) && verification.attempts > 0 ? verification.attempts : 1;
  const tone = verification?.verdict === 'pass' ? 'pass' : (verification?.verdict === 'fail' ? 'fail' : 'warn');
  const retryLabel = attempts > 1 ? ` (retried ${attempts - 1}×)` : '';
  return { tone, percent, attempts, label: `Voice match · ${percent}%${retryLabel}` };
}
