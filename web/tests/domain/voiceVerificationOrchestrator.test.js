import test from 'node:test';
import assert from 'node:assert/strict';
import { SynthesisCancelledError, SynthesisError } from '../../src/domain/errors.js';
import { createSynthesizeSpeechUseCase } from '../../src/domain/useCases.js';
import { MAX_VOICE_ATTEMPTS, VOICE_VERIFICATION_POLICY_VERSION, VOICE_VERIFICATION_SCHEMA_VERSION } from '../../src/domain/voiceConsistency.js';
import { synthesizeCandidateWithVerification } from '../../src/domain/voiceVerificationOrchestrator.js';

const CHAR_NISA = {
  id: 'char-nisa',
  name: 'Nisa',
  instruction: 'Warm female narrator',
  defaultSeed: 42,
};

const KHMER_AND_ENGLISH_EVAL_FIXTURES = Object.freeze([
  {
    id: 'km-greeting',
    language: 'km',
    script: 'សួស្តីអ្នកទាំងអស់គ្នា ថ្ងៃនេះយើងនឹងនិយាយអំពីគម្រោងថ្មីរបស់យើង។',
    expectedLanguage: 'km',
  },
  {
    id: 'km-mixed-english',
    language: 'km',
    script: 'សូមស្វាគមន៍មកកាន់ Voice Studio សម្រាប់ការបង្កើតសំឡេងភាសាខ្មែរ។',
    expectedLanguage: 'km',
  },
  {
    id: 'en-narration',
    language: 'en',
    script: 'Welcome back to Voice Studio. Today we will verify locked speaker consistency across every segment.',
    expectedLanguage: 'auto',
  },
]);

function makeWavBlob(samples = [120, -120, 240, -240], sampleRate = 48000) {
  const dataSize = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  samples.forEach((sample, idx) => view.setInt16(44 + idx * 2, sample, true));
  return new Blob([buf], { type: 'audio/wav' });
}

test('voiceVerificationOrchestrator reports explicit skipped and unavailable states cleanly', async () => {
  const synthCalls = [];
  const synthesizeAttempt = async ({ payload }) => {
    synthCalls.push(payload.seed);
    return { blob: makeWavBlob(), seed: payload.seed, referenceFile: null };
  };

  const noRef = await synthesizeCandidateWithVerification({
    synthesizeAttempt,
    payload: { seed: 10 },
    referenceBlob: null,
    expectedText: 'Hello world',
    voiceVerifier: { async verifyVoice() { throw new Error('must not run'); } },
  });
  assert.equal(noRef.voiceVerification.status, 'skipped');
  assert.equal(noRef.voiceVerification.skipReason, 'no_reference_audio');

  const disabled = await synthesizeCandidateWithVerification({
    synthesizeAttempt,
    payload: { seed: 11 },
    referenceBlob: makeWavBlob(),
    expectedText: 'Hello world',
    verifyVoiceConsistency: false,
    voiceVerifier: { async verifyVoice() { throw new Error('must not run'); } },
  });
  assert.equal(disabled.voiceVerification.status, 'skipped');
  assert.equal(disabled.voiceVerification.skipReason, 'disabled');

  const noPort = await synthesizeCandidateWithVerification({
    synthesizeAttempt,
    payload: { seed: 12 },
    referenceBlob: makeWavBlob(),
    expectedText: 'Hello world',
    voiceVerifier: null,
  });
  assert.equal(noPort.voiceVerification.status, 'unavailable');
  assert.equal(synthCalls.length, 3);
});

test('voiceVerificationOrchestrator clamps excessive retry limits and prefers passing over failed candidates', async () => {
  let attempts = 0;
  const verdicts = [
    { verdict: 'fail', speakerSimilarity: 0.85, combinedScore: 0.85, audioHealth: {} },
    { verdict: 'fail', speakerSimilarity: 0.80, combinedScore: 0.80, audioHealth: {} },
    { verdict: 'fail', speakerSimilarity: 0.78, combinedScore: 0.78, audioHealth: {} },
    { verdict: 'fail', speakerSimilarity: 0.77, combinedScore: 0.77, audioHealth: {} },
    { verdict: 'fail', speakerSimilarity: 0.76, combinedScore: 0.76, audioHealth: {} },
    { verdict: 'pass', speakerSimilarity: 0.95, combinedScore: 0.95, audioHealth: {} },
  ];
  const bounded = await synthesizeCandidateWithVerification({
    synthesizeAttempt: async ({ payload }) => {
      attempts += 1;
      return { blob: makeWavBlob([attempts]), seed: payload.seed, referenceFile: null };
    },
    payload: { seed: 100 },
    referenceBlob: makeWavBlob(),
    expectedText: 'Bounded retry check',
    maxConsistencyAttempts: 99,
    voiceVerifier: { async verifyVoice() { return verdicts[attempts - 1]; } },
  });
  assert.equal(attempts, MAX_VOICE_ATTEMPTS);
  assert.equal(bounded.voiceVerification.status, 'failed');
  assert.equal(bounded.voiceVerification.attempts, MAX_VOICE_ATTEMPTS);

  // Passing attempt 2 with lower raw score must beat failed attempt 1 with higher raw score
  let passAttempt = 0;
  const preferred = await synthesizeCandidateWithVerification({
    synthesizeAttempt: async ({ payload }) => {
      passAttempt += 1;
      return { blob: makeWavBlob([passAttempt * 10]), seed: payload.seed, referenceFile: null };
    },
    payload: { seed: 200 },
    referenceBlob: makeWavBlob(),
    expectedText: 'Prefer passing candidate',
    maxConsistencyAttempts: 3,
    voiceVerifier: {
      async verifyVoice() {
        return passAttempt === 1
          ? { verdict: 'fail', speakerSimilarity: 0.88, combinedScore: 0.88, audioHealth: {} }
          : { verdict: 'pass', speakerSimilarity: 0.68, combinedScore: 0.68, audioHealth: {} };
      },
    },
  });
  assert.equal(preferred.seed, 201);
  assert.equal(preferred.voiceVerification.status, 'verified');
  assert.equal(preferred.voiceVerification.speakerSimilarity, 0.68);
});

