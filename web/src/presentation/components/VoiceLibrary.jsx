/**
 * @fileoverview Connected Character Library modal dialog for picking, creating, or resetting 1-person speaking characters.
 */

import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { formatByteSize } from '../../domain/audioValidation.js';
import { DEFAULT_STEPS, MAX_DESCRIPTION_LENGTH, STYLE_MODES } from '../../domain/presets.js';
import { MAX_VOICE_NAME_LENGTH } from '../../domain/voiceLibrary.js';
import { StudioContext } from '../StudioContext.jsx';
import { Icon } from './Icon.jsx';
import '../styles/voiceLibrary.css';

const CATEGORY_LABELS = { female: 'Female', male: 'Male', character: 'Character' };
const PREVIEW_TEXT = {
  km: 'សួស្តី។ នេះជាការសាកល្បងសំឡេងខ្លី។',
  en: 'Hello. This is a short voice sample.',
};
const IDLE_PREVIEW = { voiceId: '', status: 'idle', language: '', url: '', message: '' };

/**
 * Renders action buttons for one character entry row.
 * @param {object} props - Row action props.
 * @returns {React.ReactElement} Action buttons group.
 */
function VoiceRowActions({ voice, isPinned, isFavorite, busy, preview, sampleLanguage, onPreview, onToggleFavorite, onSelect, onDelete, onUnpin }) {
  const isGeneratingPreview = preview.voiceId === voice.id && preview.status === 'generating';
  return (
    <div className="library-row-actions">
      <button type="button" className={`button subtle-button library-favorite${isFavorite ? ' is-favorite' : ''}`}
        aria-pressed={isFavorite} aria-label={`${isFavorite ? 'Remove' : 'Add'} ${voice.name} ${isFavorite ? 'from' : 'to'} favorites`}
        onClick={() => onToggleFavorite(voice.id)}>
        <span aria-hidden="true">{isFavorite ? '★' : '☆'}</span>
        <span>{isFavorite ? 'Favorited' : 'Favorite'}</span>
      </button>
      <button type="button" className="button subtle-button library-preview-button" disabled={busy || isGeneratingPreview}
        aria-label={`${isGeneratingPreview ? 'Generating' : 'Preview'} ${voice.name} in ${sampleLanguage === 'km' ? 'Khmer' : 'English'}`}
        onClick={() => void onPreview(voice)}>
        {isGeneratingPreview ? 'Generating…' : preview.voiceId === voice.id && preview.status === 'ready' ? 'Generate again' : 'Preview voice'}
      </button>
      <button type="button" className="button library-use" onClick={() => onSelect(voice)}
        aria-label={`Use ${voice.name}`}>Use character</button>
      {isPinned && (
        <button type="button" className="button subtle-button library-unpin" disabled={busy} onClick={() => onUnpin(voice.id)}>
          Reset voice
        </button>
      )}
      {!voice.isBuiltIn && (
        <button type="button" className="button subtle-button library-delete" disabled={busy} onClick={() => onDelete(voice.id)}
          aria-label={`Delete ${voice.name}`}>Delete</button>
      )}
    </div>
  );
}

/**
 * Renders one speaking character entry row with unique ID, lock status, and actions.
 * @param {{ voice: object, isPinned: boolean, busy: boolean, onSelect: (voice: object) => void, onDelete: (id: string) => void, onUnpin: (id: string) => void }} props - Row props.
 * @returns {React.ReactElement} List item element.
 */
