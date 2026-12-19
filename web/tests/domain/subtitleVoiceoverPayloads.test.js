/**
 * @fileoverview Unit tests for pure subtitle voiceover payload builders covering anchors, targets, clip records, take attachments, and job specs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnchorTag,
  buildClipRecordData,
  buildRestoreTakeAttachment,
  buildRestoredClipRecord,
  buildSegmentTakeAttachment,
  buildSubtitleExportRecord,
  buildTrackedSubtitleJobSpec,
  buildTrimTakeAttachment,
  buildTrimmedClipRecord,
  buildVoiceoverTargets,
  collectCombinedTargetClips,
  resolveCombinedVoiceLabel,
  sumClipDurations,
} from '../../src/domain/subtitleVoiceoverPayloads.js';

test('anchor tags encode source, exact clone flag, and prompt text', () => {
  assert.equal(buildAnchorTag(null), '');
  assert.equal(buildAnchorTag({ takeId: 't1', exactClone: true, promptText: 'hi' }), 't1:1:hi');
  assert.equal(buildAnchorTag({ fileName: 'voice.wav', exactClone: false }), 'voice.wav:0:');
  assert.equal(buildAnchorTag({ source: 'pin' }), 'pin:0:');
  assert.equal(buildAnchorTag({}), 'pinned:0:');
});

test('clip duration sums and combined labels handle missing or mixed character names', () => {
  assert.equal(sumClipDurations([]), null);
  assert.equal(sumClipDurations([{ durationSeconds: 1.5 }, { durationSeconds: null }, { durationSeconds: 0.5 }]), 2);
  assert.equal(resolveCombinedVoiceLabel([]), '');
  assert.equal(resolveCombinedVoiceLabel([{ characterName: 'Dara' }, { characterName: 'Dara' }]), 'Dara');
  assert.equal(resolveCombinedVoiceLabel([{ characterName: 'Dara' }, { characterName: 'Sophea' }]), '2 voices');
});

test('combined target collection respects scope and existing blobs', () => {
  const segments = [
    { id: 'cue-1', start: 0, end: 2 },
    { id: 'cue-2', start: 2, end: 4 },
    { id: 'cue-3', start: 4, end: 6 },
  ];
  const clips = {
    'cue-1': { blob: new Blob(['a']) },
    'cue-3': { blob: new Blob(['c']) },
  };
  const all = collectCombinedTargetClips(segments, ['cue-2'], clips, 'all');
  assert.equal(all.scope, 'all');
  assert.deepEqual(all.matched.map(seg => seg.id), ['cue-1', 'cue-3']);
  const selected = collectCombinedTargetClips(segments, ['cue-2', 'cue-3'], clips, 'selected');
  assert.equal(selected.scope, 'selected');
  assert.deepEqual(selected.matched.map(seg => seg.id), ['cue-3']);
  assert.equal(collectCombinedTargetClips(segments, [], clips, 'bogus').scope, 'all');
});

test('voiceover target builder enriches characters, anchors, and target context', () => {
  const context = { projectId: 'p1' };
  const plan = {
    targets: [
      { seg: { id: 'cue-1' }, voiceId: 'v1' },
      { seg: { id: 'cue-2' }, voiceId: 'missing' },
    ],
    missingTextIds: [],
  };
  const characters = [{ id: 'v1', name: 'Dara' }];
  const anchors = { v1: { takeId: 'a1' } };
  const enriched = buildVoiceoverTargets({ plan, characters, anchors, context });
  assert.equal(enriched.targets[0].segmentId, 'cue-1');
  assert.equal(enriched.targets[0].character, characters[0]);
  assert.equal(enriched.targets[0].anchor, anchors.v1);
  assert.equal(enriched.targets[0].context, context);
  assert.equal(enriched.targets[1].character, null);
  assert.equal(enriched.targets[1].anchor, null);
  assert.deepEqual(buildVoiceoverTargets({ plan: {}, characters, anchors, context }).targets, []);
});

test('clip record metadata computes effective duration and preserves recording identity', () => {
  const blob = new Blob(['wav']);
  const record = buildClipRecordData({
    recording: { blob, id: 'take-1', seed: 42, audioDurationSeconds: 1.75 },
    text: 'Hello',
    character: { id: 'v1', name: 'Dara' },
    signature: 'sig',
    url: 'blob:test/1',
  });
  assert.deepEqual(record, {
    blob,
    url: 'blob:test/1',
    text: 'Hello',
    characterId: 'v1',
    characterName: 'Dara',
    durationSeconds: 1.75,
    signature: 'sig',
    seed: 42,
    takeId: 'take-1',
    preTrimClip: null,
  });
  const explicit = buildClipRecordData({
    recording: { blob },
    text: 'Hi',
    character: { id: 'v1', name: 'Dara' },
    signature: 'sig2',
    durationSeconds: 2.5,
  });
  assert.equal(explicit.durationSeconds, 2.5);
  assert.equal(explicit.url, '');
  assert.equal(explicit.seed, null);
});

test('take attachment payloads preserve exact field shapes for standard, trim, and restore flows', () => {
  const clip = {
    text: 'Hello',
    characterId: 'v1',
    characterName: 'Dara',
    signature: 'sig',
    seed: 7,
    preTrimClip: { audioAssetId: 'old-a', durationSeconds: 3 },
  };
  assert.deepEqual(buildSegmentTakeAttachment({
    takeId: 't1',
    audioAssetId: 'a1',
    text: 'Hello',
    characterId: 'v1',
    characterName: 'Dara',
    signature: 'sig',
    durationSeconds: 2,
    seed: 7,
  }), {
    takeId: 't1',
    audioAssetId: 'a1',
    text: 'Hello',
    characterId: 'v1',
    characterName: 'Dara',
    signature: 'sig',
    durationSeconds: 2,
    seed: 7,
  });
  const trimPayload = buildTrimTakeAttachment({
    clip,
    audioAssetId: 'a2',
    durationSeconds: 2,
    preTrimClip: clip.preTrimClip,
  });
  assert.deepEqual(trimPayload, {
    audioAssetId: 'a2',
    text: 'Hello',
    characterId: 'v1',
    characterName: 'Dara',
    signature: 'sig',
    durationSeconds: 2,
    seed: 7,
    preTrimAssetId: 'old-a',
    preTrimDuration: 3,
  });
  assert.equal('takeId' in trimPayload, false);
  assert.deepEqual(buildRestoreTakeAttachment({ clip, audioAssetId: 'old-a' }), {
    audioAssetId: 'old-a',
    text: 'Hello',
    characterId: 'v1',
    characterName: 'Dara',
    signature: 'sig',
    durationSeconds: 3,
    seed: 7,
  });
});

test('trim and restore clip record transitions keep pre-trim snapshots and asset IDs intact', () => {
  const blob = new Blob(['old']);
  const trimmedBlob = new Blob(['new']);
  const preTrimClip = { blob, durationSeconds: 3, audioAssetId: 'old-a' };
  const clip = {
    blob,
    url: 'blob:old',
    text: 'Hello',
    durationSeconds: 3,
    audioAssetId: 'old-a',
    preTrimClip: null,
  };
  const trimmed = buildTrimmedClipRecord({
    clip,
    blob: trimmedBlob,
    url: 'blob:new',
    durationSeconds: 2,
    preTrimClip,
    outputAssetId: 'a2',
  });
  assert.equal(trimmed.blob, trimmedBlob);
  assert.equal(trimmed.audioAssetId, 'a2');
  assert.equal(trimmed.preTrimClip, preTrimClip);
  const trimmedNoUpload = buildTrimmedClipRecord({
    clip,
    blob: trimmedBlob,
    url: 'blob:new',
    durationSeconds: 2,
    preTrimClip,
    outputAssetId: null,
  });
  assert.equal(trimmedNoUpload.audioAssetId, 'old-a');
  const restored = buildRestoredClipRecord({ clip: trimmed, url: 'blob:old-restored' });
  assert.equal(restored.blob, blob);
  assert.equal(restored.durationSeconds, 3);
  assert.equal(restored.audioAssetId, 'old-a');
  assert.equal(restored.preTrimClip, null);
  assert.equal(buildRestoredClipRecord({ clip, url: 'blob:x' }), clip);
});

test('tracked subtitle job spec and export metadata builders shape payloads', () => {
  const spec = buildTrackedSubtitleJobSpec({
    targets: [
      { seg: { id: 'cue-1' }, voiceId: 'v1' },
      { seg: { id: 'cue-2' }, voiceId: 'v2' },
      { seg: { id: 'cue-3' }, voiceId: 'v1' },
    ],
    projectTitle: 'Demo',
    videoFile: { name: 'video.mp4' },
    projectId: 'proj-1',
    activeCharacter: { id: 'v1' },
    items: [{ itemId: 'cue-1' }],
    artifacts: [],
    lockedSeeds: { v1: 99 },
    terminology: [{ term: 'x' }],
    speechLanguage: 'km',
  });
  assert.equal(spec.type, 'subtitle_voiceover');
  assert.equal(spec.title, 'Demo (3 frames)');
  assert.equal(spec.projectId, 'proj-1');
  assert.deepEqual(spec.metadata.voiceIds, ['v1', 'v2']);
  assert.deepEqual(spec.metadata.voiceAssignments, { 'cue-1': 'v1', 'cue-2': 'v2', 'cue-3': 'v1' });
  assert.equal(spec.metadata.seed, 99);
  assert.equal(spec.metadata.voiceId, 'v1');
  const fallbackSpec = buildTrackedSubtitleJobSpec({
    targets: [],
    videoFile: { name: 'clip.mp4' },
    activeCharacter: { id: 'v1' },
    items: [],
    artifacts: [],
  });
  assert.equal(fallbackSpec.title, 'clip.mp4 (0 frames)');
  assert.equal(fallbackSpec.projectId, null);
  assert.equal(fallbackSpec.projectTitle, 'clip.mp4');

  assert.deepEqual(buildSubtitleExportRecord({
    filename: 'demo.wav',
    durationSeconds: 3.5,
    langMeta: { bcp47: 'en-US', label: 'English' },
  }), {
    filename: 'demo.wav',
    durationSeconds: 3.5,
    languageCode: 'en-US',
    languageLabel: 'English',
  });
  assert.equal(buildSubtitleExportRecord({ filename: 'x.wav', langMeta: {} }).durationSeconds, null);
});
