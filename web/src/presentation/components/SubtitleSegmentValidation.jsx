/**
 * @fileoverview Memoized subtitle cue validation alerts, remedy actions, and pure remedy dispatch helpers.
 */

import React, { memo } from 'react';
import { autoBreakLongLine } from '../../domain/subtitles.js';
import { Icon } from './Icon.jsx';
import { handleFixOverlapAction } from './SubtitleTimingEditor.jsx';

export const EMPTY_VALIDATION_ISSUES = Object.freeze([]);

const REMEDY_ACTION_LABELS = Object.freeze({
  resolve_overlap: 'Fix overlap',
  split_line: 'Wrap line',
  split_segment: 'Split cue',
  focus_text: 'Type text',
  focus_translation: 'Type text',
  retranslate_segment: 'Re-translate',
  dismiss_stale_translation: 'Keep translation',
  adjust_timing: 'Adjust timing',
  extend_duration: 'Adjust timing',
  assign_voice: 'Assign voice',
  extend_cue: 'Extend cue',
  extend_and_shift: 'Extend & shift',
  shift_start_earlier: 'Start earlier',
  allow_spill: 'Allow spill',
  trim_clip: 'Trim audio',
  regenerate_clip: 'Regenerate',
  remove_clip: 'Remove voice',
  edit_text: 'Edit text',
  apply_terminology_spelling: 'Apply spelling',
  apply_terminology_translation: 'Apply translation term',
});

const STALE_TRANSLATION_REMEDIES = Object.freeze([
  Object.freeze({
    action: 'retranslate_segment',
    label: 'Re-translate',
    title: 'Re-translate this cue from the updated source text',
  }),
  Object.freeze({
    action: 'dismiss_stale_translation',
    label: 'Keep translation',
    title: 'Keep existing translation and clear stale warning',
  }),
]);

function resolveRemedyLabel(issue) {
  if (issue.type === 'untranslated') return 'Translate cue';
  return REMEDY_ACTION_LABELS[issue.remedyAction] || 'Fix';
}

const MismatchRemedyButtons = memo(function MismatchRemedyButtons({ issue, remedies, busy, onTriggerRemedy }) {
  const groupLabel = issue.type === 'stale_translation' ? 'Stale translation actions' : 'Duration mismatch remedies';
  return (
    <div className="subtitle-validation-remedies" role="group" aria-label={groupLabel}>
      {remedies.map(rem => (
        <button
          key={rem.action}
          type="button"
          data-remedy-action={rem.action}
          className="button subtle-button subtitle-validation-fix-btn"
          title={rem.title}
          disabled={busy}
          onClick={() => onTriggerRemedy(issue, rem.action)}
        >
          {rem.label}
        </button>
      ))}
    </div>
  );
});

function resolveMultiRemedies(issue) {
  if (issue.type === 'speech_exceeds_interval' && Array.isArray(issue.metadata?.availableRemedies) && issue.metadata.availableRemedies.length > 0) {
    return issue.metadata.availableRemedies;
  }
  if (issue.type === 'stale_translation') return STALE_TRANSLATION_REMEDIES;
  return null;
}

const ValidationAlertPill = memo(function ValidationAlertPill({ issue, onTriggerRemedy, busy }) {
  const isError = issue.severity === 'error';
  const multiRemedies = resolveMultiRemedies(issue);
  const pillClass = `subtitle-validation-pill is-${isError ? 'error' : 'warning'}${multiRemedies ? ' has-multi-remedies' : ''}`;
  const iconName = isError ? 'alert_circle' : 'warning';
  return (
    <div className={pillClass} role={isError ? 'alert' : 'status'} title={issue.remedyHint || issue.message}>
      <Icon name={iconName} className="subtitle-validation-icon" />
      <span className="subtitle-validation-msg">{issue.message}</span>
      {onTriggerRemedy && multiRemedies ? (
        <MismatchRemedyButtons issue={issue} remedies={multiRemedies} busy={busy} onTriggerRemedy={onTriggerRemedy} />
      ) : onTriggerRemedy ? (
        <button type="button" className="button subtle-button subtitle-validation-fix-btn" disabled={busy} onClick={() => onTriggerRemedy(issue)}>
          {resolveRemedyLabel(issue)}
        </button>
      ) : null}
    </div>
  );
});