function VoiceRow({ voice, isPinned, isSelected, isFavorite, busy, preview, sampleLanguage, onPreview, onToggleFavorite, onSelect, onDelete, onUnpin }) {
  const styleLabel = voice.isBuiltIn ? `Speaking style: ${voice.role || 'Style not specified'}` : 'Custom speaking style';
  const metaParts = [voice.isBuiltIn ? 'Built-in' : 'Custom', CATEGORY_LABELS[voice.category], styleLabel, `ID: ${voice.id}`];
  const hasPreview = preview.voiceId === voice.id && preview.status === 'ready' && preview.url;
  const previewProgress = preview.voiceId === voice.id && preview.status === 'generating';
  const previewError = preview.voiceId === voice.id && preview.status === 'error' ? preview.message : '';
  const activePreviewLanguage = preview.language || sampleLanguage;
  return (
    <li>
      <div>
        <div className="library-name-row">
          <strong>{voice.name}{voice.role ? ` — ${voice.role}` : ''}</strong>
          {isSelected && <span className="library-active-badge">Active</span>}
          {isPinned && <span className="anchor-badge">Voice locked</span>}
        </div>
        <span className="library-meta">{metaParts.filter(Boolean).join(' · ')}</span>
        <p className="library-prompt">{voice.description}</p>
        {previewProgress && <p className="library-preview-progress" role="status">Creating a short {activePreviewLanguage === 'km' ? 'Khmer' : 'English'} sample…</p>}
        {hasPreview && <audio className="library-preview-audio" controls preload="metadata" src={preview.url}
          aria-label={`${voice.name} ${activePreviewLanguage === 'km' ? 'Khmer' : 'English'} voice preview`} />}
        {previewError && <p className="library-preview-error" role="alert">{previewError}</p>}
      </div>
      <VoiceRowActions voice={voice} isPinned={isPinned} isFavorite={isFavorite} busy={busy} preview={preview}
        sampleLanguage={sampleLanguage} onPreview={onPreview} onToggleFavorite={onToggleFavorite}
        onSelect={onSelect} onDelete={onDelete} onUnpin={onUnpin} />
    </li>
  );
}

/**
 * Renders the character name and category fields in the Create Character form.
 * @param {{ name: string, setName: Function, category: string, setCategory: Function }} props - Field props.
 * @returns {React.ReactElement} Identity grid element.
 */
function VoiceIdentityFields({ name, setName, category, setCategory }) {
  return (
    <div className="library-save-grid">
      <label>
        <span>Character name</span>
        <input type="text" id="save-voice-name" maxLength={MAX_VOICE_NAME_LENGTH} required
          placeholder="e.g. Pisey" value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label>
        <span>Category</span>
        <div className="select-field select-field--plain">
          <select id="save-voice-category" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="character">Character</option>
          </select>
          <Icon name="chevron_down" className="select-chevron" />
        </div>
      </label>
    </div>
  );
}

/**
 * Renders the optional voice sample file picker and clear button.
 * @param {{ audioFile: File|null, setAudioFile: Function }} props - Audio file props.
 * @returns {React.ReactElement} File input field.
 */
function VoiceAudioField({ audioFile, setAudioFile }) {
  const fileInputRef = useRef(null);
  function clearAudioFile() {
    setAudioFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }
  return (
    <label>
      <span>Voice sample (optional)</span>
      <span className="library-language-note">Only upload your own voice or a recording you have permission to use for voice synthesis.</span>
      <div className="save-file-picker">
        <input ref={fileInputRef} type="file" id="save-voice-audio" accept="audio/*"
          onChange={event => setAudioFile(event.currentTarget.files?.[0] || null)} />
        {audioFile && (
          <button type="button" className="button subtle-button save-file-clear" onClick={clearAudioFile}>Clear</button>
        )}
      </div>
    </label>
  );
}

/**
 * Renders the form fields inside the Create Character form.
 * @param {object} props - Form field state and setters.
 * @returns {React.ReactElement} Form fields fragment.
 */
function SaveVoiceFields({ name, setName, category, setCategory, description, setDescription, audioFile, setAudioFile }) {
  return (
    <>
      <VoiceIdentityFields name={name} setName={setName} category={category} setCategory={setCategory} />
      <label>
        <span>Speaking traits {audioFile ? '(optional with voice sample)' : ''}</span>
        <textarea id="save-voice-description" rows={2} maxLength={MAX_DESCRIPTION_LENGTH} required={!audioFile}
          placeholder="One young woman speaking alone, gentle warm voice, clear articulation"
          value={description} onChange={event => setDescription(event.target.value)} />
      </label>
      <VoiceAudioField audioFile={audioFile} setAudioFile={setAudioFile} />
    </>
  );
}

/**
 * Submits custom character creation and captures validation or storage errors inline.
 * @param {object} spec - Submission state and save handler.
 * @returns {Promise<void>} Completion promise.
 */
async function submitSaveVoice({ input, submitting, setSubmitting, setError, onSave }) {
  if (submitting) return;
  setSubmitting(true);
  setError('');
  try {
    await onSave(input);
  } catch (err) {
    setError(err.message || 'Could not create this character.');
  } finally {
    setSubmitting(false);
  }
}

