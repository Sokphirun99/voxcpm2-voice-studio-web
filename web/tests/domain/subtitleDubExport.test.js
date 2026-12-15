import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareValidatedDubExportRequest } from '../../src/domain/subtitleDubExport.js';

const clip = () => ({ blob: new Blob(['wav'], { type: 'audio/wav' }), durationSeconds: 0.4, signature: 'current' });

function createContext(overrides = {}) {
  const segments = [
    { id: 'cue-a', start: 0, end: 1, text: 'Hello', translatedText: 'Hola', translatedFromText: 'Hello' },
    { id: 'cue-b', start: 1, end: 2, text: 'Goodbye', translatedText: 'Adiós', translatedFromText: 'Goodbye' },
  ];
  return {
    hasRevisionConflict: false,
    dubAudioMode: 'mute',
    dubSubtitleMode: 'none',
    dubMixSettings: { originalVolume: 1, dubVolume: 1, duckVolume: 0.15 },
    hasAudioStream: true,
    segments,
    selectedIds: ['cue-a'],
    segmentClips: { 'cue-a': clip(), 'cue-b': clip() },
    speechUseTranslation: true,
    narrationScope: 'all',
    isClipStale: () => false,
    mediaDuration: 2,
    spillApprovals: {},
    subtitleContext: { useTranslation: false, bilingual: false },
    ...overrides,
  };
}

test('full translated dub blocks missing and stale cues instead of omitting dialogue', () => {
  const missing = createContext({
    segments: [
      { id: 'cue-a', start: 0, end: 1, text: 'Hello', translatedText: 'Hola', translatedFromText: 'Hello' },
      { id: 'cue-b', start: 1, end: 2, text: 'Goodbye', translatedText: '' },
    ],
  });
  assert.throws(() => prepareValidatedDubExportRequest(missing), error => error.code === 'INCOMPLETE_NARRATION_TRANSLATION');

  const stale = createContext({
    segments: [
      { id: 'cue-a', start: 0, end: 1, text: 'Hello changed', translatedText: 'Hola', translatedFromText: 'Hello', translationStale: true },
      { id: 'cue-b', start: 1, end: 2, text: 'Goodbye', translatedText: 'Adiós', translatedFromText: 'Goodbye' },
    ],
  });
  assert.throws(() => prepareValidatedDubExportRequest(stale), error => error.code === 'INCOMPLETE_NARRATION_TRANSLATION');

  const blankStaleSubtitle = createContext({
    dubSubtitleMode: 'soft',
    subtitleContext: { useTranslation: true },
    segments: [{ id: 'cue-a', start: 0, end: 1, text: 'Hello', translatedText: '', translationStale: true }],
  });
  assert.throws(() => prepareValidatedDubExportRequest(blankStaleSubtitle), error => error.code === 'INCOMPLETE_SUBTITLE_TRANSLATION');
});

test('selected-cue export is explicit, requires a selection, and validates only selected narration', () => {
  const context = createContext({
    narrationScope: 'selected',
    selectedIds: ['cue-a'],
    segments: [
      { id: 'cue-a', start: 0, end: 1, text: 'Hello', translatedText: 'Hola', translatedFromText: 'Hello' },
      { id: 'cue-b', start: 1, end: 2, text: 'Goodbye', translatedText: '' },
    ],
    segmentClips: { 'cue-a': clip() },
  });
  const request = prepareValidatedDubExportRequest(context);
  assert.equal(request.scope, 'selected');
  assert.equal(request.clips.length, 1);
  assert.equal(request.clips[0].segmentId, 'cue-a');

  assert.throws(() => prepareValidatedDubExportRequest({ ...context, selectedIds: [] }), error => error.code === 'NARRATION_SCOPE_SELECTION_REQUIRED');
  assert.throws(() => prepareValidatedDubExportRequest({ ...context, selectedIds: ['cue-b'] }), error => error.code === 'INCOMPLETE_NARRATION_TRANSLATION');
});

test('original-language narration remains independent of translations; translated subtitle export does not', () => {
  const context = createContext({
    dubAudioMode: 'original',
    speechUseTranslation: false,
    segments: [{ id: 'cue-a', start: 0, end: 1, text: 'Hello', translatedText: '' }],
    segmentClips: {},
  });
  assert.equal(prepareValidatedDubExportRequest(context).clips.length, 0);

  assert.throws(() => prepareValidatedDubExportRequest({
    ...context,
    dubSubtitleMode: 'soft',
    subtitleContext: { useTranslation: true },
  }), error => error.code === 'INCOMPLETE_SUBTITLE_TRANSLATION');
});

test('revision conflicts block dub export before creating a request', () => {
  assert.throws(() => prepareValidatedDubExportRequest(createContext({ hasRevisionConflict: true })), error => error.code === 'PROJECT_REVISION_CONFLICT');
});
