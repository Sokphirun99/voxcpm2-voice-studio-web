/** @fileoverview Validated dubbing request construction and guarded MP4 export lifecycle. */

import { useCallback } from 'react';
import { SynthesisCancelledError } from '../../domain/errors.js';
import {
  EXPORT_PRESET_IDS,
  VIDEO_AUDIO_MODES,
  VIDEO_SUBTITLE_MODES,
  hasCustomDubMixSettings,
  resolveDubVideoCodec,
} from '../../domain/exportPresets.js';
import { resolveLanguageDisplayMeta } from '../../domain/subtitleLanguages.js';
import { resolveDubFilenameForModes, prepareValidatedDubExportRequest } from '../../domain/subtitleDubExport.js';
import { resolveDubOriginalAudioSource } from '../../domain/vocalSeparation.js';

const IDENTITY_FIELDS = Object.freeze([
  'projectId', 'projectRevision', 'jobId', 'vocalSeparationJobId', 'sourceAssetId', 'sourceMediaFingerprint',
  'videoFile', 'segments', 'selectedIds', 'segmentClips', 'spillApprovals',
  'mediaDuration', 'isAudioOnly', 'hasAudioStream', 'burnInSupported',
]);

function normalizeIdentityValue(value) {
  if (Array.isArray(value)) return value.map(normalizeIdentityValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalizeIdentityValue(value[key])]));
  }
  return value;
}

export function buildDubExportConfigurationKey(ctx = {}, overrides = null) {
  const options = overrides || {};
  return JSON.stringify(normalizeIdentityValue({
    speechUseTranslation: Boolean(ctx.speechUseTranslation),
    narrationScope: options.narrationScope ?? ctx.narrationScope ?? 'all',
    speakerVoiceMap: ctx.speakerVoiceMap || {},
    fallbackVoiceId: ctx.fallbackVoiceId || '',
    dubAudioMode: options.originalAudioMode ?? ctx.dubAudioMode ?? 'duck',
    dubSubtitleMode: options.subtitleMode ?? ctx.dubSubtitleMode ?? 'none',
    dubMixSettings: options.mixSettings ?? ctx.dubMixSettings ?? {},
    subtitleContext: ctx.subtitleContext || null,
    sourceLanguage: ctx.sourceLanguage || '',
    audioLanguage: ctx.audioLanguage || '',
  }));
}

export function captureDubExportIdentity(ctx = {}) {
  return {
    ...Object.fromEntries([...IDENTITY_FIELDS, 'hasRevisionConflict'].map(key => [key, ctx[key]])),
    exportConfigurationKey: buildDubExportConfigurationKey(ctx),
  };
}

export function isDubExportIdentityCurrent(expected, current) {
  if (!expected || !current || expected.hasRevisionConflict || current.hasRevisionConflict) return false;
  if (!IDENTITY_FIELDS.every(key => expected[key] === current[key])) return false;
  return expected.exportConfigurationKey === current.exportConfigurationKey
    || expected.requestConfigurationKey === current.exportConfigurationKey;
}

function isCancellationError(err) {
  return err instanceof SynthesisCancelledError || err?.name === 'SynthesisCancelledError' || err?.name === 'AbortError';
}

function changedExportError() {
  const err = new Error('The project or dubbing settings changed during export. The returned file was discarded; export the current project again.');
  err.name = 'StaleDubExportError';
  err.code = 'STALE_DUB_EXPORT';
  return err;
}

export function useSubtitleDubExport(ctx) {
  const exportDubbedVideo = useCallback(createSubtitleDubExportAction(ctx), [ctx]);

  const cancelDubExport = useCallback(() => {
    ctx.exportControllerRef.current?.abort();
  }, [ctx.exportControllerRef]);

  return { exportDubbedVideo, cancelDubExport };
}