/**
 * Renders inline error alert and Cancel/Save buttons for the Create Character form.
 * @param {{ error: string, submitting: boolean, onCancel: Function }} props - Action props.
 * @returns {React.ReactElement} Form actions fragment.
 */
function SaveFormActions({ error, submitting, onCancel }) {
  return (
    <>
      {error && <p className="library-form-error" role="alert">{error}</p>}
      <div className="library-save-actions">
        <button type="button" className="button subtle-button" disabled={submitting} onClick={onCancel}>Cancel</button>
        <button type="submit" className="button generate" id="confirm-save-voice" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save character'}
        </button>
      </div>
    </>
  );
}

/**
 * Renders the inline save form for creating a custom speaking character.
 * @param {{ onSave: (input: object) => Promise<void>, onCancel: () => void }} props - Form props.
 * @returns {React.ReactElement} Form element.
 */
export function SaveVoiceForm({ onSave, onCancel }) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('female');
  const [description, setDescription] = useState('');
  const [audioFile, setAudioFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const handleSubmit = event => {
    event.preventDefault();
    void submitSaveVoice({ input: { name, category, description, audioFile, hasVoiceClip: Boolean(audioFile) }, submitting, setSubmitting, setError, onSave });
  };
  return (
    <form className="library-save-form" onSubmit={handleSubmit}>
      <div className="library-save-fields">
        <SaveVoiceFields name={name} setName={setName} category={category} setCategory={setCategory}
          description={description} setDescription={setDescription} audioFile={audioFile} setAudioFile={setAudioFile} />
      </div>
      <SaveFormActions error={error} submitting={submitting} onCancel={onCancel} />
    </form>
  );
}

/**
 * Renders the Character Library header with create toggle and close button.
 * @param {{ showSaveForm: boolean, onOpenSave: () => void, onCloseClick: () => void }} props - Header props.
 * @returns {React.ReactElement} Dialog header.
 */
function LibraryHeader({ showSaveForm, onOpenSave, onCloseClick }) {
  const title = showSaveForm ? 'New character' : 'Character library';
  const subtitle = showSaveForm ? 'Describe a voice or attach a 5–15s audio sample.' : 'Preview a character before you choose it.';
  return (
    <div className="library-header">
      <div>
        <h2 id="library-title">{title}</h2>
        <p id="library-description">{subtitle}</p>
      </div>
      <div className="library-header-actions">
        {!showSaveForm && (
          <button type="button" className="button subtle-button" id="new-saved-voice" onClick={onOpenSave}>+ New character</button>
        )}
        <button type="button" className="button subtle-button" id="close-voice-library"
          aria-label="Close character library" onClick={onCloseClick}><Icon name="xmark" /></button>
      </div>
    </div>
  );
}

/**
 * Renders a labeled `<select>` filter field inside the Character Library filter bar.
 * @param {object} props - Select label, attributes, options, and change handler.
 * @returns {React.ReactElement} Select filter element.
 */
function LibrarySelectField({ label, id, name, value, options, onChange }) {
  return (
    <label>
      <span>{label}</span>
      <div className="select-field select-field--plain">
        <select id={id} name={name} value={value} onChange={onChange}>
          {options.map(([optValue, optLabel]) => <option key={optValue} value={optValue}>{optLabel}</option>)}
        </select>
        <Icon name="chevron_down" className="select-chevron" />
      </div>
    </label>
  );
}

/**
 * Renders search, source, and category filters for the Character Library dialog.
 * @param {{ filters: { search: string, source: string, category: string }, onFilterChange: (event: Event) => void }} props - Filter bar props.
 * @returns {React.ReactElement} Filter bar.
 */
