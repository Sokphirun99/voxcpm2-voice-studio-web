/**
 * @fileoverview Centralized locked-voice verification policy, explicit states, candidate selection, and summaries.
 */

export const VOICE_VERIFICATION_SCHEMA_VERSION = 1;
export const VOICE_VERIFICATION_POLICY_VERSION = 1;

export const VOICE_VERIFICATION_STATUSES = Object.freeze({
  VERIFIED: 'verified',
  FAILED: 'failed',
  UNAVAILABLE: 'unavailable',
  SKIPPED: 'skipped',
});

export const SPEAKER_PASS_SIMILARITY = 0.65;
export const SPEAKER_WARN_SIMILARITY = 0.50;
export const DEFAULT_VOICE_SIMILARITY_THRESHOLD = 0.62;
export const DEFAULT_MAX_VOICE_ATTEMPTS = 3;
export const MIN_VOICE_ATTEMPTS = 1;
export const MAX_VOICE_ATTEMPTS = 5;
export const MIN_RECOMMENDED_ANCHOR_SEC = 2.0;
export const MAX_RECOMMENDED_ANCHOR_SEC = 15.0;

export const VOICE_CONSISTENCY_POLICY = Object.freeze({
  version: VOICE_VERIFICATION_POLICY_VERSION,
  minSimilarity: DEFAULT_VOICE_SIMILARITY_THRESHOLD,
  passSimilarity: SPEAKER_PASS_SIMILARITY,
  warnSimilarity: SPEAKER_WARN_SIMILARITY,
  defaultMaxAttempts: DEFAULT_MAX_VOICE_ATTEMPTS,
  minAttempts: MIN_VOICE_ATTEMPTS,
  maxAttempts: MAX_VOICE_ATTEMPTS,
});

const STATUS_SEVERITY_RANK = Object.freeze({
  [VOICE_VERIFICATION_STATUSES.SKIPPED]: 0,
  [VOICE_VERIFICATION_STATUSES.VERIFIED]: 1,
  [VOICE_VERIFICATION_STATUSES.UNAVAILABLE]: 2,
  [VOICE_VERIFICATION_STATUSES.FAILED]: 3,
});

const VERDICT_RANK = Object.freeze({
  pass: 0,
  warn: 1,
  fail: 2,
});

const VALID_STATUS_SET = new Set(Object.values(VOICE_VERIFICATION_STATUSES));