export function createSubtitleDubExportAction(ctx) {
  return async (overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    if (ctx.dubBusy || ctx.voiceBusy || ctx.abortRef.current || ctx.exportControllerRef.current) {
      if (throwOnError) throw new Error('Another voice generation or dubbing export is already running.');
      return;
    }
    if (!ctx.jobId || ctx.isAudioOnly || !ctx.mediaSubtitleGateway?.exportDubbedVideo) {
      if (throwOnError) throw new Error('Dubbed MP4 export requires a loaded video on the media server.');
      return;
    }
    let req;
    try {
      req = prepareValidatedDubExportRequest(ctx, overrides);
    } catch (err) {
      const msg = err?.message || 'Invalid video dubbing export configuration.';
      ctx.onStatus?.({ message: msg, error: true });
      ctx.onNotify?.({ kind: 'error', title: err?.code === 'DURATION_MISMATCH' ? 'Resolve duration mismatches' : 'Video export blocked', message: msg });
      if (throwOnError) throw err;
      return;
    }
    ctx.onUnlockSound?.();
    const controller = new AbortController();
    const requestIdentity = {
      ...(ctx.exportIdentityRef.current || captureDubExportIdentity(ctx)),
      requestConfigurationKey: buildDubExportConfigurationKey(ctx, {
        ...overrides,
        narrationScope: req.scope,
        originalAudioMode: req.mode,
        subtitleMode: req.subMode,
        mixSettings: req.mix,
      }),
    };
    if (ctx.activeDubExportIdentityRef) ctx.activeDubExportIdentityRef.current = requestIdentity;
    ctx.exportControllerRef.current = controller;
    ctx.setDubBusy(true);
    const clipWord = req.clips.length === 1 ? 'clip' : 'clips';
    const originalAudioSource = resolveDubOriginalAudioSource({
      jobId: ctx.jobId,
      vocalSeparationJobId: ctx.vocalSeparationJobId,
      audioMode: req.mode,
    });
    const progressLabel = req.mode === VIDEO_AUDIO_MODES.ORIGINAL ? 'original audio' : `${req.clips.length} ${clipWord}`;
    ctx.onStatus?.({ message: `Exporting MP4 (${progressLabel})…`, error: false });
    try {
      const mp4Blob = await ctx.mediaSubtitleGateway.exportDubbedVideo({
        jobId: ctx.jobId,
        clips: req.clips,
        originalAudioMode: req.mode,
        originalAudioSource,
        ...(req.cleanLang ? { audioLanguage: req.cleanLang } : {}),
        ...(hasCustomDubMixSettings(req.mix) ? { mixSettings: req.mix } : {}),
        ...(req.subMode !== VIDEO_SUBTITLE_MODES.NONE ? { subtitleMode: req.subMode, subtitles: req.subtitles } : {}),
        signal: controller.signal,
      });
      if (controller.signal.aborted) throw new SynthesisCancelledError();
      const currentIdentity = ctx.exportIdentityRef.current || captureDubExportIdentity(ctx);
      if (!isDubExportIdentityCurrent(requestIdentity, currentIdentity)) {
        throw changedExportError();
      }
      const filename = overrides?.filename || resolveDubFilenameForModes(ctx.videoFile, req.mode, req.subMode);
      ctx.triggerFileDownload?.(mp4Blob, filename);
      const langMeta = resolveLanguageDisplayMeta(req.cleanLang);
      const maxEnd = ctx.segments.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0);
      ctx.onExportRecorded?.(EXPORT_PRESET_IDS.VIDEO_DUBBED_MP4, {
        filename,
        codec: resolveDubVideoCodec(req.subMode),
        durationSeconds: Number(ctx.mediaDuration) || maxEnd || null,
        languageCode: langMeta.bcp47,
        languageLabel: langMeta.label,
        audioMode: req.mode,
        subtitleMode: req.subMode,
      });
      const doneMsg = req.mode === VIDEO_AUDIO_MODES.ORIGINAL ? 'Video MP4 exported (original audio).' : `Dubbed MP4 exported (${req.clips.length} ${clipWord}).`;
      ctx.onStatus?.({ message: doneMsg, error: false });
      ctx.onNotify?.({ kind: 'success', title: 'MP4 exported', message: doneMsg });
    } catch (err) {
      if (isCancellationError(err)) {
        ctx.onStatus?.({ message: 'Dubbed video export cancelled.', error: false });
        return;
      }
      if (err?.code === 'STALE_DUB_EXPORT') {
        ctx.onStatus?.({ message: err.message, error: false });
        if (throwOnError) throw err;
        return;
      }
      if (err?.status === 404) ctx.onMediaJobExpired?.();
      const message = err?.message || 'Could not export dubbed MP4. Check that the media service is running.';
      ctx.logger?.error?.('useSubtitleVoiceover.exportDubbedVideo', err, { jobId: ctx.jobId, clipCount: req.clips.length, dubAudioMode: req.mode, originalAudioSource, dubSubtitleMode: req.subMode });
      ctx.onStatus?.({ message, error: true });
      ctx.onNotify?.({ kind: 'error', title: 'Dubbed MP4 export failed', message });
      if (throwOnError) throw err;
    } finally {
      if (ctx.exportControllerRef.current === controller) {
        ctx.exportControllerRef.current = null;
        if (ctx.activeDubExportIdentityRef?.current === requestIdentity) {
          ctx.activeDubExportIdentityRef.current = null;
        }
        if (ctx.mountedRef?.current !== false) ctx.setDubBusy(false);
      }
    }
  };
}
