/**
 * @fileoverview Unit tests for pure subtitle voiceover selection, take, spill, readiness, and dub export validation transitions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { SynthesisCancelledError } from '../../src/domain/errors.js';
import {
  doesAlignedClipMatchReadiness,
  doesClipMatchScopedIds,
  filterSelectionToSegments,
  isRateLimitedError,
  isVoiceoverCancellationError,
  isVoiceoverTargetCurrentInContext,
  pruneRecordToSegments,
  removeRecordEntry,
  resolveAlignedVoiceExportAvailability,
  resolveCombinedScopeMismatchMessage,
  resolveDubExportAvailability,
  resolveExplicitSelection,
  resolveNarrationReadinessMessage,
  resolvePreTrimClipSnapshot,
  resolveSafeTrimSeconds,
  resolveSelectAllSelection,
  resolveSpillApprovalDecision,
  resolveTakeDeletion,
  toggleSegmentSelection,
  upsertSegmentClip,
} from '../../src/domain/subtitleVoiceoverState.js';

const SEGMENTS = [
  { id: 'cue-1', start: 0, end: 2, text: 'One' },
  { id: 'cue-2', start: 2.5, end: 4, text: 'Two' },
  { id: 'cue-3', start: 4.5, end: 6, text: 'Three' },
];

test('selection state transitions filter stale IDs, toggle, select all, and dedupe explicit IDs', () => {
  assert.deepEqual(filterSelectionToSegments(['cue-1', 'gone'], SEGMENTS), ['cue-1']);
  const same = ['cue-1'];
  assert.equal(filterSelectionToSegments(same, SEGMENTS), same);
  assert.deepEqual(toggleSegmentSelection(['cue-1'], 'cue-2'), ['cue-1', 'cue-2']);
  assert.deepEqual(toggleSegmentSelection(['cue-1', 'cue-2'], 'cue-1'), ['cue-2']);
  assert.deepEqual(resolveSelectAllSelection([], SEGMENTS), ['cue-1', 'cue-2', 'cue-3']);
  assert.deepEqual(resolveSelectAllSelection(['cue-1', 'cue-2', 'cue-3'], SEGMENTS), []);
  assert.deepEqual(resolveExplicitSelection(['cue-3', 'cue-1', 'cue-3', 'missing'], SEGMENTS), ['cue-3', 'cue-1']);
});

test('record transitions remove entries, prune stale cues, and upsert clip records', () => {
  const record = { 'cue-1': { id: 1 }, 'cue-2': { id: 2 } };
  assert.equal(removeRecordEntry(record, 'missing'), record);
  assert.deepEqual(removeRecordEntry(record, 'cue-1'), { 'cue-2': { id: 2 } });
  assert.equal(pruneRecordToSegments(record, SEGMENTS).next, record);
  const pruned = pruneRecordToSegments({ ...record, gone: { id: 3 } }, SEGMENTS);
  assert.equal(pruned.changed, true);
  assert.deepEqual(pruned.removedIds, ['gone']);
  assert.deepEqual(Object.keys(pruned.next), ['cue-1', 'cue-2']);
  const clip = { blob: new Blob(['a']), url: 'blob:1' };
  const next = upsertSegmentClip(record, 'cue-3', clip);
  assert.equal(next['cue-3'], clip);
  assert.equal(next['cue-1'], record['cue-1']);
});

test('trim duration calculation respects cue span, next cue start, media end, and explicit targets', () => {
  assert.equal(resolveSafeTrimSeconds(SEGMENTS, 0, 10, null), 2);
  assert.equal(resolveSafeTrimSeconds(SEGMENTS, 1, 10, null), 1.5);
  assert.equal(resolveSafeTrimSeconds(SEGMENTS, 0, 1.25, null), 1.25);
  assert.equal(resolveSafeTrimSeconds(SEGMENTS, 2, 5.5, null), 1);
  assert.equal(resolveSafeTrimSeconds(SEGMENTS, 1, 10, 1.1), 1.1);
  assert.equal(resolveSafeTrimSeconds(SEGMENTS, -1, 10, null), 0);
});

test('pre-trim snapshot preserves prior backup or snapshots the active clip', () => {
  const clip = { blob: 'blob', durationSeconds: 2, audioAssetId: 'a1', preTrimClip: null };
  assert.deepEqual(resolvePreTrimClipSnapshot(clip), { blob: 'blob', durationSeconds: 2, audioAssetId: 'a1' });
  const existing = { blob: 'old', durationSeconds: 3, audioAssetId: 'a0' };
  assert.equal(resolvePreTrimClipSnapshot({ ...clip, preTrimClip: existing }), existing);
  assert.equal(resolvePreTrimClipSnapshot(null), null);
});

test('take deletion resolves removed take and fallback active take', () => {
  const takes = [
    { id: 't1', isSelected: false },
    { id: 't2', isSelected: true },
    { id: 't3', isSelected: false },
  ];
  const deleted = resolveTakeDeletion(takes, 't2');
  assert.equal(deleted.targetTake.id, 't2');
  assert.deepEqual(deleted.remaining.map(t => t.id), ['t1', 't3']);
  assert.equal(deleted.nextActiveTake.id, 't3');
  assert.equal(resolveTakeDeletion(takes, 'missing').targetTake, null);
  assert.equal(resolveTakeDeletion(null, 't1').remaining.length, 0);
});

test('spill approval validation reports force-extend and collision messages', () => {
  const shortSeg = { id: 's1', start: 0, end: 0.1 };
  const clip = { blob: new Blob(['x']), durationSeconds: 1 };
  const short = resolveSpillApprovalDecision({
    approval: { segmentId: 's1' },
    segment: shortSeg,
    clip,
    nextSegment: null,
    mediaDuration: 10,
    index: 0,
  });
  assert.equal(short.valid, false);
  assert.match(short.message, /extend Cue #1/);
  const collision = resolveSpillApprovalDecision({
    approval: { segmentId: 'cue-1' },
    segment: SEGMENTS[0],
    clip: { blob: new Blob(['x']), durationSeconds: 3 },
    nextSegment: SEGMENTS[1],
    mediaDuration: 10,
    index: 0,
  });
  assert.equal(collision.valid, false);
  assert.match(collision.message, /collides/);
  assert.equal(resolveSpillApprovalDecision({}).valid, false);
});

test('readiness, scope matching, and aligned export validation cover failure branches', () => {
  assert.match(resolveNarrationReadinessMessage({
    readiness: { selectionRequired: true, segments: [] },
    segmentClips: {},
    isClipStale: () => false,
  }), /Select one or more/);
  assert.match(resolveNarrationReadinessMessage({
    readiness: { scope: 'all', segments: [], missingTranslationIds: [], staleTranslationIds: [] },
    segmentClips: {},
    isClipStale: () => false,
  }), /no dialogue cues/);
  assert.match(resolveNarrationReadinessMessage({
    readiness: { scope: 'selected', segments: SEGMENTS, missingTranslationIds: ['cue-1'], staleTranslationIds: ['cue-2'] },
    segmentClips: {},
    isClipStale: () => false,
  }), /1 missing and 1 stale/);
  assert.match(resolveNarrationReadinessMessage({
    readiness: { scope: 'all', segments: SEGMENTS, missingTranslationIds: [], staleTranslationIds: [] },
    segmentClips: { 'cue-1': { blob: 'ok' } },
    isClipStale: segment => segment.id === 'cue-2',
  }), /all 2 cues in the all scope/);

  assert.equal(doesClipMatchScopedIds({ segmentIds: ['cue-1', 'cue-2'] }, ['cue-1', 'cue-2']), true);
  assert.equal(doesClipMatchScopedIds({ segmentIds: ['cue-2', 'cue-1'] }, ['cue-1', 'cue-2']), false);
  assert.equal(resolveCombinedScopeMismatchMessage({ combinedClip: { segmentIds: ['cue-1'] }, scopedIds: ['cue-1'] }), '');
  assert.match(resolveCombinedScopeMismatchMessage({ combinedClip: { segmentIds: ['cue-2'] }, scopedIds: ['cue-1'] }), /does not match/);

  const readiness = { scope: 'all', segments: SEGMENTS };
  assert.equal(doesAlignedClipMatchReadiness({ alignedClip: { scope: 'all', segmentIds: ['cue-1', 'cue-2', 'cue-3'] }, readiness }), true);
  assert.equal(doesAlignedClipMatchReadiness({ alignedClip: { scope: 'selected', segmentIds: ['cue-1', 'cue-2', 'cue-3'] }, readiness }), false);

  const ready = {
    alignedClip: { blob: 'wav' },
    voiceoverMismatchReport: { hasUnresolved: false },
    voiceoverReadiness: { scope: 'all', segments: SEGMENTS, missingTranslationIds: [], staleTranslationIds: [], selectionRequired: false },
    missingVoiceoverCount: 0,
  };
  assert.equal(resolveAlignedVoiceExportAvailability(ready), true);
  assert.equal(resolveAlignedVoiceExportAvailability({ ...ready, missingVoiceoverCount: 1 }), false);
  assert.equal(resolveAlignedVoiceExportAvailability({ ...ready, voiceoverMismatchReport: { hasUnresolved: true } }), false);
});

test('dub export validation respects media capabilities, modes, narration readiness, and subtitle checks', () => {
  const base = {
    jobId: 'job-1',
    isAudioOnly: false,
    hasExportGateway: true,
    hasRevisionConflict: false,
    dubAudioMode: 'duck',
    hasAudioStream: true,
    dubNarrationReadiness: {
      scope: 'all',
      segments: SEGMENTS,
      selectionRequired: false,
      missingTranslationIds: [],
      staleTranslationIds: [],
    },
    missingDubNarrationCount: 0,
    dubMismatchReport: { hasUnresolved: false },
    dubSubtitleMode: 'none',
    burnInSupported: true,
    subtitleContext: null,
    segments: SEGMENTS,
  };
  assert.equal(resolveDubExportAvailability(base), true);
  assert.equal(resolveDubExportAvailability({ ...base, jobId: '' }), false);
  assert.equal(resolveDubExportAvailability({ ...base, isAudioOnly: true }), false);
  assert.equal(resolveDubExportAvailability({ ...base, hasExportGateway: false }), false);
  assert.equal(resolveDubExportAvailability({ ...base, hasRevisionConflict: true }), false);
  assert.equal(resolveDubExportAvailability({ ...base, dubAudioMode: 'mute', hasAudioStream: false }), true);
  assert.equal(resolveDubExportAvailability({ ...base, dubAudioMode: 'keep', hasAudioStream: false }), false);
  assert.equal(resolveDubExportAvailability({ ...base, dubAudioMode: 'keep', missingDubNarrationCount: 1 }), false);
  assert.equal(resolveDubExportAvailability({ ...base, dubAudioMode: 'original', missingDubNarrationCount: 1 }), true);
  assert.equal(resolveDubExportAvailability({ ...base, missingDubNarrationCount: 1 }), false);
  assert.equal(resolveDubExportAvailability({ ...base, dubMismatchReport: { hasUnresolved: true } }), false);
  assert.equal(resolveDubExportAvailability({ ...base, dubSubtitleMode: 'soft' }), true);
  assert.equal(resolveDubExportAvailability({ ...base, dubSubtitleMode: 'soft', segments: [{ id: 'bad', start: 2, end: 1, text: 'Bad' }] }), false);
  assert.equal(resolveDubExportAvailability({
    ...base,
    dubSubtitleMode: 'soft',
    subtitleContext: { useTranslation: true },
    segments: [{ id: 's1', start: 0, end: 2, text: 'Hello', translatedText: '' }],
  }), false);
  assert.equal(resolveDubExportAvailability({
    ...base,
    dubSubtitleMode: 'burned',
    burnInSupported: false,
    segments: SEGMENTS,
  }), false);
  assert.equal(resolveDubExportAvailability({
    ...base,
    dubSubtitleMode: 'soft',
    segments: [{ id: 's1', start: 0, end: 2, text: 'Hello', translatedText: 'សួស្តី' }],
    subtitleContext: { useTranslation: true },
  }), true);
});

test('target currency and error classification helpers remain pure', () => {
  const target = {
    segmentId: 'cue-1',
    voiceId: 'voice-1',
    text: 'One',
    signature: 'sig',
    seg: SEGMENTS[0],
    context: {
      projectId: 'p',
      transcriptEpoch: 0,
      videoFile: null,
      useTranslation: false,
      speechLanguage: 'en',
      pronunciationSignature: '',
      hasRevisionConflict: false,
    },
  };
  const context = {
    projectId: 'p',
    transcriptEpoch: 0,
    videoFile: null,
    useTranslation: false,
    speechLanguage: 'en',
    pronunciationSignature: '',
    hasRevisionConflict: false,
    speakerVoiceMap: {},
    fallbackVoiceId: 'voice-1',
    anchorTagsByVoiceId: { 'voice-1': '' },
    segmentsById: new Map([['cue-1', { id: 'cue-1', start: 0, end: 2, text: 'One' }]]),
  };
  const signatureSegment = { id: 'cue-1', start: 0, end: 2, text: 'One' };
  assert.equal(isVoiceoverTargetCurrentInContext({ ...target, segmentId: 'cue-1', seg: signatureSegment }, context), false);
  assert.equal(isVoiceoverTargetCurrentInContext(target, { ...context, hasRevisionConflict: true }), false);
  assert.equal(isVoiceoverTargetCurrentInContext(target, { ...context, segmentsById: new Map() }), false);

  assert.equal(isRateLimitedError({ status: 429 }), true);
  assert.equal(isRateLimitedError({ code: 'RATE_LIMIT_EXCEEDED' }), true);
  assert.equal(isRateLimitedError({ status: 500 }), false);
  assert.equal(isVoiceoverCancellationError(new SynthesisCancelledError()), true);
  assert.equal(isVoiceoverCancellationError({ name: 'AbortError' }), true);
  assert.equal(isVoiceoverCancellationError(new Error('nope')), false);
});
