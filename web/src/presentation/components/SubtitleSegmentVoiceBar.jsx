/**
 * @fileoverview Memoized subtitle cue voice bar, clip status badges, and Whisper verification suggestion banner.
 */

import React, { memo } from 'react';
import { Blocks } from 'loading-dev';
import { formatTime } from '../../domain/audioValidation.js';
import { formatVerifyReasonLabel } from '../../domain/speechVerification.js';
import { Icon } from './Icon.jsx';

const CUE_VOICE_SPINNER_PX = 12;

const CueClipStatusBadges = memo(function CueClipStatusBadges({ voiceClip, mismatch, isVoiceStale, disabled, onRevokeSpill, onUndoTrimVoice }) {
  return (
    <>
      {isVoiceStale ? <span className="subtitle-cue-stale-badge" title="Text or voice changed since generation">Edited</span> : null}
      {mismatch && !mismatch.isResolved ? (
        <span className="subtitle-cue-mismatch-badge" title={mismatch.message}>
          +{mismatch.excessDuration.toFixed(2)}s over {mismatch.allocatedDuration.toFixed(2)}s
        </span>
      ) : null}
      {mismatch?.isSpillApproved ? (
        <>
          <span className="subtitle-cue-spill-badge" title="Speech approved to finish into trailing pause">
            Spill +{mismatch.intervalExcess.toFixed(2)}s
          </span>
          {onRevokeSpill && (
            <button type="button" className="button subtle-button subtitle-cue-btn subtitle-cue-undo-spill-btn"
              disabled={disabled} onClick={onRevokeSpill}>Undo spill</button>
          )}
        </>
      ) : null}
      {voiceClip?.preTrimClip ? (
        <>
          <span className="subtitle-cue-trimmed-badge" title="Audio clip explicitly trimmed to fit interval">Trimmed</span>
          {onUndoTrimVoice && (
            <button type="button" className="button subtle-button subtitle-cue-btn subtitle-cue-undo-trim-btn"
              disabled={disabled} onClick={onUndoTrimVoice}>Undo trim</button>
          )}
        </>
      ) : null}
    </>
  );
});

export const SegmentVoiceBar = memo(function SegmentVoiceBar({
  hasText,
  voiceClip,
  mismatch = null,
  isVoiceStale,
  isGeneratingVoice,
  isPlayingVoice,
  disabled,
  onGenerateVoice,
  onTogglePlayVoice,
  onDownloadVoice,
  onRemoveVoice = null,
  onRevokeSpill = null,
  onUndoTrimVoice = null,
}) {
  if (!onGenerateVoice) return null;
  const generateLabel = isGeneratingVoice ? 'Generating…' : voiceClip ? 'Regenerate' : 'Generate voice';
  const clipMeta = voiceClip
    ? [voiceClip.characterName, voiceClip.durationSeconds ? formatTime(voiceClip.durationSeconds) : ''].filter(Boolean).join(' · ')
    : '';
  return (
    <div className="subtitle-cue-voice-bar">
      <button
        type="button"
        className="button subtle-button subtitle-cue-btn subtitle-cue-voice-btn"
        disabled={disabled || !hasText}
        aria-busy={isGeneratingVoice || undefined}
        title={hasText ? 'Generate VoxCPM2 voice for this subtitle frame' : 'Add text before generating voice'}
        onClick={onGenerateVoice}
      >
        {isGeneratingVoice ? <Blocks size={CUE_VOICE_SPINNER_PX} className="generate-spinner" /> : <Icon name="waveform" />}
        <span>{generateLabel}</span>
      </button>
      {voiceClip?.url && (
        <div className="subtitle-cue-audio-controls">
          <button
            type="button"
            className={isPlayingVoice ? 'button subtle-button subtitle-cue-btn subtitle-cue-play-btn is-playing' : 'button subtle-button subtitle-cue-btn subtitle-cue-play-btn'}
            aria-label={isPlayingVoice ? 'Pause frame voice' : 'Play frame voice'}
            onClick={onTogglePlayVoice}
          >
            <Icon name={isPlayingVoice ? 'pause_fill' : 'play_fill'} />
            <span>{isPlayingVoice ? 'Pause' : 'Play'}</span>
          </button>
          {clipMeta ? <span className="subtitle-cue-voice-meta">{clipMeta}</span> : null}
          <CueClipStatusBadges
            voiceClip={voiceClip}
            mismatch={mismatch}
            isVoiceStale={isVoiceStale}
            disabled={disabled}
            onRevokeSpill={onRevokeSpill}
            onUndoTrimVoice={onUndoTrimVoice}
          />
          <button
            type="button"
            className="button subtle-button subtitle-cue-btn"
            aria-label="Download frame voice WAV"
            title="Download frame voice (.wav)"
            onClick={onDownloadVoice}
          >
            <Icon name="arrow_down_to_line" />
          </button>
          {onRemoveVoice && (
            <button
              type="button"
              className="button subtle-button subtitle-cue-btn subtitle-cue-remove-voice-btn"
              aria-label="Remove frame voice"
              title="Remove generated voice clip from this cue"
              disabled={disabled}
              onClick={onRemoveVoice}
            >
              <Icon name="trash" />
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export const SegmentVerificationBanner = memo(function SegmentVerificationBanner({ segment, busy, onApply, onDismiss }) {
  const suggestion = (segment.altText || '').trim();
  const primary = (segment.text || '').trim();
  if (!suggestion || suggestion === primary) return null;
  const label = formatVerifyReasonLabel(segment.verifyReason);
  return (
    <div className="subtitle-verify-banner" role="note">
      <div className="subtitle-verify-body">
        <span className="subtitle-verify-pill">{label}</span>
        <span className="subtitle-verify-text" dir="auto" lang="km">{suggestion}</span>
      </div>
      <div className="subtitle-verify-actions">
        <button type="button" className="button subtle-button subtitle-cue-btn" disabled={busy}
          onClick={onApply}>
          Use suggestion
        </button>
        <button type="button" className="button subtle-button subtitle-cue-btn" disabled={busy}
          aria-label="Dismiss Whisper suggestion" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
});