export const SegmentValidationAlerts = memo(function SegmentValidationAlerts({ issues = EMPTY_VALIDATION_ISSUES, onTriggerRemedy, busy = false }) {
  if (!issues.length) return null;
  return (
    <div className="subtitle-segment-validation-alerts" role="group" aria-label="Cue validation issues">
      {issues.map(issue => (
        <ValidationAlertPill key={issue.id || issue.type} issue={issue} onTriggerRemedy={onTriggerRemedy} busy={busy} />
      ))}
    </div>
  );
});

export function computeSplitRatio(textareaEl, textLength) {
  const pos = Number(textareaEl?.selectionStart);
  if (!Number.isFinite(pos) || pos <= 0 || pos >= textLength || textLength <= 1) return 0.5;
  return pos / textLength;
}

function executeMismatchRemedy(action, issue, context) {
  const { segment, voiceClip, onExtendToSpeech, onExtendAndShift, onShiftStartEarlier, onAllowSpill, onTrimVoice, onRemoveVoice, onGenerateVoice, textarea } = context;
  const clipDur = issue.metadata?.clipDuration ?? voiceClip?.durationSeconds ?? 0;
  if (action === 'extend_cue') return onExtendToSpeech?.(segment.id, clipDur);
  if (action === 'extend_and_shift') return onExtendAndShift?.(segment.id, clipDur);
  if (action === 'shift_start_earlier') return onShiftStartEarlier?.(segment.id, clipDur);
  if (action === 'allow_spill') return onAllowSpill?.(segment.id);
  if (action === 'trim_clip') return onTrimVoice?.(segment.id, issue.metadata?.remedies?.trimTargetDuration);
  if (action === 'regenerate_clip') return onGenerateVoice?.(segment);
  if (action === 'remove_clip') return onRemoveVoice?.(segment.id);
  if (action === 'edit_text') return textarea?.focus();
  return undefined;
}

export function executeRemedyAction(issue, actionOverride, context) {
  const { segment, prevSegment, nextSegment, onUpdateTiming, activeText, onUpdate, useTranslation, onSplit, textarea, onOpenTiming, onAssignVoice, onApplyTerminologySpelling, onApplyTerminologyTranslation, onRetranslateSegment, onDismissStaleTranslation } = context;
  const action = actionOverride || issue.remedyAction;
  if (action === 'retranslate_segment') return onRetranslateSegment?.(segment.id);
  if (action === 'dismiss_stale_translation') return onDismissStaleTranslation?.(segment.id);
  if (action === 'apply_terminology_spelling') return onApplyTerminologySpelling?.(segment.id);
  if (action === 'apply_terminology_translation') return onApplyTerminologyTranslation?.(segment.id);
  if (action === 'resolve_overlap') {
    return handleFixOverlapAction(segment, { prevSegment, nextSegment, conflictingId: issue.metadata?.conflictingSegmentId }, onUpdateTiming);
  }
  if (action === 'split_line') {
    const wrapped = autoBreakLongLine(activeText);
    return onUpdate?.(segment.id, useTranslation ? { translatedText: wrapped } : { text: wrapped });
  }
  if (action === 'split_segment') return onSplit?.(segment.id, computeSplitRatio(textarea, activeText.length));
  if (action === 'focus_text' || action === 'focus_translation') return textarea?.focus();
  if (action === 'adjust_timing' || action === 'extend_duration') return onOpenTiming();
  if (action === 'assign_voice') return onAssignVoice?.(segment.id);
  return executeMismatchRemedy(action, issue, context);
}
