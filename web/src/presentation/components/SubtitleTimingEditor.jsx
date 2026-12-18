/**
 * @fileoverview Inline timing editor and pure timing commitment helpers for subtitle cue rows.
 */

import React, { memo, useEffect, useRef, useState } from 'react';
import {
  MIN_CUE_DURATION_SEC,
  MIN_SPLIT_GAP_SEC,
  TIMING_NUDGE_COARSE_SEC,
  TIMING_NUDGE_FINE_SEC,
  formatEditableTimestamp,
  parseEditableTimestamp,
  roundToMs,
  validateCueInterval,
} from '../../domain/subtitles.js';

function checkCurrentTimingValid(segment, mediaDuration) {
  return validateCueInterval({
    start: segment.start,
    end: segment.end,
    minDuration: MIN_CUE_DURATION_SEC,
    maxDuration: mediaDuration,
  }).valid;
}

function resolveCandidateTiming(field, parsed, segment) {
  if (field === 'start') {
    return { start: Math.max(0, parsed), end: segment.end };
  }
  const minEnd = roundToMs(segment.start + MIN_SPLIT_GAP_SEC);
  return { start: segment.start, end: Math.max(minEnd, parsed) };
}

function resolveTimingCommit(field, raw, segment, mediaDuration = null) {
  const currentVal = field === 'start' ? segment.start : segment.end;
  if (raw === formatEditableTimestamp(currentVal) && checkCurrentTimingValid(segment, mediaDuration)) {
    return { valid: true, unchanged: true };
  }
  const parsed = parseEditableTimestamp(raw);
  const cand = parsed !== null ? resolveCandidateTiming(field, parsed, segment) : null;
  const check = cand ? validateCueInterval({ start: cand.start, end: cand.end, minDuration: MIN_CUE_DURATION_SEC, maxDuration: mediaDuration }) : null;
  if (!cand || !check?.valid) {
    return {
      valid: false,
      error: check?.error || 'Invalid timestamp format. Use MM:SS.mmm or SS.s.',
      code: check?.code || 'INVALID_FORMAT',
      startDraft: formatEditableTimestamp(segment.start),
      endDraft: formatEditableTimestamp(segment.end),
    };
  }
  const patch = field === 'start' ? { start: roundToMs(cand.start) } : { end: roundToMs(cand.end) };
  return { valid: true, unchanged: false, patch, startDraft: formatEditableTimestamp(cand.start), endDraft: formatEditableTimestamp(cand.end) };
}

function parseSecondsInput(raw) {
  const cleaned = String(raw || '').replace(/s$/i, '').trim();
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? roundToMs(parsed) : null;
}

function resolveDurationCommit(raw, segment, mediaDuration = null) {
  const parsed = parseSecondsInput(raw);
  if (parsed === null || parsed < MIN_CUE_DURATION_SEC) {
    return { valid: false, error: `Duration must be at least ${MIN_CUE_DURATION_SEC}s.` };
  }
  const candidateEnd = roundToMs(segment.start + parsed);
  const check = validateCueInterval({
    start: segment.start,
    end: candidateEnd,
    minDuration: MIN_CUE_DURATION_SEC,
    maxDuration: mediaDuration,
  });
  if (!check.valid) return { valid: false, error: check.error, code: check.code };
  return { valid: true, patch: { end: candidateEnd } };
}

function resolvePauseCommit(raw) {
  const parsed = parseSecondsInput(raw);
  if (parsed === null || parsed < 0) {
    return { valid: false, error: 'Pause must be a non-negative number of seconds.' };
  }
  return { valid: true, pauseSec: roundToMs(parsed) };
}

function computeCueOverlapAmount(segA, segB) {
  if (!segA || !segB) return 0;
  const start = Math.max(roundToMs(segA.start), roundToMs(segB.start));
  const end = Math.min(roundToMs(segA.end), roundToMs(segB.end));
  return end > start ? roundToMs(end - start) : 0;
}

function computeOverlapWarning(segment, prevSegment, nextSegment) {
  const prevDiff = computeCueOverlapAmount(prevSegment, segment);
  if (prevDiff > 0) return `Overlaps previous cue by ${prevDiff.toFixed(2)}s`;
  const nextDiff = computeCueOverlapAmount(segment, nextSegment);
  if (nextDiff > 0) return `Overlaps next cue by ${nextDiff.toFixed(2)}s`;
  return '';
}

const TimingInputField = memo(function TimingInputField({ label, ariaLabel, value, disabled, onChange, onBlur, onKeyDown, className = '' }) {
  const inputClass = ['subtitle-timing-input', className].filter(Boolean).join(' ');
  return (
    <label className="subtitle-timing-field">
      <span>{label}</span>
      <input
        type="text"
        className={inputClass}
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={onChange}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      />
    </label>
  );
});

