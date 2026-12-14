import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_VOICE_ATTEMPTS,
  DEFAULT_VOICE_SIMILARITY_THRESHOLD,
  MAX_RECOMMENDED_ANCHOR_SEC,
  MIN_RECOMMENDED_ANCHOR_SEC,
  evaluateAnchorDurationQuality,
  formatVoiceMatchSummary,
  selectBestVoiceCandidate,
  shouldRetryVoiceCandidate,
} from '../../src/domain/voiceConsistency.js';

test('voice consistency exports stable retry and anchor duration defaults', () => {
  assert.equal(DEFAULT_VOICE_SIMILARITY_THRESHOLD, 0.62);
  assert.equal(DEFAULT_MAX_VOICE_ATTEMPTS, 3);
  assert.equal(MIN_RECOMMENDED_ANCHOR_SEC, 2.0);
  assert.equal(MAX_RECOMMENDED_ANCHOR_SEC, 15.0);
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

test('shouldRetryVoiceCandidate checks verdict, similarity, and audio health', () => {
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'pass', speakerSimilarity: 0.8 }), false);
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'fail', speakerSimilarity: 0.9 }), true);
  assert.equal(shouldRetryVoiceCandidate({ verdict: 'warn', speakerSimilarity: 0.4 }), true);
  assert.equal(shouldRetryVoiceCandidate({ audioHealth: { isTooShort: true } }), true);
  assert.equal(shouldRetryVoiceCandidate({ audioHealth: { isMostlySilent: true } }), true);
  assert.equal(shouldRetryVoiceCandidate({ audioHealth: { durationAnomaly: true } }), true);
  assert.equal(shouldRetryVoiceCandidate(null), false);
});

test('selectBestVoiceCandidate favors healthy audio then the strongest combined score', () => {
  const candidates = [
    { seed: 1, verification: { combinedScore: 0.99, audioHealth: { isMostlySilent: true } } },
    { seed: 2, verification: { combinedScore: 0.78, speakerSimilarity: 0.81, audioHealth: {} } },
    { seed: 3, verification: { combinedScore: 0.82, speakerSimilarity: 0.74, audioHealth: {} } },
  ];
  assert.equal(selectBestVoiceCandidate(candidates).seed, 3);
  assert.equal(selectBestVoiceCandidate([{ seed: 4, verification: { speakerSimilarity: 0.4 } }, { seed: 5, verification: { speakerSimilarity: 0.8 } }]).seed, 5);
  assert.equal(selectBestVoiceCandidate([]), null);
});

test('formatVoiceMatchSummary reports tone, percentage, and retry count', () => {
  assert.deepEqual(formatVoiceMatchSummary({ verdict: 'pass', speakerSimilarity: 0.88 }), {
    tone: 'pass', percent: 88, attempts: 1, label: 'Voice match · 88%',
  });
  assert.deepEqual(formatVoiceMatchSummary({ verdict: 'fail', speakerSimilarity: 0.84, attempts: 3 }), {
    tone: 'fail', percent: 84, attempts: 3, label: 'Voice match · 84% (retried 2×)',
  });
  assert.equal(formatVoiceMatchSummary({ combinedScore: 0.5 }).tone, 'warn');
});
