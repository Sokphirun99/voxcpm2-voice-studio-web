/**
 * @fileoverview Presentation state helpers for undoable subtitle cue edits.
 */

import { pushSubtitleHistoryEntry } from '../domain/subtitles.js';

export function commitUndoableState(prev, nextSlice, { coalesceKey = null } = {}) {
  const nextSegments = nextSlice.segments ?? prev.segments;
  const nextHasTranslation = nextSlice.hasTranslation ?? prev.hasTranslation;
  const nextTranslatedLanguage = nextSlice.translatedLanguage ?? prev.translatedLanguage;
  const nextHistory = pushSubtitleHistoryEntry(
    prev.history,
    { segments: prev.segments, hasTranslation: prev.hasTranslation, translatedLanguage: prev.translatedLanguage },
    { segments: nextSegments, hasTranslation: nextHasTranslation, translatedLanguage: nextTranslatedLanguage },
    { coalesceKey }
  );
  return { ...prev, ...nextSlice, history: nextHistory };
}
