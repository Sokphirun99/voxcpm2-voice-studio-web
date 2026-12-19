/**
 * @fileoverview Subtitle voiceover selection state, clip storage, take selection/deletion, and persisted-take hydration.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildSubtitleSpeechSignature,
  extractSubtitleTakeSpec,
  resolveSubtitleSpeechText,
  resolveSubtitleVoiceId,
} from '../../domain/subtitleTts.js';
import {
  filterSelectionToSegments,
  removeRecordEntry,
  resolveExplicitSelection,
  resolveSelectAllSelection,
  resolveTakeDeletion,
  toggleSegmentSelection,
  upsertSegmentClip,
} from '../../domain/subtitleVoiceoverState.js';
import { createBlobUrl, revokeBlobUrl } from '../subtitles/subtitleVoiceoverClipUtils.js';

/**
 * Tracks selected dialogue cue IDs, keeping selection valid as segments change.
 * Inputs: current segments array.
 * Outputs: `{ selectedIds, toggleSelectSegment, toggleSelectAll, selectSegments, clearSelection }`.
 * Side effects: prunes selection when segments are removed.
 * Failure modes: safely handles empty segment arrays.
 * @param {Array<{ id: string }>} segments - Current subtitle segments.
 * @returns {object} Cue selection controller.
 */
export function useVoiceSelectionState(segments) {
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    setSelectedIds(previous => filterSelectionToSegments(previous, segments));
  }, [segments]);

  const toggleSelectSegment = useCallback(segId => {
    setSelectedIds(previous => toggleSegmentSelection(previous, segId));
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds(previous => resolveSelectAllSelection(previous, segments));
  }, [segments]);

  const selectSegments = useCallback(ids => {
    setSelectedIds(resolveExplicitSelection(ids, segments));
  }, [segments]);

  const clearSelection = useCallback(() => setSelectedIds([]), []);
  return { selectedIds, toggleSelectSegment, toggleSelectAll, selectSegments, clearSelection };
}

/**
 * Owns per-cue voice clip records, blob URL tracking, take clip cache, and clip storage transitions.
 * Inputs: spill approval state setter.
 * Outputs: clip state/refs plus `{ storeHydratedClip, dropSegmentClipEntry, storeClip }`.
 * Side effects: allocates/releases blob URLs and updates clip state/spill approvals.
 * Failure modes: safely ignores missing previous URLs/keys.
 * @param {{ setSpillApprovals?: Function }} params - Clip store dependencies.
 * @returns {object} Clip store state and transitions.
 */
export function useSubtitleVoiceoverClips({ setSpillApprovals }) {
  const [segmentClips, setSegmentClips] = useState({});
  const segmentClipsRef = useRef(segmentClips);
  segmentClipsRef.current = segmentClips;
  const clipUrlsRef = useRef(new Map());
  const takeClipCacheRef = useRef(new Map());
  const hydrationEpochRef = useRef(0);

  const storeHydratedClip = useCallback((segId, clip) => {
    const prevUrl = clipUrlsRef.current.get(segId);
    if (prevUrl) revokeBlobUrl(prevUrl);
    clipUrlsRef.current.set(segId, clip.url);
    if (clip?.audioAssetId && clip?.blob) {
      takeClipCacheRef.current.set(clip.audioAssetId, { ...clip, url: '' });
    }
    setSegmentClips(previous => upsertSegmentClip(previous, segId, clip));
  }, []);

  const dropSegmentClipEntry = useCallback((segId, { clearSpill = true } = {}) => {
    const prevUrl = clipUrlsRef.current.get(segId);
    if (prevUrl) {
      revokeBlobUrl(prevUrl);
      clipUrlsRef.current.delete(segId);
    }
    setSegmentClips(previous => removeRecordEntry(previous, segId));
    if (clearSpill) {
      setSpillApprovals(previous => removeRecordEntry(previous, segId));
    }
  }, [setSpillApprovals]);

  const storeClip = useCallback((segId, clip) => {
    storeHydratedClip(segId, clip);
    setSpillApprovals(previous => removeRecordEntry(previous, segId));
  }, [storeHydratedClip, setSpillApprovals]);

  return {
    segmentClips,
    setSegmentClips,
    segmentClipsRef,
    clipUrlsRef,
    takeClipCacheRef,
    hydrationEpochRef,
    storeHydratedClip,
    dropSegmentClipEntry,
    storeClip,
  };
}

/**
 * Handles take selection/deletion, clip removal, and stale-clip verification.
 * Inputs: selection/voice metadata, clip store, playback callbacks, and take lifecycle callbacks.
 * Hydration itself is triggered by `useHydratePersistedSubtitleTakes` at the facade after transcript cleanup.
 * Outputs: `{ removeSegmentClip, selectSegmentTake, deleteSegmentTake, isClipStale }`.
 * Side effects: swaps clip blob URLs, revokes stale URLs, and invokes callbacks.
 * Failure modes: returns false for missing take specs; safely ignores missing cache entries.
 * @param {object} params - Take action dependencies.
 * @returns {object} Take action handlers and stale-clip predicate.
 */
