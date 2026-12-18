/**
 * @fileoverview Focused subtitle cue editing and undo/redo actions.
 */

import { fitGeneratedSpeech } from '../../domain/durationMismatch.js';
import { useCallback } from 'react';
import {
  adjustCuePause,
  adjustSubtitleSegmentTiming,
  applySubtitleSegmentPatch,
  clearSubtitleHistoryCoalesce,
  countTextMatchesInSegments,
  deleteSubtitleSegment,
  extendAllSafeMismatches,
  extendCueAndShiftLater,
  extendCueToSpeech,
  mergeSubtitleSegmentWithNext,
  redoSubtitleHistory,
  replaceTextInSegments,
  resolveCueOverlaps,
  shiftCueStartEarlier,
  splitSubtitleSegment,
  undoSubtitleHistory,
} from '../../domain/subtitles.js';
import {
  attachSubtitleClipTake,
  clearSubtitleSegmentTakes,
  deleteSubtitleSegmentTake,
  selectSubtitleSegmentTake,
} from '../../domain/subtitleTts.js';
import { commitUndoableState } from '../subtitleHistoryState.js';

function runTimingTransform({ stateRef, setState, onNotify, transform, successMessage }) {
  try {
    const nextSegments = transform(stateRef.current.segments);
    setState(prev => commitUndoableState(prev, {
      segments: nextSegments,
      status: { message: successMessage, error: false },
    }));
    return true;
  } catch (err) {
    const message = err?.message || 'Could not update cue timing.';
    setState(prev => ({ ...prev, status: { message, error: true } }));
    onNotify?.({ kind: 'error', title: 'Timing adjustment unavailable', message });
    return false;
  }
}

function resolveUpdateSegmentCoalesceKey(segId, patch) {
  if (!patch || typeof patch !== 'object') return null;
  const keys = Object.keys(patch);
  if (keys.length !== 1) return null;
  if (keys[0] === 'text') return `text:${segId}`;
  if (keys[0] === 'translatedText') return `translated:${segId}`;
  return null;
}

function mapSegmentIfChanged(segments, segId, mapper) {
  let changed = false;
  const next = segments.map(seg => {
    if (seg.id !== segId) return seg;
    const updated = mapper(seg);
    if (updated === seg) return seg;
    changed = true;
    return updated;
  });
  return changed ? next : segments;
}

