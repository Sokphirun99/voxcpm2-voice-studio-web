import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveDubbingWorkflow } from '../../src/domain/dubbingWorkflow.js';

test('dubbing guide derives import, dialogue, language, voice and narration stages from project state', () => {
  assert.equal(deriveDubbingWorkflow().currentStep, 'media');
  assert.equal(deriveDubbingWorkflow({ hasMedia: true }).currentStep, 'transcript');
  assert.equal(deriveDubbingWorkflow({ cueCount: 2, speechMode: 'original' }).currentStep, 'narration');
  assert.equal(deriveDubbingWorkflow({
    cueCount: 2,
    speechMode: 'translated',
    missingTranslationCount: 1,
  }).currentStep, 'language');
  assert.equal(deriveDubbingWorkflow({
    cueCount: 2,
    speechMode: 'translated',
    staleTranslationCount: 1,
  }).currentStep, 'language');
  assert.equal(deriveDubbingWorkflow({
    cueCount: 2,
    speechMode: 'translated',
    missingTranslationCount: 1,
    speakerCount: 2,
    unassignedSpeakerCount: 1,
  }).currentStep, 'language', 'dialogue language must be resolved before voice mapping');
  assert.equal(deriveDubbingWorkflow({
    cueCount: 2,
    speakerCount: 2,
    unassignedSpeakerCount: 1,
  }).currentStep, 'voices');
});

test('dubbing guide derives timing and export readiness without treating export history as completion', () => {
  const timing = deriveDubbingWorkflow({
    hasMedia: true,
    cueCount: 2,
    eligibleVoiceCount: 2,
    readyVoiceCount: 2,
    unresolvedMismatchCount: 1,
  });
  assert.equal(timing.currentStep, 'timing');
  assert.equal(timing.needsTimingReview, true);

  const originalAudio = deriveDubbingWorkflow({
    cueCount: 2,
    speechMode: 'original',
    eligibleVoiceCount: 0,
    audioMode: 'original',
    unresolvedMismatchCount: 3,
  });
  assert.equal(originalAudio.currentStep, 'export');

  const alreadyExported = deriveDubbingWorkflow({
    hasMedia: true,
    cueCount: 2,
    eligibleVoiceCount: 2,
    readyVoiceCount: 2,
    audioMode: 'original',
    hasExportedDub: true,
  });
  assert.equal(alreadyExported.currentStep, 'export');
  assert.equal(alreadyExported.steps.find(step => step.id === 'export').status, 'current');
  assert.equal(alreadyExported.steps.find(step => step.id === 'export').status, 'current', 'prior export history does not change the next action');
});

test('audio-only and captions-only projects keep supported narration and WAV paths available', () => {
  assert.equal(deriveDubbingWorkflow({ isAudioOnly: true }).currentStep, 'transcript');
  assert.equal(deriveDubbingWorkflow({ cueCount: 2, eligibleVoiceCount: 2, readyVoiceCount: 2 }).currentStep, 'export');
  assert.equal(deriveDubbingWorkflow({
    cueCount: 3,
    eligibleVoiceCount: 3,
    readyVoiceCount: 1,
    exportScope: 'selected',
    missingExportScopeCount: 0,
  }).currentStep, 'export', 'a ready selected scope does not force narration for every cue');
});
