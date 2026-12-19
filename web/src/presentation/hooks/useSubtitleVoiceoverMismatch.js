/**
 * @fileoverview Subtitle voiceover mismatch remedies: spill approval, clip trimming, and trim restore handlers.
 */

import { useCallback } from 'react';
import { createSpillApproval, trimClipWavToInterval } from '../../domain/durationMismatch.js';
import {
  buildRestoreTakeAttachment,
  buildRestoredClipRecord,
  buildTrimTakeAttachment,
  buildTrimmedClipRecord,
} from '../../domain/subtitleVoiceoverPayloads.js';
import {
  resolvePreTrimClipSnapshot,
  resolveSafeTrimSeconds,
  resolveSpillApprovalDecision,
} from '../../domain/subtitleVoiceoverState.js';
import { createBlobUrl, uploadSubtitleFrameAsset } from '../subtitles/subtitleVoiceoverClipUtils.js';

/**
 * Creates mismatch remediation handlers for speech spill approval and clip trim/restore.
 * Inputs: segment/clip state, media duration, storage callbacks, and status notifier hooks.
 * Outputs: `{ approveSegmentSpill, revokeSegmentSpill, trimSegmentClipToInterval, undoTrimSegmentClip }`.
 * Side effects: updates spill approvals/clips, uploads/removes take audio, and emits status/toasts.
 * Failure modes: blocks invalid spill proposals and reports trim failures without throwing.
 * @param {object} params - Mismatch control dependencies.
 * @returns {object} Mismatch remedy handlers.
 */
export function useMismatchControls({
  segments,
  segmentClipsRef,
  setSpillApprovals,
  mediaDuration,
  storeClip,
  assetRepository,
  projectId,
  onAttachSegmentTake,
  onStatus,
  onNotify,
  logger,
}) {
  const approveSegmentSpill = useCallback(segId => {
    const idx = (segments || []).findIndex(seg => seg.id === segId);
    const segment = idx >= 0 ? segments[idx] : null;
    const clip = segmentClipsRef.current[segId];
    if (!segment || !clip) return false;
    const approval = createSpillApproval(segment, clip);
    const nextSeg = idx < segments.length - 1 ? segments[idx + 1] : null;
    const decision = resolveSpillApprovalDecision({
      approval,
      segment,
      clip,
      nextSegment: nextSeg,
      mediaDuration,
      index: idx,
    });
    if (!decision.valid) {
      onStatus?.({ message: decision.message, error: true });
      onNotify?.({ kind: 'error', title: 'Spill blocked', message: decision.message });
      return false;
    }
    setSpillApprovals(previous => ({ ...previous, [segId]: approval }));
    onStatus?.({ message: `Allowed speech spill for Cue #${idx + 1} into trailing pause.`, error: false });
    return true;
  }, [segments, segmentClipsRef, setSpillApprovals, mediaDuration, onStatus, onNotify]);

  const revokeSegmentSpill = useCallback(segId => {
    setSpillApprovals(previous => {
      if (!(segId in previous)) return previous;
      const { [segId]: _removed, ...rest } = previous;
      return rest;
    });
  }, [setSpillApprovals]);

  const trimSegmentClipToInterval = useCallback(async (segId, targetDurationSec = null) => {
    const idx = (segments || []).findIndex(item => item.id === segId);
    const clip = segmentClipsRef.current[segId];
    if (idx < 0 || !clip?.blob) return false;
    const cueDur = resolveSafeTrimSeconds(segments, idx, mediaDuration, targetDurationSec);
    try {
      const res = await trimClipWavToInterval(clip.blob, cueDur);
      const preTrimClip = resolvePreTrimClipSnapshot(clip);
      const { outputAssetId } = await uploadSubtitleFrameAsset({
        assetRepository, recording: { blob: res.blob }, segId, idx, projectId, logger,
      });
      if (outputAssetId) {
        onAttachSegmentTake?.(segId, buildTrimTakeAttachment({
          clip,
          audioAssetId: outputAssetId,
          durationSeconds: res.durationSeconds,
          preTrimClip,
        }));
      }
      storeClip(segId, buildTrimmedClipRecord({
        clip,
        blob: res.blob,
        url: createBlobUrl(res.blob),
        durationSeconds: res.durationSeconds,
        preTrimClip,
        outputAssetId,
      }));
      const msg = `Trimmed audio clip to ${res.durationSeconds.toFixed(2)}s.`;
      onStatus?.({ message: msg, error: false });
      onNotify?.({ kind: 'success', title: 'Audio trimmed to fit', message: msg });
      return true;
    } catch (err) {
      const message = err?.message || 'Could not trim audio clip.';
      logger?.error?.('useSubtitleVoiceover.trimClip', err, { segId, cueDur });
      onStatus?.({ message, error: true });
      onNotify?.({ kind: 'error', title: 'Audio trim failed', message });
      return false;
    }
  }, [segments, segmentClipsRef, mediaDuration, storeClip, assetRepository, projectId, onAttachSegmentTake, onStatus, onNotify, logger]);

  const undoTrimSegmentClip = useCallback(segId => {
    const clip = segmentClipsRef.current[segId];
    if (!clip?.preTrimClip?.blob) return false;
    const prevAssetId = clip.preTrimClip.audioAssetId || null;
    if (prevAssetId) {
      onAttachSegmentTake?.(segId, buildRestoreTakeAttachment({
        clip,
        audioAssetId: prevAssetId,
      }));
    }
    storeClip(segId, buildRestoredClipRecord({
      clip,
      url: createBlobUrl(clip.preTrimClip.blob),
    }));
    onStatus?.({ message: 'Restored original untrimmed clip audio.', error: false });
    return true;
  }, [segmentClipsRef, storeClip, onAttachSegmentTake, onStatus]);

  return { approveSegmentSpill, revokeSegmentSpill, trimSegmentClipToInterval, undoTrimSegmentClip };
}