const TimingNudgeButtons = memo(function TimingNudgeButtons({ busy, onNudge }) {
  return (
    <div className="subtitle-timing-nudges">
      <button type="button" className="button subtle-button subtitle-nudge-btn" disabled={busy}
        title="Shift cue earlier by 0.2s" onClick={() => onNudge(-TIMING_NUDGE_COARSE_SEC)}>-0.2s</button>
      <button type="button" className="button subtle-button subtitle-nudge-btn" disabled={busy}
        title="Shift cue later by 0.2s" onClick={() => onNudge(TIMING_NUDGE_COARSE_SEC)}>+0.2s</button>
      <button type="button" className="button subtle-button subtitle-nudge-btn subtitle-nudge-fine" disabled={busy}
        title="Fine shift earlier by 50ms" onClick={() => onNudge(-TIMING_NUDGE_FINE_SEC)}>-0.05s</button>
      <button type="button" className="button subtle-button subtitle-nudge-btn subtitle-nudge-fine" disabled={busy}
        title="Fine shift later by 50ms" onClick={() => onNudge(TIMING_NUDGE_FINE_SEC)}>+0.05s</button>
    </div>
  );
});

const TimingFeedback = memo(function TimingFeedback({ error, overlapNotice, onFixOverlap }) {
  if (!error && !overlapNotice) return null;
  return (
    <div className="subtitle-timing-feedback-row">
      {error && <span className="subtitle-timing-feedback subtitle-timing-error" role="alert">{error}</span>}
      {!error && overlapNotice && (
        <span className="subtitle-timing-feedback subtitle-timing-warning" role="status">
          <span>{overlapNotice}</span>
          {onFixOverlap && (
            <button type="button" className="button subtle-button subtitle-fix-overlap-btn" onClick={onFixOverlap}>
              Fix
            </button>
          )}
        </span>
      )}
    </div>
  );
});

function formatDurationDraft(start, end) {
  return `${Math.max(0, roundToMs(end - start)).toFixed(2)}s`;
}

function formatPauseDraft(seg, nextSeg) {
  if (!nextSeg) return '0.00s';
  return `${roundToMs(nextSeg.start - seg.end).toFixed(2)}s`;
}

function useTimingDrafts(segment, nextSegment) {
  const [startDraft, setStartDraft] = useState(() => formatEditableTimestamp(segment.start));
  const [endDraft, setEndDraft] = useState(() => formatEditableTimestamp(segment.end));
  const [durDraft, setDurDraft] = useState(() => formatDurationDraft(segment.start, segment.end));
  const [pauseDraft, setPauseDraft] = useState(() => formatPauseDraft(segment, nextSegment));
  const [error, setError] = useState('');

  useEffect(() => {
    setStartDraft(formatEditableTimestamp(segment.start));
    setEndDraft(formatEditableTimestamp(segment.end));
    setDurDraft(formatDurationDraft(segment.start, segment.end));
    setPauseDraft(formatPauseDraft(segment, nextSegment));
    setError('');
  }, [segment.id, segment.start, segment.end, nextSegment?.id, nextSegment?.start]);

  return { startDraft, setStartDraft, endDraft, setEndDraft, durDraft, setDurDraft, pauseDraft, setPauseDraft, error, setError };
}

function handleNudgeTiming(segment, delta, onUpdateTiming) {
  const clampedDelta = delta < 0 ? Math.max(delta, -segment.start) : delta;
  const nextStart = Math.max(0, roundToMs(segment.start + clampedDelta));
  const nextEnd = Math.max(roundToMs(nextStart + MIN_SPLIT_GAP_SEC), roundToMs(segment.end + clampedDelta));
  onUpdateTiming(segment.id, { start: nextStart, end: nextEnd });
}

function fixOverlapWithPrev(segment, prevSegment, onUpdateTiming) {
  const minStart = roundToMs(prevSegment.end);
  const minEnd = Math.max(roundToMs(minStart + MIN_SPLIT_GAP_SEC), segment.end);
  onUpdateTiming(segment.id, { start: minStart, end: minEnd });
}

function fixOverlapWithNext(segment, nextSegment, onUpdateTiming) {
  const maxEnd = roundToMs(nextSegment.start);
  const minStart = Math.min(segment.start, Math.max(0, roundToMs(maxEnd - MIN_SPLIT_GAP_SEC)));
  onUpdateTiming(segment.id, { start: minStart, end: maxEnd });
}

export function handleFixOverlapAction(segment, neighbors, onUpdateTiming) {
  const { prevSegment = null, nextSegment = null, conflictingId = null } = neighbors || {};
  if (conflictingId && nextSegment?.id === conflictingId) return fixOverlapWithNext(segment, nextSegment, onUpdateTiming);
  if (conflictingId && prevSegment?.id === conflictingId) return fixOverlapWithPrev(segment, prevSegment, onUpdateTiming);
  if (prevSegment && roundToMs(prevSegment.end) > roundToMs(segment.start)) {
    return fixOverlapWithPrev(segment, prevSegment, onUpdateTiming);
  }
  if (nextSegment && roundToMs(segment.end) > roundToMs(nextSegment.start)) {
    return fixOverlapWithNext(segment, nextSegment, onUpdateTiming);
  }
  return undefined;
}

