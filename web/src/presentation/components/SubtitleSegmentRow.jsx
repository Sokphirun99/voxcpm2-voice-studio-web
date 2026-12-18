/**
 * @fileoverview Memoized subtitle cue card orchestrating header controls, validation alerts, inline timing edits, text input, voice bar, and takes.
 */

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { SubtitleCueVoiceAssignment } from './SubtitleCueVoiceAssignment.jsx';
import { SegmentHeaderControls } from './SubtitleSegmentHeader.jsx';
import { SegmentVoiceBar, SegmentVerificationBanner } from './SubtitleSegmentVoiceBar.jsx';
import { SubtitleTakesTray } from './SubtitleSegmentTakesTray.jsx';
import {
  EMPTY_VALIDATION_ISSUES,
  SegmentValidationAlerts,
  computeSplitRatio,
  executeRemedyAction,
} from './SubtitleSegmentValidation.jsx';
import { TimingInlineEditor } from './SubtitleTimingEditor.jsx';

export { TimingInlineEditor } from './SubtitleTimingEditor.jsx';

const EMPTY_LIST = Object.freeze([]);

function resolveRowClass(isActive, isSelected, validationIssues) {
  const hasError = validationIssues.some(iss => iss.severity === 'error');
  const hasWarning = !hasError && validationIssues.some(iss => iss.severity === 'warning');
  return [
    'subtitle-segment-row',
    isActive ? 'is-active' : '',
    isSelected ? 'is-selected' : '',
    hasError ? 'has-validation-error' : '',
    hasWarning ? 'has-validation-warning' : '',
  ].filter(Boolean).join(' ');
}

/**
 * Renders one editable subtitle cue card with selection checkbox, optional speaker badge, playback sync, timing/split/merge/delete, bilingual reference, Whisper second-opinion suggestion, and inline TTS voice bar.
 * @param {object} props - Segment row props.
 * @returns {React.ReactElement} Memoized subtitle cue card.
 */
