import React from 'react';
import { resolveExplicitSubtitleVoiceOverride } from '../../domain/subtitleVoiceAssignment.js';

function voiceLabel(character) {
  return character?.role ? `${character.name} — ${character.role}` : character?.name || character?.id;
}

export function SubtitleCueVoiceAssignment({ segment, characters = [], disabled = false, onChange }) {
  const overrideId = resolveExplicitSubtitleVoiceOverride(segment);
  const selectId = `subtitle-cue-voice-${segment.id}`;
  const hasKnownOverride = characters.some(character => character?.id === overrideId);
  return (
    <details className="subtitle-cue-voice-assignment">
      <summary>{overrideId ? `Cue voice override: ${overrideId}` : 'Set voice for this cue'}</summary>
      <label htmlFor={selectId}>Voice for this cue</label>
      <select
        id={selectId}
        aria-label={`Voice assignment for cue ${segment.id}`}
        value={overrideId}
        disabled={disabled}
        onChange={event => onChange?.(event.target.value || null)}
      >
        <option value="">Use speaker assignment or default voice</option>
        {overrideId && !hasKnownOverride && <option value={overrideId}>Unavailable profile ({overrideId})</option>}
        {characters.map(character => <option key={character.id} value={character.id}>{voiceLabel(character)}</option>)}
      </select>
    </details>
  );
}