function LibraryFilters({ filters, onFilterChange }) {
  return (
    <div className="library-filters">
      <label className="library-search">
        <span>Search characters</span>
        <input type="search" id="library-search" name="search" placeholder="Name, ID, traits, or description"
          value={filters.search} onChange={onFilterChange} />
      </label>
      <LibrarySelectField label="Source" id="library-source" name="source" value={filters.source} onChange={onFilterChange}
        options={[['', 'All characters'], ['saved', 'Custom characters'], ['builtin', 'Built-in characters']]} />
      <LibrarySelectField label="Category" id="library-category" name="category" value={filters.category} onChange={onFilterChange}
        options={[['', 'All categories'], ['female', 'Female'], ['male', 'Male'], ['character', 'Character']]} />
      <LibrarySelectField label="Show" id="library-show" name="showFavorites" value={filters.showFavorites || ''} onChange={onFilterChange}
        options={[[ '', 'All characters' ], ['favorites', 'Favorites only']]} />
      <LibrarySelectField label="Preview language" id="library-preview-language" name="sampleLanguage" value={filters.sampleLanguage || 'km'} onChange={onFilterChange}
        options={[[ 'km', 'Khmer' ], ['en', 'English']]} />
      <p className="library-language-note">Previews use generated Khmer or English text and are not saved to your project.</p>
    </div>
  );
}

function formatStorageSummary(storageStats) {
  const st = storageStats?.storage;
  if (!st) return '';
  const parts = [`Storage ${formatByteSize(st.usedBytes || 0)}`];
  if (Number.isFinite(st.cacheEntriesCount) && Number.isFinite(st.maxCacheEntries)) {
    parts.push(`${st.cacheEntriesCount}/${st.maxCacheEntries} cached`);
  }
  if (Number.isFinite(st.volumeFreeBytes) && st.volumeFreeBytes > 0) {
    parts.push(`${formatByteSize(st.volumeFreeBytes)} free`);
  }
  if (Number.isFinite(storageStats?.container?.rssBytes) && storageStats.container.rssBytes > 0) {
    parts.push(`${formatByteSize(storageStats.container.rssBytes)} RAM`);
  }
  return parts.join(' · ');
}

/**
 * Computes human-readable library count text with optional warning and Docker storage stats.
 * @param {number} count - Matching character count.
 * @param {string|null} warning - Storage warning text.
 * @param {object|null} [storageStats] - Optional backend storage capacity payload.
 * @returns {string} Status string.
 */
export function formatLibraryStatus(count, warning, storageStats = null) {
  const countText = count ? `${count.toLocaleString()} ${count === 1 ? 'character' : 'characters'}` : 'No characters match these filters.';
  const parts = [];
  if (warning) parts.push(warning);
  parts.push(countText);
  const storageSummary = formatStorageSummary(storageStats);
  if (storageSummary) parts.push(storageSummary);
  return parts.join(' · ');
}

/**
 * Synchronizes native `<dialog>` open state and initial Create form visibility with React props.
 * @param {{ current: HTMLDialogElement|null }} dialog - Dialog ref.
 * @param {boolean} open - Whether modal should be open.
 * @param {boolean} openSaveForm - Whether to reveal the create form on open.
 * @param {Function} setShowSaveForm - Local form toggle setter.
 */
function useLibraryDialogSync(dialog, open, openSaveForm, setShowSaveForm) {
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [dialog, open]);

  useEffect(() => {
    if (open) setShowSaveForm(Boolean(openSaveForm));
  }, [open, openSaveForm, setShowSaveForm]);
}

/**
 * Creates short, unsaved voice auditions through the existing VoxCPM2 synthesis service.
 * Inputs: dialog state, saved voice anchors, selected preview language, and active TTS busy state.
 * Outputs: `{ preview, previewVoice }` for the library rows.
 * Side effects: runs local speech synthesis and manages one temporary browser audio URL.
 * Failure modes: shows an inline error and leaves the selected character unchanged.
 * @param {{ open: boolean, anchors: Record<string, object>, sampleLanguage: string, busy: boolean }} options - Preview context.
 * @returns {{ preview: object, previewVoice: (voice: object) => Promise<void> }} Preview state/actions.
 */
