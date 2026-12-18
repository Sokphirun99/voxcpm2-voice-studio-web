/**
 * @fileoverview Memoized subtitle cue header controls: selection checkbox, speaker badge, time jump, and cue action toolbar.
 */

import React, { memo } from 'react';
import { formatShortClock, getSpeakerColor, resolveSpeakerLabel } from '../../domain/subtitles.js';
import { Icon } from './Icon.jsx';

const EMPTY_SPEAKERS = Object.freeze([]);

const SpeakerBadgeSelect = memo(function SpeakerBadgeSelect({ speakerId, speakers, speakerNames, busy, onChangeSpeaker }) {
  const color = getSpeakerColor(speakerId);
  return (
    <label className="subtitle-speaker-badge" style={{ '--spk-color': color }}>
      <span className="subtitle-speaker-dot" aria-hidden="true" />
      <select
        className="subtitle-speaker-select"
        aria-label="Segment speaker"
        value={speakerId}
        disabled={busy}
        onChange={e => onChangeSpeaker(e.target.value)}
      >
        {(speakers.length ? speakers : [speakerId]).map(id => (
          <option key={id} value={id}>{resolveSpeakerLabel(id, speakerNames)}</option>
        ))}
      </select>
    </label>
  );
});

export const SegmentHeaderControls = memo(function SegmentHeaderControls({
  segment,
  speakers = EMPTY_SPEAKERS,
  speakerNames,
  showSpeakerBadge,
  isSelected,
  canMergeNext,
  showTimingEditor,
  busy,
  onToggleSelect,
  onToggleTiming,
  onSeek,
  onChangeSpeaker,
  onSplit,
  onMergeNext,
  onDelete,
}) {
  const timeLabel = `${formatShortClock(segment.start)} - ${formatShortClock(segment.end)}`;
  return (
    <header className="subtitle-segment-head">
      <div className="subtitle-segment-meta">
        {onToggleSelect && (
          <input
            type="checkbox"
            className="subtitle-select-checkbox"
            aria-label={`Select frame ${timeLabel}`}
            checked={Boolean(isSelected)}
            disabled={busy}
            onChange={() => onToggleSelect(segment.id)}
          />
        )}
        {showSpeakerBadge && (
          <SpeakerBadgeSelect
            speakerId={segment.speakerId}
            speakers={speakers}
            speakerNames={speakerNames}
            busy={busy}
            onChangeSpeaker={onChangeSpeaker}
          />
        )}
        <button
          type="button"
          className="button subtitle-time-jump"
          title="Jump video to this line"
          onClick={() => onSeek?.(segment.start, segment.id)}
        >
          {timeLabel}
        </button>
        {segment.verifyReason === 'whisper_fallback' && !segment.altText?.trim() && (
          <span className="subtitle-verify-pill" title="Recovered automatically by Whisper Khmer model">
            Whisper recovery
          </span>
        )}
      </div>
      <div className="subtitle-segment-actions">
        <button type="button" className="button subtle-button subtitle-cue-btn" disabled={busy}
          aria-expanded={showTimingEditor} title="Edit timestamps" onClick={onToggleTiming}>
          <Icon name="clock" /><span>Time</span>
        </button>
        <button type="button" className="button subtle-button subtitle-cue-btn" disabled={busy}
          title="Split segment" onClick={onSplit}>
          <Icon name="scissors" /><span>Split</span>
        </button>
        <button type="button" className="button subtle-button subtitle-cue-btn" disabled={busy || !canMergeNext}
          title="Merge with next segment" onClick={onMergeNext}>
          <Icon name="merge" /><span>Merge</span>
        </button>
        <button type="button" className="button subtle-button subtitle-cue-btn subtitle-cue-delete" disabled={busy}
          aria-label="Delete segment" title="Delete segment" onClick={onDelete}>
          <Icon name="trash" />
        </button>
      </div>
    </header>
  );
});