test('cancellation is enforced before synthesis, during synthesis, during verification, and between retries', async () => {
  // 1. Pre-aborted signal short-circuits without touching gateway or verifier
  const preAborted = new AbortController();
  preAborted.abort();
  let called = false;
  const useCase = createSynthesizeSpeechUseCase({
    speechGateway: {
      async uploadReferenceAudio() { called = true; return { path: '/tmp/ref.wav' }; },
      async synthesize() { called = true; return { blob: makeWavBlob(), seed: 1 }; },
    },
    voiceVerifier: {
      async verifyVoice() { called = true; return { verdict: 'pass', speakerSimilarity: 0.9 }; },
    },
  });
  await assert.rejects(
    useCase.execute({
      script: 'Hello world',
      character: CHAR_NISA,
      anchor: { characterId: CHAR_NISA.id, blob: makeWavBlob() },
      guidance: 2, steps: 10, seed: 1, styleMode: 'natural', masterAudio: false,
      signal: preAborted.signal,
    }),
    SynthesisCancelledError
  );
  assert.equal(called, false);

  // 2. Abort during verification throws SynthesisCancelledError (never degrades to unavailable)
  const midVerifyController = new AbortController();
  await assert.rejects(
    synthesizeCandidateWithVerification({
      synthesizeAttempt: async ({ payload }) => ({ blob: makeWavBlob(), seed: payload.seed, referenceFile: null }),
      payload: { seed: 50 },
      referenceBlob: makeWavBlob(),
      expectedText: 'Cancel mid-verify',
      signal: midVerifyController.signal,
      voiceVerifier: {
        async verifyVoice({ signal }) {
          midVerifyController.abort();
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          return { verdict: 'pass', speakerSimilarity: 0.9 };
        },
      },
    }),
    SynthesisCancelledError
  );

  // 3. Abort during retry progress callback stops before attempt 2 starts
  const betweenRetriesController = new AbortController();
  let synthCount = 0;
  await assert.rejects(
    synthesizeCandidateWithVerification({
      synthesizeAttempt: async ({ payload }) => {
        synthCount += 1;
        return { blob: makeWavBlob(), seed: payload.seed, referenceFile: null };
      },
      payload: { seed: 60 },
      referenceBlob: makeWavBlob(),
      expectedText: 'Cancel between retries',
      signal: betweenRetriesController.signal,
      onProgress: () => betweenRetriesController.abort(),
      voiceVerifier: {
        async verifyVoice() { return { verdict: 'fail', speakerSimilarity: 0.4, audioHealth: {} }; },
      },
    }),
    SynthesisCancelledError
  );
  assert.equal(synthCount, 1);
});