function normalizeFiniteMetric(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function normalizePositiveAttempts(attempts) {
  return Number.isInteger(attempts) && attempts > 0 ? attempts : 1;
}

/**
 * Clamps requested verification attempts into the safe bounded `[MIN_VOICE_ATTEMPTS, MAX_VOICE_ATTEMPTS]` range.
 * @param {unknown} requestedAttempts - Caller-provided attempt count.
 * @returns {number} Bounded positive integer attempt limit.
 */
export function resolveBoundedVoiceAttempts(requestedAttempts) {
  if (!Number.isInteger(requestedAttempts) || requestedAttempts < MIN_VOICE_ATTEMPTS) {
    return DEFAULT_MAX_VOICE_ATTEMPTS;
  }
  return Math.min(MAX_VOICE_ATTEMPTS, requestedAttempts);
}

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

/**
 * Checks whether an audio-health report contains a severe defect that fails candidate acceptance.
 * @param {object|null|undefined} audioHealth - Candidate audio-health flags.
 * @returns {boolean} True when duration, silence, or duration-anomaly checks failed.
 */
export function hasSevereAudioHealthFailure(audioHealth) {
  return Boolean(audioHealth?.isTooShort || audioHealth?.isMostlySilent || audioHealth?.durationAnomaly);
}

/**
 * Checks whether an audio-health report contains any defect including clipping.
 * @param {object|null|undefined} audioHealth - Candidate audio-health flags.
 * @returns {boolean} True when any severe failure or clipping warning is present.
 */
export function hasAudioHealthIssue(audioHealth) {
  return hasSevereAudioHealthFailure(audioHealth) || Boolean(audioHealth?.isClipped);
}

/**
 * Evaluates a raw `/verify-voice` payload against the centralized candidate acceptance policy.
 * @param {object|null|undefined} verification - Raw verification result from `/verify-voice`.
 * @param {{ minSimilarity?: number }} [policy] - Optional threshold overrides.
 * @returns {{ passed: boolean, shouldRetry: boolean, status: string, verdict: string }} Policy decision.
 */
export function evaluateVoiceCandidatePolicy(verification, { minSimilarity = VOICE_CONSISTENCY_POLICY.minSimilarity } = {}) {
  if (!verification || typeof verification !== 'object') {
    return { passed: false, shouldRetry: false, status: VOICE_VERIFICATION_STATUSES.UNAVAILABLE, verdict: 'unavailable' };
  }
  const similarity = normalizeFiniteMetric(verification.speakerSimilarity);
  const wordFailed = verification.speechCheck?.verdict === 'fail';
  const failed = verification.verdict === 'fail'
    || wordFailed
    || (similarity !== null && similarity < minSimilarity)
    || hasSevereAudioHealthFailure(verification.audioHealth);
  if (failed) {
    return { passed: false, shouldRetry: true, status: VOICE_VERIFICATION_STATUSES.FAILED, verdict: 'fail' };
  }
  const resolvedVerdict = verification.verdict === 'pass' && !verification.audioHealth?.isClipped ? 'pass' : (verification.verdict || 'warn');
  return { passed: true, shouldRetry: false, status: VOICE_VERIFICATION_STATUSES.VERIFIED, verdict: resolvedVerdict };
}

/**
 * Determines whether a verified candidate should trigger another synthesis attempt.
 * @param {object|null} verification - `/verify-voice` response for one candidate.
 * @param {{ minSimilarity?: number }} [options] - Retry threshold settings.
 * @returns {boolean} True when a candidate failed voice or audio-health checks.
 */
export function shouldRetryVoiceCandidate(verification, options = {}) {
  return evaluateVoiceCandidatePolicy(verification, options).shouldRetry;
}

/**
 * Returns true when a candidate meets the centralized acceptance policy.
 * @param {object|null|undefined} candidate - Candidate `{ blob, seed, verification }`.
 * @param {{ minSimilarity?: number }} [options] - Policy thresholds.
 * @returns {boolean} True when candidate passes policy.
 */
export function isPassingVoiceCandidate(candidate, options = {}) {
  return evaluateVoiceCandidatePolicy(candidate?.verification, options).passed;
}

function candidateHasHealthyAudio(candidate) {
  return !hasAudioHealthIssue(candidate?.verification?.audioHealth);
}

function candidateScore(candidate) {
  const combined = normalizeFiniteMetric(candidate?.verification?.combinedScore);
  if (combined !== null) return combined;
  const similarity = normalizeFiniteMetric(candidate?.verification?.speakerSimilarity);
  return similarity !== null ? similarity : 0;
}

function compareCandidates(candidate, best, options) {
  const candPassed = isPassingVoiceCandidate(candidate, options);
  const bestPassed = isPassingVoiceCandidate(best, options);
  if (candPassed !== bestPassed) return candPassed ? 1 : -1;

  const candHealthy = candidateHasHealthyAudio(candidate);
  const bestHealthy = candidateHasHealthyAudio(best);
  if (candHealthy !== bestHealthy) return candHealthy ? 1 : -1;

  const candVerdictRank = VERDICT_RANK[evaluateVoiceCandidatePolicy(candidate?.verification, options).verdict] ?? 1;
  const bestVerdictRank = VERDICT_RANK[evaluateVoiceCandidatePolicy(best?.verification, options).verdict] ?? 1;
  if (candVerdictRank !== bestVerdictRank) return candVerdictRank < bestVerdictRank ? 1 : -1;

  const diff = candidateScore(candidate) - candidateScore(best);
  if (diff !== 0) return diff > 0 ? 1 : -1;
  return 0;
}

/**
 * Selects the strongest candidate, strictly preferring passing candidates over failed ones,
 * then healthy audio, verdict quality, and verification score (preserving order on ties).
 * @param {Array<object>} candidates - Candidates shaped as `{ blob, seed, verification }`.
 * @param {{ minSimilarity?: number }} [options] - Policy thresholds.
 * @returns {object|null} Best candidate, preserving input order when scores tie.
 */
export function selectBestVoiceCandidate(candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  return candidates.reduce((best, candidate) => {
    if (!best) return candidate;
    return compareCandidates(candidate, best, options) > 0 ? candidate : best;
  }, null);
}

/**
 * Builds a versioned verification summary from a raw `/verify-voice` result.
 * @param {object} verification - Raw `/verify-voice` response.
 * @param {number} attempts - Number of synthesis attempts executed.
 * @param {{ minSimilarity?: number }} [options] - Policy overrides.
 * @returns {object} Versioned verification metadata with explicit `status`.
 */
export function buildVoiceVerificationSummary(verification, attempts = 1, options = {}) {
  const decision = evaluateVoiceCandidatePolicy(verification, options);
  return {
    version: VOICE_VERIFICATION_SCHEMA_VERSION,
    policyVersion: VOICE_CONSISTENCY_POLICY.version,
    status: decision.status,
    verdict: decision.verdict,
    speakerSimilarity: normalizeFiniteMetric(verification?.speakerSimilarity),
    speakerVerdict: verification?.speakerVerdict || null,
    combinedScore: normalizeFiniteMetric(verification?.combinedScore),
    attempts: normalizePositiveAttempts(attempts),
    audioHealth: verification?.audioHealth || null,
    reasons: Array.isArray(verification?.reasons) ? [...verification.reasons] : [],
    model: verification?.model || null,
  };
}

/**
 * Builds an explicit `unavailable` verification record when the verifier service or model is offline.
 * @param {{ reason?: string, attempts?: number }} [spec] - Failure context.
 * @returns {object} Versioned unavailable verification metadata.
 */
export function buildUnavailableVoiceVerification({ reason = 'Voice verification service is unavailable.', attempts = 1 } = {}) {
  return {
    version: VOICE_VERIFICATION_SCHEMA_VERSION,
    policyVersion: VOICE_CONSISTENCY_POLICY.version,
    status: VOICE_VERIFICATION_STATUSES.UNAVAILABLE,
    verdict: 'unavailable',
    speakerSimilarity: null,
    speakerVerdict: null,
    combinedScore: null,
    attempts: normalizePositiveAttempts(attempts),
    audioHealth: null,
    reasons: reason ? [String(reason)] : [],
    model: null,
  };
}

/**
 * Builds an explicit `skipped` verification record when verification is disabled or no reference audio exists.
 * @param {{ reason?: 'disabled'|'no_reference_audio', detail?: string|null }} [spec] - Skip reason.
 * @returns {object} Versioned skipped verification metadata.
 */
export function buildSkippedVoiceVerification({ reason = 'disabled', detail = null } = {}) {
  return {
    version: VOICE_VERIFICATION_SCHEMA_VERSION,
    policyVersion: VOICE_CONSISTENCY_POLICY.version,
    status: VOICE_VERIFICATION_STATUSES.SKIPPED,
    verdict: 'skipped',
    skipReason: reason,
    speakerSimilarity: null,
    speakerVerdict: null,
    combinedScore: null,
    attempts: 1,
    audioHealth: null,
    reasons: detail ? [String(detail)] : [],
    model: null,
  };
}

function resolveVerificationStatus(item) {
  if (item?.status && VALID_STATUS_SET.has(item.status)) return item.status;
  if (item?.verdict === 'fail') return VOICE_VERIFICATION_STATUSES.FAILED;
  if (item?.verdict === 'unavailable') return VOICE_VERIFICATION_STATUSES.UNAVAILABLE;
  if (item?.verdict === 'skipped') return VOICE_VERIFICATION_STATUSES.SKIPPED;
  return VOICE_VERIFICATION_STATUSES.VERIFIED;
}

function selectWorstVerdict(verdicts) {
  return verdicts.reduce((worst, current) => (VERDICT_RANK[current] ?? 0) > (VERDICT_RANK[worst] ?? 0) ? current : worst, 'pass');
}

/**
 * Aggregates per-chunk verification records into one conservative recording-level summary.
 * @param {Array<object>} verificationList - Non-empty list of chunk verification summaries.
 * @returns {object|null} Aggregated versioned verification summary or null when empty.
 */
export function aggregateVoiceVerifications(verificationList) {
  const valid = Array.isArray(verificationList) ? verificationList.filter(Boolean) : [];
  if (!valid.length) return null;
  const statuses = valid.map(resolveVerificationStatus);
  const status = statuses.reduce((worst, current) => (
    (STATUS_SEVERITY_RANK[current] ?? 0) > (STATUS_SEVERITY_RANK[worst] ?? 0) ? current : worst
  ), VOICE_VERIFICATION_STATUSES.SKIPPED);
  const scored = valid.filter(item => {
    const itemStatus = resolveVerificationStatus(item);
    return itemStatus === VOICE_VERIFICATION_STATUSES.VERIFIED || itemStatus === VOICE_VERIFICATION_STATUSES.FAILED;
  });
  const verdicts = scored.map(item => item.verdict).filter(item => VERDICT_RANK[item] !== undefined);
  const speakerVerdicts = scored.map(item => item.speakerVerdict).filter(item => VERDICT_RANK[item] !== undefined);
  const similarities = scored.map(item => normalizeFiniteMetric(item.speakerSimilarity)).filter(v => v !== null);
  const scores = scored.map(item => normalizeFiniteMetric(item.combinedScore)).filter(v => v !== null);
  const verdict = status === VOICE_VERIFICATION_STATUSES.FAILED
    ? 'fail'
    : (status === VOICE_VERIFICATION_STATUSES.VERIFIED ? selectWorstVerdict(verdicts.length ? verdicts : ['warn']) : status);
  const skipReason = status === VOICE_VERIFICATION_STATUSES.SKIPPED
    ? (valid.find(item => item.skipReason === 'disabled')?.skipReason || valid[0]?.skipReason || 'disabled')
    : undefined;
  return {
    version: VOICE_VERIFICATION_SCHEMA_VERSION,
    policyVersion: VOICE_CONSISTENCY_POLICY.version,
    status,
    verdict,
    ...(skipReason ? { skipReason } : {}),
    speakerSimilarity: similarities.length ? Math.min(...similarities) : null,
    speakerVerdict: speakerVerdicts.length ? selectWorstVerdict(speakerVerdicts) : (verdicts.length ? verdict : null),
    combinedScore: scores.length ? Math.min(...scores) : null,
    attempts: Math.max(...valid.map(item => normalizePositiveAttempts(item.attempts))),
    audioHealth: valid.find(item => item.audioHealth && hasAudioHealthIssue(item.audioHealth))?.audioHealth
      || valid.find(item => item.audioHealth)?.audioHealth
      || null,
    reasons: [...new Set(valid.flatMap(item => item.reasons || []))],
    model: valid.find(item => item.model)?.model || null,
  };
}

/**
 * Checks whether a freshly synthesized take's verification outcome is safe to persist in the synthesis cache.
 * Never caches failed takes; when verification is required, only caches `verified` takes.
 * @param {object|null|undefined} verification - Recording verification summary.
 * @param {{ requireVerified?: boolean }} [options] - Cache policy options.
 * @returns {boolean} True when the take may be stored in cache.
 */
export function isCacheableVoiceVerification(verification, { requireVerified = false } = {}) {
  if (!verification) return !requireVerified;
  const status = resolveVerificationStatus(verification);
  if (status === VOICE_VERIFICATION_STATUSES.FAILED) return false;
  if (requireVerified) return status === VOICE_VERIFICATION_STATUSES.VERIFIED;
  return true;
}

/**
 * Validates persisted cache verification metadata against the active schema and policy versions.
 * Prevents stale or unverified cache entries from bypassing locked-voice verification.
 * @param {object|null|undefined} verification - Persisted verification metadata from cache.
 * @param {{ requireVerified?: boolean }} [options] - Current request verification requirement.
 * @returns {boolean} True when the cached verification metadata satisfies current policy.
 */
export function isValidCachedVoiceVerification(verification, { requireVerified = false } = {}) {
  if (!requireVerified) {
    if (!verification) return true;
    return verification.version === VOICE_VERIFICATION_SCHEMA_VERSION
      && VALID_STATUS_SET.has(verification.status)
      && verification.status !== VOICE_VERIFICATION_STATUSES.FAILED;
  }
  if (!verification || typeof verification !== 'object') return false;
  return verification.version === VOICE_VERIFICATION_SCHEMA_VERSION
    && verification.policyVersion === VOICE_CONSISTENCY_POLICY.version
    && verification.status === VOICE_VERIFICATION_STATUSES.VERIFIED;
}

/**
 * Formats a voice verification result for a compact player badge across all four explicit states.
 * @param {object|null} verification - Voice verification summary.
 * @returns {{ status: string, tone: 'pass'|'warn'|'fail'|'neutral', percent: number|null, attempts: number, visible: boolean, label: string }} Badge data.
 */
export function formatVoiceMatchSummary(verification) {
  const status = resolveVerificationStatus(verification);
  const attempts = normalizePositiveAttempts(verification?.attempts);
  if (status === VOICE_VERIFICATION_STATUSES.UNAVAILABLE) {
    return { status, tone: 'warn', percent: null, attempts, visible: true, label: 'Voice match · Unavailable' };
  }
  if (status === VOICE_VERIFICATION_STATUSES.SKIPPED) {
    const visible = verification?.skipReason !== 'no_reference_audio';
    return { status, tone: 'neutral', percent: null, attempts: 1, visible, label: 'Voice match · Skipped' };
  }
  const metric = verification?.speakerSimilarity ?? verification?.combinedScore;
  const raw = normalizeFiniteMetric(metric);
  const percent = Math.round(Math.max(0, Math.min(1, raw ?? 0)) * 100);
  const tone = status === VOICE_VERIFICATION_STATUSES.FAILED
    ? 'fail'
    : (verification?.verdict === 'pass' ? 'pass' : 'warn');
  const retryLabel = attempts > 1 ? ` (retried ${attempts - 1}×)` : '';
  return { status, tone, percent, attempts, visible: true, label: `Voice match · ${percent}%${retryLabel}` };
}
