/**
 * @fileoverview Subtitle voiceover mismatch reporting, combined/aligned preview tracks, and dubbed MP4 export orchestration.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assertNoUnresolvedDurationMismatches,
  detectDurationMismatches,
} from '../../domain/durationMismatch.js';
import { EXPORT_PRESET_IDS } from '../../domain/exportPresets.js';
import { stabilizeRecordValues } from '../../domain/stableReferences.js';
import { resolveLanguageDisplayMeta } from '../../domain/subtitleLanguages.js';
import {
  doesAlignedClipMatchReadiness,
  resolveAlignedVoiceExportAvailability,
  resolveCombinedScopeMismatchMessage,
  resolveDubExportAvailability,
  resolveNarrationReadinessMessage,
} from '../../domain/subtitleVoiceoverState.js';
import {
  buildSubtitleExportRecord,
  collectCombinedTargetClips,
  resolveCombinedVoiceLabel,
  sumClipDurations,
} from '../../domain/subtitleVoiceoverPayloads.js';
import {
  DEFAULT_TIME_ALIGNED_SUFFIX,
  assembleTimelineAlignedVoiceover,
  buildCombinedVoiceoverBlob,
  buildTimeAlignedDubDownloadFilename,
  buildVoiceoverDownloadFilename,
  resolveSubtitleDubNarrationScope,
} from '../../domain/subtitleTts.js';
import { tryReadWavDurationSeconds } from '../../domain/wavCodec.js';
import { createBlobUrl, revokeBlobUrl, triggerFileDownload } from '../subtitles/subtitleVoiceoverClipUtils.js';
import { captureDubExportIdentity, isDubExportIdentityCurrent, useSubtitleDubExport } from './useSubtitleDubExport.js';

function useCombinedVoiceoverState({ segments, selectedIds, segmentClips, pauseGapMs, narrationScope, logger }) {
  const [combinedClip, setCombinedClip] = useState(null);
  const combinedUrlRef = useRef('');
  const seqRef = useRef(0);

  const replaceCombined = useCallback(next => {
    revokeBlobUrl(combinedUrlRef.current);
    combinedUrlRef.current = next?.url || '';
    setCombinedClip(next);
  }, []);

  const clearCombined = useCallback(() => replaceCombined(null), [replaceCombined]);

  useEffect(() => () => {
    seqRef.current += 1;
    revokeBlobUrl(combinedUrlRef.current);
    combinedUrlRef.current = '';
  }, []);

  useEffect(() => {
    const seq = ++seqRef.current;
    const { scope, matched } = collectCombinedTargetClips(segments, selectedIds, segmentClips, narrationScope);
    if (!matched.length) {
      replaceCombined(null);
      return;
    }
    const clips = matched.map(seg => segmentClips[seg.id]);
    const blobs = clips.map(clip => clip.blob);
    void buildCombinedVoiceoverBlob(blobs, pauseGapMs)
      .then(async blob => {
        if (seq !== seqRef.current || !blob) return;
        const measuredDuration = typeof blob.arrayBuffer === 'function'
          ? tryReadWavDurationSeconds(await blob.arrayBuffer())
          : 0;
        if (seq !== seqRef.current) return;
        replaceCombined({
          blob,
          url: createBlobUrl(blob),
          count: clips.length,
          scope,
          pauseGapMs,
          segmentIds: matched.map(seg => seg.id),
          durationSeconds: measuredDuration > 0 ? measuredDuration : sumClipDurations(clips),
          characterName: resolveCombinedVoiceLabel(clips),
        });
      })
      .catch(err => {
        if (seq !== seqRef.current) return;
        logger?.warn?.('useSubtitleVoiceover.combine', err?.message || 'Could not combine WAV clips');
        replaceCombined(null);
      });
  }, [segments, selectedIds, segmentClips, pauseGapMs, narrationScope, replaceCombined, logger]);

  return { combinedClip, clearCombined };
}

async function runTrackAlignment({ segments, matched, segmentClips, totalDuration, audioMaster, scope, clips, spillApprovals, logger }) {
  const targetIds = matched.map(seg => seg.id);
  const res = await assembleTimelineAlignedVoiceover({
    segments,
    segmentClips,
    totalDuration,
    audioMaster,
    selectedIds: scope === 'selected' ? targetIds : null,
    spillApprovals,
    logger,
  });
  if (!res?.blob) return null;
  return {
    blob: res.blob,
    count: res.clipCount,
    scope,
    durationSeconds: res.duration,
    warnings: res.warnings || [],
    mismatches: res.mismatches || [],
    segmentIds: targetIds,
    characterName: resolveCombinedVoiceLabel(clips),
  };
}

function useAlignedVoiceoverState({ segments, selectedIds, segmentClips, totalDuration, audioMaster, spillApprovals, narrationScope, logger }) {
  const [alignedClip, setAlignedClip] = useState(null);
  const urlRef = useRef('');
  const seqRef = useRef(0);
  const settledSeqRef = useRef(0);

  const replace = useCallback(next => {
    revokeBlobUrl(urlRef.current);
    urlRef.current = next?.url || '';
    setAlignedClip(next);
  }, []);
  const clearAligned = useCallback(() => replace(null), [replace]);

  useEffect(() => () => {
    seqRef.current += 1;
    settledSeqRef.current = seqRef.current;
    revokeBlobUrl(urlRef.current);
    urlRef.current = '';
  }, []);

  useEffect(() => {
    const seq = ++seqRef.current;
    const { scope, matched } = collectCombinedTargetClips(segments, selectedIds, segmentClips, narrationScope);
    if (!matched.length) { settledSeqRef.current = seq; replace(null); return; }
    const clips = matched.map(seg => segmentClips[seg.id]);
    runTrackAlignment({ segments, matched, segmentClips, totalDuration, audioMaster, scope, clips, spillApprovals, logger })
      .then(res => {
        if (seq !== seqRef.current) return;
        settledSeqRef.current = seq;
        if (res) replace({ ...res, url: createBlobUrl(res.blob) });
      })
      .catch(err => {
        if (seq !== seqRef.current) return;
        settledSeqRef.current = seq;
        logger?.warn?.('useSubtitleVoiceover.align', err?.message || 'Could not align WAV');
        replace(null);
      });
  }, [segments, selectedIds, segmentClips, totalDuration, audioMaster, spillApprovals, narrationScope, replace, logger]);

  const isAlignmentSettled = useCallback(() => settledSeqRef.current === seqRef.current, []);
  return { alignedClip, isAlignmentSettled, clearAligned };
}

function blockIfDurationMismatched({ exportMismatchReport, onStatus, onNotify, throwOnError = false }) {
  if (!exportMismatchReport?.hasUnresolved) return false;
  try {
    assertNoUnresolvedDurationMismatches(exportMismatchReport);
  } catch (err) {
    const message = err?.message || 'Resolve speech duration mismatches before exporting.';
    onStatus?.({ message, error: true });
    onNotify?.({ kind: 'error', title: 'Resolve duration mismatches', message });
    if (throwOnError) throw err;
    return true;
  }
  return false;
}

function notifyNarrationReadinessFailure(message, { onStatus, onNotify, throwOnError = false } = {}) {
  if (!message) return false;
  onStatus?.({ message, error: true });
  onNotify?.({ kind: 'error', title: 'Narration export blocked', message });
  if (throwOnError) throw new Error(message);
  return true;
}

/**
 * Owns subtitle voiceover mismatch reports, combined/aligned preview tracks, timing-fit queueing, and MP4/aligned WAV exports.
 * Inputs: segment/voice state, preview and dubbing settings, media identity, refs, and notifier hooks.
 * Outputs: preview clips, mismatch reports/counts, export capability flags, download/export handlers, fitSpeech, and timing-fit queue.
 * Side effects: builds blob URLs/audio buffers, aborts stale dub exports, downloads files, and records export history.
 * Failure modes: blocks invalid exports with status/toast messages and revokes replaced/unmounted blob URLs.
 * @param {object} params - Dubbing/export hook dependencies.
 * @returns {object} Dubbing and preview controller.
 */