function commitMetricField(field, raw, context) {
  const { segment, mediaDuration, drafts, onUpdateTiming, onUpdatePause } = context;
  if (field === 'duration') {
    const outcome = resolveDurationCommit(raw, segment, mediaDuration);
    if (!outcome.valid) return drafts.setError(outcome.error);
    drafts.setError('');
    return onUpdateTiming(segment.id, outcome.patch);
  }
  const outcome = resolvePauseCommit(raw);
  if (!outcome.valid) return drafts.setError(outcome.error);
  drafts.setError('');
  return onUpdatePause?.(segment.id, outcome.pauseSec);
}

function executeTimingCommit(params) {
  const { field, raw, segment, mediaDuration, drafts, onUpdateTiming } = params;
  try {
    if (field === 'duration' || field === 'pause') return commitMetricField(field, raw, params);
    const outcome = resolveTimingCommit(field, raw, segment, mediaDuration);
    if (outcome.unchanged) return drafts.setError('');
    if (outcome.startDraft !== undefined) drafts.setStartDraft(outcome.startDraft);
    if (outcome.endDraft !== undefined) drafts.setEndDraft(outcome.endDraft);
    if (!outcome.valid) return drafts.setError(outcome.error || 'Invalid timestamp.');
    drafts.setError('');
    onUpdateTiming(segment.id, outcome.patch);
  } catch (err) {
    drafts.setError(err?.message || 'Failed to update timing.');
  }
}

function handleTimingKeyDown({ field, draft, e, cancellingRef, drafts, segment, onCommit }) {
  if (e.key === 'Enter') {
    cancellingRef.current = '';
    onCommit(field, draft);
  } else if (e.key === 'Escape') {
    cancellingRef.current = field;
    drafts.setStartDraft(formatEditableTimestamp(segment.start));
    drafts.setEndDraft(formatEditableTimestamp(segment.end));
    drafts.setError('');
    e.currentTarget.blur?.();
  }
}

const TimingFieldsInputs = memo(function TimingFieldsInputs({ drafts, cancellingRef, busy, nextSegment, canPause, onBlur, onKeyDown }) {
  return (
    <>
      <TimingInputField label="Start" ariaLabel="Start timestamp" value={drafts.startDraft} disabled={busy}
        onChange={e => { cancellingRef.current = ''; drafts.setStartDraft(e.target.value); }}
        onBlur={() => onBlur('start', drafts.startDraft)} onKeyDown={e => onKeyDown('start', drafts.startDraft, e)} />
      <TimingInputField label="End" ariaLabel="End timestamp" value={drafts.endDraft} disabled={busy}
        onChange={e => { cancellingRef.current = ''; drafts.setEndDraft(e.target.value); }}
        onBlur={() => onBlur('end', drafts.endDraft)} onKeyDown={e => onKeyDown('end', drafts.endDraft, e)} />
      <TimingInputField label="Duration" ariaLabel="Cue duration" value={drafts.durDraft} disabled={busy} className="subtitle-timing-dur-input"
        onChange={e => { cancellingRef.current = ''; drafts.setDurDraft(e.target.value); }}
        onBlur={() => onBlur('duration', drafts.durDraft)} onKeyDown={e => onKeyDown('duration', drafts.durDraft, e)} />
      {nextSegment && (
        <TimingInputField label="Pause" ariaLabel="Pause to next cue" value={drafts.pauseDraft} disabled={busy || !canPause} className="subtitle-timing-pause-input"
          onChange={e => { cancellingRef.current = ''; drafts.setPauseDraft(e.target.value); }}
          onBlur={() => onBlur('pause', drafts.pauseDraft)} onKeyDown={e => onKeyDown('pause', drafts.pauseDraft, e)} />
      )}
    </>
  );
});

export const TimingInlineEditor = memo(function TimingInlineEditor({
  segment,
  prevSegment = null,
  nextSegment = null,
  mediaDuration = null,
  busy = false,
  onUpdateTiming,
  onUpdatePause = null,
}) {
  const drafts = useTimingDrafts(segment, nextSegment);
  const cancellingRef = useRef('');
  const overlapNotice = computeOverlapWarning(segment, prevSegment, nextSegment);

  const onCommit = (field, raw) => {
    executeTimingCommit({ field, raw, segment, mediaDuration, drafts, onUpdateTiming, onUpdatePause });
  };
  const onKeyDown = (field, draft, e) => {
    handleTimingKeyDown({ field, draft, e, cancellingRef, drafts, segment, onCommit });
  };
  const onBlur = (field, draft) => {
    if (cancellingRef.current === field) { cancellingRef.current = ''; return; }
    cancellingRef.current = '';
    onCommit(field, draft);
  };

  return (
    <div className="subtitle-timing-bar">
      <TimingFieldsInputs drafts={drafts} cancellingRef={cancellingRef} busy={busy} nextSegment={nextSegment}
        canPause={Boolean(onUpdatePause)} onBlur={onBlur} onKeyDown={onKeyDown} />
      <TimingNudgeButtons busy={busy} onNudge={delta => handleNudgeTiming(segment, delta, onUpdateTiming)} />
      <TimingFeedback error={drafts.error} overlapNotice={overlapNotice}
        onFixOverlap={() => handleFixOverlapAction(segment, { prevSegment, nextSegment }, onUpdateTiming)} />
    </div>
  );
});
