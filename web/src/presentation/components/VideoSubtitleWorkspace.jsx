/**
 * @fileoverview Self-contained Function 2 workspace: Multi-language Video -> Subtitle Extractor, Editor, Translator, and Burn-in Studio.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Blocks } from 'loading-dev';
import {
  POPULAR_SOURCE_LANGUAGE_IDS,
  POPULAR_TARGET_LANGUAGE_IDS,
  SOURCE_LANGUAGE_OPTIONS,
  SUBTITLE_BACKGROUND_OPTIONS,
  SUBTITLE_FONT_SCALE_OPTIONS,
  SUBTITLE_POSITION_OPTIONS,
  TARGET_LANGUAGE_OPTIONS,
  filterSegmentsWithIssues,
  findNextSegmentWithIssue,
  findPreviousSegmentWithIssue,
  getSpeakerColor,
  groupLanguageOptions,
  isSegmentTranslationStale,
  isSameSubtitleLanguage,
  resolveModelReadinessHints,
  resolveSpeakerLabel,
  validateSubtitleSegments,
} from '../../domain/subtitles.js';
import {
  SUBTITLE_STYLE_PRESET_CATEGORIES,
  SUBTITLE_STYLE_PRESETS,
  resolveSubtitleStylePresetId,
} from '../../domain/subtitleStylePresets.js';
import {
  EXPORT_PRESET_IDS,
  VIDEO_AUDIO_MODES,
  normalizeDubMixSettings,
  resolvePresetLanguageInfo,
} from '../../domain/exportPresets.js';
import { useStudioServices } from '../StudioContext.jsx';
import { MAX_SCRIPT_LENGTH } from '../../domain/presets.js';
import { useSubtitleVoiceover } from '../hooks/useSubtitleVoiceover.js';
import { useTerminology } from '../hooks/useTerminology.js';
import { useVideoSubtitles } from '../hooks/useVideoSubtitles.js';
import { Icon } from './Icon.jsx';
import { DraftRecoveryBanner } from './DraftRecoveryBanner.jsx';
import { DubbingWorkflowGuide } from './DubbingWorkflowGuide.jsx';
import { ExportProjectModal } from './ExportProjectModal.jsx';
import { MissingAssetBanner } from './MissingAssetBanner.jsx';
import { OfflineReadinessBadge } from './OfflineReadinessBadge.jsx';
import { ProjectAutosaveBadge } from './ProjectAutosaveBadge.jsx';
import { SubtitleExportDock } from './SubtitleExportDock.jsx';
import { SubtitleSegmentRow } from './SubtitleSegmentRow.jsx';
import { SubtitleTimeline } from './SubtitleTimeline.jsx';
import { SubtitleWorkflowGuide } from './SubtitleWorkflowGuide.jsx';
import { SubtitleVoiceOutputCard, SubtitleVoiceToolbar } from './SubtitleVoiceControls.jsx';
import { TerminologyManagerModal } from './TerminologyManagerModal.jsx';

const GENERATE_SPINNER_SIZE_PX = 16;

const SPEAKER_COUNT_OPTIONS = Object.freeze([
  { id: '0', label: 'Auto-detect speakers' },
  { id: '2', label: '2 speakers (Dialogue)' },
  { id: '3', label: '3 speakers' },
  { id: '4', label: '4 speakers' },
  { id: '6', label: '5+ speakers' },
]);

function SubtitleToolbar({ busy, extracting, relinking, hasFile, hasSegments, onClear, onCancel, onExtract, autosave, offlineReadiness, onSelectModels, onOpenTerminology, terminologyCount = 0 }) {
  return (
    <header className="studio-toolbar">
      <div className="toolbar-heading-group">
        <h1>Video to subtitle</h1>
        {autosave && <ProjectAutosaveBadge autosave={autosave} />}
        {offlineReadiness && <OfflineReadinessBadge readiness={offlineReadiness} onSelect={onSelectModels} />}
      </div>
      <div className="toolbar-actions">
        {onOpenTerminology && (
          <button type="button" id="subtitle-terminology-btn" className="button subtle-button"
            disabled={busy} onClick={onOpenTerminology}>
            <Icon name="list_bullet" />
            <span>Terminology{terminologyCount > 0 ? ` (${terminologyCount})` : ''}</span>
          </button>
        )}
        {!busy && (
          <button type="button" id="subtitle-clear-btn" className="button subtle-button cancel-button"
            disabled={!hasFile && !hasSegments} onClick={onClear}>Clear</button>
        )}
        {busy && (
          <button type="button" id="subtitle-cancel-btn" className="button subtle-button cancel-button" onClick={onCancel}>
            <Icon name="stop_fill" /><span>Cancel</span>
          </button>
        )}
        <button
          type="button"
          id="subtitle-extract-btn"
          className={extracting ? 'button generate is-generating' : 'button generate'}
          disabled={!hasFile || busy}
          aria-busy={extracting || undefined}
          onClick={onExtract}
        >
          {extracting ? <Blocks size={GENERATE_SPINNER_SIZE_PX} className="generate-spinner" /> : <Icon name="subtitles" />}
          <span>{extracting ? (relinking ? 'Linking…' : 'Generating subtitles…') : relinking ? 'Link video for burn-in' : 'Generate subtitles from media'}</span>
        </button>
      </div>
    </header>
  );
}

function MediaOfflineBanner({ health, onRefresh }) {
  if (!health.checked || health.online) return null;
  return (
    <div className="engine-alert-popup" role="alert">
      <span className="engine-alert-dot" aria-hidden="true" />
      <div className="engine-alert-body">
        <strong>Video subtitle service offline</strong>
        <span>{health.reason || 'Local Whisper / Diarization server is not reachable on port 8810.'}</span>
      </div>
      <div className="engine-alert-actions">
        <button type="button" className="button engine-retry-button" onClick={onRefresh}>Refresh</button>
      </div>
    </div>
  );
}

function VideoPreviewCard({ ctrl, busy = false, mediaLocked = false, onSelectFile, onImportSubtitle }) {
  const { videoRef, vttUrl, useTranslation, bilingual, translatedLanguageMeta, handleVideoMetadata, handleVideoTimeUpdate } = ctrl;
  const { videoFile, videoFileName, videoUrl, videoSize, isAudioOnly, detectedLanguage } = ctrl.state;
  const trackRef = useRef(null);
  const subtitleFileInputRef = useRef(null);
  const isPortrait = Boolean(videoSize && videoSize.height > videoSize.width);
  const aspectStyle = videoSize ? { '--video-aspect': `${videoSize.width} / ${videoSize.height}` } : undefined;
  const targetShort = translatedLanguageMeta?.shortLabel || 'Khmer';
  const trackLabel = bilingual ? `Original + ${targetShort}` : useTranslation ? targetShort : 'Original';
  const trackLang = useTranslation ? (translatedLanguageMeta?.bcp47 || 'km') : (detectedLanguage || 'en');

  const showTrack = () => {
    const trackEl = trackRef.current;
    if (trackEl?.track) trackEl.track.mode = 'showing';
  };

  useEffect(() => {
    if (vttUrl) showTrack();
  }, [vttUrl, trackLabel]);

  return (
    <section className="subtitle-video-card" aria-label="Video preview">
      {videoUrl ? (
        <div
          className="subtitle-video-frame"
          data-orientation={isPortrait ? 'portrait' : 'landscape'}
          data-media-kind={isAudioOnly ? 'audio' : 'video'}
          style={aspectStyle}
        >
          <video
            ref={videoRef}
            src={videoUrl}
            controls
            playsInline
            className="subtitle-video-player"
            onLoadedMetadata={e => { handleVideoMetadata?.(e.currentTarget); showTrack(); }}
            onTimeUpdate={e => handleVideoTimeUpdate?.(e.currentTarget.currentTime, e.currentTarget.duration)}
          >
            {vttUrl && (
              <track
                ref={trackRef}
                kind="subtitles"
                src={vttUrl}
                srcLang={trackLang}
                label={trackLabel}
                default
                onLoad={showTrack}
              />
            )}
          </video>
        </div>
      ) : null}
      <label id="subtitle-upload-dropzone" className="subtitle-upload-dropzone" htmlFor="subtitle-video-input">
        <input id="subtitle-video-input" type="file" accept="video/*,audio/*,.mkv,.avi,.m4v,.aac,.ogg,.flac"
          disabled={busy || mediaLocked} onChange={e => { onSelectFile(e.target.files?.[0]); e.target.value = ''; }} />
        <Icon name="upload" />
        <span className="subtitle-upload-copy">
          <strong>{videoFile?.name || (videoFileName ? `Re-link ${videoFileName}` : 'Choose video or audio')}</strong>
          <span>{videoFile || videoFileName ? 'Select to replace or re-link media · up to 500 MB' : 'Video or audio file · up to 500 MB'}</span>
        </span>
      </label>
      <div className="subtitle-file-import">
        <input
          ref={subtitleFileInputRef}
          id="subtitle-file-input"
          type="file"
          accept=".srt,.vtt,text/vtt,application/x-subrip"
          hidden
          disabled={busy}
          onChange={e => {
            const file = e.target.files?.[0];
            if (file) void onImportSubtitle?.(file);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          id="subtitle-import-file-btn"
          className="button subtle-button subtitle-file-import-button"
          disabled={busy}
          onClick={() => subtitleFileInputRef.current?.click()}
        >
          Import existing captions (.srt/.vtt)
        </button>
      </div>
    </section>
  );
}

function SpeakerRosterCard({ speakers, speakerNames, includeSpeaker, busy, onRename }) {
  const showRoster = speakers.length > 1 || (speakers.length === 1 && includeSpeaker);
  if (!showRoster) return null;
  return (
    <div className="subtitle-roster">
      <span className="field-label">{speakers.length === 1 ? 'Speaker (1)' : `Speakers (${speakers.length})`}</span>
      <div className="subtitle-roster-list">
        {speakers.map(id => (
          <label key={id} className="subtitle-roster-chip" style={{ '--spk-color': getSpeakerColor(id) }}>
            <span className="subtitle-speaker-dot" aria-hidden="true" />
            <input type="text" className="subtitle-roster-input" disabled={busy}
              aria-label={`Rename ${id}`} placeholder={resolveSpeakerLabel(id)}
              value={speakerNames[id] || ''} onChange={e => onRename(id, e.target.value)} />
          </label>
        ))}
      </div>
    </div>
  );
}

function BurnStyleControls({ subtitleStyle, busy, onChangeStyle, onApplyPreset }) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('all');
  const selectedPresetId = resolveSubtitleStylePresetId(subtitleStyle);
  const visiblePresets = category === 'all'
    ? SUBTITLE_STYLE_PRESETS
    : SUBTITLE_STYLE_PRESETS.filter(preset => preset.category === category);
  return (
    <div className="subtitle-style-section">
      <button type="button" className="advanced-button" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span>Burn-in subtitle style</span>
        <Icon name="chevron_down" />
      </button>
      <div className="subtitle-style-content" hidden={!open}>
        <div className="subtitle-style-category-list" aria-label="Subtitle style categories">
          {SUBTITLE_STYLE_PRESET_CATEGORIES.map(item => (
            <button key={item.id} type="button" className="subtitle-style-category"
              aria-pressed={category === item.id} disabled={busy}
              onClick={() => setCategory(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="subtitle-style-presets" aria-label="Subtitle style templates">
          {visiblePresets.map(preset => (
            <button key={preset.id} id={`subtitle-style-preset-${preset.id}`} type="button"
              className="subtitle-style-preset" aria-pressed={selectedPresetId === preset.id}
              title={preset.description} disabled={busy}
              onClick={() => onApplyPreset(preset.style)}>
              <span className="subtitle-style-preview" data-position={preset.style.position}
                data-font-scale={preset.style.fontScale} data-background-style={preset.style.backgroundStyle}
                aria-hidden="true">
                <span>ចំណងជើងរង</span>
              </span>
              <span className="subtitle-style-preset-name">{preset.name}</span>
              <span className="subtitle-style-preset-description">{preset.description}</span>
            </button>
          ))}
        </div>
        <details className="subtitle-style-fine-tune">
          <summary>Fine-tune style</summary>
          <div className="subtitle-style-grid">
            <label className="field-compact">
              <span className="field-label">Position</span>
              <div className="select-field select-field--plain">
                <select id="subtitle-style-position" value={subtitleStyle.position} disabled={busy}
                  onChange={e => onChangeStyle('position', e.target.value)}>
                  {SUBTITLE_POSITION_OPTIONS.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                </select>
                <Icon name="chevron_down" className="select-chevron" />
              </div>
            </label>
            <label className="field-compact">
              <span className="field-label">Text size</span>
              <div className="select-field select-field--plain">
                <select id="subtitle-style-scale" value={subtitleStyle.fontScale} disabled={busy}
                  onChange={e => onChangeStyle('fontScale', e.target.value)}>
                  {SUBTITLE_FONT_SCALE_OPTIONS.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                </select>
                <Icon name="chevron_down" className="select-chevron" />
              </div>
            </label>
            <label className="field-compact">
              <span className="field-label">Background</span>
              <div className="select-field select-field--plain">
                <select id="subtitle-style-bg" value={subtitleStyle.backgroundStyle} disabled={busy}
                  onChange={e => onChangeStyle('backgroundStyle', e.target.value)}>
                  {SUBTITLE_BACKGROUND_OPTIONS.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                </select>
                <Icon name="chevron_down" className="select-chevron" />
              </div>
            </label>
          </div>
        </details>
      </div>
    </div>
  );
}

function SubtitleToggleRow({ id, label, checked, disabled, hidden = false, onChange }) {
  const labelId = `${id}-label`;
  return (
    <div className="subtitle-toggle-row" hidden={hidden} data-disabled={disabled ? 'true' : undefined}>
      <span id={labelId} className="subtitle-toggle-label">{label}</span>
      <input
        id={id}
        className="subtitle-switch"
        type="checkbox"
        role="switch"
        aria-labelledby={labelId}
        checked={checked}
        disabled={disabled}
        onChange={e => onChange(e.target.checked)}
      />
    </div>
  );
}

const GROUPED_SOURCE_LANGUAGES = groupLanguageOptions(SOURCE_LANGUAGE_OPTIONS, POPULAR_SOURCE_LANGUAGE_IDS);
const GROUPED_TARGET_LANGUAGES = groupLanguageOptions(TARGET_LANGUAGE_OPTIONS, POPULAR_TARGET_LANGUAGE_IDS);

function GroupedLanguageOptions({ grouped }) {
  return (
    <>
      <optgroup label="Popular">
        {grouped.popular.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
      </optgroup>
      <optgroup label="All languages (A–Z)">
        {grouped.others.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
      </optgroup>
    </>
  );
}

function SubtitleSettingsForm({ ctrl, modelHints = [], onTranslate = () => void ctrl.translateNow() }) {
  const { options, segments, busyAction, videoFile, isAudioOnly, translatedLanguage } = ctrl.state;
  const busy = Boolean(busyAction);
  const hasTranslation = Boolean(ctrl.hasTranslation);
  const canTranslate = ctrl.canTranslate !== false;
  const targetMeta = ctrl.targetLanguageMeta || { shortLabel: 'Khmer' };
  const translatedMeta = ctrl.translatedLanguageMeta || targetMeta;
  const isRetranslatingSameTarget = hasTranslation && isSameSubtitleLanguage(translatedLanguage, options.targetLanguage);
  const showSpeakerLabelToggle = options.detectSpeakers || ctrl.speakers.length > 1;
  const showTargetSelector = Boolean(options.translateToKhmer) || segments.length > 0;
  const showKhmerDoubleCheck = options.sourceLanguage === 'km' || options.sourceLanguage === 'auto';
  return (
    <div className="subtitle-settings-stack">
      <div className="subtitle-option-grid" data-columns={options.detectSpeakers ? '2' : '1'}>
        <div className="field field-compact">
          <label className="field-label" htmlFor="subtitle-source-lang">Video language</label>
          <div className="select-field select-field--plain">
            <select id="subtitle-source-lang" value={options.sourceLanguage} disabled={busy}
              onChange={e => ctrl.updateOption('sourceLanguage', e.target.value)}>
              <GroupedLanguageOptions grouped={GROUPED_SOURCE_LANGUAGES} />
            </select>
            <Icon name="chevron_down" className="select-chevron" />
          </div>
        </div>
        <div className="field field-compact" hidden={!options.detectSpeakers}>
          <label className="field-label" htmlFor="subtitle-speaker-count">Speakers</label>
          <div className="select-field select-field--plain">
            <select id="subtitle-speaker-count" value={options.speakerCount} disabled={busy}
              onChange={e => ctrl.updateOption('speakerCount', e.target.value)}>
              {SPEAKER_COUNT_OPTIONS.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
            </select>
            <Icon name="chevron_down" className="select-chevron" />
          </div>
        </div>
      </div>
      <div className="field-row-toggles">
        <SubtitleToggleRow
          id="subtitle-detect-speakers"
          label="Detect speakers"
          checked={options.detectSpeakers}
          disabled={busy}
          onChange={checked => ctrl.updateOption('detectSpeakers', checked)}
        />
        <SubtitleToggleRow
          id="subtitle-double-check-khmer"
          label="Double-check Khmer (Whisper)"
          checked={Boolean(options.doubleCheckKhmer)}
          disabled={busy}
          hidden={!showKhmerDoubleCheck}
          onChange={checked => ctrl.updateOption('doubleCheckKhmer', checked)}
        />
        <SubtitleToggleRow
          id="subtitle-auto-translate"
          label="Translate subtitles"
          checked={options.translateToKhmer}
          disabled={busy}
          onChange={checked => ctrl.updateOption('translateToKhmer', checked)}
        />
        <SubtitleToggleRow
          id="subtitle-include-speaker"
          label="Show speaker names"
          checked={options.includeSpeaker}
          disabled={busy}
          hidden={!showSpeakerLabelToggle}
          onChange={checked => ctrl.updateOption('includeSpeaker', checked)}
        />
      </div>
      {modelHints.length > 0 && (
        <div className="subtitle-model-hints" aria-label="First-time model downloads">
          {modelHints.map(hint => <p key={hint}>{hint}</p>)}
        </div>
      )}
      {showTargetSelector && (
        <div className="field field-compact">
          <label className="field-label" htmlFor="subtitle-target-lang">Translate to</label>
          <div className="select-field select-field--plain">
            <select id="subtitle-target-lang" value={options.targetLanguage} disabled={busy}
              onChange={e => ctrl.updateOption('targetLanguage', e.target.value)}>
              <GroupedLanguageOptions grouped={GROUPED_TARGET_LANGUAGES} />
            </select>
            <Icon name="chevron_down" className="select-chevron" />
          </div>
        </div>
      )}
      {segments.length > 0 && (
        <div className="subtitle-translate-bar">
          <button
            type="button"
            id="subtitle-translate-btn"
            className="button button-secondary"
            disabled={busy || !canTranslate}
            title={!canTranslate ? 'Choose a target language different from the source language.' : undefined}
            onClick={onTranslate}
          >
            {busyAction === 'translate'
              ? 'Translating…'
              : isRetranslatingSameTarget
                ? `Re-translate ${targetMeta.shortLabel}`
                : `Translate to ${targetMeta.shortLabel}`}
          </button>
          {hasTranslation && (
            <div className="select-field select-field--plain">
              <select aria-label="Preview language" value={options.previewMode} disabled={busy}
                onChange={e => ctrl.updateOption('previewMode', e.target.value)}>
                <option value="translated">{translatedMeta.shortLabel} subtitles</option>
                <option value="original">Original subtitles</option>
                <option value="bilingual">Bilingual (Original + {translatedMeta.shortLabel})</option>
              </select>
              <Icon name="chevron_down" className="select-chevron" />
            </div>
          )}
        </div>
      )}
      {videoFile && !isAudioOnly && (
        <BurnStyleControls subtitleStyle={options.subtitleStyle} busy={busy}
          onChangeStyle={ctrl.updateSubtitleStyle} onApplyPreset={ctrl.applySubtitleStylePreset} />
      )}
    </div>
  );
}

function FindReplaceBar({ busy, countMatches, onReplace }) {
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [feedback, setFeedback] = useState('');
  const liveMatches = findText ? countMatches({ findText, caseSensitive }) : null;

  const handleSubmit = e => {
    e.preventDefault();
    if (!findText) return;
    const summary = onReplace({ findText, replaceText, caseSensitive });
    setFeedback(summary?.matchCount ? `Replaced ${summary.matchCount}` : 'No matches');
  };

  return (
    <form className="subtitle-find-bar" onSubmit={handleSubmit}>
      <input id="subtitle-find-input" type="text" placeholder="Find text…" aria-label="Find subtitle text"
        value={findText} disabled={busy} onChange={e => { setFindText(e.target.value); setFeedback(''); }} />
      <input id="subtitle-replace-input" type="text" placeholder="Replace with…" aria-label="Replace subtitle text"
        value={replaceText} disabled={busy} onChange={e => { setReplaceText(e.target.value); setFeedback(''); }} />
      <label className="subtitle-find-case">
        <input type="checkbox" checked={caseSensitive} disabled={busy} onChange={e => { setCaseSensitive(e.target.checked); setFeedback(''); }} />
        <span>Aa</span>
      </label>
      <button type="submit" id="subtitle-replace-all-btn" className="button button-secondary" disabled={busy || !findText}>
        Replace all
      </button>
      {(liveMatches || feedback) && (
        <span className="subtitle-find-count" role="status">
          {feedback || `${liveMatches.matchCount} ${liveMatches.matchCount === 1 ? 'match' : 'matches'}`}
        </span>
      )}
    </form>
  );
}

function ValidationNavActions({
  onJumpNext,
  onJumpPrev,
  hasOverlaps,
  onFixOverlaps,
  hasSafeDurations,
  onFixSafeDurations,
  hasSpellingIssues,
  onFixSpelling,
  hasTranslationTermIssues,
  onFixTranslationTerms,
  showOnlyIssues,
  onToggleShowOnlyIssues,
  busy = false,
}) {
  return (
    <>
      <div className="subtitle-validation-nav-group">
        <button
          type="button"
          className="button subtle-button subtitle-cue-btn subtitle-issue-nav-btn"
          title="Previous issue"
          aria-label="Previous issue"
          onClick={onJumpPrev}
        >
          <Icon name="chevron_up" />
        </button>
        <button
          type="button"
          className="button subtle-button subtitle-cue-btn subtitle-issue-nav-btn"
          title="Next issue"
          aria-label="Next issue"
          onClick={onJumpNext}
        >
          <Icon name="chevron_down" />
        </button>
      </div>
      {hasOverlaps && onFixOverlaps && (
        <button
          type="button"
          className="button subtle-button subtitle-cue-btn subtitle-fix-all-btn"
          title="Auto-resolve all overlapping cues"
          disabled={busy}
          onClick={onFixOverlaps}
        >
          <Icon name="check_circle" />
          <span>Fix overlaps</span>
        </button>
      )}
      {hasSafeDurations && onFixSafeDurations && (
        <button
          type="button"
          className="button subtle-button subtitle-cue-btn subtitle-fix-all-btn subtitle-fix-durations-btn"
          title="Extend all non-colliding cues to match speech duration"
          disabled={busy}
          onClick={onFixSafeDurations}
        >
          <Icon name="clock" />
          <span>Extend cues</span>
        </button>
      )}
      {hasSpellingIssues && onFixSpelling && (
        <button
          type="button"
          id="subtitle-fix-spelling-all"
          className="button subtle-button subtitle-cue-btn subtitle-fix-all-btn"
          title="Apply approved spelling terminology to all cues"
          disabled={busy}
          onClick={onFixSpelling}
        >
          <Icon name="check_circle" />
          <span>Apply spelling</span>
        </button>
      )}
      {hasTranslationTermIssues && onFixTranslationTerms && (
        <button
          type="button"
          id="subtitle-fix-translation-terms-all"
          className="button subtle-button subtitle-cue-btn subtitle-fix-all-btn"
          title="Apply approved translation terminology to translated cues"
          disabled={busy}
          onClick={onFixTranslationTerms}
        >
          <Icon name="check_circle" />
          <span>Apply terms</span>
        </button>
      )}
      <button
        type="button"
        className={`button subtle-button subtitle-cue-btn subtitle-filter-issues-btn ${showOnlyIssues ? 'is-active' : ''}`}
        title="Filter list to show only cues with issues"
        aria-pressed={showOnlyIssues}
        onClick={onToggleShowOnlyIssues}
      >
        <Icon name="filter" />
        <span>{showOnlyIssues ? 'Show all' : 'Issues only'}</span>
      </button>
    </>
  );
}

function ValidationSummaryControls({ validation, onJumpNext, onJumpPrev, onFixOverlaps, onFixSafeDurations, onFixSpelling, onFixTranslationTerms, showOnlyIssues, onToggleShowOnlyIssues, busy = false }) {
  if (!validation) return null;
  const { isValid, totalIssues, errorCount, warningCount } = validation;
  if (isValid) {
    return (
      <span className="subtitle-validation-badge is-clean" title="All subtitle cues pass validation rules">
        <Icon name="check_circle" className="subtitle-validation-badge-icon" />
        <span>Valid</span>
      </span>
    );
  }
  const badgeClass = `subtitle-validation-badge has-issues is-${errorCount > 0 ? 'error' : 'warning'}`;
  const title = `${errorCount} error(s), ${warningCount} warning(s). Click to jump to next issue.`;
  const hasOverlaps = validation.issues?.some(i => i.type === 'overlap');
  const hasSafeDurations = validation.issues?.some(i => i.type === 'speech_exceeds_interval' && i.metadata?.remedies?.canExtendCue);
  const hasSpellingIssues = validation.issues?.some(i => i.type === 'terminology_spelling');
  const hasTranslationTermIssues = validation.issues?.some(i => i.type === 'terminology_translation');
  return (
    <div className="subtitle-validation-summary-bar" role="toolbar" aria-label="Subtitle validation">
      <button
        type="button"
        className={badgeClass}
        title={title}
        onClick={onJumpNext}
        aria-label={`Jump to next issue: ${totalIssues} issues found`}
      >
        <Icon name="warning" className="subtitle-validation-badge-icon" />
        <span>{totalIssues} {totalIssues === 1 ? 'issue' : 'issues'}</span>
      </button>
      <ValidationNavActions
        onJumpNext={onJumpNext}
        onJumpPrev={onJumpPrev}
        hasOverlaps={hasOverlaps}
        onFixOverlaps={onFixOverlaps}
        hasSafeDurations={hasSafeDurations}
        onFixSafeDurations={onFixSafeDurations}
        hasSpellingIssues={hasSpellingIssues}
        onFixSpelling={onFixSpelling}
        hasTranslationTermIssues={hasTranslationTermIssues}
        onFixTranslationTerms={onFixTranslationTerms}
        showOnlyIssues={showOnlyIssues}
        onToggleShowOnlyIssues={onToggleShowOnlyIssues}
        busy={busy}
      />
    </div>
  );
}

function isEditableUndoTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.closest?.('.subtitle-find-bar, .subtitle-timing-bar, .subtitle-roster-input, [role="dialog"], dialog')) {
    return true;
  }
  const tag = String(target.tagName || '').toUpperCase();
  return (tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target.isContentEditable))
    && !String(target.className || '').includes('subtitle-line-input');
}

function handleCueListKeyDown(event, { busy, ctrl }) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || busy) return;
  if (!(event.metaKey || event.ctrlKey)) return;
  const target = event.target;
  if (target?.closest?.('.subtitle-find-bar, .subtitle-timing-bar, .subtitle-roster-input')) return;
  const key = String(event.key || '').toLowerCase();
  if (key === 'z' && !event.shiftKey) {
    if (!ctrl.canUndo) return;
    event.preventDefault();
    ctrl.undo?.();
  } else if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey && !event.metaKey)) {
    if (!ctrl.canRedo) return;
    event.preventDefault();
    ctrl.redo?.();
  }
}

function SubtitleHistoryButtons({ busy, ctrl }) {
  return (
    <div className="subtitle-history-controls" role="group" aria-label="Subtitle edit history">
      <button
        type="button"
        id="subtitle-undo-btn"
        className="button subtle-button subtitle-cue-btn"
        title="Undo subtitle edit (Ctrl/Cmd+Z)"
        aria-label="Undo subtitle edit"
        disabled={busy || !ctrl.canUndo}
        onClick={() => ctrl.undo?.()}
      >
        <Icon name="undo" /><span>Undo</span>
      </button>
      <button
        type="button"
        id="subtitle-redo-btn"
        className="button subtle-button subtitle-cue-btn"
        title="Redo subtitle edit (Ctrl/Cmd+Shift+Z)"
        aria-label="Redo subtitle edit"
        disabled={busy || !ctrl.canRedo}
        onClick={() => ctrl.redo?.()}
      >
        <Icon name="redo" /><span>Redo</span>
      </button>
    </div>
  );
}

export function SubtitleCueList({ ctrl, voice, onDeleteSegment, validation, onOpenExportProject, onRetranslateSegment }) {
  const { segments, speakerNames, detectedLanguage, busyAction } = ctrl.state;
  const [showFind, setShowFind] = useState(false);
  const [showOnlyIssues, setShowOnlyIssues] = useState(false);
  const mediaBusy = Boolean(busyAction);
  const busy = mediaBusy || voice.voiceBusy || voice.dubBusy;
  const selectedSet = new Set(voice.selectedIds);
  if (!segments.length) {
    if (!ctrl.canUndo && !ctrl.canRedo) {
      return (
        <div id="subtitle-cue-list" className="subtitle-empty-state">
          <Icon name="subtitles" />
          <strong>No subtitle cues yet</strong>
          <p>Choose video or audio, then select “Generate subtitles from media” to create editable subtitles, or import existing captions.</p>
        </div>
      );
    }
    return (
      <div id="subtitle-cue-list" className="subtitle-cue-list" onKeyDown={e => handleCueListKeyDown(e, { busy, ctrl })}>
        <div className="subtitle-cue-meta">
          <span>0 segments</span>
          <div className="subtitle-cue-meta-right">
            <SubtitleHistoryButtons busy={busy} ctrl={ctrl} />
          </div>
        </div>
        <div className="subtitle-empty-state">
          <Icon name="subtitles" />
          <strong>All subtitle cues were removed</strong>
          <p>Use Undo to restore removed cues, generate subtitles again, or import existing captions.</p>
        </div>
      </div>
    );
  }
  const hasMultiSpeakers = ctrl.speakers.length > 1;
  const displayedSegments = showOnlyIssues ? filterSegmentsWithIssues(segments, validation?.issuesBySegmentId) : segments;
  const jumpToSegmentIssue = (targetId) => {
    if (!targetId) return;
    const target = segments.find(s => s.id === targetId);
    if (!target) return;
    if (showOnlyIssues && !displayedSegments.some(s => s.id === targetId)) setShowOnlyIssues(false);
    ctrl.seekToSegment(target.start, targetId);
    const el = typeof document !== 'undefined' ? document.querySelector(`[data-segment-id="${targetId}"]`) : null;
    el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    el?.querySelector?.('textarea')?.focus?.();
  };
  const handleAssignVoice = (segmentId) => {
    const targetSeg = segments.find(s => s.id === segmentId);
    if (targetSeg?.voiceId) voice.setSelectedVoiceId?.(targetSeg.voiceId);
    if (!voice.selectedIds.includes(segmentId)) voice.toggleSelectSegment?.(segmentId);
    if (typeof document !== 'undefined') document.getElementById('subtitle-tts-voice')?.focus?.();
  };
  return (
    <div id="subtitle-cue-list" className="subtitle-cue-list" onKeyDown={e => handleCueListKeyDown(e, { busy, ctrl })}>
      <div className="subtitle-cue-meta">
        <span>
          {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
          {hasMultiSpeakers ? ` · ${ctrl.speakers.length} speakers` : ''}
        </span>
        <ValidationSummaryControls
          validation={validation}
          onJumpNext={() => jumpToSegmentIssue(findNextSegmentWithIssue(segments, validation?.issuesBySegmentId, ctrl.activeSegmentId))}
          onJumpPrev={() => jumpToSegmentIssue(findPreviousSegmentWithIssue(segments, validation?.issuesBySegmentId, ctrl.activeSegmentId))}
          onFixOverlaps={() => ctrl.resolveOverlaps?.()}
          onFixSafeDurations={() => {
            const safeList = voice.allDurationMismatches?.unresolved
              || validation?.issues?.filter(i => i.type === 'speech_exceeds_interval').map(i => i.metadata).filter(Boolean)
              || [];
            ctrl.extendSafeMismatchSegments?.(safeList);
          }}
          onFixSpelling={() => ctrl.applySpellingTerminology?.()}
          onFixTranslationTerms={() => void ctrl.applyTranslationTerminology?.()}
          showOnlyIssues={showOnlyIssues}
          onToggleShowOnlyIssues={() => setShowOnlyIssues(v => !v)}
          busy={busy}
        />
        <div className="subtitle-cue-meta-right">
          {detectedLanguage ? <span>Detected: {detectedLanguage.toUpperCase()}</span> : null}
          <SubtitleHistoryButtons busy={busy} ctrl={ctrl} />
          <button type="button" id="subtitle-find-toggle" className="button subtle-button subtitle-cue-btn"
            aria-expanded={showFind} onClick={() => setShowFind(v => !v)}>
            <Icon name="search" /><span>Find &amp; replace</span>
          </button>
        </div>
      </div>
      <SubtitleVoiceToolbar
        totalSegments={segments.length}
        selectedCount={voice.selectedCount}
        allSelected={voice.allSelected}
        characters={voice.characters}
        anchors={voice.anchors}
        selectedVoiceId={voice.selectedVoiceId}
        pauseGapMs={voice.pauseGapMs}
        busy={mediaBusy}
        voiceBusy={voice.voiceBusy}
        batchProgress={voice.batchProgress}
        onToggleSelectAll={voice.toggleSelectAll}
        onClearSelection={voice.clearSelection}
        onChangeVoice={voice.setSelectedVoiceId}
        onChangePauseGap={voice.setPauseGapMs}
        onGenerateSelected={() => void voice.generateSelectedVoices()}
        onCancelVoice={voice.cancelVoiceGeneration}
      />
      {showFind && <FindReplaceBar busy={busy} countMatches={ctrl.countMatches} onReplace={ctrl.findAndReplace} />}
      {displayedSegments.length === 0 && showOnlyIssues ? (
        <div className="subtitle-empty-state">
          <p>No cues have validation issues.</p>
        </div>
      ) : (
        displayedSegments.map((seg) => {
          const realIndex = segments.findIndex(s => s.id === seg.id);
          const prevSeg = realIndex > 0 ? segments[realIndex - 1] : null;
          const nextSeg = realIndex >= 0 && realIndex < segments.length - 1 ? segments[realIndex + 1] : null;
          return (
            <SubtitleSegmentRow
              key={seg.id}
              segment={seg}
              prevSegment={prevSeg}
              nextSegment={nextSeg}
              mediaDuration={ctrl.mediaDuration}
              speakers={ctrl.speakers}
              speakerNames={speakerNames}
              useTranslation={ctrl.useTranslation}
              targetLangMeta={ctrl.translatedLanguageMeta}
              sourceLanguage={detectedLanguage || ctrl.state.options.sourceLanguage}
              showSpeakerBadge={hasMultiSpeakers}
              isActive={seg.id === ctrl.activeSegmentId}
              isSelected={selectedSet.has(seg.id)}
              canMergeNext={Boolean(nextSeg)}
              validationIssues={validation?.issuesBySegmentId?.[seg.id] || []}
              mismatch={voice.allDurationMismatches?.bySegmentId?.[seg.id] || null}
              busy={busy}
              voiceClip={voice.segmentClips[seg.id] || null}
              isVoiceStale={voice.isClipStale(seg)}
              isGeneratingVoice={voice.generatingSegmentId === seg.id}
              isPlayingVoice={voice.playingSegmentId === seg.id}
              playingTakeId={voice.playingTake?.segmentId === seg.id ? voice.playingTake.takeId : ''}
              voiceDisabled={voice.voiceBusy}
              onToggleSelect={voice.toggleSelectSegment}
              onSeek={seconds => ctrl.seekToSegment(seconds, seg.id)}
              onUpdate={ctrl.updateSegment}
              onCommitHistoryBoundary={ctrl.commitHistoryBoundary}
              onUpdateTiming={ctrl.updateSegmentTiming}
              onUpdatePause={ctrl.updateSegmentPause}
              onExtendToSpeech={ctrl.extendSegmentToSpeech}
              onExtendAndShift={ctrl.extendSegmentAndShift}
              onShiftStartEarlier={(segId, dur) => ctrl.shiftSegmentEarlier?.(segId, dur, voice.segmentClips)}
              onAllowSpill={voice.approveSegmentSpill}
              onRevokeSpill={voice.revokeSegmentSpill}
              onTrimVoice={(segId, targetDur) => void voice.trimSegmentClipToInterval?.(segId, targetDur)}
              onUndoTrimVoice={voice.undoTrimSegmentClip}
              onRemoveVoice={voice.removeSegmentClip}
              onSplit={ctrl.splitSegment}
              onMergeNext={ctrl.mergeSegmentWithNext}
              onDelete={onDeleteSegment}
              onApplySuggestion={ctrl.applySegmentSuggestion}
              onDismissSuggestion={ctrl.dismissSegmentSuggestion}
               onRetranslateSegment={segId => onRetranslateSegment?.(segId)}
              onDismissStaleTranslation={ctrl.dismissStaleTranslation}
              onGenerateVoice={segment => void voice.generateSegmentVoice(segment)}
              onTogglePlayVoice={voice.togglePlaySegment}
              onDownloadVoice={segment => voice.downloadSegmentVoice(segment, realIndex)}
              onSelectTake={voice.selectSegmentTake}
              onTogglePlayTake={(segId, takeId) => void voice.togglePlaySegmentTake?.(segId, takeId)}
              onDeleteTake={voice.deleteSegmentTake}
              onAssignVoice={() => handleAssignVoice(seg.id)}
              onApplyTerminologySpelling={segId => ctrl.applySpellingTerminology?.(segId)}
              onApplyTerminologyTranslation={segId => void ctrl.applyTranslationTerminology?.(segId)}
            />
          );
        })
      )}
      <SubtitleVoiceOutputCard
        combinedClip={voice.combinedClip}
        alignedClip={voice.alignedClip}
        durationMismatches={voice.exportDurationMismatches || null}
        canExportAlignedVoice={voice.canExportAlignedVoice}
        busy={busy || voice.voiceBusy}
        dubAudioMode={voice.dubAudioMode}
        dubSubtitleMode={voice.dubSubtitleMode}
        dubMixSettings={voice.dubMixSettings}
        dubBusy={voice.dubBusy}
        canExportDub={voice.canExportDub}
        isAudioOnly={Boolean(ctrl.state.isAudioOnly)}
        hasJobId={Boolean(ctrl.state.jobId)}
        hasAudioStream={ctrl.state.hasAudioStream !== false}
        burnInSupported={ctrl.health?.burnInSupported !== false}
        consolidated={true}
        onOpenExportProject={onOpenExportProject}
        onDownload={voice.downloadCombinedVoice}
        onDownloadAligned={() => void voice.downloadAlignedVoice?.()}
        onChangeDubAudioMode={voice.setDubAudioMode}
        onChangeDubSubtitleMode={voice.setDubSubtitleMode}
        onUpdateDubMixSetting={voice.updateDubMixSetting}
        onResetDubMixSettings={voice.resetDubMixSettings}
        onExportDub={() => void voice.exportDubbedVideo()}
        onJumpToMismatch={jumpToSegmentIssue}
        onFixSafeMismatches={() => ctrl.extendSafeMismatchSegments?.(voice.exportDurationMismatches?.unresolved || [])}
      />
    </div>
  );
}

/**
 * Self-contained Video-to-Subtitle workspace panel hosted inside the Studio shell.
 * Inputs: `{ notices, hidden, voiceCatalog, onRefreshEngine, onSendToTts, onStateChange, onNotify, onUnlockSound }`.
 * Outputs: `<div className="workspace-panel subtitle-workspace">` element.
 * Side effects: delegates transcription, diarization, translation, MP4 burn-in, and per-frame VoxCPM2 synthesis.
 * Failure modes: displays service connectivity or processing errors cleanly in banners/dock/toasts.
 * @param {object} props - Workspace props.
 * @returns {React.ReactElement} Video-to-Subtitle workspace element.
 */
