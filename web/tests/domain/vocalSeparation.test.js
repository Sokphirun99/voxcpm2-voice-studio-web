/**
 * @fileoverview Pure domain tests for vocal-separation readiness and dub original-audio source selection.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DUB_ORIGINAL_AUDIO_SOURCES,
  VOCAL_SEPARATOR_STATUS,
  resolveDubOriginalAudioSource,
  resolveTranscribeVocalSeparation,
  resolveVocalSeparatorStatus,
} from '../../src/domain/vocalSeparation.js';

test('vocal separator readiness requires a checked online health response and an explicit cached flag', () => {
  assert.deepEqual(resolveVocalSeparatorStatus(null), {
    state: VOCAL_SEPARATOR_STATUS.CHECKING,
    ready: false,
    label: 'Checking offline cache…',
    detail: 'Checking whether the vocal-separation model is cached locally. It is never downloaded automatically.',
  });
  assert.equal(resolveVocalSeparatorStatus({ checked: true, online: false, vocalSeparatorReady: true }).state, VOCAL_SEPARATOR_STATUS.OFFLINE);
  assert.equal(resolveVocalSeparatorStatus({ checked: true, online: true, vocalSeparatorReady: false }).state, VOCAL_SEPARATOR_STATUS.NOT_CACHED);
  assert.equal(resolveVocalSeparatorStatus({ checked: true, online: true }).state, VOCAL_SEPARATOR_STATUS.NOT_CACHED);
  const ready = resolveVocalSeparatorStatus({ checked: true, online: true, vocalSeparatorReady: true });
  assert.equal(ready.state, VOCAL_SEPARATOR_STATUS.READY);
  assert.equal(ready.ready, true);
  assert.match(ready.label, /Cached offline/);
});

test('transcription opts into vocal separation only when requested, online, cached, and not merely relinking', () => {
  const ready = { checked: true, online: true, vocalSeparatorReady: true };
  const notCached = { checked: true, online: true, vocalSeparatorReady: false };
  assert.equal(resolveTranscribeVocalSeparation({ requested: false, health: ready }), false);
  assert.equal(resolveTranscribeVocalSeparation({ requested: true, health: notCached }), false);
  assert.equal(resolveTranscribeVocalSeparation({ requested: true, health: { checked: true, online: false, vocalSeparatorReady: true } }), false);
  assert.equal(resolveTranscribeVocalSeparation({ requested: true, health: null }), false);
  assert.equal(resolveTranscribeVocalSeparation({ requested: true, health: ready, relinking: true }), false);
  assert.equal(resolveTranscribeVocalSeparation({ requested: true, health: ready }), true);
});

test('dub original-audio source uses the BGM stem only for the matching separated job', () => {
  assert.equal(
    resolveDubOriginalAudioSource({ jobId: 'job-a', vocalSeparationJobId: 'job-a', audioMode: 'duck' }),
    DUB_ORIGINAL_AUDIO_SOURCES.BGM_STEM
  );
  assert.equal(
    resolveDubOriginalAudioSource({ jobId: 'job-a', vocalSeparationJobId: 'job-a', audioMode: 'mute' }),
    DUB_ORIGINAL_AUDIO_SOURCES.BGM_STEM
  );
  assert.equal(
    resolveDubOriginalAudioSource({ jobId: 'job-b', vocalSeparationJobId: 'job-a', audioMode: 'duck' }),
    DUB_ORIGINAL_AUDIO_SOURCES.FULL
  );
  assert.equal(
    resolveDubOriginalAudioSource({ jobId: 'job-a', vocalSeparationJobId: '', audioMode: 'duck' }),
    DUB_ORIGINAL_AUDIO_SOURCES.FULL
  );
  assert.equal(resolveDubOriginalAudioSource({}), DUB_ORIGINAL_AUDIO_SOURCES.FULL);
  assert.equal(
    resolveDubOriginalAudioSource({ jobId: 'job-a', vocalSeparationJobId: 'job-a', audioMode: 'original' }),
    DUB_ORIGINAL_AUDIO_SOURCES.FULL
  );
});