export function useSubtitleEditingActions({ segments, stateRef, setState, setActiveSegmentId, useTranslation, mediaDuration, onNotify }) {
  const updateSegment = useCallback((segId, patch) => {
    const coalesceKey = resolveUpdateSegmentCoalesceKey(segId, patch);
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => applySubtitleSegmentPatch(seg, patch));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, {
        hasTranslation: prev.hasTranslation || Boolean(patch?.translatedText?.trim()),
        segments: nextSegments,
      }, { coalesceKey });
    });
  }, [setState]);

  const dismissStaleTranslation = useCallback(segId => {
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => applySubtitleSegmentPatch(seg, { translationStale: false }));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, {
        segments: nextSegments,
        status: { message: 'Marked translation as up to date.', error: false },
      });
    });
  }, [setState]);

  const deleteSegment = useCallback(segId => {
    setActiveSegmentId(prev => (prev === segId ? '' : prev));
    setState(prev => {
      const nextSegments = deleteSubtitleSegment(prev.segments, segId);
      if (nextSegments.length === prev.segments.length) return prev;
      const keepTrans = nextSegments.length > 0 && prev.hasTranslation;
      return commitUndoableState(prev, {
        segments: nextSegments,
        hasTranslation: keepTrans,
        translatedLanguage: keepTrans ? prev.translatedLanguage : '',
      });
    });
  }, [setState, setActiveSegmentId]);

  const mergeSegmentWithNext = useCallback(segId => {
    setState(prev => commitUndoableState(prev, {
      segments: mergeSubtitleSegmentWithNext(prev.segments, segId),
    }));
  }, [setState]);

  const splitSegment = useCallback((segId, ratio = 0.5) => {
    setState(prev => commitUndoableState(prev, {
      segments: splitSubtitleSegment(prev.segments, segId, { ratio }),
    }));
  }, [setState]);

  const updateSegmentTiming = useCallback((segId, timingPatch, options = {}) => {
    setState(prev => commitUndoableState(prev, {
      segments: adjustSubtitleSegmentTiming(prev.segments, segId, timingPatch, options),
    }));
  }, [setState]);

  const updateSegmentPause = useCallback((segId, pauseSec, options = {}) => {
    setState(prev => commitUndoableState(prev, {
      segments: adjustCuePause(prev.segments, segId, pauseSec, options),
    }));
  }, [setState]);

  const resolveOverlaps = useCallback((options = {}) => {
    setState(prev => commitUndoableState(prev, {
      segments: resolveCueOverlaps(prev.segments, options),
    }));
  }, [setState]);

  const extendSegmentToSpeech = useCallback((segId, clipDuration) => (
    runTimingTransform({
      stateRef, setState, onNotify,
      transform: list => extendCueToSpeech(list, segId, clipDuration, { mediaDuration }),
      successMessage: 'Extended subtitle cue interval to match speech duration.',
    })
  ), [stateRef, setState, mediaDuration, onNotify]);

  const extendSegmentAndShift = useCallback((segId, clipDuration) => (
    runTimingTransform({
      stateRef, setState, onNotify,
      transform: list => extendCueAndShiftLater(list, segId, clipDuration, { mediaDuration }),
      successMessage: 'Extended cue and shifted later subtitles to resolve overlap.',
    })
  ), [stateRef, setState, mediaDuration, onNotify]);

  const shiftSegmentEarlier = useCallback((segId, clipDuration, segmentClips = null) => (
    runTimingTransform({
      stateRef, setState, onNotify,
      transform: list => shiftCueStartEarlier(list, segId, clipDuration, { mediaDuration, segmentClips }),
      successMessage: 'Moved cue start earlier to fit speech duration.',
    })
  ), [stateRef, setState, mediaDuration, onNotify]);

  const fitVoiceTiming = useCallback(input => {
    const fitted = fitGeneratedSpeech(input);
    const count = fitted.filter((cue, index) => cue !== input.segments[index]).length;
    if (!count) {
      onNotify?.({ kind: 'warning', title: 'Review timing', message: 'The speech needs more space than nearby pauses allow.' });
      return;
    }
    const message = `Adjusted timing for ${count} ${count === 1 ? 'cue' : 'cues'} to fit speech. Use Undo to restore previous timing.`;
    setState(prev => prev.segments === input.segments
      ? commitUndoableState(prev, { segments: fitted, status: { message, error: false } })
      : prev);
  }, [setState, onNotify]);

  const extendSafeMismatchSegments = useCallback(mismatches => {
    const result = extendAllSafeMismatches(stateRef.current.segments, mismatches, { mediaDuration });
    if (!result.fixedCount) return 0;
    const msg = `Extended ${result.fixedCount} ${result.fixedCount === 1 ? 'cue' : 'cues'} to fit speech.`;
    setState(prev => commitUndoableState(prev, { segments: result.segments, status: { message: msg, error: false } }));
    onNotify?.({ kind: 'success', title: 'Cues updated', message: msg });
    return result.fixedCount;
  }, [stateRef, setState, mediaDuration, onNotify]);

  const applySegmentSuggestion = useCallback(segId => {
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => (
        seg.altText?.trim()
          ? applySubtitleSegmentPatch(seg, { text: seg.altText.trim(), altText: '', verifyReason: '' })
          : seg
      ));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, { segments: nextSegments });
    });
  }, [setState]);

  const dismissSegmentSuggestion = useCallback(segId => {
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => (
        (seg.altText || seg.verifyReason) ? { ...seg, altText: '', verifyReason: '' } : seg
      ));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, { segments: nextSegments });
    });
  }, [setState]);

  const countMatches = useCallback(
    ({ findText, caseSensitive = false }) => countTextMatchesInSegments({ segments, findText, useTranslation, caseSensitive }),
    [segments, useTranslation]
  );

  const findAndReplace = useCallback(({ findText, replaceText, caseSensitive = false }) => {
    const result = replaceTextInSegments({ segments, findText, replaceText, useTranslation, caseSensitive });
    if (!result.matchCount) {
      setState(prev => ({ ...prev, status: { message: `No matches found for "${findText}".`, error: false } }));
      return { matchCount: 0, segmentCount: 0 };
    }
    setState(prev => commitUndoableState(prev, {
      segments: replaceTextInSegments({ segments: prev.segments, findText, replaceText, useTranslation, caseSensitive }).segments,
      status: { message: `Replaced ${result.matchCount} occurrence(s) across ${result.segmentCount} segment(s).`, error: false },
    }));
    return { matchCount: result.matchCount, segmentCount: result.segmentCount };
  }, [segments, setState, useTranslation]);

  const attachSegmentVoiceTake = useCallback((segId, clipSpec) => {
    setState(prev => {
      const nextSegments = attachSubtitleClipTake(prev.segments, segId, clipSpec);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const clearSegmentVoiceTakes = useCallback(segId => {
    setState(prev => {
      const nextSegments = clearSubtitleSegmentTakes(prev.segments, segId);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const selectSegmentVoiceTake = useCallback((segId, takeId) => {
    setState(prev => {
      const nextSegments = selectSubtitleSegmentTake(prev.segments, segId, takeId);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const deleteSegmentVoiceTake = useCallback((segId, takeId) => {
    setState(prev => {
      const nextSegments = deleteSubtitleSegmentTake(prev.segments, segId, takeId);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const commitHistoryBoundary = useCallback(() => {
    setState(prev => {
      const nextHistory = clearSubtitleHistoryCoalesce(prev.history);
      return nextHistory === prev.history ? prev : { ...prev, history: nextHistory };
    });
  }, [setState]);

  const undo = useCallback(() => {
    if (!stateRef.current.history?.past?.length) return false;
    setState(prev => {
      const res = undoSubtitleHistory(prev.history, {
        segments: prev.segments,
        hasTranslation: prev.hasTranslation,
        translatedLanguage: prev.translatedLanguage,
      });
      if (!res.applied || !res.snapshot) return prev;
      return {
        ...prev,
        segments: res.snapshot.segments,
        hasTranslation: res.snapshot.hasTranslation,
        translatedLanguage: res.snapshot.translatedLanguage,
        history: res.history,
        status: { message: 'Undid last subtitle edit.', error: false },
      };
    });
    return true;
  }, [stateRef, setState]);

  const redo = useCallback(() => {
    if (!stateRef.current.history?.future?.length) return false;
    setState(prev => {
      const res = redoSubtitleHistory(prev.history, {
        segments: prev.segments,
        hasTranslation: prev.hasTranslation,
        translatedLanguage: prev.translatedLanguage,
      });
      if (!res.applied || !res.snapshot) return prev;
      return {
        ...prev,
        segments: res.snapshot.segments,
        hasTranslation: res.snapshot.hasTranslation,
        translatedLanguage: res.snapshot.translatedLanguage,
        history: res.history,
        status: { message: 'Redid subtitle edit.', error: false },
      };
    });
    return true;
  }, [stateRef, setState]);

  return {
    updateSegment,
    dismissStaleTranslation,
    deleteSegment,
    mergeSegmentWithNext,
    splitSegment,
    updateSegmentTiming,
    updateSegmentPause,
    resolveOverlaps,
    extendSegmentToSpeech,
    extendSegmentAndShift,
    shiftSegmentEarlier,
    fitVoiceTiming,
    extendSafeMismatchSegments,
    applySegmentSuggestion,
    dismissSegmentSuggestion,
    countMatches,
    findAndReplace,
    attachSegmentVoiceTake,
    clearSegmentVoiceTakes,
    selectSegmentVoiceTake,
    deleteSegmentVoiceTake,
    commitHistoryBoundary,
    undo,
    redo,
  };
}