export const SubtitleSegmentRow = memo(function SubtitleSegmentRow({
  segment,
  prevSegment = null,
  nextSegment = null,
  mediaDuration = null,
  speakers = EMPTY_LIST,
  speakerNames,
  useTranslation = false,
  targetLangMeta = null,
  sourceLanguage = '',
  showSpeakerBadge = false,
  isActive = false,
  isSelected = false,
  canMergeNext = false,
  validationIssues = EMPTY_VALIDATION_ISSUES,
  mismatch = null,
  busy = false,
  voiceClip = null,
  isVoiceStale = false,
  isGeneratingVoice = false,
  isPlayingVoice = false,
  playingTakeId = '',
  voiceDisabled = false,
  onToggleSelect,
  onSeek,
  onUpdate,
  onCommitHistoryBoundary = null,
  onUpdateTiming,
  onUpdatePause = null,
  onExtendToSpeech = null,
  onExtendAndShift = null,
  onShiftStartEarlier = null,
  onAllowSpill = null,
  onRevokeSpill = null,
  onTrimVoice = null,
  onUndoTrimVoice = null,
  onRemoveVoice = null,
  onSplit,
  onMergeNext,
  onDelete,
  onApplySuggestion,
  onDismissSuggestion,
  onRetranslateSegment = null,
  onDismissStaleTranslation = null,
  onGenerateVoice,
  onTogglePlayVoice,
  onDownloadVoice,
  onSelectTake = null,
  onTogglePlayTake = null,
  onDeleteTake = null,
  onAssignVoice = null,
  voiceCharacters = EMPTY_LIST,
  onChangeCueVoice = null,
  onApplyTerminologySpelling = null,
  onApplyTerminologyTranslation = null,
}) {
  const rowRef = useRef(null);
  const textareaRef = useRef(null);
  const [showTimingEditor, setShowTimingEditor] = useState(false);

  useEffect(() => {
    if (!isActive || !rowRef.current) return;
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl && rowRef.current.closest?.('.subtitle-cue-list')?.contains?.(activeEl)) return;
    rowRef.current.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [isActive]);

  const segmentId = segment.id;
  const activeText = useTranslation ? (segment.translatedText ?? '') : (segment.text ?? '');
  const showSourceRef = Boolean(
    useTranslation && segment.text?.trim() && segment.text.trim() !== (segment.translatedText || '').trim()
  );
  const rowClass = resolveRowClass(isActive, isSelected, validationIssues);
  const targetShortLabel = targetLangMeta?.shortLabel || 'Khmer';
  const isKhmerDisplay = useTranslation ? (targetLangMeta ? Boolean(targetLangMeta.isKhmer) : true) : sourceLanguage === 'km';
  const activeLang = useTranslation ? (targetLangMeta?.bcp47 || 'km') : (sourceLanguage && sourceLanguage !== 'auto' ? sourceLanguage : undefined);

  const handleToggleTiming = useCallback(() => setShowTimingEditor(prev => !prev), []);
  const handleOpenTiming = useCallback(() => setShowTimingEditor(true), []);
  const handleChangeSpeaker = useCallback(speakerId => onUpdate?.(segmentId, { speakerId }), [onUpdate, segmentId]);
  const handleSplit = useCallback(
    () => onSplit?.(segmentId, computeSplitRatio(textareaRef.current, activeText.length)),
    [onSplit, segmentId, activeText.length]
  );
  const handleMergeNext = useCallback(() => onMergeNext?.(segmentId), [onMergeNext, segmentId]);
  const handleDelete = useCallback(() => onDelete?.(segmentId), [onDelete, segmentId]);
  const handleTextChange = useCallback(event => {
    const value = event.target.value;
    onUpdate?.(segmentId, useTranslation ? { translatedText: value } : { text: value });
  }, [onUpdate, segmentId, useTranslation]);
  const handleTextBlur = useCallback(() => onCommitHistoryBoundary?.(), [onCommitHistoryBoundary]);
  const handleApplySuggestion = useCallback(() => onApplySuggestion?.(segmentId), [onApplySuggestion, segmentId]);
  const handleDismissSuggestion = useCallback(() => onDismissSuggestion?.(segmentId), [onDismissSuggestion, segmentId]);
  const handleGenerateVoice = useCallback(() => onGenerateVoice?.(segment), [onGenerateVoice, segment]);
  const handleTogglePlayVoice = useCallback(() => onTogglePlayVoice?.(segmentId), [onTogglePlayVoice, segmentId]);
  const handleDownloadVoice = useCallback(() => onDownloadVoice?.(segment), [onDownloadVoice, segment]);
  const handleRemoveVoice = useCallback(() => onRemoveVoice?.(segmentId), [onRemoveVoice, segmentId]);
  const handleRevokeSpill = useCallback(() => onRevokeSpill?.(segmentId), [onRevokeSpill, segmentId]);
  const handleUndoTrimVoice = useCallback(() => onUndoTrimVoice?.(segmentId), [onUndoTrimVoice, segmentId]);
  const handleChangeCueVoice = useCallback(
    voiceId => onChangeCueVoice?.(segmentId, { voiceOverrideId: voiceId }),
    [onChangeCueVoice, segmentId]
  );

  const handleTriggerRemedy = useCallback((issue, actionOverride = '') => {
    if (!issue) return;
    executeRemedyAction(issue, actionOverride, {
      segment,
      prevSegment,
      nextSegment,
      voiceClip,
      onUpdateTiming,
      onExtendToSpeech,
      onExtendAndShift,
      onShiftStartEarlier,
      onAllowSpill,
      onTrimVoice,
      onRemoveVoice,
      onGenerateVoice,
      activeText,
      onUpdate,
      useTranslation,
      onSplit,
      textarea: textareaRef.current,
      onOpenTiming: handleOpenTiming,
      onAssignVoice,
      onApplyTerminologySpelling,
      onApplyTerminologyTranslation,
      onRetranslateSegment,
      onDismissStaleTranslation,
    });
  }, [
    segment, prevSegment, nextSegment, voiceClip, onUpdateTiming, onExtendToSpeech, onExtendAndShift,
    onShiftStartEarlier, onAllowSpill, onTrimVoice, onRemoveVoice, onGenerateVoice, activeText, onUpdate,
    useTranslation, onSplit, handleOpenTiming, onAssignVoice, onApplyTerminologySpelling,
    onApplyTerminologyTranslation, onRetranslateSegment, onDismissStaleTranslation,
  ]);

  return (
    <article
      ref={rowRef}
      id={`subtitle-segment-${segment.id}`}
      className={rowClass}
      data-segment-id={segment.id}
      data-active={isActive ? 'true' : undefined}
      data-selected={isSelected ? 'true' : undefined}
    >
      <SegmentHeaderControls
        segment={segment}
        speakers={speakers}
        speakerNames={speakerNames}
        showSpeakerBadge={showSpeakerBadge}
        isSelected={isSelected}
        canMergeNext={canMergeNext}
        showTimingEditor={showTimingEditor}
        busy={busy}
        onToggleSelect={onToggleSelect}
        onToggleTiming={handleToggleTiming}
        onSeek={onSeek}
        onChangeSpeaker={handleChangeSpeaker}
        onSplit={handleSplit}
        onMergeNext={handleMergeNext}
        onDelete={handleDelete}
      />
      <SegmentValidationAlerts
        issues={validationIssues}
        onTriggerRemedy={handleTriggerRemedy}
        busy={busy}
      />
      {showTimingEditor && (
        <TimingInlineEditor
          segment={segment}
          prevSegment={prevSegment}
          nextSegment={nextSegment}
          mediaDuration={mediaDuration}
          busy={busy}
          onUpdateTiming={onUpdateTiming}
          onUpdatePause={onUpdatePause}
        />
      )}
      {showSourceRef && <p className="subtitle-source-ref" dir="auto">{segment.text}</p>}
      <textarea
        ref={textareaRef}
        className={isKhmerDisplay ? 'subtitle-line-input subtitle-line-khmer' : 'subtitle-line-input'}
        rows={2}
        dir="auto"
        lang={activeLang}
        aria-label={useTranslation ? `${targetShortLabel} subtitle translation` : 'Subtitle text'}
        value={activeText}
        disabled={busy}
        onChange={handleTextChange}
        onBlur={handleTextBlur}
      />
      {!useTranslation && (
        <SegmentVerificationBanner
          segment={segment}
          busy={busy}
          onApply={handleApplySuggestion}
          onDismiss={handleDismissSuggestion}
        />
      )}
      <SegmentVoiceBar
        hasText={Boolean(activeText.trim())}
        voiceClip={voiceClip}
        mismatch={mismatch}
        isVoiceStale={isVoiceStale}
        isGeneratingVoice={isGeneratingVoice}
        isPlayingVoice={isPlayingVoice}
        disabled={busy || voiceDisabled}
        onGenerateVoice={onGenerateVoice ? handleGenerateVoice : null}
        onTogglePlayVoice={onTogglePlayVoice ? handleTogglePlayVoice : null}
        onDownloadVoice={onDownloadVoice ? handleDownloadVoice : null}
        onRemoveVoice={onRemoveVoice ? handleRemoveVoice : null}
        onRevokeSpill={onRevokeSpill ? handleRevokeSpill : null}
        onUndoTrimVoice={onUndoTrimVoice ? handleUndoTrimVoice : null}
      />
      <SubtitleCueVoiceAssignment
        segment={segment}
        characters={voiceCharacters}
        disabled={busy || voiceDisabled}
        onChange={handleChangeCueVoice}
      />
      <SubtitleTakesTray
        segment={segment}
        activeText={activeText}
        playingTakeId={playingTakeId}
        disabled={busy || voiceDisabled}
        onSelectTake={onSelectTake}
        onTogglePlayTake={onTogglePlayTake}
        onDeleteTake={onDeleteTake}
      />
    </article>
  );
});
