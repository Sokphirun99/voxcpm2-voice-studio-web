/**
 * @fileoverview Subtitle language, speaker, translation, and burn style controls.
 */

import React, { useState } from 'react';
import {
  POPULAR_SOURCE_LANGUAGE_IDS,
  POPULAR_TARGET_LANGUAGE_IDS,
  SOURCE_LANGUAGE_OPTIONS,
  SUBTITLE_BACKGROUND_OPTIONS,
  SUBTITLE_FONT_SCALE_OPTIONS,
  SUBTITLE_POSITION_OPTIONS,
  TARGET_LANGUAGE_OPTIONS,
  groupLanguageOptions,
  isSameSubtitleLanguage,
} from '../../domain/subtitles.js';
import {
  SUBTITLE_STYLE_PRESET_CATEGORIES,
  SUBTITLE_STYLE_PRESETS,
  resolveSubtitleStylePresetId,
} from '../../domain/subtitleStylePresets.js';
import { resolveVocalSeparatorStatus } from '../../domain/vocalSeparation.js';
import { Icon } from './Icon.jsx';

const SPEAKER_COUNT_OPTIONS = Object.freeze([
  { id: '0', label: 'Auto-detect speakers' },
  { id: '2', label: '2 speakers (Dialogue)' },
  { id: '3', label: '3 speakers' },
  { id: '4', label: '4 speakers' },
  { id: '6', label: '5+ speakers' },
]);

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

function SubtitleToggleRow({ id, label, checked, disabled, hidden = false, describedBy = '', onChange }) {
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
        aria-describedby={describedBy || undefined}
        checked={checked}
        disabled={disabled}
        onChange={e => onChange(e.target.checked)}
      />
    </div>
  );
}

function VocalSeparationControl({ ctrl, busy }) {
  const status = ctrl.vocalSeparatorStatus || resolveVocalSeparatorStatus(ctrl.health);
  const selected = Boolean(ctrl.state.options.separateVocals);
  const checked = selected && status.ready;
  return (
    <div className="subtitle-vocal-separation" data-state={status.state} data-feature="vocal-separation">
      <SubtitleToggleRow
        id="subtitle-separate-vocals"
        label="Preserve background music (vocal separation)"
        checked={checked}
        disabled={busy || !status.ready}
        describedBy="subtitle-vocal-separation-help"
        onChange={next => ctrl.updateOption('separateVocals', next)}
      />
      <div className="subtitle-vocal-separation-meta">
        <span
          id="subtitle-vocal-separator-status"
          className={`subtitle-vocal-separation-badge is-${status.state}`}
          role="status"
          aria-live="polite"
        >
          {status.label}
        </span>
        <p id="subtitle-vocal-separation-help">{status.detail}</p>
      </div>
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

export function SubtitleSettingsForm({ ctrl, modelHints = [], onTranslate = () => void ctrl.translateNow() }) {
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
      <VocalSeparationControl ctrl={ctrl} busy={busy} />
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