export function useSubtitleVoiceoverDubbing({
  segments,
  selectedIds,
  useTranslation,
  effectiveTotalDuration,
  audioMaster,
  pauseGapMs,
  spillApprovals,
  segmentClips,
  isClipStale,
  projectId,
  projectRevision,
  hasRevisionConflict,
  jobId,
  vocalSeparationJobId,
  sourceAssetId,
  sourceMediaFingerprint,
  videoFile,
  effectiveNameSource,
  subtitleContext,
  sourceLanguage,
  audioLanguage,
  speechLanguage,
  normalizedSpeakerVoiceMap,
  activeCharacter,
  dubAudioMode,
  dubSubtitleMode,
  dubNarrationScope,
  dubMixSettings,
  dubBusy,
  setDubBusy,
  voiceBusy,
  isAudioOnly,
  hasAudioStream,
  burnInSupported,
  exportControllerRef,
  abortRef,
  mountedRef,
  mediaSubtitleGateway,
  logger,
  onStatus,
  onNotify,
  onUnlockSound,
  onMediaJobExpired,
  onExportRecorded,
  transcriptEpoch,
  onFitSpeech,
}) {
  const previewNarrationScope = selectedIds.length ? 'selected' : 'all';
  const voiceoverReadiness = useMemo(() => resolveSubtitleDubNarrationScope({
    segments, selectedIds, useTranslation, scope: previewNarrationScope,
  }), [segments, selectedIds, useTranslation, previewNarrationScope]);
  const { combinedClip, clearCombined } = useCombinedVoiceoverState({
    segments, selectedIds, segmentClips, pauseGapMs, narrationScope: previewNarrationScope, logger,
  });
  const { alignedClip, isAlignmentSettled, clearAligned } = useAlignedVoiceoverState({
    segments,
    selectedIds,
    segmentClips,
    totalDuration: effectiveTotalDuration,
    spillApprovals,
    narrationScope: previewNarrationScope,
    audioMaster,
    logger,
  });

  const voiceoverMismatchReport = useMemo(() => detectDurationMismatches({
    segments,
    segmentClips,
    mediaDuration: effectiveTotalDuration,
    spillApprovals,
    isClipStale,
    selectedIds: voiceoverReadiness.segments.map(segment => segment.id),
    targetOnly: true,
  }), [segments, segmentClips, effectiveTotalDuration, spillApprovals, isClipStale, voiceoverReadiness]);
  const missingVoiceoverCount = voiceoverReadiness.segments.filter(segment => (
    !segmentClips[segment.id]?.blob || isClipStale(segment)
  )).length;

  const mismatchBySegmentRef = useRef({});
  const allDurationMismatches = useMemo(() => {
    const next = detectDurationMismatches({
      segments,
      segmentClips,
      mediaDuration: effectiveTotalDuration,
      spillApprovals,
      isClipStale,
    });
    const bySegmentId = stabilizeRecordValues(mismatchBySegmentRef.current, next.bySegmentId);
    if (bySegmentId === next.bySegmentId) return next;
    return Object.freeze({ ...next, bySegmentId: Object.freeze(bySegmentId) });
  }, [segments, segmentClips, effectiveTotalDuration, spillApprovals, isClipStale]);
  mismatchBySegmentRef.current = allDurationMismatches.bySegmentId;

  // Wait for the final clip and take to render before committing one undoable timing edit.
  const [pendingFit, setPendingFit] = useState(null);
  const queueTimingFit = useCallback(ids => {
    setPendingFit({ ids, projectId, transcriptEpoch });
  }, [projectId, transcriptEpoch]);
  const fitSpeech = useCallback(ids => {
    if (!allDurationMismatches.unresolved.some(item => ids.includes(item.segmentId))) return;
    onFitSpeech?.({ segments, segmentClips, targetIds: ids, mediaDuration: effectiveTotalDuration, isClipStale, spillApprovals });
  }, [allDurationMismatches, onFitSpeech, segments, segmentClips, effectiveTotalDuration, isClipStale, spillApprovals]);
  useEffect(() => {
    if (!pendingFit || voiceBusy) return;
    setPendingFit(null);
    if (pendingFit.projectId === projectId && pendingFit.transcriptEpoch === transcriptEpoch && !hasRevisionConflict) {
      fitSpeech(pendingFit.ids);
    }
  }, [pendingFit, voiceBusy, projectId, transcriptEpoch, hasRevisionConflict, fitSpeech]);

  const exportMismatchReport = useMemo(() => detectDurationMismatches({
    segments,
    segmentClips,
    mediaDuration: effectiveTotalDuration,
    spillApprovals,
    isClipStale,
    selectedIds,
    targetOnly: true,
  }), [segments, segmentClips, effectiveTotalDuration, spillApprovals, isClipStale, selectedIds]);

  const dubNarrationReadiness = useMemo(() => resolveSubtitleDubNarrationScope({
    segments, selectedIds, useTranslation, scope: dubNarrationScope,
  }), [segments, selectedIds, useTranslation, dubNarrationScope]);
  const dubMismatchReport = useMemo(() => detectDurationMismatches({
    segments,
    segmentClips,
    mediaDuration: effectiveTotalDuration,
    spillApprovals,
    isClipStale,
    selectedIds: dubNarrationReadiness.segments.map(segment => segment.id),
    targetOnly: true,
  }), [segments, segmentClips, effectiveTotalDuration, spillApprovals, isClipStale, dubNarrationReadiness]);
  const missingDubNarrationCount = dubNarrationReadiness.segments.filter(segment => (
    !segmentClips[segment.id]?.blob || isClipStale(segment)
  )).length;
  const missingDubTranslationCount = dubNarrationReadiness.missingTranslationIds.length + dubNarrationReadiness.staleTranslationIds.length;

  const exportIdentityRef = useRef(null);
  const activeDubExportIdentityRef = useRef(null);
  exportIdentityRef.current = captureDubExportIdentity({
    projectId,
    projectRevision,
    hasRevisionConflict: Boolean(hasRevisionConflict),
    jobId,
    vocalSeparationJobId,
    sourceAssetId,
    sourceMediaFingerprint,
    videoFile,
    segments,
    selectedIds,
    segmentClips,
    speechUseTranslation: Boolean(useTranslation),
    narrationScope: dubNarrationScope,
    speakerVoiceMap: normalizedSpeakerVoiceMap,
    fallbackVoiceId: activeCharacter.id,
    dubAudioMode,
    dubSubtitleMode,
    dubMixSettings,
    subtitleContext,
    sourceLanguage,
    audioLanguage: audioLanguage || speechLanguage,
    spillApprovals,
    mediaDuration: effectiveTotalDuration,
    isAudioOnly,
    hasAudioStream,
    burnInSupported,
  });
  useEffect(() => {
    const currentIdentity = exportIdentityRef.current;
    const activeRequestIdentity = activeDubExportIdentityRef.current;
    if (activeRequestIdentity && !isDubExportIdentityCurrent(activeRequestIdentity, currentIdentity)) {
      exportControllerRef.current?.abort();
    }
  }, [
    projectId, projectRevision, hasRevisionConflict, jobId, vocalSeparationJobId, sourceAssetId, sourceMediaFingerprint,
    videoFile, segments, selectedIds, segmentClips, useTranslation, dubNarrationScope,
    normalizedSpeakerVoiceMap, activeCharacter.id, dubAudioMode, dubSubtitleMode, dubMixSettings,
    subtitleContext, sourceLanguage, audioLanguage, speechLanguage,
    exportControllerRef,
  ]);
  const dubActionCtx = useMemo(() => ({
    mediaSubtitleGateway, logger, jobId, vocalSeparationJobId, isAudioOnly, hasAudioStream, burnInSupported,
    videoFile: effectiveNameSource, mediaDuration: effectiveTotalDuration,
    projectId, projectRevision, hasRevisionConflict: Boolean(hasRevisionConflict), sourceAssetId, sourceMediaFingerprint,
    segments, selectedIds, segmentClips, spillApprovals, exportMismatchReport, allDurationMismatches,
    speechUseTranslation: Boolean(useTranslation), narrationScope: dubNarrationScope, isClipStale,
    speakerVoiceMap: normalizedSpeakerVoiceMap, fallbackVoiceId: activeCharacter.id,
    dubAudioMode, dubSubtitleMode, dubMixSettings, subtitleContext,
    sourceLanguage, audioLanguage: audioLanguage || speechLanguage,
    abortRef, exportControllerRef, exportIdentityRef, activeDubExportIdentityRef, mountedRef, dubBusy, voiceBusy, setDubBusy,
    triggerFileDownload, onStatus, onNotify, onUnlockSound, onMediaJobExpired, onExportRecorded,
  }), [
    mediaSubtitleGateway, logger, jobId, vocalSeparationJobId, isAudioOnly, hasAudioStream, burnInSupported,
    effectiveNameSource, effectiveTotalDuration, projectId, projectRevision, Boolean(hasRevisionConflict), sourceAssetId, sourceMediaFingerprint,
    segments, selectedIds, segmentClips, spillApprovals, exportMismatchReport, allDurationMismatches,
    Boolean(useTranslation), dubNarrationScope, isClipStale, normalizedSpeakerVoiceMap, activeCharacter.id,
    dubAudioMode, dubSubtitleMode, dubMixSettings, subtitleContext, sourceLanguage, audioLanguage, speechLanguage,
    abortRef, exportControllerRef, exportIdentityRef, activeDubExportIdentityRef, mountedRef, dubBusy, voiceBusy, setDubBusy, onStatus, onNotify,
    onUnlockSound, onMediaJobExpired, onExportRecorded,
  ]);
  const { exportDubbedVideo, cancelDubExport } = useSubtitleDubExport(dubActionCtx);

  const canExportAlignedVoice = resolveAlignedVoiceExportAvailability({
    alignedClip,
    voiceoverMismatchReport,
    voiceoverReadiness,
    missingVoiceoverCount,
  });
  const canExportDub = useMemo(() => resolveDubExportAvailability({
    jobId,
    isAudioOnly,
    hasExportGateway: Boolean(mediaSubtitleGateway?.exportDubbedVideo),
    hasRevisionConflict,
    dubAudioMode,
    hasAudioStream,
    dubNarrationReadiness,
    missingDubNarrationCount,
    dubMismatchReport,
    dubSubtitleMode,
    burnInSupported,
    subtitleContext,
    segments,
  }), [
    jobId, isAudioOnly, mediaSubtitleGateway, hasRevisionConflict, dubAudioMode, hasAudioStream,
    dubNarrationReadiness, missingDubNarrationCount, dubMismatchReport.hasUnresolved, dubSubtitleMode,
    burnInSupported, subtitleContext, segments,
  ]);

  const downloadSegmentVoice = useCallback((segment, index) => {
    const clip = segmentClips[segment?.id];
    if (!clip?.blob) return;
    const tag = String((index ?? 0) + 1).padStart(2, '0');
    triggerFileDownload(clip.blob, buildVoiceoverDownloadFilename(effectiveNameSource, `-frame-${tag}`));
  }, [segmentClips, effectiveNameSource]);

  const downloadCombinedVoice = useCallback((overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    if (notifyNarrationReadinessFailure(resolveNarrationReadinessMessage({
      readiness: voiceoverReadiness, segmentClips, isClipStale,
    }), { onStatus, onNotify, throwOnError })) return;
    if (!combinedClip?.blob) {
      if (throwOnError) throw new Error('No voiceover audio is ready to export.');
      return;
    }
    const scopedIds = voiceoverReadiness.segments.map(segment => segment.id);
    const mismatch = resolveCombinedScopeMismatchMessage({ combinedClip, scopedIds });
    if (mismatch) {
      onStatus?.({ message: mismatch, error: true });
      if (throwOnError) throw new Error(mismatch);
      return;
    }
    const suffix = combinedClip.scope === 'selected' ? '-selected-voiceover' : '-voiceover';
    const filename = overrides?.filename || buildVoiceoverDownloadFilename(effectiveNameSource, suffix);
    triggerFileDownload(combinedClip.blob, filename);
    const langMeta = resolveLanguageDisplayMeta(audioLanguage || speechLanguage);
    onExportRecorded?.(EXPORT_PRESET_IDS.SUBTITLE_VOICEOVER_WAV, buildSubtitleExportRecord({
      filename,
      durationSeconds: combinedClip.durationSeconds ?? combinedClip.duration ?? null,
      langMeta,
    }));
  }, [combinedClip, effectiveNameSource, audioLanguage, speechLanguage, onExportRecorded, voiceoverReadiness, segmentClips, isClipStale, onStatus, onNotify]);

  const downloadAlignedVoice = useCallback(async (overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    if (notifyNarrationReadinessFailure(resolveNarrationReadinessMessage({
      readiness: voiceoverReadiness, segmentClips, isClipStale,
    }), { onStatus, onNotify, throwOnError })) return;
    if (blockIfDurationMismatched({ exportMismatchReport: voiceoverMismatchReport, onStatus, onNotify, throwOnError })) return;
    const langMeta = resolveLanguageDisplayMeta(audioLanguage || speechLanguage);
    const alignedMatchesScope = doesAlignedClipMatchReadiness({ alignedClip, readiness: voiceoverReadiness });
    if (isAlignmentSettled() && alignedClip?.blob && alignedMatchesScope) {
      const suffix = alignedClip.scope === 'selected' ? '-selected-aligned-dub' : DEFAULT_TIME_ALIGNED_SUFFIX;
      const filename = overrides?.filename || buildTimeAlignedDubDownloadFilename(effectiveNameSource, suffix);
      triggerFileDownload(alignedClip.blob, filename);
      onExportRecorded?.(EXPORT_PRESET_IDS.SUBTITLE_ALIGNED_WAV, buildSubtitleExportRecord({
        filename,
        durationSeconds: alignedClip.durationSeconds ?? alignedClip.duration ?? null,
        langMeta,
      }));
      return;
    }
    const { scope, matched } = collectCombinedTargetClips(segments, selectedIds, segmentClips, previewNarrationScope);
    if (!matched.length) {
      if (throwOnError) throw new Error('Generate voice clips before exporting aligned WAV.');
      return;
    }
    const requestIdentity = exportIdentityRef.current;
    try {
      const fresh = await assembleTimelineAlignedVoiceover({
        segments, segmentClips, totalDuration: effectiveTotalDuration, audioMaster,
        selectedIds: scope === 'selected' ? matched.map(s => s.id) : null, spillApprovals, strictDurationCheck: true, logger,
      });
      if (fresh?.blob) {
        if (!isDubExportIdentityCurrent(requestIdentity, exportIdentityRef.current)) {
          const message = 'The project or dubbing settings changed while the WAV was being prepared. Export the current project again.';
          onStatus?.({ message, error: false });
          if (throwOnError) throw new Error(message);
          return;
        }
        const filename = overrides?.filename || buildTimeAlignedDubDownloadFilename(effectiveNameSource, scope === 'selected' ? '-selected-aligned-dub' : DEFAULT_TIME_ALIGNED_SUFFIX);
        triggerFileDownload(fresh.blob, filename);
        onExportRecorded?.(EXPORT_PRESET_IDS.SUBTITLE_ALIGNED_WAV, buildSubtitleExportRecord({
          filename,
          durationSeconds: fresh.durationSeconds ?? fresh.duration ?? null,
          langMeta,
        }));
      }
    } catch (err) {
      const message = err?.message || 'Could not export time-aligned WAV.';
      onStatus?.({ message, error: true });
      onNotify?.({ kind: 'error', title: 'Aligned WAV export failed', message });
      if (throwOnError) throw err;
    }
  }, [alignedClip, isAlignmentSettled, segments, selectedIds, segmentClips, effectiveTotalDuration, audioMaster, spillApprovals, logger, effectiveNameSource, audioLanguage, speechLanguage, voiceoverReadiness, previewNarrationScope, isClipStale, voiceoverMismatchReport, exportIdentityRef, onStatus, onNotify, onExportRecorded]);

  return {
    previewNarrationScope,
    voiceoverReadiness,
    combinedClip,
    alignedClip,
    clearCombined,
    clearAligned,
    voiceoverMismatchReport,
    exportMismatchReport,
    allDurationMismatches,
    missingVoiceoverCount,
    dubNarrationReadiness,
    dubMismatchReport,
    missingDubNarrationCount,
    missingDubTranslationCount,
    canExportAlignedVoice,
    canExportDub,
    exportDubbedVideo,
    cancelDubExport,
    fitSpeech,
    queueTimingFit,
    downloadSegmentVoice,
    downloadCombinedVoice,
    downloadAlignedVoice,
  };
}
