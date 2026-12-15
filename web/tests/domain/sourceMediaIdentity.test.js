import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySourceMediaIdentity,
  resolveSourceMediaSelection,
} from '../../src/domain/sourceMediaIdentity.js';

test('source media identity trusts only matching content fingerprints, not filenames', () => {
  const fingerprint = `sha256-chunks-v1:${'b'.repeat(64)}`;

  assert.equal(classifySourceMediaIdentity({ savedFingerprint: fingerprint, candidateFingerprint: fingerprint }), 'same');
  assert.equal(
    classifySourceMediaIdentity({
      savedFingerprint: fingerprint,
      candidateFingerprint: `sha256-chunks-v1:${'c'.repeat(64)}`,
      fileName: 'same-name.mp4',
    }),
    'different'
  );
});

test('source media identity requires review when either fingerprint is unavailable', () => {
  const fingerprint = `sha256-chunks-v1:${'b'.repeat(64)}`;

  assert.equal(classifySourceMediaIdentity({ savedFingerprint: null, candidateFingerprint: fingerprint }), 'uncertain');
  assert.equal(classifySourceMediaIdentity({ savedFingerprint: fingerprint, candidateFingerprint: null }), 'uncertain');
  assert.equal(classifySourceMediaIdentity({ savedFingerprint: 'invalid', candidateFingerprint: fingerprint }), 'uncertain');
});

test('source selection policy preserves work, re-links only matching content, and flags changed or uncertain media for review', () => {
  const fingerprint = `sha256-chunks-v1:${'b'.repeat(64)}`;
  const changedFingerprint = `sha256-chunks-v1:${'c'.repeat(64)}`;
  const current = {
    projectId: 'project-1',
    videoFileName: 'lesson.mp4',
    sourceAssetId: 'asset-1',
    sourceAsset: { id: 'asset-1' },
    segments: [{ id: 'cue-1' }],
    exportHistory: [],
    sourceMediaChanged: false,
    relinkSourceMedia: false,
    videoFile: null,
  };

  assert.deepEqual(
    resolveSourceMediaSelection({
      current,
      savedFingerprint: fingerprint,
      candidateFingerprint: fingerprint,
    }),
    {
      identity: 'same',
      isSameSource: true,
      relinkSourceMedia: true,
      keepExistingWork: true,
      sourceMediaChanged: false,
    },
  );
  assert.deepEqual(
    resolveSourceMediaSelection({
      current,
      savedFingerprint: fingerprint,
      candidateFingerprint: changedFingerprint,
    }),
    {
      identity: 'different',
      isSameSource: false,
      relinkSourceMedia: false,
      keepExistingWork: true,
      sourceMediaChanged: true,
    },
  );
  assert.deepEqual(
    resolveSourceMediaSelection({
      current,
      savedFingerprint: null,
      candidateFingerprint: changedFingerprint,
    }),
    {
      identity: 'uncertain',
      isSameSource: false,
      relinkSourceMedia: false,
      keepExistingWork: true,
      sourceMediaChanged: true,
    },
  );
});

test('source selection policy keeps prior review state and does not mark an empty transcript stale', () => {
  const fingerprint = `sha256-chunks-v1:${'b'.repeat(64)}`;

  assert.deepEqual(
    resolveSourceMediaSelection({
      current: {
        sourceMediaChanged: true,
        relinkSourceMedia: true,
        videoFile: { name: 'current.mp4' },
        segments: [{ id: 'cue-1' }],
      },
      savedFingerprint: fingerprint,
      candidateFingerprint: fingerprint,
    }),
    {
      identity: 'same',
      isSameSource: true,
      relinkSourceMedia: false,
      keepExistingWork: true,
      sourceMediaChanged: true,
    },
  );
  assert.deepEqual(
    resolveSourceMediaSelection({
      current: { segments: [], sourceMediaChanged: false },
      savedFingerprint: null,
      candidateFingerprint: null,
    }),
    {
      identity: 'uncertain',
      isSameSource: false,
      relinkSourceMedia: false,
      keepExistingWork: false,
      sourceMediaChanged: false,
    },
  );
});
