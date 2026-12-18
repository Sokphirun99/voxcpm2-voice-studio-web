/**
 * @fileoverview Memoized cue list item wrapper subscribing each row to subtitle playback activity without re-rendering unaffected rows.
 */

import React, { memo } from 'react';
import { useStore } from 'zustand';
import { createSubtitlePlaybackStore } from '../subtitles/subtitlePlaybackStore.js';
import { SubtitleSegmentRow } from './SubtitleSegmentRow.jsx';

const FALLBACK_PLAYBACK_STORE = createSubtitlePlaybackStore();

function areNeighborTimingsEquivalent(previous, next) {
  if (previous === next) return true;
  if (!previous || !next) return false;
  return previous.id === next.id && previous.start === next.start && previous.end === next.end;
}

function areRowPropsEqual(previous, next) {
  if (previous === next) return true;
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    if (key === 'prevSegment' || key === 'nextSegment') {
      if (!areNeighborTimingsEquivalent(previous[key], next[key])) return false;
    } else if (!Object.is(previous[key], next[key])) {
      return false;
    }
  }
  return true;
}

/**
 * Renders one memoized subtitle coverage row while subscribing only to its own active playback state.
 * Inputs: row data props, stable handlers, optional `playbackStore`, and fallback active flag for static renders.
 * Outputs: `<SubtitleSegmentRow>` element.
 * Side effects: subscribes to the playback store's active segment selector while mounted.
 * Failure modes: falls back to `fallbackIsActive` when no playback store is supplied.
 * @param {object} props - Cue row wrapper props.
 * @returns {React.ReactElement} Memoized subtitle segment row.
 */
export const SubtitleCueListItem = memo(function SubtitleCueListItem({
  playbackStore = null,
  fallbackIsActive = false,
  ...rowProps
}) {
  const store = playbackStore || FALLBACK_PLAYBACK_STORE;
  const segmentId = rowProps.segment?.id;
  const isActive = useStore(store, state => (
    playbackStore ? state.activeSegmentId === segmentId : fallbackIsActive
  ));
  return <SubtitleSegmentRow {...rowProps} isActive={isActive} />;
}, areRowPropsEqual);
