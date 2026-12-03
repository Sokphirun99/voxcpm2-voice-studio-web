import React from 'react';

function voiceLabel(character) {
  return character.role ? `${character.name} — ${character.role}` : character.name;
}

export function DubbingSpeakerAssignments({
  speakers = [],
  characters = [],
  anchors = {},
  disabled = false,
  selectedVoiceId = '',
  onChange,
  onUseSelectedForAll,
}) {
  if (!speakers.length) return null;
  const knownIds = new Set(characters.map(character => character.id));
  return (
    <section className="subtitle-dub-speaker-assignments" aria-labelledby="subtitle-dub-speakers-title">
      <div className="subtitle-dub-speaker-heading">
        <div>
          <h3 id="subtitle-dub-speakers-title">Speaker voices</h3>
          <p>Choose a profile for each speaker. Existing cue-level voice overrides stay in effect.</p>
        </div>
        {speakers.length > 1 && (
          <button
            type="button"
            className="button subtle-button"
            disabled={disabled || !selectedVoiceId}
            onClick={onUseSelectedForAll}
          >
            Use selected voice for all
          </button>
        )}
      </div>
      <div className="subtitle-dub-speaker-list">
        {speakers.map(speaker => (
          <label className="subtitle-dub-speaker-row" key={speaker.id} htmlFor={`subtitle-dub-voice-${speaker.id}`}>
            <span className="subtitle-dub-speaker-name">
              <strong>{speaker.name}</strong>
              <small>{speaker.cueCount} {speaker.cueCount === 1 ? 'cue' : 'cues'}
                {speaker.overrideCount ? ` · ${speaker.overrideCount} cue override${speaker.overrideCount === 1 ? '' : 's'}` : ''}
              </small>
            </span>
            <span className="select-field select-field--plain subtitle-dub-speaker-select">
              <select
                id={`subtitle-dub-voice-${speaker.id}`}
                aria-label={`Voice for ${speaker.name}`}
                value={speaker.voiceId || ''}
                disabled={disabled}
                onChange={event => onChange?.(speaker.id, event.target.value)}
              >
                <option value="">Choose a voice profile</option>
                {speaker.voiceId && !knownIds.has(speaker.voiceId) && (
                  <option value={speaker.voiceId}>Unavailable profile ({speaker.voiceId})</option>
                )}
                {characters.map(character => (
                  <option key={character.id} value={character.id}>
                    {voiceLabel(character)}{anchors[character.id] ? ' · reference saved' : ''}
                  </option>
                ))}
              </select>
            </span>
          </label>
        ))}
      </div>
      <p className="subtitle-dub-speaker-note">Voice profiles are selected by their saved IDs. Listen to generated cues to review the voice; a profile name does not promise language compatibility.</p>
    </section>
  );
}