export function useSubtitleVoiceoverTakes({
  useTranslation,
  characters,
  activeCharacter,
  normalizedSpeakerVoiceMap,
  anchorTagsByVoiceId,
  pronunciationSignature,
  speechLanguage,
  segmentsRef,
  playingSegmentId,
  playingTake,
  cancelPendingTakePlayback,
  stopPlayback,
  clipStore,
  onClearSegmentTakes,
  onSelectSegmentTake,
  onDeleteSegmentTake,
}) {
  const {
    segmentClips,
    segmentClipsRef,
    takeClipCacheRef,
    dropSegmentClipEntry,
    storeClip,
  } = clipStore;

  const removeSegmentClip = useCallback(segId => {
    cancelPendingTakePlayback(segId);
    if (playingSegmentId === segId || playingTake.segmentId === segId) stopPlayback();
    dropSegmentClipEntry(segId);
    onClearSegmentTakes?.(segId);
  }, [playingSegmentId, playingTake.segmentId, cancelPendingTakePlayback, stopPlayback, dropSegmentClipEntry, onClearSegmentTakes]);

  const selectSegmentTake = useCallback((segId, takeId) => {
    if (!segId || !takeId) return false;
    const seg = (segmentsRef.current || []).find(item => item?.id === segId);
    const spec = extractSubtitleTakeSpec(seg, takeId);
    if (!spec) return false;
    cancelPendingTakePlayback(segId);
    if (playingSegmentId === segId || playingTake.segmentId === segId) stopPlayback();
    onSelectSegmentTake?.(segId, takeId);
    const cached = spec.audioAssetId ? takeClipCacheRef.current.get(spec.audioAssetId) : null;
    if (cached?.blob) {
      storeClip(segId, { ...cached, url: createBlobUrl(cached.blob) });
    } else {
      dropSegmentClipEntry(segId);
    }
    return true;
  }, [playingSegmentId, playingTake.segmentId, cancelPendingTakePlayback, stopPlayback, onSelectSegmentTake, storeClip, dropSegmentClipEntry, takeClipCacheRef, segmentsRef]);

  const deleteSegmentTake = useCallback((segId, takeId) => {
    if (!segId || !takeId) return false;
    const seg = (segmentsRef.current || []).find(item => item?.id === segId);
    const { targetTake, remaining, nextActiveTake } = resolveTakeDeletion(seg?.takes, takeId);
    if (!targetTake) return false;
    cancelPendingTakePlayback(segId, takeId);
    if (playingTake.segmentId === segId && playingTake.takeId === takeId) stopPlayback();
    if (targetTake.isSelected && playingSegmentId === segId) stopPlayback();
    onDeleteSegmentTake?.(segId, takeId);
    if (remaining.length === 0) {
      dropSegmentClipEntry(segId);
      return true;
    }
    if (targetTake.isSelected) {
      const nextAssetId = nextActiveTake?.audioAssetId || '';
      const cached = nextAssetId ? takeClipCacheRef.current.get(nextAssetId) : null;
      if (cached?.blob) {
        storeClip(segId, { ...cached, url: createBlobUrl(cached.blob) });
      } else {
        dropSegmentClipEntry(segId);
      }
    }
    return true;
  }, [playingSegmentId, playingTake.segmentId, playingTake.takeId, cancelPendingTakePlayback, stopPlayback, onDeleteSegmentTake, dropSegmentClipEntry, storeClip, takeClipCacheRef, segmentsRef]);

  const isClipStale = useCallback(segment => {
    const clip = segmentClips[segment?.id];
    if (!clip) return false;
    const text = resolveSubtitleSpeechText(segment, useTranslation);
    const voiceId = resolveSubtitleVoiceId(segment, {
      speakerVoiceMap: normalizedSpeakerVoiceMap,
      fallbackVoiceId: activeCharacter.id,
    });
    const resolvedAnchorTag = anchorTagsByVoiceId[voiceId] || '';
    const expected = buildSubtitleSpeechSignature({
      text,
      characterId: voiceId,
      anchorTag: resolvedAnchorTag,
      pronunciationTag: pronunciationSignature,
      languageTag: speechLanguage,
    });
    return !characters.some(character => character.id === voiceId) || clip.signature !== expected;
  }, [segmentClips, useTranslation, activeCharacter.id, normalizedSpeakerVoiceMap, anchorTagsByVoiceId, pronunciationSignature, speechLanguage, characters]);

  return { removeSegmentClip, selectSegmentTake, deleteSegmentTake, isClipStale };
}
