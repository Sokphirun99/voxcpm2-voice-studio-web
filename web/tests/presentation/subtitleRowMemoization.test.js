/**
 * @fileoverview Mounted regression test verifying subtitle cue row memoization and isolated playback subscriptions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createDomShim } from '../helpers/miniDom.js';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function rowRenderCounterPlugin() {
  return {
    name: 'subtitle-row-render-counter',
    enforce: 'pre',
    transform(code, id) {
      const normalized = id.replace(/\\/g, '/').split('?')[0];
      if (!normalized.endsWith('/src/presentation/components/SubtitleSegmentRow.jsx')) return null;
      const marker = '}) {\n  const rowRef = useRef(null);';
      if (!code.includes(marker)) throw new Error('SubtitleSegmentRow render marker not found');
      return {
        code: code.replace(marker, '}) {\n  (globalThis.__subtitleRowRenders ||= []).push(segment.id);\n  const rowRef = useRef(null);'),
        map: null,
      };
    },
  };
}

test('typing in one subtitle cue and playback ticks do not re-render unaffected cue rows', async () => {
  const dom = createDomShim();
  const React = (await import('react')).default;
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const vite = await createServer({
    root: WEB_ROOT,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    plugins: [rowRenderCounterPlugin()],
  });
  let root;
  try {
    const { SubtitleCueList } = await vite.ssrLoadModule('/src/presentation/components/VideoSubtitleWorkspace.jsx');
    const { SubtitleTimeline } = await vite.ssrLoadModule('/src/presentation/components/SubtitleTimeline.jsx');
    const { validateSubtitleSegments } = await vite.ssrLoadModule('/src/domain/subtitleValidation.js');
    const { stabilizeValidationSummary } = await vite.ssrLoadModule('/src/domain/stableReferences.js');
    const { createSubtitlePlaybackStore } = await vite.ssrLoadModule('/src/presentation/subtitles/subtitlePlaybackStore.js');

    const initialSegments = [
      { id: 'cue-1', start: 0, end: 3, speakerId: 'speaker-1', text: 'First cue text' },
      { id: 'cue-2', start: 3.5, end: 6.5, speakerId: 'speaker-2', text: 'Second cue text' },
      { id: 'cue-3', start: 7, end: 10, speakerId: 'speaker-1', text: '' },
    ];
    const playbackStore = createSubtitlePlaybackStore();
    const noop = () => {};
    const speakers = ['speaker-1', 'speaker-2'];
    const speakerNames = {};
    const options = { sourceLanguage: 'en', targetLanguage: 'khm_Khmr' };
    const voice = {
      characters: [{ id: 'char-1', name: 'Dara' }],
      anchors: {},
      selectedVoiceId: 'char-1',
      selectedIds: [],
      selectedCount: 0,
      allSelected: false,
      pauseGapMs: 200,
      segmentClips: {},
      spillApprovals: {},
      voiceBusy: false,
      dubBusy: false,
      generatingSegmentId: '',
      playingSegmentId: '',
      playingTake: null,
      combinedClip: null,
      alignedClip: null,
      dubAudioMode: 'duck',
      dubSubtitleMode: 'bilingual',
      dubMixSettings: {},
      canExportDub: false,
      canExportAlignedVoice: false,
      batchProgress: null,
      allDurationMismatches: { bySegmentId: {}, unresolved: [] },
      exportDurationMismatches: null,
      isClipStale: () => false,
      toggleSelectSegment: noop,
      toggleSelectAll: noop,
      clearSelection: noop,
      setSelectedVoiceId: noop,
      setPauseGapMs: noop,
      setDubAudioMode: noop,
      setDubSubtitleMode: noop,
      updateDubMixSetting: noop,
      resetDubMixSettings: noop,
      generateSegmentVoice: noop,
      generateSelectedVoices: noop,
      cancelVoiceGeneration: noop,
      togglePlaySegment: noop,
      downloadSegmentVoice: noop,
      downloadCombinedVoice: noop,
      downloadAlignedVoice: noop,
      exportDubbedVideo: noop,
      resetVoiceover: noop,
      removeSegmentClip: noop,
      selectSegmentTake: noop,
      togglePlaySegmentTake: noop,
      deleteSegmentTake: noop,
      fitSpeech: noop,
      cancelDubExport: noop,
    };

    function Harness() {
      const [segments, setSegments] = React.useState(initialSegments);
      const updateSegment = React.useCallback((segId, patch) => {
        setSegments(prev => prev.map(seg => (seg.id === segId ? { ...seg, ...patch } : seg)));
      }, []);
      const rawValidation = React.useMemo(
        () => validateSubtitleSegments({ segments, useTranslation: false, sourceLanguage: 'en', targetLanguage: 'khm_Khmr' }),
        [segments]
      );
      const validationRef = React.useRef(null);
      const validation = React.useMemo(
        () => stabilizeValidationSummary(validationRef.current, rawValidation),
        [rawValidation]
      );
      validationRef.current = validation;
      const ctrl = {
        state: {
          segments,
          speakerNames,
          detectedLanguage: 'en',
          busyAction: '',
          options,
          isAudioOnly: false,
          jobId: 'job-1',
          hasAudioStream: true,
        },
        speakers,
        transcriptEpoch: 0,
        effectiveIncludeSpeaker: false,
        useTranslation: false,
        translatedLanguageMeta: null,
        mediaDuration: 30,
        playbackStore,
        canUndo: false,
        canRedo: false,
        updateSegment,
        seekToSegment: noop,
        updateSegmentTiming: noop,
        updateSegmentPause: noop,
        splitSegment: noop,
        mergeSegmentWithNext: noop,
        deleteSegment: noop,
        resolveOverlaps: noop,
        applySpellingTerminology: noop,
        applyTranslationTerminology: noop,
        commitHistoryBoundary: noop,
        applySegmentSuggestion: noop,
        dismissSegmentSuggestion: noop,
        dismissStaleTranslation: noop,
        extendSegmentToSpeech: noop,
        extendSegmentAndShift: noop,
        shiftSegmentEarlier: noop,
        seekToTime: noop,
        cancel: noop,
        hasSubtitleText: true,
        hasTranslation: false,
        bilingual: false,
        health: {},
      };
      return React.createElement(
        'div',
        null,
        React.createElement(SubtitleTimeline, {
          mediaDuration: 30,
          segments,
          playbackStore,
          validationBySegmentId: validation.issuesBySegmentId,
          onSeekTime: noop,
          onSelectCue: noop,
        }),
        React.createElement(SubtitleCueList, {
          ctrl,
          voice,
          validation,
          onDeleteSegment: noop,
        })
      );
    }

    root = createRoot(dom.container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const rows = dom.container.querySelectorAll('.subtitle-segment-row');
    assert.equal(rows.length, 3);
    globalThis.__subtitleRowRenders = [];

    // Typing in cue 2 updates only cue 2; its neighbors keep identical timing and stable validation arrays.
    const cue2Textarea = rows[1].querySelector('textarea');
    await act(async () => {
      cue2Textarea._value = 'Second cue updated';
      cue2Textarea.dispatchEvent({ type: 'input', bubbles: true, target: cue2Textarea });
    });
    assert.equal(dom.container.querySelectorAll('.subtitle-segment-row')[1].querySelector('textarea').value, 'Second cue updated');
    assert.deepEqual(globalThis.__subtitleRowRenders, ['cue-2']);

    // Playback ticks inside the same active cue must not re-render any cue row.
    globalThis.__subtitleRowRenders = [];
    await act(async () => {
      playbackStore.getState().setPlaybackPosition(1.0, 'cue-1');
    });
    assert.deepEqual(globalThis.__subtitleRowRenders, ['cue-1']);
    const activeRowsAfterFirstTick = dom.container.querySelectorAll('.subtitle-segment-row')
      .filter(row => row.getAttribute('data-active') === 'true');
    assert.equal(activeRowsAfterFirstTick.length, 1);
    assert.equal(activeRowsAfterFirstTick[0].getAttribute('data-segment-id'), 'cue-1');
    assert.equal(dom.container.querySelector('.subtitle-timeline-track')?.getAttribute('aria-valuenow'), '1');

    globalThis.__subtitleRowRenders = [];
    await act(async () => {
      playbackStore.getState().setPlaybackPosition(1.5, 'cue-1');
    });
    assert.deepEqual(globalThis.__subtitleRowRenders, []);
    assert.equal(dom.container.querySelector('.subtitle-timeline-track')?.getAttribute('aria-valuenow'), '2');

    // Crossing into cue 2 updates only the old and new active rows; cue 3 remains untouched.
    globalThis.__subtitleRowRenders = [];
    await act(async () => {
      playbackStore.getState().setPlaybackPosition(4.0, 'cue-2');
    });
    assert.deepEqual([...globalThis.__subtitleRowRenders].sort(), ['cue-1', 'cue-2']);
    const activeRowsAfterCueChange = dom.container.querySelectorAll('.subtitle-segment-row')
      .filter(row => row.getAttribute('data-active') === 'true');
    assert.equal(activeRowsAfterCueChange.length, 1);
    assert.equal(activeRowsAfterCueChange[0].getAttribute('data-segment-id'), 'cue-2');
  } finally {
    await act(async () => {
      root?.unmount();
    });
    await vite.close();
    delete globalThis.__subtitleRowRenders;
    dom.restore();
  }
});
