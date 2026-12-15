/**
 * @fileoverview Unit tests for pure background-job commit preconditions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOB_COMMIT_ISSUE,
  buildTranscriptSignature,
  getProjectSegments,
  getProjectSourceAssetId,
  getProjectSpeakerVoiceMap,
  getProjectTargetLanguage,
  validateExportHistoryCommit,
  validateExtractionCommit,
  validateSubtitleVoiceCommit,
  validateTranslationCommit,
  validateTtsSegmentCommit,
} from '../../src/domain/jobCommitValidation.js';

const PROJ = {
  id: 'p1',
  sourceAssetId: 'asset-1',
  targetLanguage: 'km',
  settings: { subtitleOptions: { speakerVoiceMap: { spk1: 'char-nisa' } } },
  segments: [
    { id: 'cue-1', start: 0, end: 2, text: 'Hello', translatedText: 'សួស្តី', speakerId: 'spk1', voiceOverrideId: 'char-malis' },
    { id: 'cue-2', start: 2, end: 4, text: 'World', translatedText: '', speakerId: 'spk1' },
  ],
};

test('job commit validation: project accessors normalize record shapes', () => {
  assert.deepEqual(getProjectSegments(null), []);
  assert.equal(getProjectSegments({ payload: { segments: [{ id: 'a' }] } })[0].id, 'a');
  assert.equal(getProjectSourceAssetId({ payload: { sourceAssetId: 'x' } }), 'x');
  assert.deepEqual(getProjectSpeakerVoiceMap({ payload: { subtitleOptions: { speakerVoiceMap: { s: 'v' } } } }), { s: 'v' });
  assert.equal(getProjectTargetLanguage({ payload: { translatedLanguage: 'en' } }), 'en');
  assert.equal(buildTranscriptSignature([{ id: 'a', start: 0, end: 1, text: 'hi' }]), buildTranscriptSignature([{ id: 'a', start: 0, end: 1, text: 'hi' }]));
  assert.notEqual(buildTranscriptSignature([{ id: 'a', text: 'hi' }]), buildTranscriptSignature([{ id: 'a', text: 'bye' }]));
});

test('job commit validation: missing and deleted projects fail closed', () => {
  for (const project of [null, undefined]) {
    const verdict = validateTtsSegmentCommit({ project, segmentId: 'seg-1', expectedText: 'x' });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.issue, JOB_COMMIT_ISSUE.PROJECT_MISSING);
  }
  const deleted = validateTtsSegmentCommit({ project: { id: 'p1', deletedAt: '2026-01-01T00:00:00.000Z' }, segmentId: 'seg-1', expectedText: 'x' });
  assert.equal(deleted.ok, false);
  assert.equal(deleted.issue, JOB_COMMIT_ISSUE.PROJECT_DELETED);
});

test('job commit validation: TTS take is rejected when text or voice changed', () => {
  const project = { id: 'p1', segments: [{ id: 'seg-1', text: 'Current', voiceId: 'char-nisa' }] };
  assert.equal(validateTtsSegmentCommit({ project, segmentId: 'seg-1', expectedText: 'Current', expectedVoiceId: 'char-nisa' }).ok, true);
  const textVerdict = validateTtsSegmentCommit({ project, segmentId: 'seg-1', expectedText: 'Old text', expectedVoiceId: 'char-nisa' });
  assert.equal(textVerdict.issue, JOB_COMMIT_ISSUE.SOURCE_TEXT_CHANGED);
  const voiceVerdict = validateTtsSegmentCommit({ project, segmentId: 'seg-1', expectedText: 'Current', expectedVoiceId: 'char-malis' });
  assert.equal(voiceVerdict.issue, JOB_COMMIT_ISSUE.VOICE_CHANGED);
  assert.equal(validateTtsSegmentCommit({ project, segmentId: 'gone', expectedText: 'Current' }).issue, JOB_COMMIT_ISSUE.SEGMENT_MISSING);
});

test('job commit validation: subtitle voice take checks source, translation and speaker map', () => {
  const project = { id: 'p1', settings: { subtitleOptions: { speakerVoiceMap: { spk1: 'char-nisa' } } }, segments: [{ id: 'cue-1', text: 'Hello', translatedText: 'សួស្តី', speakerId: 'spk1' }] };
  assert.equal(validateSubtitleVoiceCommit({ project, segmentId: 'cue-1', sourceText: 'Hello', speechText: 'សួស្តី', expectedVoiceId: 'char-nisa' }).ok, true);
  assert.equal(
    validateSubtitleVoiceCommit({ project, segmentId: 'cue-1', sourceText: 'Hello', speechText: 'សួស្តី', expectedVoiceId: 'char-malis' }).issue,
    JOB_COMMIT_ISSUE.VOICE_CHANGED,
  );
  assert.equal(
    validateSubtitleVoiceCommit({ project, segmentId: 'cue-1', sourceText: 'Changed', speechText: 'សួស្តី' }).issue,
    JOB_COMMIT_ISSUE.SOURCE_TEXT_CHANGED,
  );
  assert.equal(
    validateSubtitleVoiceCommit({ project, segmentId: 'cue-1', sourceText: 'Hello', speechText: 'សួស្តី New' }).issue,
    JOB_COMMIT_ISSUE.TRANSLATION_CHANGED,
  );
  const mappedElsewhere = { ...project, settings: { subtitleOptions: { speakerVoiceMap: { spk1: 'char-sovath' } } } };
  assert.equal(
    validateSubtitleVoiceCommit({ project: mappedElsewhere, segmentId: 'cue-1', sourceText: 'Hello', speechText: 'សួស្តី', expectedVoiceId: 'char-nisa' }).issue,
    JOB_COMMIT_ISSUE.VOICE_CHANGED,
  );
});

test('job commit validation: translation never overwrites newer text, language or manual edit', () => {
  const project = { id: 'p1', targetLanguage: 'km', segments: [{ id: 'cue-1', text: 'Hello', translatedText: 'សួស្តី' }] };
  assert.equal(validateTranslationCommit({ project, segmentId: 'cue-1', sourceText: 'Hello', targetLanguage: 'km', baseTranslatedText: 'សួស្តី' }).ok, true);
  assert.equal(validateTranslationCommit({ project, segmentId: 'cue-1', sourceText: 'Newer', targetLanguage: 'km', baseTranslatedText: 'សួស្តី' }).issue, JOB_COMMIT_ISSUE.SOURCE_TEXT_CHANGED);
  assert.equal(validateTranslationCommit({ project, segmentId: 'cue-1', sourceText: 'Hello', targetLanguage: 'en', baseTranslatedText: 'សួស្តី' }).issue, JOB_COMMIT_ISSUE.LANGUAGE_CHANGED);
  assert.equal(validateTranslationCommit({ project, segmentId: 'cue-1', sourceText: 'Hello', targetLanguage: 'km', baseTranslatedText: 'older' }).issue, JOB_COMMIT_ISSUE.TRANSLATION_CHANGED);
  assert.equal(validateTranslationCommit({ project, segmentId: 'cue-1', sourceText: 'Hello' }).issue, JOB_COMMIT_ISSUE.TRANSLATION_CHANGED);
  const untranslated = { id: 'p1', segments: [{ id: 'cue-1', text: 'Hello', translatedText: '' }] };
  assert.equal(validateTranslationCommit({ project: untranslated, segmentId: 'cue-1', sourceText: 'Hello' }).ok, true);
});

test('job commit validation: extraction requires matching source and transcript baseline', () => {
  const project = { id: 'p1', sourceAssetId: 'asset-1', segments: [{ id: 'cue-1', start: 0, end: 1, text: 'Hello' }] };
  const signature = buildTranscriptSignature(project.segments);
  assert.equal(validateExtractionCommit({ project, sourceAssetId: 'asset-1', baseTranscriptSignature: signature }).ok, true);
  assert.equal(validateExtractionCommit({ project, sourceAssetId: 'asset-2', baseTranscriptSignature: signature }).issue, JOB_COMMIT_ISSUE.SOURCE_MEDIA_CHANGED);
  assert.equal(validateExtractionCommit({ project, sourceAssetId: 'asset-1', baseTranscriptSignature: 'different' }).issue, JOB_COMMIT_ISSUE.TRANSCRIPT_CHANGED);
  assert.equal(validateExtractionCommit({ project, sourceAssetId: 'asset-1' }).issue, JOB_COMMIT_ISSUE.TRANSCRIPT_CHANGED);
  const empty = { id: 'p1', sourceAssetId: 'asset-1', segments: [] };
  assert.equal(validateExtractionCommit({ project: empty, sourceAssetId: 'asset-1' }).ok, true);
});

test('job commit validation: export history requires an existing matching project', () => {
  assert.equal(validateExportHistoryCommit({ project: { id: 'p1' }, projectId: 'p1' }).ok, true);
  assert.equal(validateExportHistoryCommit({ project: null, projectId: 'p1' }).issue, JOB_COMMIT_ISSUE.PROJECT_MISSING);
  assert.equal(validateExportHistoryCommit({ project: { id: 'p2' }, projectId: 'p1' }).issue, JOB_COMMIT_ISSUE.PROJECT_MISSING);
});