function useCharacterPreview({ open, anchors, sampleLanguage, busy }) {
  const { synthesizeSpeech, logger } = useContext(StudioContext) ?? {};
  const [preview, setPreview] = useState(IDLE_PREVIEW);
  const abortRef = useRef(null);
  const objectUrlRef = useRef('');
  const cachedReferencesRef = useRef(new Map());

  const revokeCurrentUrl = useCallback(() => {
    if (!objectUrlRef.current) return;
    globalThis.URL?.revokeObjectURL?.(objectUrlRef.current);
    objectUrlRef.current = '';
  }, []);

  const stopPreviewRequest = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const resetPreview = useCallback(() => {
    stopPreviewRequest();
    revokeCurrentUrl();
    setPreview(IDLE_PREVIEW);
  }, [revokeCurrentUrl, stopPreviewRequest]);

  useEffect(() => {
    if (!open) resetPreview();
  }, [open, resetPreview]);

  useEffect(() => () => {
    stopPreviewRequest();
    revokeCurrentUrl();
  }, [revokeCurrentUrl, stopPreviewRequest]);

  const previewVoice = useCallback(async voice => {
    if (!voice?.id || busy) return;
    stopPreviewRequest();
    revokeCurrentUrl();
    const language = sampleLanguage === 'en' ? 'en' : 'km';
    if (typeof synthesizeSpeech?.execute !== 'function') {
      setPreview({
        voiceId: voice.id,
        status: 'error',
        language,
        url: '',
        message: 'Speech synthesis is unavailable. Check that VoxCPM2 is ready, then try again.',
      });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const anchor = anchors?.[voice.id] || null;
    const cachedReference = cachedReferencesRef.current.get(voice.id);
    const cachedUpload = anchor && cachedReference?.updatedAt === (anchor.updatedAt ?? null)
      ? cachedReference.fileData
      : null;
    setPreview({ voiceId: voice.id, status: 'generating', language, url: '', message: '' });
    try {
      const result = await synthesizeSpeech.execute({
        script: PREVIEW_TEXT[language],
        character: voice,
        anchor,
        cachedUpload,
        guidance: 2,
        steps: DEFAULT_STEPS,
        seed: voice.defaultSeed ?? '',
        autoFormatKhmer: true,
        styleMode: STYLE_MODES.NATURAL,
        customStyle: '',
        denoiseReference: false,
        masterAudio: true,
        sourceLanguage: language,
        signal: controller.signal,
        onReferenceUploaded: fileData => {
          if (anchor && fileData) cachedReferencesRef.current.set(voice.id, { updatedAt: anchor.updatedAt ?? null, fileData });
        },
      });
      if (controller.signal.aborted) return;
      const blob = result?.recording?.blob;
      if (!(blob instanceof Blob) || blob.size === 0) throw new Error('The preview did not return playable audio.');
      if (typeof globalThis.URL?.createObjectURL !== 'function') throw new Error('Audio preview is unavailable in this browser.');
      const url = globalThis.URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setPreview({ voiceId: voice.id, status: 'ready', language, url, message: '' });
    } catch (error) {
      if (controller.signal.aborted) return;
      logger?.error?.('VoiceLibrary.previewVoice', error, { characterId: voice.id, language });
      setPreview({
        voiceId: voice.id,
        status: 'error',
        language,
        url: '',
        message: error?.message || 'Could not create a voice preview. Check that VoxCPM2 is ready, then try again.',
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [anchors, busy, sampleLanguage, synthesizeSpeech, logger, stopPreviewRequest, revokeCurrentUrl]);

  return { preview, previewVoice };
}

/**
 * Renders the scrollable list of matching character rows inside the Character Library dialog.
 * @param {object} props - Scroll ref, matches, anchors, busy flag, and row callbacks.
 * @returns {React.ReactElement} Scrollable results list.
 */
function LibraryResultsList({ scroller, matches, anchors, selectedCharacterId, favoriteIds, busy, preview, sampleLanguage, onPreviewVoice, onToggleFavorite, onSelectVoice, onDeleteCharacter, onUnpinAnchor }) {
  return (
    <div className="library-scroll" ref={scroller}>
      <ul className="library-results" id="library-results" aria-label="Available characters">
        {matches.map(voice => (
          <VoiceRow voice={voice} key={voice.id} isPinned={Boolean(anchors?.[voice.id])} isSelected={voice.id === selectedCharacterId}
            isFavorite={favoriteIds.includes(voice.id)} busy={busy} preview={preview} sampleLanguage={sampleLanguage}
            onPreview={onPreviewVoice} onToggleFavorite={onToggleFavorite} onSelect={onSelectVoice}
            onDelete={onDeleteCharacter} onUnpin={onUnpinAnchor} />
        ))}
      </ul>
    </div>
  );
}

/**
 * Updates library search/select filters and resets list scroll to the top.
 * @param {Event} event - Input or select change event.
 * @param {Function} updateFilter - Library filter state updater.
 * @param {{ current: HTMLElement|null }} scroller - Results scroll container ref.
 */
function applyLibraryFilterChange(event, updateFilter, scroller) {
  updateFilter(event.currentTarget.name, event.currentTarget.value);
  if (scroller.current) scroller.current.scrollTop = 0;
}

/**
 * Renders searchable character filters, count status, and scrollable rows inside the Character Library view.
 * @param {object} props - Library filters, list refs, anchors, busy state, and row callbacks.
 * @returns {React.ReactElement} Browse view fragment.
 */
export function LibraryBrowseSection({ filters, scroller, matches, warning, storageStats, anchors, selectedCharacterId = '', favoriteIds = [], busy,
  preview = IDLE_PREVIEW, updateFilter, onPreviewVoice, onToggleFavorite, onSelectVoice, onDeleteCharacter, onUnpinAnchor }) {
  const visibleMatches = filters.showFavorites === 'favorites'
    ? matches.filter(voice => favoriteIds.includes(voice.id))
    : matches;
  return (
    <>
      <LibraryFilters filters={filters} onFilterChange={event => applyLibraryFilterChange(event, updateFilter, scroller)} />
      <p className="library-count" id="library-status" role="status">{formatLibraryStatus(visibleMatches.length, warning, storageStats)}</p>
      <LibraryResultsList scroller={scroller} matches={visibleMatches} anchors={anchors} selectedCharacterId={selectedCharacterId}
        favoriteIds={favoriteIds} busy={busy} preview={preview} sampleLanguage={filters.sampleLanguage || 'km'}
        onPreviewVoice={onPreviewVoice} onToggleFavorite={onToggleFavorite} onSelectVoice={onSelectVoice}
        onDeleteCharacter={onDeleteCharacter} onUnpinAnchor={onUnpinAnchor} />
    </>
  );
}

/**
 * Modal dialog presenting single-speaker Characters, lock status, and custom character creation.
 * Inputs: `{ open, openSaveForm, library, anchors, onSelectVoice, onCreateCharacter, onDeleteCharacter, onUnpinAnchor, onClose }`.
 * Outputs: `<dialog className="voice-library">` element.
 * Side effects: opens/closes native `<dialog>` and triggers library save/delete/reset callbacks.
 * Failure modes: displays storage warnings or validation errors inline.
 * @param {object} props - Dialog props.
 * @returns {React.ReactElement} Character library modal dialog.
 */
export function VoiceLibrary({ open, openSaveForm, busy, library, anchors, onSelectVoice, onCreateCharacter, onDeleteCharacter, onUnpinAnchor, onClose }) {
  const dialog = useRef(null);
  const scroller = useRef(null);
  const [showSaveForm, setShowSaveForm] = useState(Boolean(openSaveForm));
  const { matches, warning, storageStats, refreshStats, filters, updateFilter } = library;
  const { preview, previewVoice } = useCharacterPreview({
    open,
    anchors,
    sampleLanguage: filters.sampleLanguage || 'km',
    busy,
  });
  useLibraryDialogSync(dialog, open, openSaveForm, setShowSaveForm);
  useEffect(() => { if (open) refreshStats?.(); }, [open, refreshStats]);
  const handleSaveCharacter = input => onCreateCharacter(input).then(() => setShowSaveForm(false));
  return (
    <dialog className="voice-library" id="voice-library" aria-labelledby="library-title"
      aria-describedby="library-description" ref={dialog} onClose={onClose}>
      <LibraryHeader showSaveForm={showSaveForm} onOpenSave={() => setShowSaveForm(true)} onCloseClick={() => dialog.current?.close()} />
      {showSaveForm ? (
        <SaveVoiceForm onSave={handleSaveCharacter} onCancel={() => setShowSaveForm(false)} />
      ) : (
        <LibraryBrowseSection filters={filters} scroller={scroller} matches={matches} warning={warning}
          storageStats={storageStats} anchors={anchors} busy={busy} favoriteIds={library.favoriteIds || []}
          preview={preview} onPreviewVoice={previewVoice} onToggleFavorite={library.toggleFavorite || (() => {})} updateFilter={updateFilter}
          onSelectVoice={onSelectVoice} onDeleteCharacter={onDeleteCharacter} onUnpinAnchor={onUnpinAnchor} />
      )}
    </dialog>
  );
}