test('synthesis cache never bypasses locked-voice verification and persists versioned verification metadata', async () => {
  const store = new Map();
  let synthCalls = 0;
  let verifyCalls = 0;
  let nextVerdict = { verdict: 'pass', speakerSimilarity: 0.87, combinedScore: 0.87, audioHealth: {}, model: 'cam++' };

  const synthesisCache = {
    async computeKey(spec) {
      return `key:${spec.text}:${spec.verifyVoiceConsistency}:${spec.verificationPolicyVersion}`;
    },
    async getCachedAudio(key) {
      return store.get(key) || null;
    },
    async putCachedAudio(key, blob, meta) {
      store.set(key, { blob, seed: meta.seed, voiceVerification: meta.voiceVerification ?? null });
    },
  };

  const useCase = createSynthesizeSpeechUseCase({
    speechGateway: {
      async uploadReferenceAudio() { return { path: '/tmp/ref.wav' }; },
      async synthesize({ seed }) {
        synthCalls += 1;
        return { blob: makeWavBlob([synthCalls]), seed };
      },
    },
    voiceVerifier: {
      async verifyVoice() {
        verifyCalls += 1;
        return nextVerdict;
      },
    },
    synthesisCache,
  });

  const anchor = { characterId: CHAR_NISA.id, blob: makeWavBlob([7, 8]) };

  // Pre-seed a legacy unverified cache entry under the verified key -> must NOT bypass verification
  const verifiedKey = `key:Hello cache:true:${VOICE_VERIFICATION_POLICY_VERSION}`;
  store.set(verifiedKey, { blob: makeWavBlob([99]), seed: 123, voiceVerification: null });

  const first = await useCase.execute({
    script: 'Hello cache',
    character: CHAR_NISA,
    anchor,
    guidance: 2, steps: 10, seed: 123, styleMode: 'natural', masterAudio: false,
    verifyVoiceConsistency: true,
  });
  assert.equal(first.recording.fromCache, false);
  assert.equal(synthCalls, 1);
  assert.equal(verifyCalls, 1);
  assert.equal(first.recording.voiceVerification.status, 'verified');
  assert.equal(first.recording.voiceVerification.version, VOICE_VERIFICATION_SCHEMA_VERSION);

  // Second run hits verified cache and restores versioned verification metadata without re-synthesizing
  const second = await useCase.execute({
    script: 'Hello cache',
    character: CHAR_NISA,
    anchor,
    guidance: 2, steps: 10, seed: 123, styleMode: 'natural', masterAudio: false,
    verifyVoiceConsistency: true,
  });
  assert.equal(second.recording.fromCache, true);
  assert.equal(synthCalls, 1);
  assert.equal(second.recording.voiceVerification.status, 'verified');
  assert.equal(second.recording.voiceVerification.speakerSimilarity, 0.87);

  // Failed verification must NOT be written into cache
  nextVerdict = { verdict: 'fail', speakerSimilarity: 0.35, combinedScore: 0.35, audioHealth: {} };
  const failed = await useCase.execute({
    script: 'Failed take must not cache',
    character: CHAR_NISA,
    anchor,
    guidance: 2, steps: 10, seed: 500, styleMode: 'natural', masterAudio: false,
    verifyVoiceConsistency: true,
    maxConsistencyAttempts: 1,
  });
  assert.equal(failed.recording.voiceVerification.status, 'failed');
  assert.equal(store.has(`key:Failed take must not cache:true:${VOICE_VERIFICATION_POLICY_VERSION}`), false);
});

test('Khmer and English evaluation fixtures route language accurately and record verified summaries', async () => {
  const observedLanguages = [];
  const useCase = createSynthesizeSpeechUseCase({
    speechGateway: {
      async uploadReferenceAudio() { return { path: '/tmp/ref.wav' }; },
      async synthesize({ seed }) { return { blob: makeWavBlob([10, -10, 20, -20]), seed }; },
    },
    voiceVerifier: {
      async verifyVoice({ language, expectedText }) {
        observedLanguages.push({ language, expectedText });
        return {
          verdict: 'pass',
          speakerSimilarity: language === 'km' ? 0.84 : 0.89,
          speakerVerdict: 'pass',
          combinedScore: language === 'km' ? 0.84 : 0.89,
          audioHealth: { isTooShort: false, isMostlySilent: false, isClipped: false, durationAnomaly: false },
          reasons: [],
          model: '3dspeaker-campplus-zh-en-16k',
        };
      },
    },
  });

  const anchor = { characterId: CHAR_NISA.id, blob: makeWavBlob([1, 2, 3, 4]) };
  for (const fixture of KHMER_AND_ENGLISH_EVAL_FIXTURES) {
    const result = await useCase.execute({
      script: fixture.script,
      character: CHAR_NISA,
      anchor,
      guidance: 2,
      steps: 10,
      seed: 42,
      autoFormatKhmer: false,
      styleMode: 'natural',
      masterAudio: false,
      verifyVoiceConsistency: true,
    });
    assert.equal(result.recording.voiceVerification.status, 'verified', fixture.id);
    assert.equal(result.recording.voiceVerification.version, VOICE_VERIFICATION_SCHEMA_VERSION, fixture.id);
    assert.equal(observedLanguages.at(-1).language, fixture.expectedLanguage, fixture.id);
  }
});

test('verifier outage on attempt 2 preserves prior scored candidate instead of losing verification data', async () => {
  let call = 0;
  const result = await synthesizeCandidateWithVerification({
    synthesizeAttempt: async ({ payload }) => ({ blob: makeWavBlob([payload.seed]), seed: payload.seed, referenceFile: null }),
    payload: { seed: 70 },
    referenceBlob: makeWavBlob(),
    expectedText: 'Mid-retry outage',
    maxConsistencyAttempts: 3,
    voiceVerifier: {
      async verifyVoice() {
        call += 1;
        if (call === 1) return { verdict: 'fail', speakerSimilarity: 0.58, combinedScore: 0.58, audioHealth: {} };
        throw new SynthesisError('503 temporary disconnect');
      },
    },
  });
  assert.equal(call, 2);
  assert.equal(result.seed, 70);
  assert.equal(result.voiceVerification.status, 'failed');
  assert.equal(result.voiceVerification.speakerSimilarity, 0.58);
});
