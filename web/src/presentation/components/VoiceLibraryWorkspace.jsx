/**
 * @fileoverview Dedicated workspace for browsing and managing the shared voice profile catalog.
 */

import React, { useEffect, useRef, useState } from 'react';
import { LibraryBrowseSection, SaveVoiceForm, useCharacterPreview } from './VoiceLibrary.jsx';
import '../styles/voiceLibrary.css';

const WORKSPACE_ID_PREFIX = 'voice-workspace';

/**
 * Presents the shared voice library as a full workspace while retaining the compact TTS picker.
 * Inputs: `{ hidden, busy, library, anchors, selectedCharacterId, actionStatus, onSelectVoice, onCreateCharacter, onDeleteCharacter, onUnpinAnchor }`.
 * Outputs: `<section className="workspace-panel voice-library-workspace">`.
 * Side effects: generates temporary voice previews and refreshes backend storage statistics while visible.
 * Failure modes: preview, storage, and profile mutation failures remain visible through the shared library state.
 * @param {object} props - Workspace and catalog props.
 * @returns {React.ReactElement} Dedicated voice library workspace.
 */
export function VoiceLibraryWorkspace({
  hidden = false,
  busy = false,
  library,
  anchors = {},
  selectedCharacterId = '',
  actionStatus = null,
  onSelectVoice,
  onCreateCharacter,
  onDeleteCharacter,
  onUnpinAnchor,
}) {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const scroller = useRef(null);
  const isOpen = !hidden;
  const filters = library?.filters || { search: '', source: '', category: '', showFavorites: '', sampleLanguage: 'km' };
  const { preview, previewVoice } = useCharacterPreview({
    open: isOpen,
    anchors,
    sampleLanguage: filters.sampleLanguage || 'km',
    busy,
  });

  useEffect(() => {
    if (isOpen) library?.refreshStats?.();
  }, [isOpen, library?.refreshStats]);

  const handleCreate = input => Promise.resolve()
    .then(() => onCreateCharacter(input))
    .then(() => setShowCreateForm(false));

  return (
    <section className="workspace-panel voice-library-workspace" hidden={hidden} aria-labelledby="voice-workspace-title">
      <header className="studio-toolbar voice-library-workspace-toolbar">
        <div>
          <h1 id="voice-workspace-title">My Voices</h1>
          <p>Choose a saved profile, create one from a description or authorized recording, and manage voice consistency.</p>
        </div>
        <button type="button" className="button generate" id="new-voice-profile" disabled={busy || showCreateForm}
          onClick={() => setShowCreateForm(true)}>
          Create voice profile
        </button>
      </header>
      <div className="voice-library-workspace-body">
        <aside className="voice-library-guidance" aria-label="Voice profile guidance">
          <p><strong>Consistency:</strong> an uploaded reference locks the profile immediately. Without one, the first generated take becomes its saved voice reference.</p>
          <p>Previews are generated on demand in Khmer or English; they are not prerecorded samples. Language availability is not assigned per profile.</p>
        </aside>
        {actionStatus?.message && (
          <p className={actionStatus.error ? 'voice-library-action-status is-error' : 'voice-library-action-status'}
            role={actionStatus.error ? 'alert' : 'status'}>
            {actionStatus.message}
          </p>
        )}
        {showCreateForm ? (
          <div className="voice-library-create-panel">
            <div className="voice-library-create-heading">
              <h2>Create voice profile</h2>
              <p>Describe a speaking style or add a short recording you are authorized to use.</p>
            </div>
            <SaveVoiceForm
              idPrefix={WORKSPACE_ID_PREFIX}
              onSave={handleCreate}
              onCancel={() => setShowCreateForm(false)}
            />
          </div>
        ) : (
          <LibraryBrowseSection
            idPrefix={WORKSPACE_ID_PREFIX}
            filters={filters}
            scroller={scroller}
            matches={library?.matches || []}
            warning={library?.warning || null}
            storageStats={library?.storageStats || null}
            anchors={anchors}
            selectedCharacterId={selectedCharacterId}
            favoriteIds={library?.favoriteIds || []}
            busy={busy}
            preview={preview}
            updateFilter={library?.updateFilter || (() => {})}
            onPreviewVoice={previewVoice}
            onToggleFavorite={library?.toggleFavorite || (() => {})}
            onSelectVoice={onSelectVoice || (() => {})}
            onDeleteCharacter={onDeleteCharacter || (() => {})}
            onUnpinAnchor={onUnpinAnchor || (() => {})}
          />
        )}
      </div>
    </section>
  );
}