export function VideoSubtitleWorkspace({
  notices,
  hidden = false,
  voiceCatalog = null,
  globalTerminology = null,
  actionsRef = null,
  autoRestoreLatest = true,
  onRefreshEngine,
  onSendToTts,
  onStateChange,
  onNotify,
  onUnlockSound,
  offlineReadiness = null,
  onSelectModels = null,
  productionJobs = null,
}) {
  const services = useStudioServices();
  const effectiveTermsRef = useRef([]);
  const [terminologyOpen, setTerminologyOpen] = useState(false);
  const [exportProjectOpen, setExportProjectOpen] = useState(false);
  const [pendingSubtitleImport, setPendingSubtitleImport] = useState(null);
  const [pendingMediaTranscriptReplacement, setPendingMediaTranscriptReplacement] = useState(false);
  const [pendingClear, setPendingClear] = useState(false);
  const [pendingTranslationConfirmation, setPendingTranslationConfirmation] = useState(null);
  const [dubbingGuideOpen, setDubbingGuideOpen] = useState(false);
  const replacementConfirmRef = useRef(null);
  const ctrl = useVideoSubtitles({ onNotify, onUnlockSound, hidden, effectiveTermsRef, autoRestoreLatest });
  const effectiveSourceLanguage = (ctrl.state.detectedLanguage && ctrl.state.detectedLanguage !== 'auto')
    ? ctrl.state.detectedLanguage
    : ctrl.state.options.sourceLanguage;
  const effectiveTargetLanguage = ctrl.state.translatedLanguage || ctrl.state.options.targetLanguage;
  const terminologyCtrl = useTerminology({
    globalController: globalTerminology,
    terminologyRepository: services?.terminologyRepository,
    glossaryRepository: services?.glossaryRepository,
    projectTerminology: ctrl.state.terminology,
    onChangeProjectTerminology: ctrl.setProjectTerminology,
    sourceLanguage: effectiveSourceLanguage,
    targetLanguage: effectiveTargetLanguage,
    speechLanguage: ctrl.useTranslation ? effectiveTargetLanguage : effectiveSourceLanguage,
    onNotify,
    logger: services?.logger,
  });
  effectiveTermsRef.current = terminologyCtrl.effectiveTerms;
  const { state, health, speakers } = ctrl;
  const activeProjectId = ctrl.projectId || state.projectId || '';
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const activeProjectTitle = ctrl.projectTitle || state.projectTitle || state.videoFile?.name || '';
  const activeSpeechLanguage = ctrl.useTranslation
    ? (state.translatedLanguage || state.options.targetLanguage)
    : (state.detectedLanguage || state.options.sourceLanguage);
  const cleanSourceLang = effectiveSourceLanguage && effectiveSourceLanguage !== 'auto' ? effectiveSourceLanguage : '';
  const subtitleVoiceContext = useMemo(() => ({
    speakerNames: state.speakerNames,
    includeSpeaker: ctrl.effectiveIncludeSpeaker,
    hasTranslation: state.hasTranslation,
    useTranslation: ctrl.useTranslation,
    bilingual: ctrl.bilingual,
    subtitleStyle: state.options.subtitleStyle,
    videoSize: state.videoSize,
    subtitleLanguage: ctrl.useTranslation ? effectiveTargetLanguage : cleanSourceLang,
  }), [
    state.speakerNames,
    ctrl.effectiveIncludeSpeaker,
    state.hasTranslation,
    ctrl.useTranslation,
    ctrl.bilingual,
    state.options.subtitleStyle,
    state.videoSize,
    effectiveTargetLanguage,
    cleanSourceLang,
  ]);
  const handleUpdateOption = ctrl.updateOption;
  const onChangeDubAudioMode = React.useCallback(next => handleUpdateOption('dubAudioMode', next), [handleUpdateOption]);
  const onChangeDubSubtitleMode = React.useCallback(next => handleUpdateOption('dubSubtitleMode', next), [handleUpdateOption]);
  const onChangeDubMixSettings = React.useCallback(next => handleUpdateOption('dubMixSettings', next), [handleUpdateOption]);
  const onChangeVoiceId = React.useCallback(next => handleUpdateOption('voiceId', next), [handleUpdateOption]);
  const onChangePauseGapMs = React.useCallback(next => handleUpdateOption('voiceoverPauseMs', next), [handleUpdateOption]);
  const onChangeSpillApprovals = React.useCallback(next => handleUpdateOption('spillApprovals', next), [handleUpdateOption]);
  const voice = useSubtitleVoiceover({
    segments: state.segments,
    useTranslation: ctrl.useTranslation,
    videoFile: state.videoFile,
    videoFileName: state.videoFileName,
    jobId: state.jobId,
    isAudioOnly: state.isAudioOnly,
    hasAudioStream: state.hasAudioStream,
    burnInSupported: health.burnInSupported,
    voiceCatalog,
    mediaDuration: ctrl.mediaDuration,
    transcriptEpoch: ctrl.transcriptEpoch,
    terminology: terminologyCtrl.effectiveTerms,
    pronunciationSignature: terminologyCtrl.pronunciationSignature,
    sourceLanguage: cleanSourceLang,
    speechLanguage: activeSpeechLanguage,
    audioLanguage: activeSpeechLanguage,
    subtitleContext: subtitleVoiceContext,
    dubAudioModeProp: state.options.dubAudioMode,
    onChangeDubAudioMode,
    dubSubtitleModeProp: state.options.dubSubtitleMode,
    onChangeDubSubtitleMode,
    dubMixSettingsProp: state.options.dubMixSettings,
    onChangeDubMixSettings,
    selectedVoiceIdProp: state.options.voiceId || undefined,
    onChangeSelectedVoiceId: onChangeVoiceId,
    pauseGapMsProp: state.options.voiceoverPauseMs,
    onChangePauseGapMs,
    spillApprovalsProp: state.options.spillApprovals,
    onChangeSpillApprovals,
    onAttachSegmentTake: ctrl.attachSegmentVoiceTake,
    onClearSegmentTakes: ctrl.clearSegmentVoiceTakes,
    onSelectSegmentTake: ctrl.selectSegmentVoiceTake,
    onDeleteSegmentTake: ctrl.deleteSegmentVoiceTake,
    projectId: activeProjectId,
    projectTitle: activeProjectTitle,
    productionJobs,
    onStatus: ctrl.setStatus,
    onNotify,
    onUnlockSound,
    onEngineFailure: onRefreshEngine,
    onMediaJobExpired: ctrl.clearExpiredJobId,
    onExportRecorded: ctrl.recordExportHistory,
  });
  if (actionsRef) {
    actionsRef.current = {
      hasWork: () => Boolean(
        state.projectId
        || state.videoFile
        || state.videoFileName
        || state.sourceAssetId
        || state.segments.length
        || state.exportHistory.length
        || ctrl.recovery?.showDraftBanner
      ),
      hasPersistableWork: ctrl.hasPersistableWork,
      getCurrentProjectSnapshot: ctrl.getCurrentProjectSnapshot,
      prepareForProjectTransition: ctrl.prepareForProjectTransition,
      preserveRecoverableDraftForNewProject: ctrl.recovery?.preserveDraftForNewProject,
      preserveSourceMediaForNewProject: ctrl.preserveSourceMediaForNewProject,
      resetForNewProject: () => {
        if (state.busyAction || voice.voiceBusy || voice.dubBusy) return false;
        activeProjectIdRef.current = '';
        ctrl.autosave?.resetProject?.('', 1);
        voice.resetVoiceover();
        ctrl.clearWorkspace();
        return true;
      },
      loadProject: snapshot => {
        activeProjectIdRef.current = snapshot?.id || '';
        ctrl.autosave?.resetProject?.(snapshot?.id || '', snapshot?.revision || 1);
        ctrl.loadProjectFromSnapshot(snapshot);
        ctrl.recovery?.checkForDraft?.(snapshot);
        void ctrl.recovery?.verifyAssets?.(snapshot);
      },
      reloadProjectIfActive: (targetProjectId, updatedProject) => {
        const currentId = activeProjectIdRef.current || ctrl.autosave?.getProjectId?.() || '';
        if (!targetProjectId || targetProjectId !== currentId || !updatedProject) return;
        const hasUnsaved = ctrl.autosave?.hasUnsavedChanges?.() ?? ctrl.autosave?.isDirty;
        if (!hasUnsaved) {
          ctrl.autosave?.resetProject?.(updatedProject.id || currentId, updatedProject.revision || 1);
          ctrl.applyExternalProjectUpdate?.(updatedProject);
        }
      },
      syncVoiceoverJob: job => {
        if (!job || job.type !== 'subtitle_voiceover') return;
        const currentId = activeProjectIdRef.current || ctrl.autosave?.getProjectId?.() || '';
        if (job.projectId && currentId && job.projectId !== currentId) return;
        return voice.hydrateClipsFromJob?.(job);
      },
      detachDeletedProject: deletedId => {
        const currentId = activeProjectIdRef.current || ctrl.autosave?.getProjectId?.() || '';
        if (!deletedId || deletedId !== currentId) return;
        activeProjectIdRef.current = '';
        ctrl.autosave?.resetProject?.('', 1);
        ctrl.clearWorkspace?.();
      },
      autosave: ctrl.autosave,
    };
  }
  const mediaBusy = Boolean(state.busyAction);
  const busy = mediaBusy || voice.voiceBusy || voice.dubBusy;
  const modelHints = resolveModelReadinessHints(health.models, state.options);

  useEffect(() => {
    onStateChange?.({
      busy,
      hasVideo: Boolean(state.videoFile || state.segments.length),
      projectId: activeProjectId,
    });
  }, [busy, state.videoFile, state.segments.length, activeProjectId, onStateChange]);

  useEffect(() => {
    setPendingSubtitleImport(null);
    setPendingMediaTranscriptReplacement(false);
    setPendingClear(false);
    setPendingTranslationConfirmation(null);
    setDubbingGuideOpen(false);
  }, [activeProjectId]);

  useEffect(() => {
    if (pendingSubtitleImport || pendingMediaTranscriptReplacement || pendingClear || pendingTranslationConfirmation) {
      replacementConfirmRef.current?.focus();
    }
  }, [pendingSubtitleImport, pendingMediaTranscriptReplacement, pendingClear, pendingTranslationConfirmation]);

  useEffect(() => {
    if (hidden || exportProjectOpen || terminologyOpen || (!ctrl.canUndo && !ctrl.canRedo)) return undefined;
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined;
    const onDocKeyDown = event => {
      if (isEditableUndoTarget(event.target)) return;
      handleCueListKeyDown(event, { busy, ctrl: { canUndo: ctrl.canUndo, canRedo: ctrl.canRedo, undo: ctrl.undo, redo: ctrl.redo } });
    };
    document.addEventListener('keydown', onDocKeyDown);
    return () => document.removeEventListener('keydown', onDocKeyDown);
  }, [hidden, exportProjectOpen, terminologyOpen, busy, ctrl.canUndo, ctrl.canRedo, ctrl.undo, ctrl.redo]);

  const handleSelectFile = file => {
    if (!file) return;
    setPendingMediaTranscriptReplacement(false);
    void ctrl.selectVideoFile(file).then(outcome => {
      if (outcome?.accepted && !outcome.preservedWork) voice.resetVoiceover();
    });
  };
  const handleImportSubtitle = async file => {
    if (state.segments.length) {
      setPendingSubtitleImport(file);
      return false;
    }
    if (await ctrl.importSubtitleFile(file)) voice.resetVoiceover();
    return true;
  };
  const confirmSubtitleImport = async () => {
    if (!pendingSubtitleImport) return;
    const imported = await ctrl.importSubtitleFile(pendingSubtitleImport);
    if (imported) voice.resetVoiceover();
    setPendingSubtitleImport(null);
  };
  const confirmClearWorkspace = async () => {
    setPendingClear(false);
    try {
      const preserved = await ctrl.preserveSourceMediaForNewProject();
      if (preserved === false) throw new Error('The source media could not be protected.');
      const saved = await ctrl.prepareForProjectTransition();
      if (saved === false) throw new Error('The current subtitle project could not be saved.');
      voice.resetVoiceover();
      ctrl.clearWorkspace();
    } catch (error) {
      const message = error?.message || 'Current work could not be safely saved. The editor was not cleared.';
      ctrl.setStatus({ message, error: true });
      onNotify?.({ kind: 'error', title: 'Could not clear subtitle project', message });
    }
  };
  const handleClear = () => {
    if (!ctrl.hasPersistableWork()) {
      voice.resetVoiceover();
      ctrl.clearWorkspace();
      return;
    }
    setPendingClear(true);
  };
  const requestTranslation = (segmentId = '') => {
    const target = segmentId
      ? state.segments.find(segment => segment.id === segmentId)
      : null;
    const hasReviewedTranslation = segmentId
      ? Boolean(target?.translatedText?.trim())
      : state.segments.some(segment => Boolean(segment.translatedText?.trim()));
    if (hasReviewedTranslation) {
      setPendingTranslationConfirmation({ segmentId });
      return;
    }
    if (segmentId) void ctrl.retranslateSegment?.(segmentId);
    else void ctrl.translateNow();
  };
  const confirmTranslationReplacement = () => {
    const pending = pendingTranslationConfirmation;
    setPendingTranslationConfirmation(null);
    if (pending?.segmentId) void ctrl.retranslateSegment?.(pending.segmentId);
    else void ctrl.translateNow();
  };
  const requestMediaTranscription = () => {
    if (state.segments.length && (state.sourceMediaChanged || !state.relinkSourceMedia)) {
      setPendingMediaTranscriptReplacement(true);
      return;
    }
    void ctrl.extractSubtitles();
  };
  const confirmMediaTranscriptReplacement = () => {
    setPendingMediaTranscriptReplacement(false);
    void ctrl.extractSubtitles();
  };
  const handleWorkflowAction = action => {
    if (action === 'import-media') {
      document.getElementById('subtitle-video-input')?.click();
    } else if (action === 'import-subtitles') {
      document.getElementById('subtitle-import-file-btn')?.click();
    } else if (action === 'generate') {
      requestMediaTranscription();
    } else if (action === 'translate') {
      requestTranslation();
    } else if (action === 'review') {
      navigateDubbingStep('transcript');
    } else if (action === 'export') {
      setExportProjectOpen(true);
    } else if (action === 'dubbing') {
      setDubbingGuideOpen(true);
    }
  };
  const handleWorkflowNavigate = step => {
    const targetId = {
      import: 'subtitle-upload-dropzone',
      generate: 'subtitle-extract-btn',
      review: 'subtitle-cue-list',
      translate: 'subtitle-target-lang',
      export: 'subtitle-export-project-btn',
    }[step];
    if (step === 'import') {
      const target = document.getElementById(targetId);
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      document.getElementById('subtitle-video-input')?.focus();
      return;
    }
    const target = document.getElementById(targetId);
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    const focusTarget = step === 'review'
      ? target?.querySelector?.('textarea, button, input')
      : target;
    focusTarget?.focus?.();
  };
  const handleCancel = () => {
    ctrl.cancel();
    voice.cancelVoiceGeneration();
  };
  const handleDeleteSegment = segId => {
    if (voice.playingSegmentId === segId || voice.playingTake?.segmentId === segId) {
      voice.stopPlayback?.();
    }
    ctrl.deleteSegment(segId);
  };
  const handleSendToTts = () => {
    const handoff = ctrl.getTtsHandoff(undefined, voice.selectedIds);
    if (!handoff.text) {
      onNotify?.({ kind: 'error', title: 'No text to send', message: 'Selected frames or speaker have no subtitle text yet.' });
      return;
    }
    if (handoff.truncated) {
      const msg = handoff.includedSegments < handoff.totalSegments
        ? `Loaded first ${handoff.includedSegments} of ${handoff.totalSegments} segments (${MAX_SCRIPT_LENGTH.toLocaleString()}-character TTS limit).`
        : `Trimmed script to the ${MAX_SCRIPT_LENGTH.toLocaleString()}-character TTS limit (${handoff.totalGraphemes.toLocaleString()} characters total).`;
      onNotify?.({ kind: 'success', title: 'Script trimmed for Text to speech', message: msg });
    }
    onSendToTts?.(handoff.text);
  };
  const validation = useMemo(() => validateSubtitleSegments({
    segments: state.segments,
    useTranslation: ctrl.useTranslation,
    targetLanguage: effectiveTargetLanguage,
    sourceLanguage: effectiveSourceLanguage,
    hasVoiceover: Boolean(ctrl.speakers.length > 1 && voice.selectedVoiceId),
    requireVoiceAssignment: Boolean(ctrl.speakers.length > 1 && voice.selectedVoiceId),
    characters: voice.characters,
    selectedVoiceId: voice.selectedVoiceId,
    mediaDuration: ctrl.mediaDuration,
    segmentClips: voice.segmentClips,
    spillApprovals: voice.spillApprovals,
    isClipStale: voice.isClipStale,
    terminology: terminologyCtrl.effectiveTerms,
  }), [
    state.segments,
    ctrl.useTranslation,
    effectiveTargetLanguage,
    effectiveSourceLanguage,
    ctrl.speakers.length,
    voice.selectedVoiceId,
    voice.characters,
    ctrl.mediaDuration,
    voice.segmentClips,
    voice.spillApprovals,
    voice.isClipStale,
    terminologyCtrl.effectiveTerms,
  ]);
  const exportPresetContext = useMemo(() => ({
    workspace: 'subtitle',
    projectTitle: state.projectTitle,
    videoFileName: state.videoFile?.name || state.videoFileName || '',
    segments: state.segments,
    segmentClips: voice.segmentClips,
    detectedLanguage: state.detectedLanguage || state.options.sourceLanguage,
    sourceLanguage: cleanSourceLang,
    translatedLanguage: state.translatedLanguage,
    selectedTargetLanguage: state.options.targetLanguage,
    speechLanguage: activeSpeechLanguage,
    hasTranslation: state.hasTranslation,
    useTranslation: ctrl.useTranslation,
    bilingual: ctrl.bilingual,
    includeSpeaker: ctrl.effectiveIncludeSpeaker,
    canShowSpeakerOption: speakers.length > 1 || Boolean(state.options.detectSpeakers),
    dubAudioMode: voice.dubAudioMode,
    dubSubtitleMode: voice.dubSubtitleMode,
    dubMixSettings: voice.dubMixSettings,
    videoDuration: ctrl.mediaDuration,
    videoSize: state.videoSize,
    videoFileSize: state.videoFile?.size || 0,
    isAudioOnly: state.isAudioOnly,
    hasAudioStream: state.hasAudioStream,
    hasLinkedVideo: Boolean(state.videoFile),
    jobId: state.jobId,
    burnInSupported: health.burnInSupported,
    selectedIds: voice.selectedIds,
    spillApprovals: voice.spillApprovals,
  }), [
    state.projectTitle,
    state.videoFile,
    state.videoFileName,
    state.segments,
    state.detectedLanguage,
    state.options.sourceLanguage,
    state.options.targetLanguage,
    state.options.detectSpeakers,
    state.translatedLanguage,
    cleanSourceLang,
    activeSpeechLanguage,
    state.hasTranslation,
    state.videoSize,
    state.isAudioOnly,
    state.hasAudioStream,
    state.jobId,
    voice.segmentClips,
    voice.dubAudioMode,
    voice.dubSubtitleMode,
    voice.dubMixSettings,
    voice.selectedIds,
    voice.spillApprovals,
    ctrl.useTranslation,
    ctrl.bilingual,
    ctrl.effectiveIncludeSpeaker,
    ctrl.mediaDuration,
    speakers.length,
    health.burnInSupported,
  ]);
  const runDubbedExportPreset = async (filename, draft) => {
    const nextAudioMode = draft?.dubAudioMode || voice.dubAudioMode;
    const nextSubtitleMode = draft?.dubSubtitleMode || voice.dubSubtitleMode;
    const nextMix = normalizeDubMixSettings(draft?.dubMixSettings ?? voice.dubMixSettings);
    const prevMix = voice.dubMixSettings;
    if (nextAudioMode !== voice.dubAudioMode) voice.setDubAudioMode?.(nextAudioMode);
    if (nextSubtitleMode !== voice.dubSubtitleMode) voice.setDubSubtitleMode?.(nextSubtitleMode);
    if (
      nextMix.originalVolume !== prevMix.originalVolume ||
      nextMix.dubVolume !== prevMix.dubVolume ||
      nextMix.duckVolume !== prevMix.duckVolume
    ) {
      handleUpdateOption('dubMixSettings', nextMix);
    }
    const langInfo = resolvePresetLanguageInfo({
      languageMode: draft?.languageMode,
      useTranslation: ctrl.useTranslation,
      bilingual: ctrl.bilingual,
      detectedLanguage: cleanSourceLang,
      translatedLanguage: state.translatedLanguage,
      selectedTargetLanguage: state.options.targetLanguage,
    });
    await voice.exportDubbedVideo({
      filename,
      originalAudioMode: nextAudioMode,
      subtitleMode: nextSubtitleMode,
      mixSettings: nextMix,
      sourceAudioLanguage: cleanSourceLang,
      audioLanguage: nextAudioMode === VIDEO_AUDIO_MODES.ORIGINAL ? cleanSourceLang : activeSpeechLanguage,
      subtitleOptions: {
        hasTranslation: state.hasTranslation,
        includeSpeaker: draft?.includeSpeaker ?? ctrl.effectiveIncludeSpeaker,
        useTranslation: langInfo.useTranslation,
        bilingual: langInfo.bilingual,
        subtitleLanguage: langInfo.rawLanguageCode || langInfo.bcp47,
      },
      throwOnError: true,
    });
  };
  const handleRunExportPreset = async (preset, draft) => {
    const filename = preset.expectedOutput?.filename || '';
    switch (preset.id) {
      case EXPORT_PRESET_IDS.SUBTITLE_SRT:
        ctrl.exportFile('srt', { ...draft, filename, throwOnError: true });
        return;
      case EXPORT_PRESET_IDS.SUBTITLE_VTT:
        ctrl.exportFile('vtt', { ...draft, filename, throwOnError: true });
        return;
      case EXPORT_PRESET_IDS.SUBTITLE_TXT:
        ctrl.exportFile('txt', { ...draft, filename, throwOnError: true });
        return;
      case EXPORT_PRESET_IDS.VIDEO_BURNED_MP4:
        await ctrl.burnVideo({ ...draft, filename, throwOnError: true });
        return;
      case EXPORT_PRESET_IDS.SUBTITLE_VOICEOVER_WAV:
        voice.downloadCombinedVoice({ filename, throwOnError: true });
        return;
      case EXPORT_PRESET_IDS.SUBTITLE_ALIGNED_WAV:
        await voice.downloadAlignedVoice({ filename, throwOnError: true });
        return;
      case EXPORT_PRESET_IDS.VIDEO_DUBBED_MP4:
        await runDubbedExportPreset(filename, draft);
        return;
      default:
        break;
    }
  };
  const eligibleVoiceSegments = useMemo(() => state.segments.filter(segment => Boolean(
    (ctrl.useTranslation ? segment.translatedText : segment.text)?.trim()
  )), [state.segments, ctrl.useTranslation]);
  const readyVoiceCount = useMemo(() => eligibleVoiceSegments.filter(segment => (
    Boolean(voice.segmentClips[segment.id]?.blob) && !voice.isClipStale(segment)
  )).length, [eligibleVoiceSegments, voice.segmentClips, voice.isClipStale]);
  const translatedCueCount = useMemo(
    () => state.segments.filter(segment => Boolean(segment.translatedText?.trim())).length,
    [state.segments]
  );
  const staleTranslationCount = useMemo(
    () => state.segments.filter(isSegmentTranslationStale).length,
    [state.segments]
  );
  const navigateDubbingStep = stepId => {
    const targetId = stepId === 'media'
      ? 'subtitle-video-input'
      : stepId === 'transcript'
      ? (state.segments.length ? 'subtitle-cue-list' : (state.videoFile ? 'subtitle-extract-btn' : 'subtitle-video-input'))
      : stepId === 'narration'
        ? 'subtitle-generate-voice-btn'
        : (voice.combinedClip?.url ? 'subtitle-voice-output' : 'subtitle-export-project-btn');
    const target = document.getElementById(targetId);
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    const focusTarget = target?.querySelector?.('textarea, audio, button, input, select') || target;
    focusTarget?.focus?.();
  };
  return (
    <div className="workspace-panel subtitle-workspace" hidden={hidden}>
      <div className="workspace-notices">
        {notices}
        <MediaOfflineBanner health={health} onRefresh={() => void ctrl.refreshHealth()} />
        {state.sourceMediaChanged && state.segments.length > 0 && (
          <section className="subtitle-destructive-confirm" role="alert" aria-labelledby="subtitle-source-review-title">
            <div>
              <strong id="subtitle-source-review-title">The media source changed; review these subtitles</strong>
              <p>
                Existing cue text, translations, timing, speakers, and voice takes were kept, but may not match this file.
                Review before continuing. You can keep this subtitle set or explicitly generate a replacement transcript.
              </p>
            </div>
            <div className="subtitle-workflow-actions">
              <button type="button" className="button subtle-button" onClick={ctrl.confirmSourceMediaReview}>
                Keep current subtitles after review
              </button>
              <button type="button" className="button button-primary" onClick={requestMediaTranscription}>
                Generate replacement transcript
              </button>
            </div>
          </section>
        )}
        <DraftRecoveryBanner
          visible={ctrl.recovery?.showDraftBanner}
          timestamp={ctrl.recovery?.recoveredDraft?.timestamp}
          onRestore={ctrl.recovery?.restoreDraft}
          onDiscard={ctrl.recovery?.discardDraft}
          workspace="subtitles"
        />
        <MissingAssetBanner
          visible={ctrl.recovery?.showMissingAssetBanner}
          missingAssets={ctrl.recovery?.missingAssets}
          onRelinkFile={ctrl.recovery?.relinkAssetFile}
          onDismiss={ctrl.recovery?.dismissMissingAssets}
          workspace="subtitles"
        />
      {state.sourceMediaStatus?.state && !['empty', 'ready'].includes(state.sourceMediaStatus.state) && (
        <div
          className={`subtitle-source-media-notice${['error', 'missing'].includes(state.sourceMediaStatus.state) ? ' is-error' : ''}`}
          role={['error', 'missing'].includes(state.sourceMediaStatus.state) ? 'alert' : 'status'}
          aria-live={['error', 'missing'].includes(state.sourceMediaStatus.state) ? 'assertive' : 'polite'}
        >
          <span>{state.sourceMediaStatus.message}</span>
          <div className="subtitle-source-media-actions">
            {state.sourceMediaStatus.state === 'error' && state.videoFile && (
              <button
                type="button"
                className="button subtle-button"
                onClick={() => void ctrl.autosave.retry()}
              >
                Retry source save
              </button>
            )}
            {['error', 'missing'].includes(state.sourceMediaStatus.state) && state.sourceAssetId && (
              <button
                type="button"
                className="button subtle-button"
                disabled={state.sourceMediaStatus.state === 'restoring'}
                onClick={() => void ctrl.retrySourceMediaRestore()}
              >
                Retry restore
              </button>
            )}
          </div>
        </div>
      )}
      {pendingSubtitleImport && (
        <section className="subtitle-destructive-confirm" aria-labelledby="subtitle-import-confirm-title" aria-live="polite">
          <div>
            <strong id="subtitle-import-confirm-title">Replace the current subtitle cues?</strong>
            <p>
              Importing {pendingSubtitleImport.name} replaces current cue text, translations, timing, speaker labels, and cue-linked voice takes.
              The media file and export history stay in this project.
            </p>
          </div>
          <div className="subtitle-workflow-actions">
            <button
              ref={replacementConfirmRef}
              type="button"
              className="button subtle-button"
              onClick={() => setPendingSubtitleImport(null)}
            >
              Keep current cues
            </button>
            <button type="button" className="button button-primary" onClick={() => void confirmSubtitleImport()}>
              Replace cues
            </button>
          </div>
        </section>
      )}
      {pendingClear && (
        <section className="subtitle-destructive-confirm" aria-labelledby="subtitle-clear-confirm-title" aria-live="polite">
          <div>
            <strong id="subtitle-clear-confirm-title">Save and clear this editor?</strong>
            <p>The current subtitle project and source media will be saved first. This clears the editor only; it does not delete the saved project or its assets.</p>
          </div>
          <div className="subtitle-workflow-actions">
            <button
              ref={replacementConfirmRef}
              type="button"
              className="button subtle-button"
              onClick={() => setPendingClear(false)}
            >
              Cancel
            </button>
            <button type="button" className="button button-primary" onClick={() => void confirmClearWorkspace()}>
              Save and clear
            </button>
          </div>
        </section>
      )}
      {pendingMediaTranscriptReplacement && (
        <section className="subtitle-destructive-confirm" aria-labelledby="subtitle-media-replacement-title" aria-live="polite">
          <div>
            <strong id="subtitle-media-replacement-title">Replace subtitles with a transcript from this media?</strong>
            <p>
              Generating a new transcript replaces cue text, translations, timing, speaker assignments, and cue-linked voice takes.
              This also applies when transcribing the same source again. The current source file and export history remain saved.
            </p>
          </div>
          <div className="subtitle-workflow-actions">
            <button
              ref={replacementConfirmRef}
              type="button"
              className="button subtle-button"
              onClick={() => setPendingMediaTranscriptReplacement(false)}
            >
              Keep current subtitles
            </button>
            <button type="button" className="button button-primary" onClick={confirmMediaTranscriptReplacement}>
              Generate and replace subtitles
            </button>
          </div>
        </section>
      )}
      {pendingTranslationConfirmation && (
        <section className="subtitle-destructive-confirm" aria-labelledby="subtitle-translation-confirm-title" aria-live="polite">
          <div>
            <strong id="subtitle-translation-confirm-title">Replace reviewed translation text?</strong>
            <p>
              {pendingTranslationConfirmation.segmentId
                ? 'This will replace the selected cue’s translated text.'
                : `This will retranslate the cues into ${ctrl.targetLanguageMeta?.shortLabel || 'the selected language'} and replace existing translated text.`}
              {' '}Original text, timing, speaker assignments, voice takes, and export history remain in the project.
            </p>
          </div>
          <div className="subtitle-workflow-actions">
            <button
              ref={replacementConfirmRef}
              type="button"
              className="button subtle-button"
              onClick={() => setPendingTranslationConfirmation(null)}
            >
              Keep current translation
            </button>
            <button type="button" className="button button-primary" onClick={confirmTranslationReplacement}>
              Replace translation
            </button>
          </div>
        </section>
      )}
      </div>
      <SubtitleToolbar
        busy={busy}
        extracting={mediaBusy}
        relinking={Boolean(state.relinkSourceMedia || (!state.jobId && state.segments.length && !state.sourceMediaChanged))}
        hasFile={Boolean(state.videoFile)}
        hasSegments={state.segments.length > 0}
        onClear={handleClear}
        onCancel={handleCancel}
        onExtract={requestMediaTranscription}
        autosave={ctrl.autosave}
        offlineReadiness={offlineReadiness}
        onSelectModels={onSelectModels}
        onOpenTerminology={() => setTerminologyOpen(true)}
        terminologyCount={terminologyCtrl.counts.approved}
      />
      {!dubbingGuideOpen ? (
        <SubtitleWorkflowGuide
          hasMedia={Boolean(state.videoFile)}
          cueCount={state.segments.length}
          translatedCueCount={translatedCueCount}
          staleTranslationCount={staleTranslationCount}
          translationTargetMatches={
            !state.translatedLanguage
            || isSameSubtitleLanguage(state.translatedLanguage, state.options.targetLanguage)
          }
          busyAction={state.busyAction}
          canTranslate={ctrl.canTranslate}
          targetLanguageLabel={ctrl.targetLanguageMeta?.shortLabel || 'the selected language'}
          translatedLanguageLabel={ctrl.translatedLanguageMeta?.shortLabel || 'the current language'}
          onAction={handleWorkflowAction}
          onNavigate={handleWorkflowNavigate}
        />
      ) : (
        <div className="subtitle-dubbing-handoff">
          <button
            type="button"
            className="button subtle-button subtitle-dubbing-back"
            onClick={() => setDubbingGuideOpen(false)}
          >
            Back to subtitle workflow
          </button>
          <DubbingWorkflowGuide
            hasVideo={Boolean(state.videoFile || (state.jobId && state.videoFileName))}
            isAudioOnly={Boolean(state.isAudioOnly)}
            hasMediaJob={Boolean(state.jobId)}
            segmentCount={state.segments.length}
            eligibleVoiceCount={eligibleVoiceSegments.length}
            readyVoiceCount={readyVoiceCount}
            selectedCount={voice.selectedCount}
            hasTranslation={state.hasTranslation}
            canTranslate={ctrl.canTranslate}
            targetLanguageLabel={ctrl.targetLanguageMeta?.shortLabel || 'the selected language'}
            hasExportedDub={(ctrl.exportHistory || []).some(item => item.presetId === EXPORT_PRESET_IDS.VIDEO_DUBBED_MP4)}
            canExport={voice.canExportDub}
            unresolvedMismatchCount={voice.exportDurationMismatches?.unresolvedCount || 0}
            audioMode={voice.dubAudioMode}
            voiceBusy={voice.voiceBusy}
            batchProgress={voice.batchProgress}
            onReviewCues={() => navigateDubbingStep('transcript')}
            onReviewNarration={() => navigateDubbingStep('narration')}
            onSelectAll={voice.toggleSelectAll}
            onGenerateNarration={() => void voice.generateSelectedVoices()}
            onTranslate={() => requestTranslation()}
            onLinkVideo={() => void ctrl.extractSubtitles()}
            onReviewTiming={() => navigateDubbingStep('export')}
            onOpenExport={() => setExportProjectOpen(true)}
            onNavigate={navigateDubbingStep}
          />
        </div>
      )}
      <div className="studio-grid subtitle-grid">
        <section className="subtitle-left-pane" aria-label="Video and controls">
          <VideoPreviewCard
            ctrl={ctrl}
            busy={busy}
            mediaLocked={state.sourceMediaStatus?.state === 'restoring'}
            onSelectFile={handleSelectFile}
            onImportSubtitle={handleImportSubtitle}
          />
          <SubtitleTimeline
            currentTime={ctrl.currentTime}
            mediaDuration={ctrl.mediaDuration}
            segments={state.segments}
            activeSegmentId={ctrl.activeSegmentId}
            segmentClips={voice.segmentClips}
            spillApprovals={voice.spillApprovals}
            playingSegmentId={voice.playingSegmentId}
            validationBySegmentId={validation.issuesBySegmentId}
            busy={busy}
            onSeekTime={ctrl.seekToTime}
            onSelectCue={cue => ctrl.seekToSegment(cue.start, cue.id)}
            onTogglePlayVoice={voice.togglePlaySegment}
          />
          <SubtitleSettingsForm ctrl={ctrl} modelHints={modelHints} onTranslate={() => requestTranslation()} />
          <SpeakerRosterCard
            speakers={speakers}
            speakerNames={state.speakerNames}
            includeSpeaker={ctrl.effectiveIncludeSpeaker}
            busy={busy}
            onRename={ctrl.updateSpeakerName}
          />
        </section>
        <section className="subtitle-right-pane studio-form" aria-label="Extracted dialogue subtitles">
          <SubtitleCueList
            ctrl={ctrl}
            voice={voice}
            onDeleteSegment={handleDeleteSegment}
            onRetranslateSegment={requestTranslation}
            validation={validation}
            onOpenExportProject={() => setExportProjectOpen(true)}
          />
        </section>
      </div>
      <SubtitleExportDock
        hasSegments={state.segments.length > 0}
        hasSubtitleText={ctrl.hasSubtitleText}
        selectedCount={voice.selectedCount}
        canBurn={Boolean(state.jobId) && health.burnInSupported !== false}
        hasVideoJob={Boolean(state.videoFile && state.jobId)}
        isAudioOnly={state.isAudioOnly}
        speakers={speakers}
        speakerNames={state.speakerNames}
        ttsSpeakerId={ctrl.ttsSpeakerId}
        onChangeTtsSpeakerId={ctrl.setTtsSpeakerId}
        busy={busy}
        busyAction={state.busyAction}
        busyMeta={ctrl.busyMeta}
        status={state.status}
        hasAlignedVoice={Boolean(voice.alignedClip?.blob)}
        canExportAlignedVoice={voice.canExportAlignedVoice}
        unresolvedMismatchCount={voice.exportDurationMismatches?.unresolvedCount || 0}
        onExportAlignedVoice={() => void voice.downloadAlignedVoice?.()}
        onOpenExportProject={() => setExportProjectOpen(true)}
        exportHistoryCount={(ctrl.exportHistory || []).length}
        consolidated={true}
        onExportFile={ctrl.exportFile}
        onCopyDialogue={() => void ctrl.copyDialogue()}
        onBurnVideo={() => void ctrl.burnVideo()}
        onSendToTts={handleSendToTts}
      />
      {exportProjectOpen && (
        <ExportProjectModal
          open={exportProjectOpen}
          workspace="subtitle"
          context={exportPresetContext}
          exportHistory={ctrl.exportHistory || []}
          busy={busy}
          onExportPreset={handleRunExportPreset}
          onCancelExport={handleCancel}
          onClose={() => setExportProjectOpen(false)}
        />
      )}
      <TerminologyManagerModal
        open={terminologyOpen}
        terminologyCtrl={terminologyCtrl}
        canEditProject={true}
        projectTitle={state.projectTitle || state.videoFileName || 'Subtitle project'}
        sourceLanguage={state.detectedLanguage || state.options.sourceLanguage}
        targetLanguage={state.options.targetLanguage}
        onClose={() => setTerminologyOpen(false)}
      />
    </div>
  );
}
