import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_VOICE_ATTEMPTS,
  DEFAULT_VOICE_SIMILARITY_THRESHOLD,
  MAX_RECOMMENDED_ANCHOR_SEC,
  MAX_VOICE_ATTEMPTS,
  MIN_RECOMMENDED_ANCHOR_SEC,
  MIN_VOICE_ATTEMPTS,
  SPEAKER_PASS_SIMILARITY,
  SPEAKER_WARN_SIMILARITY,
  VOICE_CONSISTENCY_POLICY,
  VOICE_VERIFICATION_POLICY_VERSION,
  VOICE_VERIFICATION_SCHEMA_VERSION,
  VOICE_VERIFICATION_STATUSES,
  aggregateVoiceVerifications,
  buildSkippedVoiceVerification,
  buildUnavailableVoiceVerification,
  buildVoiceVerificationSummary,
  evaluateAnchorDurationQuality,
  evaluateVoiceCandidatePolicy,
  formatVoiceMatchSummary,
  isCacheableVoiceVerification,
  isPassingVoiceCandidate,
  isValidCachedVoiceVerification,
  resolveBoundedVoiceAttempts,
  selectBestVoiceCandidate,
  shouldRetryVoiceCandidate,
} from '../../src/domain/voiceConsistency.js';

test('voice consistency centralizes versioned thresholds, retry bounds, and explicit statuses', () => {
  assert.equal(VOICE_VERIFICATION_SCHEMA_VERSION, 1);
  assert.equal(VOICE_VERIFICATION_POLICY_VERSION, 1);
  assert.equal(DEFAULT_VOICE_SIMILARITY_THRESHOLD, 0.62);
  assert.equal(SPEAKER_PASS_SIMILARITY, 0.65);
  assert.equal(SPEAKER_WARN_SIMILARITY, 0.50);
  assert.equal(DEFAULT_MAX_VOICE_ATTEMPTS, 3);
  assert.equal(MIN_VOICE_ATTEMPTS, 1);
  assert.equal(MAX_VOICE_ATTEMPTS, 5);
  assert.equal(MIN_RECOMMENDED_ANCHOR_SEC, 2.0);
  assert.equal(MAX_RECOMMENDED_ANCHOR_SEC, 15.0);
  assert.deepEqual(VOICE_VERIFICATION_STATUSES, {
    VERIFIED: 'verified',
    FAILED: 'failed',
    UNAVAILABLE: 'unavailable',
    SKIPPED: 'skipped',
  });
  assert.equal(VOICE_CONSISTENCY_POLICY.minSimilarity, DEFAULT_VOICE_SIMILARITY_THRESHOLD);
  assert.equal(resolveBoundedVoiceAttempts(undefined), 3);
  assert.equal(resolveBoundedVoiceAttempts(0), 3);
  assert.equal(resolveBoundedVoiceAttempts(-2), 3);
  assert.equal(resolveBoundedVoiceAttempts(2), 2);
  assert.equal(resolveBoundedVoiceAttempts(99), MAX_VOICE_ATTEMPTS);
});

test('evaluateAnchorDurationQuality gently flags short and long reference samples', () => {
  assert.deepEqual(evaluateAnchorDurationQuality(1.5), {
    status: 'short',
    warning: 'A clearer 3–10 second sample can help preserve this voice.',
  });
  assert.deepEqual(evaluateAnchorDurationQuality(20), {
    status: 'long',
    warning: 'A shorter 3–10 second sample can make this voice easier to match.',
  });
  assert.deepEqual(evaluateAnchorDurationQuality(6), { status: 'good', warning: null });
});

test('shouldRetryVoiceCandidate and evaluateVoiceCandidatePolicy check verdict, similarity, word check, and audio health', () => {
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'pass', speakerSimilarity: 0.8 }), false);
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'fail', speakerSimilarity: 0.9 }), true);
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'warn', speakerSimilarity: 0.4 }), true);
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'pass', speakerSimilarity: 0.8, speechCheck: { verdict: 'fail' } }), true);
  assert.equal(shouldRetryVoiceCandidate({ audioHealth: { isTooShort: true } }), true);
  assert.equal(shouldRetryVoiceCandidate({ audioHealth: { isMostlySilent: true } }), true);
  assert.equal(shouldRetryVoiceCandidate({ audioHealth: { durationAnomaly: true } }), true);
  assert.equal(shouldRetryVoiceCandidate(null), false);
  assert.equal(evaluateVoiceCandidatePolicy({ verdict: 'pass', speakerSimilarity: 0.72 }).status, 'verified');
  assert.equal(evaluateVoiceCandidatePolicy({ verdict: 'warn', speakerSimilarity: 0.55 }).status, 'failed');
});

