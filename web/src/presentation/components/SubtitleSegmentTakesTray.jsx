/**
 * @fileoverview Memoized subtitle take chips and tray for browsing persisted voice takes per cue.
 */

import React, { memo } from 'react';
import { Icon } from './Icon.jsx';

function isSubtitleTakeOutdated(take, activeText) {
  const takeText = typeof take?.settings?.text === 'string' ? take.settings.text.trim() : '';
  return Boolean(takeText && takeText !== String(activeText || '').trim());
}

function formatSubtitleTakeTitle(take, isOutdated) {
  const parts = [];
  if (isOutdated) parts.push('Outdated');
  const s = take?.settings || {};
  if (s.characterName) parts.push(s.characterName);
  else if (s.voiceId) parts.push(`Voice: ${s.voiceId}`);
  if (s.seed != null) parts.push(`Seed: ${s.seed}`);
  if (s.text) parts.push(`"${s.text}"`);
  return parts.length > 0 ? parts.join(' · ') : 'Persisted subtitle voice take';
}

function handleSubtitleTakeChipKey(event, { disabled, onChipClick, onTogglePlay, onDelete }) {
  if (disabled || event.target !== event.currentTarget) return;
  if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    onChipClick();
  } else if ((event.key === 'p' || event.key === 'P') && onTogglePlay) {
    event.preventDefault();
    onTogglePlay();
  } else if ((event.key === 'Delete' || event.key === 'Backspace') && onDelete) {
    event.preventDefault();
    onDelete();
  }
}

const SubtitleTakeChip = memo(function SubtitleTakeChip({
  take,
  takeIndex,
  activeText,
  isPlaying,
  disabled,
  onSelect,
  onTogglePlay,
  onDelete,
}) {
  const takeNumber = takeIndex + 1;
  const isSelected = Boolean(take.isSelected);
  const isOutdated = isSubtitleTakeOutdated(take, activeText);
  const duration = Number(take.duration);
  const voiceName = take.settings?.characterName || '';
  const onChipClick = () => { if (!disabled && !isSelected && onSelect) onSelect(); };
  const chipClasses = `segment-take-chip${isSelected ? ' is-selected' : ''}${isPlaying ? ' is-playing' : ''}${isOutdated ? ' is-outdated' : ''}`;
  const ariaState = `Take ${takeNumber}${isSelected ? ' (active)' : ''}${isPlaying ? ' (playing)' : ''}${isOutdated ? ' (outdated)' : ''}`;
  return (
    <div
      className={chipClasses}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      aria-pressed={isSelected}
      aria-label={ariaState}
      title={formatSubtitleTakeTitle(take, isOutdated)}
      onClick={onChipClick}
      onKeyDown={event => handleSubtitleTakeChipKey(event, { disabled, onChipClick, onTogglePlay, onDelete })}
    >
      {onTogglePlay && (
        <button
          type="button"
          className={`button icon-button segment-take-play-btn ${isPlaying ? 'is-playing' : ''}`}
          title={isPlaying ? `Stop Take ${takeNumber}` : `Play Take ${takeNumber}`}
          aria-label={isPlaying ? `Stop Take ${takeNumber}` : `Play Take ${takeNumber}`}
          disabled={disabled}
          onClick={event => { event.stopPropagation(); onTogglePlay(); }}
        >
          <Icon name={isPlaying ? 'stop_fill' : 'play_fill'} />
        </button>
      )}
      <span className="segment-take-label">Take {takeNumber}</span>
      {voiceName ? <span className="segment-take-duration">{voiceName}</span> : null}
      {Number.isFinite(duration) && duration > 0 && (
        <span className="segment-take-duration">{duration.toFixed(1)}s</span>
      )}
      {isSelected && <span className="segment-take-active-badge" title="Active take used in dubbing">Active</span>}
      {isOutdated && <span className="segment-take-outdated-badge" title="Cue text changed since this take was generated">Outdated</span>}
      {onDelete && (
        <button
          type="button"
          className="button icon-button segment-take-delete-btn"
          title={`Delete Take ${takeNumber}`}
          aria-label={`Delete Take ${takeNumber}`}
          disabled={disabled}
          onClick={event => { event.stopPropagation(); onDelete(); }}
        >
          <Icon name="close" />
        </button>
      )}
    </div>
  );
});

export const SubtitleTakesTray = memo(function SubtitleTakesTray({ segment, activeText, playingTakeId, disabled, onSelectTake, onTogglePlayTake, onDeleteTake }) {
  const takes = (Array.isArray(segment?.takes) ? segment.takes : []).filter(t => Boolean(t?.audioAssetId));
  if (takes.length < 2) return null;
  return (
    <div className="segment-takes-tray subtitle-takes-tray" role="group" aria-label={`Audio takes for cue ${segment.id}`}>
      <span className="segment-takes-label">Takes ({takes.length}):</span>
      <div className="segment-takes-list">
        {takes.map((take, idx) => {
          const takeId = take.id || take.takeId || '';
          return (
            <SubtitleTakeChip
              key={takeId || `${segment.id}-take-${idx}`}
              take={take}
              takeIndex={idx}
              activeText={activeText}
              isPlaying={Boolean(takeId && playingTakeId === takeId)}
              disabled={disabled}
              onSelect={onSelectTake && takeId ? () => onSelectTake(segment.id, takeId) : null}
              onTogglePlay={onTogglePlayTake && takeId ? () => onTogglePlayTake(segment.id, takeId) : null}
              onDelete={onDeleteTake && takeId ? () => onDeleteTake(segment.id, takeId) : null}
            />
          );
        })}
      </div>
    </div>
  );
});