test('selectBestVoiceCandidate strictly prefers passing candidates over failed candidates even with lower raw scores', () => {
  const failedHighScore = {
    seed: 10,
    verification: { verdict: 'fail', speakerSimilarity: 0.89, combinedScore: 0.89, audioHealth: {} },
  };
  const passingModerateScore = {
    seed: 20,
    verification: { verdict: 'pass', speakerSimilarity: 0.67, combinedScore: 0.67, audioHealth: {} },
  };
  assert.equal(isPassingVoiceCandidate(failedHighScore), false);
  assert.equal(isPassingVoiceCandidate(passingModerateScore), true);
  assert.equal(selectBestVoiceCandidate([failedHighScore, passingModerateScore]).seed, 20);
  assert.equal(selectBestVoiceCandidate([passingModerateScore, failedHighScore]).seed, 20);

  // Passing clipped candidate still beats a failed healthy candidate
  const passingClipped = {
    seed: 30,
    verification: { verdict: 'warn', speakerSimilarity: 0.75, combinedScore: 0.75, audioHealth: { isClipped: true } },
  };
  assert.equal(selectBestVoiceCandidate([failedHighScore, passingClipped]).seed, 30);

  // Among passing candidates, healthy audio beats unhealthy/clipped, then higher score wins
  const candidates = [
    { seed: 1, verification: { verdict: 'pass', combinedScore: 0.99, speakerSimilarity: 0.99, audioHealth: { isMostlySilent: true } } },
    { seed: 2, verification: { verdict: 'pass', combinedScore: 0.78, speakerSimilarity: 0.81, audioHealth: {} } },
    { seed: 3, verification: { verdict: 'pass', combinedScore: 0.82, speakerSimilarity: 0.74, audioHealth: {} } },
  ];
  assert.equal(selectBestVoiceCandidate(candidates).seed, 3);
  assert.equal(selectBestVoiceCandidate([]), null);
});

test('explicit versioned builders and aggregation handle verified, failed, unavailable, and skipped states', () => {
  const verified = buildVoiceVerificationSummary({ verdict: 'pass', speakerSimilarity: 0.86, combinedScore: 0.86, model: 'cam++' }, 1);
  const failed = buildVoiceVerificationSummary({ verdict: 'fail', speakerSimilarity: 0.41, combinedScore: 0.41, reasons: ['Low match'] }, 3);
  const unavailable = buildUnavailableVoiceVerification({ reason: '503 model missing', attempts: 1 });
  const skipped = buildSkippedVoiceVerification({ reason: 'disabled', detail: 'User disabled check' });

  assert.equal(verified.status, 'verified');
  assert.equal(verified.version, VOICE_VERIFICATION_SCHEMA_VERSION);
  assert.equal(failed.status, 'failed');
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(skipped.status, 'skipped');

  assert.equal(aggregateVoiceVerifications([verified, skipped]).status, 'verified');
  assert.equal(aggregateVoiceVerifications([verified, unavailable]).status, 'unavailable');
  assert.equal(aggregateVoiceVerifications([verified, unavailable, failed]).status, 'failed');
  assert.equal(aggregateVoiceVerifications([skipped]).status, 'skipped');
});

test('cache policy helpers reject unverified or stale-version entries when verification is required', () => {
  const verified = buildVoiceVerificationSummary({ verdict: 'pass', speakerSimilarity: 0.82, combinedScore: 0.82 }, 1);
  const failed = buildVoiceVerificationSummary({ verdict: 'fail', speakerSimilarity: 0.4, combinedScore: 0.4 }, 3);
  const unavailable = buildUnavailableVoiceVerification({ reason: 'offline' });
  const staleVersion = { ...verified, version: 0 };

  assert.equal(isCacheableVoiceVerification(verified, { requireVerified: true }), true);
  assert.equal(isCacheableVoiceVerification(failed, { requireVerified: true }), false);
  assert.equal(isCacheableVoiceVerification(failed, { requireVerified: false }), false);
  assert.equal(isCacheableVoiceVerification(unavailable, { requireVerified: true }), false);

  assert.equal(isValidCachedVoiceVerification(verified, { requireVerified: true }), true);
  assert.equal(isValidCachedVoiceVerification(null, { requireVerified: true }), false);
  assert.equal(isValidCachedVoiceVerification(staleVersion, { requireVerified: true }), false);
  assert.equal(isValidCachedVoiceVerification(unavailable, { requireVerified: true }), false);
  assert.equal(isValidCachedVoiceVerification(null, { requireVerified: false }), true);
});

test('formatVoiceMatchSummary formats all four explicit states and legacy payloads', () => {
  assert.deepEqual(formatVoiceMatchSummary({ verdict: 'pass', speakerSimilarity: 0.88 }), {
    status: 'verified', tone: 'pass', percent: 88, attempts: 1, visible: true, label: 'Voice match · 88%',
  });
  assert.deepEqual(formatVoiceMatchSummary({ verdict: 'fail', speakerSimilarity: 0.84, attempts: 3 }), {
    status: 'failed', tone: 'fail', percent: 84, attempts: 3, visible: true, label: 'Voice match · 84% (retried 2×)',
  });
  assert.equal(formatVoiceMatchSummary({ combinedScore: 0.5 }).tone, 'warn');

  const unavailSummary = formatVoiceMatchSummary(buildUnavailableVoiceVerification({ reason: 'offline' }));
  assert.equal(unavailSummary.status, 'unavailable');
  assert.equal(unavailSummary.tone, 'warn');
  assert.equal(unavailSummary.visible, true);
  assert.equal(unavailSummary.label, 'Voice match · Unavailable');

  const disabledSummary = formatVoiceMatchSummary(buildSkippedVoiceVerification({ reason: 'disabled' }));
  assert.equal(disabledSummary.status, 'skipped');
  assert.equal(disabledSummary.tone, 'neutral');
  assert.equal(disabledSummary.visible, true);
  assert.equal(disabledSummary.label, 'Voice match · Skipped');

  const noRefSummary = formatVoiceMatchSummary(buildSkippedVoiceVerification({ reason: 'no_reference_audio' }));
  assert.equal(noRefSummary.status, 'skipped');
  assert.equal(noRefSummary.visible, false);
});
