/**
 * @fileoverview Presentation hook managing multi-speaker video subtitle extraction, live VTT preview, editing, translation, and MP4 burn-in.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMediaSubtitleGateway } from '../../data/mediaSubtitleGateway.js';
import {
  DEFAULT_ENGLISH_TARGET,
  DEFAULT_KHMER_TARGET,
  MAX_SUBTITLE_FILE_BYTES,
  SUBTITLE_STYLE_DEFAULTS,
  adjustCuePause,
  adjustSubtitleSegmentTiming,
  applySpellingTermsToSegments,
  applySubtitleSegmentPatch,
  applyTranslationTermsToSegments,
  buildBoundedTtsHandoff,
  buildDialogueText,
  buildSrt,
  buildVtt,
  clearSubtitleHistoryCoalesce,
  collectUniqueSpeakers,
  countTextMatchesInSegments,
  createEmptySubtitleHistory,
  deleteSubtitleSegment,
  extendAllSafeMismatches,
  extendCueAndShiftLater,
  extendCueToSpeech,
  findActiveSegmentId,
  isAudioOnlyFile,
  isSameSubtitleLanguage,
  mergeSubtitleSegmentWithNext,
  normalizeTargetLanguageCode,
  parseSubtitleFileText,
  pickDefaultTargetLanguage,
  pickSegmentText,
  pushSubtitleHistoryEntry,
  redoSubtitleHistory,
  replaceTextInSegments,
  resolveCueOverlaps,
  resolveTargetLanguageMeta,
  shiftCueStartEarlier,
  splitSubtitleSegment,
  undoSubtitleHistory,
} from '../../domain/subtitles.js';
import { ValidationError } from '../../domain/errors.js';
import {
  DEFAULT_DUB_MIX_SETTINGS,
  DEFAULT_DUB_SUBTITLE_MODE,
  EXPORT_PRESET_IDS,
  VIDEO_AUDIO_MODES,
  VIDEO_SUBTITLE_MODES,
  formatPresetFilename,
  normalizeDubMixSettings,
  normalizeExportHistory,
  normalizeVideoAudioMode,
  normalizeVideoSubtitleMode,
  recordPresetExport,
  resolveExportFilenameStem,
  resolvePresetLanguageInfo,
} from '../../domain/exportPresets.js';
import {
  SUBTITLE_VOICEOVER_PAUSE_MS,
  attachSubtitleClipTake,
  clearSubtitleSegmentTakes,
  deleteSubtitleSegmentTake,
  normalizeSpillApprovalsMap,
  normalizeSubtitleVoiceoverGapMs,
  selectSubtitleSegmentTake,
} from '../../domain/subtitleTts.js';
import { assertFeatureOfflineReady } from '../../domain/offlineReadiness.js';
import { createAssetReference, createSubtitleProjectSnapshot } from '../../domain/projects.js';
import {
  TERM_CATEGORIES,
  createEmptyProjectTerminology,
  inspectSegmentTerminology,
  normalizeProjectTerminology,
} from '../../domain/terminology.js';
import { useStudioServices } from '../StudioContext.jsx';
import { useProjectAutosave } from './useProjectAutosave.js';
import { useProjectRecovery } from './useProjectRecovery.js';

const MAX_CLIENT_VIDEO_BYTES = 500 * 1024 * 1024;
const ALLOWED_EXT_PATTERN = /\.(mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|ogg|flac)$/i;
const MEDIA_OFFLINE_POLL_MS = 10000;
const VTT_PREVIEW_DEBOUNCE_MS = 200;

export async function uploadSubtitleSourceMedia({ file, assetRepository, projectId = null } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('The selected media file is not available to protect.');
  }
  if (typeof assetRepository?.uploadAsset !== 'function') {
    throw new Error('Media storage is unavailable; the selected source file was not protected.');
  }
  if (Number(file.size) > MAX_CLIENT_VIDEO_BYTES) {
    throw new Error('Media exceeds the 500 MB local processing cap; the source file was not protected.');
  }

  const kind = isAudioOnlyFile(file) ? 'audio' : 'video';
  const mimeType = file.type || (kind === 'audio' ? 'audio/wav' : 'video/mp4');
  const bytes = typeof Blob !== 'undefined' && file instanceof Blob
    ? file
    : new Uint8Array(await file.arrayBuffer());
  const uploaded = await assetRepository.uploadAsset({
    bytes,
    fileName: file.name || 'source-media',
    mimeType,
    kind,
    projectId: projectId || undefined,
  });
  const asset = uploaded?.asset;
  if (!asset?.id) throw new Error('Media storage did not return a source asset. The editor was not reset.');
  return createAssetReference({
    id: asset.id,
    fileName: asset.fileName || file.name || 'source-media',
    mimeType: asset.mimeType || mimeType,
    sizeBytes: Number.isFinite(Number(asset.sizeBytes)) ? Number(asset.sizeBytes) : Number(file.size) || 0,
    kind: asset.kind || kind,
    createdAt: asset.createdAt,
  });
}

function createSourceMediaFile(binary, snapshot) {
  const payload = snapshot?.payload || {};
  const bytes = binary?.bytes;
  const byteLength = Number(bytes?.byteLength ?? bytes?.length);
  if (!bytes || !Number.isFinite(byteLength) || byteLength <= 0) {
    throw new Error('Saved source media is empty or unavailable. Re-link the original file to preview or process it.');
  }
  if (byteLength > MAX_CLIENT_VIDEO_BYTES) {
    throw new Error('Saved source media exceeds the 500 MB local processing cap. Re-link a supported file.');
  }

  const fileName = [
    binary?.meta?.fileName,
    snapshot?.sourceAsset?.fileName,
    payload.videoFileName,
  ].find(value => typeof value === 'string' && value.trim())?.trim();
  const mimeType = String(
    binary?.mimeType
    || binary?.meta?.mimeType
    || snapshot?.sourceAsset?.mimeType
    || 'application/octet-stream'
  );
  if (!fileName || (!ALLOWED_EXT_PATTERN.test(fileName) && !/^(video|audio)\//i.test(mimeType))) {
    throw new Error('Saved source media has unsupported or missing file details. Re-link a supported video or audio file.');
  }

  const blob = new Blob([bytes], { type: mimeType });
  if (typeof File === 'function') return new File([blob], fileName, { type: mimeType });
  Object.defineProperty(blob, 'name', { configurable: true, value: fileName });
  Object.defineProperty(blob, 'lastModified', { configurable: true, value: Date.now() });
  return blob;
}

const DEFAULT_OPTIONS = Object.freeze({
  sourceLanguage: 'km',
  targetLanguage: DEFAULT_ENGLISH_TARGET,
  detectSpeakers: false,
  speakerCount: '0',
  doubleCheckKhmer: false,
  translateToKhmer: false,
  includeSpeaker: false,
  previewMode: 'original',
  subtitleStyle: SUBTITLE_STYLE_DEFAULTS,
  dubAudioMode: VIDEO_AUDIO_MODES.DUCK,
  dubSubtitleMode: DEFAULT_DUB_SUBTITLE_MODE,
  dubMixSettings: DEFAULT_DUB_MIX_SETTINGS,
  voiceId: '',
  voiceoverPauseMs: SUBTITLE_VOICEOVER_PAUSE_MS,
  spillApprovals: Object.freeze({}),
});

function normalizeRestoredSubtitleOptions(rawOpts, baseOpts) {
  const src = rawOpts && typeof rawOpts === 'object' ? rawOpts : {};
  return {
    ...baseOpts,
    ...src,
    dubAudioMode: normalizeVideoAudioMode(src.dubAudioMode, baseOpts.dubAudioMode),
    dubSubtitleMode: normalizeVideoSubtitleMode(src.dubSubtitleMode, baseOpts.dubSubtitleMode),
    dubMixSettings: normalizeDubMixSettings(src.dubMixSettings ?? baseOpts.dubMixSettings),
    voiceId: typeof src.voiceId === 'string' ? src.voiceId : baseOpts.voiceId,
    voiceoverPauseMs: src.voiceoverPauseMs !== undefined
      ? normalizeSubtitleVoiceoverGapMs(src.voiceoverPauseMs)
      : baseOpts.voiceoverPauseMs,
    spillApprovals: src.spillApprovals !== undefined
      ? normalizeSpillApprovalsMap(src.spillApprovals)
      : baseOpts.spillApprovals,
  };
}

function commitUndoableState(prev, nextSlice, { coalesceKey = null } = {}) {
  const nextSegments = nextSlice.segments ?? prev.segments;
  const nextHasTranslation = nextSlice.hasTranslation ?? prev.hasTranslation;
  const nextTranslatedLanguage = nextSlice.translatedLanguage ?? prev.translatedLanguage;
  const nextHistory = pushSubtitleHistoryEntry(
    prev.history,
    { segments: prev.segments, hasTranslation: prev.hasTranslation, translatedLanguage: prev.translatedLanguage },
    { segments: nextSegments, hasTranslation: nextHasTranslation, translatedLanguage: nextTranslatedLanguage },
    { coalesceKey }
  );
  return { ...prev, ...nextSlice, history: nextHistory };
}

function mergeTranslatedCueList(prevSegments, resSegments) {
  if (!Array.isArray(resSegments)) return prevSegments;
  const byId = new Map(resSegments.filter(item => item?.id).map(item => [item.id, item]));
  return (prevSegments || []).map(existing => {
    const item = existing?.id ? byId.get(existing.id) : null;
    if (!item) return existing;
    const nextTranslated = typeof item.translatedText === 'string' ? item.translatedText : existing.translatedText;
    return applySubtitleSegmentPatch(existing, { ...item, translatedText: nextTranslated });
  });
}

function formatElapsedSec(startedAt) {
  return ((Date.now() - startedAt) / 1000).toFixed(1);
}

function hasAnyTranslatedText(segments) {
  return Array.isArray(segments) && segments.some(seg => Boolean(seg?.translatedText?.trim()));
}

function restoreTaskTranslation(prev, resetTranslationOnStart, hadTranslation) {
  if (!resetTranslationOnStart) return prev.hasTranslation;
  return prev.segments.length > 0 ? hadTranslation : false;
}

function restoreTaskTranslatedLang(prev, resetTranslationOnStart, hadTranslatedLanguage) {
  if (!resetTranslationOnStart) return prev.translatedLanguage;
  return prev.segments.length > 0 ? hadTranslatedLanguage : '';
}

function handleSubtitleTaskError({ err, setState, resetTranslationOnStart, hadTranslation, hadTranslatedLanguage = '', cancelMessage, errorTitle, fallbackError, onError, onNotify }) {
  if (err?.name === 'SynthesisCancelledError') {
    setState(prev => ({
      ...prev,
      busyAction: '',
      hasTranslation: restoreTaskTranslation(prev, resetTranslationOnStart, hadTranslation),
      translatedLanguage: restoreTaskTranslatedLang(prev, resetTranslationOnStart, hadTranslatedLanguage),
      status: { message: cancelMessage, error: false },
    }));
    return;
  }
  const isMissingModel = err?.name === 'OfflineModelMissingError' || err?.code === 'OFFLINE_MODEL_MISSING';
  const errMsg = err?.message || fallbackError;
  const title = isMissingModel ? 'Model download required' : errorTitle;
  if (!isMissingModel) onError?.();
  setState(prev => ({
    ...prev,
    busyAction: '',
    hasTranslation: restoreTaskTranslation(prev, resetTranslationOnStart, hadTranslation),
    translatedLanguage: restoreTaskTranslatedLang(prev, resetTranslationOnStart, hadTranslatedLanguage),
    status: { message: errMsg, error: true },
  }));
  onNotify?.({ kind: 'error', title, message: errMsg });
}

function assertNotAborted(signal) {
  if (!signal?.aborted) return;
  const err = new Error('Operation cancelled.');
  err.name = 'SynthesisCancelledError';
  throw err;
}

function beginSubtitleTask({ abortRef, setState, setBusyMeta, busyAction, baseMessage, resetTranslationOnStart }) {
  abortRef.current?.abort();
  const controller = new AbortController();
  abortRef.current = controller;
  setBusyMeta({ startedAt: Date.now(), message: baseMessage });
  setState(prev => ({
    ...prev,
    busyAction,
    hasTranslation: resetTranslationOnStart ? false : prev.hasTranslation,
    translatedLanguage: resetTranslationOnStart ? '' : prev.translatedLanguage,
    status: { message: baseMessage, error: false },
  }));
  return controller;
}

async function runSubtitleTask({ abortRef, setState, setBusyMeta, busyAction, baseMessage, cancelMessage, errorTitle, fallbackError, resetTranslationOnStart = false, hadTranslation = false, hadTranslatedLanguage = '', onError, onNotify, onUnlockSound, throwOnError = false, run }) {
  onUnlockSound?.();
  const startedAt = Date.now();
  const controller = beginSubtitleTask({ abortRef, setState, setBusyMeta, busyAction, baseMessage, resetTranslationOnStart });
  try {
    await run(controller.signal, () => formatElapsedSec(startedAt));
  } catch (err) {
    if (abortRef.current !== controller) return;
    handleSubtitleTaskError({ err, setState, resetTranslationOnStart, hadTranslation, hadTranslatedLanguage, cancelMessage, errorTitle, fallbackError, onError, onNotify });
    if (throwOnError && err?.name !== 'SynthesisCancelledError') throw err;
  } finally {
    if (abortRef.current === controller) {
      setBusyMeta(null);
      abortRef.current = null;
    }
  }
}

function revokeUrl(url) {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function buildExportName(file, suffix, fallbackName = '') {
  const sourceName = file?.name || fallbackName || 'video';
  const stem = sourceName.replace(/\.[^.]+$/, '') || 'video';
  return `${stem}${suffix}`;
}

function buildExportPayload(format, videoFile, spec, { fallbackName = '', filenameOverride = '' } = {}) {
  if (format === 'srt') {
    return {
      data: buildSrt(spec),
      mimeType: 'application/x-subrip;charset=utf-8',
      filename: filenameOverride || buildExportName(videoFile, '.srt', fallbackName),
    };
  }
  if (format === 'vtt') {
    return {
      data: buildVtt(spec),
      mimeType: 'text/vtt;charset=utf-8',
      filename: filenameOverride || buildExportName(videoFile, '.vtt', fallbackName),
    };
  }
  return {
    data: buildDialogueText({ ...spec, includeTimestamps: true }),
    mimeType: 'text/plain;charset=utf-8',
    filename: filenameOverride || buildExportName(videoFile, '-dialogue.txt', fallbackName),
  };
}

function assertExtractionOfflineReady(options, models, isOnline) {
  assertFeatureOfflineReady({ featureId: 'transcription_whisper', models, isOnline });
  if (options.sourceLanguage === 'km' || Boolean(options.doubleCheckKhmer)) {
    assertFeatureOfflineReady({ featureId: 'transcription_khmer', models, isOnline });
  }
  if (Boolean(options.detectSpeakers) && options.speakerCount !== '1') {
    assertFeatureOfflineReady({ featureId: 'diarization', models, isOnline });
  }
  if (Boolean(options.translateToKhmer)) {
    assertFeatureOfflineReady({ featureId: 'translation', models, isOnline });
  }
}

function downloadBlobOrText({ data, mimeType, filename }) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.setTimeout?.(() => URL.revokeObjectURL(href), 1500);
}

/**
 * Resolves active subtitle translation/bilingual flags from sticky translation availability and preview mode.
 * @param {boolean} hasTranslated - Sticky translation availability for the current subtitle set.
 * @param {string} previewMode - Active preview mode (`'original'`, `'translated'`, or `'bilingual'`).
 * @returns {{ hasTranslated: boolean, bilingual: boolean, useTranslation: boolean }} Derived translation flags.
 */
export function resolveTranslationFlags(hasTranslated, previewMode) {
  const hasTranslation = Boolean(hasTranslated);
  const bilingual = previewMode === 'bilingual' && hasTranslation;
  const useTranslation = (previewMode === 'translated' || bilingual) && hasTranslation;
  return { hasTranslated: hasTranslation, bilingual, useTranslation };
}

function resolveSubtitleGateway(services) {
  if (services?.mediaSubtitleGateway) return services.mediaSubtitleGateway;
  return createMediaSubtitleGateway({ logger: services?.logger });
}

function subscribeVisibilityRecheck(poll) {
  if (typeof document === 'undefined') return () => {};
  const onVisible = () => { if (document.visibilityState === 'visible') poll(); };
  document.addEventListener('visibilitychange', onVisible);
  globalThis.addEventListener?.('focus', poll);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    globalThis.removeEventListener?.('focus', poll);
  };
}

function useMediaHealthState(gateway) {
  const [health, setHealth] = useState({ checked: false, online: true, burnInSupported: true, diarizationReady: false, models: null, reason: '' });
  const mountedRef = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!gateway?.checkHealth) return;
    const seq = ++seqRef.current;
    try {
      const next = await gateway.checkHealth();
      if (!mountedRef.current || seq !== seqRef.current) return;
      setHealth(prev => ({
        burnInSupported: prev.burnInSupported,
        diarizationReady: prev.diarizationReady,
        reason: '',
        ...next,
        checked: true,
      }));
    } catch (err) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setHealth(prev => ({
        ...prev,
        checked: true,
        online: false,
        reason: err?.message || 'Cannot reach local video subtitle service on port 8810.',
      }));
    }
  }, [gateway]);

  const markOnline = useCallback(() => {
    seqRef.current += 1;
    setHealth(prev => (prev.checked && prev.online && !prev.reason ? prev : { ...prev, checked: true, online: true, reason: '' }));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!health.checked || health.online || !gateway?.checkHealth) return undefined;
    const poll = () => { void refresh(); };
    const timer = globalThis.setInterval?.(poll, MEDIA_OFFLINE_POLL_MS);
    const cleanupVisibility = subscribeVisibilityRecheck(poll);
    return () => {
      if (timer !== undefined) globalThis.clearInterval?.(timer);
      cleanupVisibility();
    };
  }, [health.checked, health.online, gateway, refresh]);

  return [health, refresh, markOnline];
}

function useVttPreviewUrl({ segments, speakerNames, includeSpeaker, useTranslation, bilingual, hasSubtitleText, language = '' }) {
  const [vttUrl, setVttUrl] = useState('');
  const lastModeRef = useRef('');
  const lastVttTextRef = useRef('');
  const activeUrlRef = useRef('');
  const vttUrlRef = useRef('');
  const timerRef = useRef(undefined);

  vttUrlRef.current = vttUrl;

  useEffect(() => () => revokeUrl(vttUrl), [vttUrl]);
  useEffect(() => () => {
    if (activeUrlRef.current && activeUrlRef.current !== vttUrlRef.current) {
      revokeUrl(activeUrlRef.current);
    }
    activeUrlRef.current = '';
    lastVttTextRef.current = '';
    lastModeRef.current = '';
  }, []);

  useEffect(() => {
    if (timerRef.current !== undefined) {
      globalThis.clearTimeout?.(timerRef.current);
      timerRef.current = undefined;
    }
    if (typeof URL === 'undefined' || typeof Blob === 'undefined' || !hasSubtitleText) {
      lastModeRef.current = '';
      lastVttTextRef.current = '';
      activeUrlRef.current = '';
      setVttUrl('');
      return undefined;
    }

    const modeKey = `${includeSpeaker ? 1 : 0}:${useTranslation ? 1 : 0}:${bilingual ? 1 : 0}:${language || ''}`;
    const shouldUpdateImmediately = !activeUrlRef.current || lastModeRef.current !== modeKey;

    const commitVtt = () => {
      timerRef.current = undefined;
      const vttText = buildVtt({ segments, speakerNames, includeSpeaker, useTranslation, bilingual, language });
      lastModeRef.current = modeKey;
      if (vttText === lastVttTextRef.current && activeUrlRef.current) return;
      lastVttTextRef.current = vttText;
      const nextUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt;charset=utf-8' }));
      activeUrlRef.current = nextUrl;
      setVttUrl(nextUrl);
    };

    if (shouldUpdateImmediately || typeof globalThis.setTimeout !== 'function') {
      commitVtt();
      return undefined;
    }

    timerRef.current = globalThis.setTimeout(commitVtt, VTT_PREVIEW_DEBOUNCE_MS);
    return () => {
      if (timerRef.current !== undefined) {
        globalThis.clearTimeout?.(timerRef.current);
        timerRef.current = undefined;
      }
    };
  }, [segments, speakerNames, includeSpeaker, useTranslation, bilingual, hasSubtitleText, language]);

  return vttUrl;
}

/**
 * Formats extraction completion summary for status text and notification toasts.
 * @param {number} segmentCount - Extracted segment count.
 * @param {number} speakerCount - Detected speaker count.
 * @param {string} elapsed - Formatted elapsed seconds string.
 * @returns {string} Summary copy with singular/plural segment noun.
 */
export function buildExtractSummary(segmentCount, speakerCount, elapsed, verificationSummary = null) {
  const segmentLabel = segmentCount === 1 ? 'segment' : 'segments';
  const spkNote = speakerCount > 1 ? ` (${speakerCount} speakers)` : '';
  const extras = [];
  const recovered = Number(verificationSummary?.fallbackApplied) || 0;
  const suggestions = Number(verificationSummary?.suggestions) || 0;
  if (recovered > 0) extras.push(`${recovered} recovered by Whisper`);
  if (suggestions > 0) extras.push(`${suggestions} Whisper ${suggestions === 1 ? 'suggestion' : 'suggestions'}`);
  const suffix = extras.length ? ` · ${extras.join(' · ')}` : '';
  return `Extracted ${segmentCount} subtitle ${segmentLabel}${spkNote} in ${elapsed}s${suffix}.`;
}

function applyExtractedSubtitleResult(prev, res, targetLanguage, elapsed) {
  const detectedLanguage = res.language || prev.options.sourceLanguage;
  const segments = Array.isArray(res.segments) ? res.segments : [];
  const hasSegmentTranslation = hasAnyTranslatedText(segments);
  const rawTarget = res.translatedLanguage || targetLanguage;
  const resolvedTarget = rawTarget ? normalizeTargetLanguageCode(rawTarget) : '';
  const hasTranslated = Boolean(resolvedTarget) && !isSameSubtitleLanguage(detectedLanguage, resolvedTarget) && hasSegmentTranslation;
  const speakerCount = Array.isArray(res.speakers) ? res.speakers.length : collectUniqueSpeakers(segments).length;
  const nextIncludeSpeaker = (prev.options.detectSpeakers || speakerCount > 1) ? prev.options.includeSpeaker : false;
  const nextTargetOption = pickDefaultTargetLanguage(detectedLanguage, prev.options.targetLanguage);
  return {
    ...prev,
    jobId: res.jobId || '',
    detectedLanguage,
    isAudioOnly: Boolean(res.isAudioOnly) || isAudioOnlyFile(prev.videoFile),
    hasAudioStream: res.hasAudioStream !== false,
    videoSize: res.videoSize !== undefined ? res.videoSize : prev.videoSize,
    segments,
    relinkSourceMedia: false,
    sourceMediaChanged: false,
    hasTranslation: hasSegmentTranslation,
    translatedLanguage: hasSegmentTranslation ? (resolvedTarget || prev.options.targetLanguage) : '',
    speakerNames: {},
    history: createEmptySubtitleHistory(),
    options: {
      ...prev.options,
      targetLanguage: nextTargetOption,
      includeSpeaker: nextIncludeSpeaker,
      previewMode: hasTranslated ? 'translated' : 'original',
      spillApprovals: DEFAULT_OPTIONS.spillApprovals,
    },
    busyAction: '',
    status: { message: buildExtractSummary(segments.length, speakerCount, elapsed, res.verificationSummary), error: false },
  };
}

function toMediaTerminologyPayload(effectiveTerms) {
  if (!Array.isArray(effectiveTerms) || effectiveTerms.length === 0) return null;
  const filtered = effectiveTerms
    .filter(item => item && item.category !== TERM_CATEGORIES.PRONUNCIATION && item.status === 'approved' && item.enabled !== false && !item.isDisabledInProject)
    .map(item => ({
      id: item.id,
      category: item.category,
      status: item.status,
      enabled: true,
      term: item.term,
      variants: Array.isArray(item.variants) ? [...item.variants] : [],
      translation: item.translation || '',
      preserveInTranslation: Boolean(item.preserveInTranslation),
      sourceLanguage: item.sourceLanguage || '',
      targetLanguage: item.targetLanguage || '',
      caseSensitive: Boolean(item.caseSensitive),
      scope: item.scope || 'global',
      isDisabledInProject: false,
    }));
  return filtered.length > 0 ? filtered : null;
}

function useSubtitleAsyncActions({ state, stateRef, setState, setBusyMeta, setActiveSegmentId, mediaDuration, setMediaDuration, bumpTranscriptEpoch, effectiveIncludeSpeaker, hasSubtitleText, effectiveTermsRef, gateway, abortRef, health, refreshHealth, markOnline, onNotify, onUnlockSound }) {
  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, [abortRef]);

  const extractSubtitles = useCallback(async () => {
    const live = stateRef?.current ?? state;
    if (!live.videoFile) return;
    const relinkingProject = Boolean(
      live.relinkSourceMedia
      || (!live.jobId && live.segments.length && !live.sourceMediaChanged)
    );
    const hadTranslation = Boolean(live.hasTranslation);
    const hadTranslatedLanguage = live.translatedLanguage;
    const targetLanguage = normalizeTargetLanguageCode(live.options.targetLanguage);
    const shouldTranslate = Boolean(live.options.translateToKhmer)
      && !isSameSubtitleLanguage(live.options.sourceLanguage, targetLanguage);
    const diarize = Boolean(live.options.detectSpeakers) && live.options.speakerCount !== '1';
    const numSpeakers = diarize ? (Number(live.options.speakerCount) || 0) : 1;
    await runSubtitleTask({
      abortRef, setState, setBusyMeta, busyAction: 'extract',
      baseMessage: relinkingProject
        ? 'Linking video to the saved subtitle project…'
        : diarize ? 'Extracting subtitles & detecting speakers…' : 'Extracting subtitles…',
      cancelMessage: 'Subtitle extraction cancelled.',
      errorTitle: relinkingProject ? 'Video relink failed' : 'Subtitle extraction failed',
      fallbackError: relinkingProject ? 'Could not link video to the saved subtitle project.' : 'Subtitle extraction failed.',
      resetTranslationOnStart: !relinkingProject,
      hadTranslation,
      hadTranslatedLanguage,
      onError: () => void refreshHealth(),
      onNotify, onUnlockSound,
      run: async (signal, elapsedSecs) => {
        const isOnline = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
        if (!relinkingProject) {
          assertExtractionOfflineReady(live.options, health.models, isOnline);
        }
        const res = await gateway.transcribeVideo({
          file: live.videoFile,
          language: live.options.sourceLanguage,
          numSpeakers: relinkingProject ? 1 : numSpeakers,
          diarize: relinkingProject ? false : diarize,
          doubleCheck: relinkingProject ? false : Boolean(live.options.doubleCheckKhmer),
          translateTo: relinkingProject ? '' : shouldTranslate ? targetLanguage : '',
          translateToKhmer: !relinkingProject && shouldTranslate && targetLanguage === 'khm_Khmr',
          terminology: relinkingProject ? null : toMediaTerminologyPayload(effectiveTermsRef?.current),
          signal,
        });
        assertNotAborted(signal);
        markOnline();
        const elapsed = elapsedSecs();
        const segs = Array.isArray(res.segments) ? res.segments : [];
        const spkCount = Array.isArray(res.speakers) ? res.speakers.length : collectUniqueSpeakers(segs).length;
        const probedDur = Number(res.duration);
        if (Number.isFinite(probedDur) && probedDur > 0) setMediaDuration?.(probedDur);
        setActiveSegmentId('');
        if (relinkingProject) {
          setState(prev => ({
            ...prev,
            jobId: res.jobId || '',
            relinkSourceMedia: false,
            sourceMediaChanged: false,
            hasAudioStream: res.hasAudioStream !== false,
            videoSize: res.videoSize || prev.videoSize,
            hasTranslation: prev.hasTranslation,
            translatedLanguage: prev.translatedLanguage,
            busyAction: '',
            status: { message: `Video linked to saved project in ${elapsed}s. Existing subtitle edits were preserved.`, error: false },
          }));
          onNotify?.({ kind: 'success', title: 'Video linked', message: 'Saved subtitle edits are ready for MP4 burn-in.' });
          return;
        }
        bumpTranscriptEpoch?.();
        setState(prev => applyExtractedSubtitleResult(prev, res, shouldTranslate ? targetLanguage : '', elapsed));
        onNotify?.({ kind: 'success', title: 'Subtitles ready', message: buildExtractSummary(segs.length, spkCount, elapsed, res.verificationSummary) });
      },
    });
  }, [state.videoFile, state.jobId, state.segments.length, state.options, state.hasTranslation, state.translatedLanguage, stateRef, gateway, abortRef, setState, setBusyMeta, setActiveSegmentId, setMediaDuration, bumpTranscriptEpoch, refreshHealth, markOnline, onNotify, onUnlockSound]);

  const translateNow = useCallback(async () => {
    const requestState = stateRef.current;
    if (!requestState.segments.length) return;
    const sourceLang = requestState.detectedLanguage && requestState.detectedLanguage !== 'auto'
      ? requestState.detectedLanguage
      : requestState.options.sourceLanguage;
    const targetLanguage = normalizeTargetLanguageCode(requestState.options.targetLanguage);
    const targetMeta = resolveTargetLanguageMeta(targetLanguage);
    const requestedProjectId = requestState.projectId;
    const requestedSourceById = new Map(
      requestState.segments.map(segment => [segment.id, segment.text || ''])
    );
    const requestedTextCueCount = requestState.segments.filter(segment => Boolean(segment.text?.trim())).length;
    const replacingDifferentLanguage = Boolean(
      requestState.hasTranslation
      && requestState.translatedLanguage
      && !isSameSubtitleLanguage(requestState.translatedLanguage, targetLanguage)
    );
    await runSubtitleTask({
      abortRef, setState, setBusyMeta, busyAction: 'translate',
      baseMessage: `Translating subtitles into ${targetMeta.shortLabel} offline…`,
      cancelMessage: 'Translation cancelled.',
      errorTitle: 'Translation failed',
      fallbackError: 'Translation failed.',
      onError: () => void refreshHealth(),
      onNotify, onUnlockSound,
      run: async (signal, elapsedSecs) => {
        const isOnline = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
        assertFeatureOfflineReady({ featureId: 'translation', models: health.models, isOnline });
        const res = await gateway.translateSegments({
          segments: state.segments,
          sourceLanguage: sourceLang === 'auto' ? 'en' : sourceLang,
          targetLanguage,
          terminology: toMediaTerminologyPayload(effectiveTermsRef?.current),
          signal,
        });
        assertNotAborted(signal);
        markOnline();
        const summary = `Translated dialogue lines to ${targetMeta.shortLabel} in ${elapsedSecs()}s.`;
        const latest = stateRef.current;
        const eligibleResults = (Array.isArray(res?.segments) ? res.segments : []).filter(item => {
          const originalText = requestedSourceById.get(item?.id);
          const currentSegment = latest.segments.find(segment => segment.id === item?.id);
          return typeof originalText === 'string'
            && currentSegment
            && currentSegment.text === originalText
            && typeof item.translatedText === 'string';
        });
        if (
          (requestedProjectId && latest.projectId !== requestedProjectId)
          || (replacingDifferentLanguage && eligibleResults.length < requestedTextCueCount)
        ) {
          const message = replacingDifferentLanguage
            ? 'The replacement translation was incomplete. The previously reviewed translation was kept; retry after reviewing the source cues.'
            : 'The project changed while translation was running. No stale translation was applied.';
          setState(prev => ({ ...prev, busyAction: '', status: { message, error: true } }));
          return;
        }
        const currentSourceLanguage = latest.detectedLanguage && latest.detectedLanguage !== 'auto'
          ? latest.detectedLanguage
          : latest.options.sourceLanguage;
        if (
          !isSameSubtitleLanguage(latest.options.targetLanguage, targetLanguage)
          || !isSameSubtitleLanguage(currentSourceLanguage, sourceLang)
        ) {
          setState(prev => ({
            ...prev,
            busyAction: '',
            status: {
              message: 'The selected source or target language changed while translation was running. No stale result was applied; translate again for the current language selection.',
              error: true,
            },
          }));
          return;
        }
        if (eligibleResults.length === 0) {
          const message = 'Source text changed while translation was running. No stale translation was applied; retry the updated cues.';
          setState(prev => ({ ...prev, busyAction: '', status: { message, error: true } }));
          return;
        }
        setState(prev => {
          const currentResults = eligibleResults.filter(item => (
            prev.segments.some(segment => (
              segment.id === item.id
              && segment.text === requestedSourceById.get(item.id)
            ))
          ));
          if (!currentResults.length || (replacingDifferentLanguage && currentResults.length < requestedTextCueCount)) {
            return {
              ...prev,
              busyAction: '',
              status: {
                message: replacingDifferentLanguage
                  ? 'The replacement translation was incomplete. The previously reviewed translation was kept; retry after reviewing the source cues.'
                  : 'Source text changed while translation was running. No stale translation was applied; retry the updated cues.',
                error: true,
              },
            };
          }
          const nextSegments = mergeTranslatedCueList(prev.segments, currentResults);
          return commitUndoableState(prev, {
            segments: nextSegments,
            hasTranslation: hasAnyTranslatedText(nextSegments),
            translatedLanguage: hasAnyTranslatedText(nextSegments) ? targetLanguage : '',
            options: {
              ...prev.options,
              previewMode: prev.options.previewMode === 'bilingual' ? 'bilingual' : 'translated',
              translateToKhmer: true,
            },
            busyAction: '',
            status: { message: summary, error: false },
          });
        });
        onNotify?.({ kind: 'success', title: `${targetMeta.shortLabel} translation ready`, message: summary });
      },
    });
  }, [state.segments, state.detectedLanguage, state.options.sourceLanguage, state.options.targetLanguage, gateway, abortRef, setState, setBusyMeta, refreshHealth, markOnline, onNotify, onUnlockSound]);

  const retranslateSegment = useCallback(async segId => {
    const live = stateRef?.current ?? state;
    if (!segId || live.busyAction) return false;
    const targetSeg = (live.segments || []).find(seg => seg?.id === segId);
    if (!targetSeg || !String(targetSeg.text || '').trim()) return false;
    const sourceLang = live.detectedLanguage && live.detectedLanguage !== 'auto'
      ? live.detectedLanguage
      : live.options.sourceLanguage;
    const targetLanguage = normalizeTargetLanguageCode(live.options.targetLanguage);
    const requestedProjectId = live.projectId;
    const requestedSourceText = targetSeg.text || '';
    if (!sourceLang || sourceLang === 'auto') {
      const message = 'Choose the source language before re-translating this cue.';
      setState(prev => ({ ...prev, status: { message, error: true } }));
      onNotify?.({ kind: 'error', title: 'Translation unavailable', message });
      return false;
    }
    if (isSameSubtitleLanguage(sourceLang, targetLanguage)) {
      const msg = 'Choose a target language different from the source language.';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      onNotify?.({ kind: 'error', title: 'Translation unavailable', message: msg });
      return false;
    }
    const targetMeta = resolveTargetLanguageMeta(targetLanguage);
    let updated = false;
    await runSubtitleTask({
      abortRef, setState, setBusyMeta, busyAction: 'translate',
      baseMessage: `Re-translating cue into ${targetMeta.shortLabel}…`,
      cancelMessage: 'Cue re-translation cancelled.',
      errorTitle: 'Cue re-translation failed',
      fallbackError: 'Could not re-translate cue.',
      onError: () => void refreshHealth(),
      onNotify, onUnlockSound,
      run: async (signal, elapsedSecs) => {
        const isOnline = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
        assertFeatureOfflineReady({ featureId: 'translation', models: health.models, isOnline });
        const res = await gateway.translateSegments({
          segments: [targetSeg],
          sourceLanguage: sourceLang,
          targetLanguage,
          terminology: toMediaTerminologyPayload(effectiveTermsRef?.current),
          signal,
        });
        assertNotAborted(signal);
        markOnline();
        const match = (res?.segments || []).find(item => item?.id === segId) || res?.segments?.[0];
        const nextTranslated = typeof match?.translatedText === 'string' ? match.translatedText : '';
        if (!nextTranslated.trim()) {
          throw new Error('Translator returned an empty translation for this cue.');
        }
        const msg = `Re-translated cue into ${targetMeta.shortLabel} in ${elapsedSecs()}s.`;
        const latestSegment = stateRef.current.segments.find(seg => seg.id === segId);
        if (
          (requestedProjectId && stateRef.current.projectId !== requestedProjectId)
          || !latestSegment
          || latestSegment.text !== requestedSourceText
          || normalizeTargetLanguageCode(stateRef.current.options.targetLanguage) !== targetLanguage
        ) {
          setState(prev => ({
            ...prev,
            busyAction: '',
            status: {
              message: 'This cue or target language changed while translation was running. No stale translation was applied; retry the current cue.',
              error: true,
            },
          }));
          return;
        }
        setState(prev => {
          const currentSegment = prev.segments.find(seg => seg.id === segId);
          if (
            (requestedProjectId && prev.projectId !== requestedProjectId)
            || !currentSegment
            || currentSegment.text !== requestedSourceText
            || normalizeTargetLanguageCode(prev.options.targetLanguage) !== targetLanguage
          ) {
            return {
              ...prev,
              busyAction: '',
              status: {
                message: 'This cue changed while translation was running. No stale translation was applied; retry the updated cue.',
                error: true,
              },
            };
          }
          const nextSegments = prev.segments.map(seg => (
            seg.id === segId ? applySubtitleSegmentPatch(seg, { translatedText: nextTranslated }) : seg
          ));
          return commitUndoableState(prev, {
            segments: nextSegments,
            hasTranslation: prev.hasTranslation || Boolean(nextTranslated.trim()),
            translatedLanguage: prev.translatedLanguage || targetLanguage,
            busyAction: '',
            status: { message: msg, error: false },
          });
        });
        updated = true;
        onNotify?.({ kind: 'success', title: 'Cue re-translated', message: msg });
      },
    });
    return updated;
  }, [state, stateRef, health.models, gateway, effectiveTermsRef, abortRef, setState, setBusyMeta, refreshHealth, markOnline, onNotify, onUnlockSound]);

  const burnVideo = useCallback(async (overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    if (!state.videoFile || !state.jobId || !hasSubtitleText || state.isAudioOnly) {
      if (throwOnError) {
        throw new Error('Burned-in MP4 export requires a loaded video on the media server and non-empty subtitles.');
      }
      return;
    }
    await runSubtitleTask({
      abortRef, setState, setBusyMeta, busyAction: 'burn',
      baseMessage: 'Rendering MP4 with burned-in subtitles…',
      cancelMessage: 'MP4 export cancelled.',
      errorTitle: 'MP4 export failed',
      fallbackError: 'Video subtitle burn-in failed.',
      onError: () => void refreshHealth(),
      onNotify, onUnlockSound,
      throwOnError,
      run: async (signal, elapsedSecs) => {
        const isOnline = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
        assertFeatureOfflineReady({ featureId: 'burn_in', models: { burnIn: health.burnInSupported }, isOnline });
        const defaultFlags = resolveTranslationFlags(state.hasTranslation, state.options.previewMode);
        const sourceAudioLang = (state.detectedLanguage && state.detectedLanguage !== 'auto')
          ? state.detectedLanguage
          : (state.options.sourceLanguage && state.options.sourceLanguage !== 'auto' ? state.options.sourceLanguage : '');
        const langInfo = resolvePresetLanguageInfo({
          languageMode: overrides?.languageMode,
          useTranslation: overrides?.useTranslation ?? defaultFlags.useTranslation,
          bilingual: overrides?.bilingual ?? defaultFlags.bilingual,
          detectedLanguage: sourceAudioLang,
          translatedLanguage: state.translatedLanguage,
          selectedTargetLanguage: state.options.targetLanguage,
        });
        if (!state.hasTranslation && (langInfo.useTranslation || langInfo.bilingual) && !hasAnyTranslatedText(state.segments)) {
          throw new ValidationError('Translate at least one subtitle cue before burning translated or bilingual subtitles.', 'languageMode', 'MISSING_TRANSLATION_CUES');
        }
        const includeSpeaker = overrides?.includeSpeaker ?? effectiveIncludeSpeaker;
        const audioLang = overrides?.audioLanguage ?? sourceAudioLang;
        let blob;
        try {
          blob = await gateway.burnSubtitles({
            jobId: state.jobId,
            segments: state.segments,
            speakerNames: state.speakerNames,
            includeSpeaker,
            useTranslation: langInfo.useTranslation,
            bilingual: langInfo.bilingual,
            subtitleStyle: state.options.subtitleStyle,
            videoSize: state.videoSize || undefined,
            ...(audioLang ? { audioLanguage: audioLang } : {}),
            signal,
          });
        } catch (burnErr) {
          if (burnErr?.status === 404) {
            setState(prev => (prev.jobId ? { ...prev, jobId: '' } : prev));
          }
          throw burnErr;
        }
        assertNotAborted(signal);
        markOnline();
        const filename = overrides?.filename || formatPresetFilename(EXPORT_PRESET_IDS.VIDEO_BURNED_MP4, {
          filenameStem: overrides?.filenameStem,
          videoFileName: state.videoFile?.name || state.videoFileName,
          projectTitle: state.projectTitle,
        });
        downloadBlobOrText({ data: blob, mimeType: 'video/mp4', filename });
        const maxCueEnd = state.segments.reduce((m, s) => Math.max(m, Number(s?.end) || 0), 0);
        const exportedDuration = (Number(mediaDuration) > 0 ? Number(mediaDuration) : maxCueEnd) || null;
        const summary = `Exported MP4 with burned-in subtitles in ${elapsedSecs()}s.`;
        setState(prev => ({
          ...prev,
          exportHistory: recordPresetExport(prev.exportHistory, EXPORT_PRESET_IDS.VIDEO_BURNED_MP4, {
            filename,
            durationSeconds: exportedDuration,
            languageCode: langInfo.bcp47,
            languageLabel: langInfo.label,
            audioMode: VIDEO_AUDIO_MODES.ORIGINAL,
            subtitleMode: VIDEO_SUBTITLE_MODES.BURNED,
          }),
          busyAction: '',
          status: { message: summary, error: false },
        }));
        onNotify?.({ kind: 'success', title: 'MP4 exported', message: summary });
      },
    });
  }, [state, mediaDuration, effectiveIncludeSpeaker, hasSubtitleText, health.burnInSupported, gateway, abortRef, setState, setBusyMeta, refreshHealth, markOnline, onNotify, onUnlockSound]);

  return { cancel, extractSubtitles, translateNow, retranslateSegment, burnVideo };
}

function runTimingTransform({ stateRef, setState, onNotify, transform, successMessage }) {
  try {
    const nextSegments = transform(stateRef.current.segments);
    setState(prev => commitUndoableState(prev, {
      segments: nextSegments,
      status: { message: successMessage, error: false },
    }));
    return true;
  } catch (err) {
    const message = err?.message || 'Could not update cue timing.';
    setState(prev => ({ ...prev, status: { message, error: true } }));
    onNotify?.({ kind: 'error', title: 'Timing adjustment unavailable', message });
    return false;
  }
}

function resolveUpdateSegmentCoalesceKey(segId, patch) {
  if (!patch || typeof patch !== 'object') return null;
  const keys = Object.keys(patch);
  if (keys.length !== 1) return null;
  if (keys[0] === 'text') return `text:${segId}`;
  if (keys[0] === 'translatedText') return `translated:${segId}`;
  return null;
}

function mapSegmentIfChanged(segments, segId, mapper) {
  let changed = false;
  const next = segments.map(seg => {
    if (seg.id !== segId) return seg;
    const updated = mapper(seg);
    if (updated === seg) return seg;
    changed = true;
    return updated;
  });
  return changed ? next : segments;
}

function useSegmentEditingActions({ segments, stateRef, setState, setActiveSegmentId, useTranslation, mediaDuration, onNotify }) {
  const updateSegment = useCallback((segId, patch) => {
    const coalesceKey = resolveUpdateSegmentCoalesceKey(segId, patch);
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => applySubtitleSegmentPatch(seg, patch));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, {
        hasTranslation: prev.hasTranslation || Boolean(patch?.translatedText?.trim()),
        segments: nextSegments,
      }, { coalesceKey });
    });
  }, [setState]);

  const dismissStaleTranslation = useCallback(segId => {
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => applySubtitleSegmentPatch(seg, { translationStale: false }));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, {
        segments: nextSegments,
        status: { message: 'Marked translation as up to date.', error: false },
      });
    });
  }, [setState]);

  const deleteSegment = useCallback(segId => {
    setActiveSegmentId(prev => (prev === segId ? '' : prev));
    setState(prev => {
      const nextSegments = deleteSubtitleSegment(prev.segments, segId);
      if (nextSegments.length === prev.segments.length) return prev;
      const keepTrans = nextSegments.length > 0 && prev.hasTranslation;
      return commitUndoableState(prev, {
        segments: nextSegments,
        hasTranslation: keepTrans,
        translatedLanguage: keepTrans ? prev.translatedLanguage : '',
      });
    });
  }, [setState, setActiveSegmentId]);

  const mergeSegmentWithNext = useCallback(segId => {
    setState(prev => commitUndoableState(prev, {
      segments: mergeSubtitleSegmentWithNext(prev.segments, segId),
    }));
  }, [setState]);

  const splitSegment = useCallback((segId, ratio = 0.5) => {
    setState(prev => commitUndoableState(prev, {
      segments: splitSubtitleSegment(prev.segments, segId, { ratio }),
    }));
  }, [setState]);

  const updateSegmentTiming = useCallback((segId, timingPatch, options = {}) => {
    setState(prev => commitUndoableState(prev, {
      segments: adjustSubtitleSegmentTiming(prev.segments, segId, timingPatch, options),
    }));
  }, [setState]);

  const updateSegmentPause = useCallback((segId, pauseSec, options = {}) => {
    setState(prev => commitUndoableState(prev, {
      segments: adjustCuePause(prev.segments, segId, pauseSec, options),
    }));
  }, [setState]);

  const resolveOverlaps = useCallback((options = {}) => {
    setState(prev => commitUndoableState(prev, {
      segments: resolveCueOverlaps(prev.segments, options),
    }));
  }, [setState]);

  const extendSegmentToSpeech = useCallback((segId, clipDuration) => (
    runTimingTransform({
      stateRef, setState, onNotify,
      transform: list => extendCueToSpeech(list, segId, clipDuration, { mediaDuration }),
      successMessage: 'Extended subtitle cue interval to match speech duration.',
    })
  ), [stateRef, setState, mediaDuration, onNotify]);

  const extendSegmentAndShift = useCallback((segId, clipDuration) => (
    runTimingTransform({
      stateRef, setState, onNotify,
      transform: list => extendCueAndShiftLater(list, segId, clipDuration, { mediaDuration }),
      successMessage: 'Extended cue and shifted later subtitles to resolve overlap.',
    })
  ), [stateRef, setState, mediaDuration, onNotify]);

  const shiftSegmentEarlier = useCallback((segId, clipDuration, segmentClips = null) => (
    runTimingTransform({
      stateRef, setState, onNotify,
      transform: list => shiftCueStartEarlier(list, segId, clipDuration, { mediaDuration, segmentClips }),
      successMessage: 'Moved cue start earlier to fit speech duration.',
    })
  ), [stateRef, setState, mediaDuration, onNotify]);

  const extendSafeMismatchSegments = useCallback(mismatches => {
    const result = extendAllSafeMismatches(stateRef.current.segments, mismatches, { mediaDuration });
    if (!result.fixedCount) return 0;
    const msg = `Extended ${result.fixedCount} ${result.fixedCount === 1 ? 'cue' : 'cues'} to fit speech.`;
    setState(prev => commitUndoableState(prev, { segments: result.segments, status: { message: msg, error: false } }));
    onNotify?.({ kind: 'success', title: 'Cues updated', message: msg });
    return result.fixedCount;
  }, [stateRef, setState, mediaDuration, onNotify]);

  const applySegmentSuggestion = useCallback(segId => {
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => (
        seg.altText?.trim()
          ? applySubtitleSegmentPatch(seg, { text: seg.altText.trim(), altText: '', verifyReason: '' })
          : seg
      ));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, { segments: nextSegments });
    });
  }, [setState]);

  const dismissSegmentSuggestion = useCallback(segId => {
    setState(prev => {
      const nextSegments = mapSegmentIfChanged(prev.segments, segId, seg => (
        (seg.altText || seg.verifyReason) ? { ...seg, altText: '', verifyReason: '' } : seg
      ));
      if (nextSegments === prev.segments) return prev;
      return commitUndoableState(prev, { segments: nextSegments });
    });
  }, [setState]);

  const countMatches = useCallback(
    ({ findText, caseSensitive = false }) => countTextMatchesInSegments({ segments, findText, useTranslation, caseSensitive }),
    [segments, useTranslation]
  );

  const findAndReplace = useCallback(({ findText, replaceText, caseSensitive = false }) => {
    const result = replaceTextInSegments({ segments, findText, replaceText, useTranslation, caseSensitive });
    if (!result.matchCount) {
      setState(prev => ({ ...prev, status: { message: `No matches found for "${findText}".`, error: false } }));
      return { matchCount: 0, segmentCount: 0 };
    }
    setState(prev => commitUndoableState(prev, {
      segments: replaceTextInSegments({ segments: prev.segments, findText, replaceText, useTranslation, caseSensitive }).segments,
      status: { message: `Replaced ${result.matchCount} occurrence(s) across ${result.segmentCount} segment(s).`, error: false },
    }));
    return { matchCount: result.matchCount, segmentCount: result.segmentCount };
  }, [segments, setState, useTranslation]);

  const attachSegmentVoiceTake = useCallback((segId, clipSpec) => {
    setState(prev => {
      const nextSegments = attachSubtitleClipTake(prev.segments, segId, clipSpec);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const clearSegmentVoiceTakes = useCallback(segId => {
    setState(prev => {
      const nextSegments = clearSubtitleSegmentTakes(prev.segments, segId);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const selectSegmentVoiceTake = useCallback((segId, takeId) => {
    setState(prev => {
      const nextSegments = selectSubtitleSegmentTake(prev.segments, segId, takeId);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const deleteSegmentVoiceTake = useCallback((segId, takeId) => {
    setState(prev => {
      const nextSegments = deleteSubtitleSegmentTake(prev.segments, segId, takeId);
      return nextSegments === prev.segments ? prev : { ...prev, segments: nextSegments };
    });
  }, [setState]);

  const commitHistoryBoundary = useCallback(() => {
    setState(prev => {
      const nextHistory = clearSubtitleHistoryCoalesce(prev.history);
      return nextHistory === prev.history ? prev : { ...prev, history: nextHistory };
    });
  }, [setState]);

  const undo = useCallback(() => {
    if (!stateRef.current.history?.past?.length) return false;
    setState(prev => {
      const res = undoSubtitleHistory(prev.history, {
        segments: prev.segments,
        hasTranslation: prev.hasTranslation,
        translatedLanguage: prev.translatedLanguage,
      });
      if (!res.applied || !res.snapshot) return prev;
      return {
        ...prev,
        segments: res.snapshot.segments,
        hasTranslation: res.snapshot.hasTranslation,
        translatedLanguage: res.snapshot.translatedLanguage,
        history: res.history,
        status: { message: 'Undid last subtitle edit.', error: false },
      };
    });
    return true;
  }, [stateRef, setState]);

  const redo = useCallback(() => {
    if (!stateRef.current.history?.future?.length) return false;
    setState(prev => {
      const res = redoSubtitleHistory(prev.history, {
        segments: prev.segments,
        hasTranslation: prev.hasTranslation,
        translatedLanguage: prev.translatedLanguage,
      });
      if (!res.applied || !res.snapshot) return prev;
      return {
        ...prev,
        segments: res.snapshot.segments,
        hasTranslation: res.snapshot.hasTranslation,
        translatedLanguage: res.snapshot.translatedLanguage,
        history: res.history,
        status: { message: 'Redid subtitle edit.', error: false },
      };
    });
    return true;
  }, [stateRef, setState]);

  return {
    updateSegment,
    dismissStaleTranslation,
    deleteSegment,
    mergeSegmentWithNext,
    splitSegment,
    updateSegmentTiming,
    updateSegmentPause,
    resolveOverlaps,
    extendSegmentToSpeech,
    extendSegmentAndShift,
    shiftSegmentEarlier,
    extendSafeMismatchSegments,
    applySegmentSuggestion,
    dismissSegmentSuggestion,
    countMatches,
    findAndReplace,
    attachSegmentVoiceTake,
    clearSegmentVoiceTakes,
    selectSegmentVoiceTake,
    deleteSegmentVoiceTake,
    commitHistoryBoundary,
    undo,
    redo,
  };
}

/**
 * Coordinates Function 2 (Video -> Subtitles, Editing, Translation, Burn-in, and TTS handoff).
 * Inputs: `{ onStateChange, onNotify, onUnlockSound }`.
 * Outputs: state flags, refs, domain derived tracks, segment editors, and async handlers.
 * Side effects: communicates with `/media_api` and manages browser object URLs.
 * Failure modes: surfaces validation, offline service, and cancellation states cleanly.
 * @param {{ onStateChange?: Function, onNotify?: Function, onUnlockSound?: Function }} [config] - Hook callbacks.
 * @returns {object} Subtitle workspace controller bundle.
 */
export function useVideoSubtitles({ onStateChange, onNotify, onUnlockSound, hidden = false, effectiveTermsRef = null, autoRestoreLatest = true } = {}) {
  const internalTermsRef = useRef([]);
  const activeEffectiveTermsRef = effectiveTermsRef || internalTermsRef;
  const services = useStudioServices();
  const gateway = useMemo(() => resolveSubtitleGateway(services), [services]);
  const [health, refreshHealth, markOnline] = useMediaHealthState(gateway);
  const projectRepository = services?.projectRepository;
  const videoRef = useRef(null);
  const abortRef = useRef(null);
  const [busyMeta, setBusyMeta] = useState(null);
  const [activeSegmentId, setActiveSegmentId] = useState('');
  const [ttsSpeakerId, setTtsSpeakerId] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [transcriptEpoch, setTranscriptEpoch] = useState(0);
  const bumpTranscriptEpoch = useCallback(() => setTranscriptEpoch(n => n + 1), []);
  const [state, setState] = useState({
    videoFile: null,
    videoFileName: null,
    sourceAssetId: null,
    sourceAsset: null,
    sourceMediaStatus: { state: 'empty', message: '' },
    relinkSourceMedia: false,
    sourceMediaChanged: false,
    videoUrl: '',
    isAudioOnly: false,
    hasAudioStream: true,
    jobId: '',
    detectedLanguage: '',
    videoSize: null,
    segments: [],
    hasTranslation: false,
    translatedLanguage: '',
    speakerNames: {},
    terminology: createEmptyProjectTerminology(),
    exportHistory: [],
    history: createEmptySubtitleHistory(),
    projectId: '',
    projectTitle: '',
    revision: 1,
    projectsReady: false,
    options: DEFAULT_OPTIONS,
    busyAction: '',
    status: { message: '', error: false },
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const sourceMediaEpochRef = useRef(0);
  const sourceUploadRef = useRef(null);
  const prepareMediaReplacementRef = useRef(async () => true);
  const autosaveRef = useRef(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    sourceMediaEpochRef.current += 1;
  }, []);
  useEffect(() => () => revokeUrl(state.videoUrl), [state.videoUrl]);

  useEffect(() => {
    onStateChange?.({ busy: Boolean(state.busyAction), hasVideo: Boolean(state.videoFile || state.segments.length) });
  }, [state.busyAction, state.videoFile, state.segments.length, onStateChange]);

  const targetLanguageMeta = useMemo(
    () => resolveTargetLanguageMeta(state.options.targetLanguage),
    [state.options.targetLanguage]
  );
  const translatedLanguageMeta = useMemo(
    () => resolveTargetLanguageMeta(state.translatedLanguage || state.options.targetLanguage),
    [state.translatedLanguage, state.options.targetLanguage]
  );
  const activeSourceLanguage = state.detectedLanguage && state.detectedLanguage !== 'auto'
    ? state.detectedLanguage
    : state.options.sourceLanguage;
  const canTranslate = !isSameSubtitleLanguage(activeSourceLanguage, state.options.targetLanguage);

  const { hasTranslated: hasTranslation, bilingual, useTranslation } = resolveTranslationFlags(
    state.hasTranslation,
    state.options.previewMode
  );
  const hasSubtitleText = useMemo(
    () => state.segments.some(seg => Boolean(pickSegmentText(seg, useTranslation, bilingual))),
    [state.segments, useTranslation, bilingual]
  );
  const speakersKey = collectUniqueSpeakers(state.segments).join('\0');
  const speakers = useMemo(() => (speakersKey ? speakersKey.split('\0') : []), [speakersKey]);
  const effectiveIncludeSpeaker = Boolean(state.options.includeSpeaker && (state.options.detectSpeakers || speakers.length > 1));
  useEffect(() => {
    if (ttsSpeakerId && !speakers.includes(ttsSpeakerId)) setTtsSpeakerId('');
  }, [speakers, ttsSpeakerId]);

  const effectiveSourceLang = activeSourceLanguage && activeSourceLanguage !== 'auto' ? activeSourceLanguage : '';
  const previewLanguageMeta = resolvePresetLanguageInfo({
    useTranslation,
    bilingual,
    detectedLanguage: effectiveSourceLang,
    translatedLanguage: state.translatedLanguage,
    selectedTargetLanguage: state.options.targetLanguage,
  });

  const vttUrl = useVttPreviewUrl({
    segments: state.segments,
    speakerNames: state.speakerNames,
    includeSpeaker: effectiveIncludeSpeaker,
    useTranslation,
    bilingual,
    hasSubtitleText,
    language: previewLanguageMeta.bcp47,
  });

  const selectVideoFile = useCallback(async file => {
    if (!file) return { accepted: false, relinked: false };
    if (!ALLOWED_EXT_PATTERN.test(file.name || '') && !String(file.type || '').startsWith('video/') && !String(file.type || '').startsWith('audio/')) {
      const msg = 'Choose a valid video or audio file (.mp4, .mov, .mkv, .webm, .wav, .mp3).';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      onNotify?.({ kind: 'error', title: 'Unsupported file', message: msg });
      return { accepted: false, relinked: false };
    }
    if (file.size > MAX_CLIENT_VIDEO_BYTES) {
      const msg = 'Media exceeds the 500 MB local processing cap.';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      onNotify?.({ kind: 'error', title: 'File too large', message: msg });
      return { accepted: false, relinked: false };
    }

    const current = stateRef.current;
    if (current.videoFile === file) return { accepted: true, relinked: false };
    const hadExistingWork = Boolean(
      current.projectId
      || current.videoFile
      || current.videoFileName
      || current.sourceAssetId
      || current.segments.length
      || current.exportHistory.length
    );
    const startingEpoch = sourceMediaEpochRef.current;
    const isRelinkingMissingSource = Boolean(
      !current.videoFile
      && (current.projectId || current.videoFileName || current.segments.length)
    );
    if (hadExistingWork) {
      stateRef.current = { ...current, busyAction: 'preserving-media' };
      setState(prev => ({ ...prev, busyAction: 'preserving-media' }));
      try {
        const preserved = await prepareMediaReplacementRef.current({
          allowMissingSource: isRelinkingMissingSource,
        });
        if (preserved === false) {
          throw new Error('The current subtitle project could not be saved with its source media. The selected file was not opened.');
        }
        if (
          sourceMediaEpochRef.current !== startingEpoch
          || stateRef.current.videoFile !== current.videoFile
        ) {
          return { accepted: false, relinked: false };
        }
      } catch (error) {
        const message = error?.message || 'The current subtitle project could not be saved. The selected file was not opened.';
        setState(prev => ({
          ...prev,
          busyAction: '',
          sourceMediaStatus: { state: 'error', message },
          status: { message, error: true },
        }));
        onNotify?.({ kind: 'error', title: 'Media was not replaced', message });
        return { accepted: false, relinked: false };
      } finally {
        if (sourceMediaEpochRef.current === startingEpoch && stateRef.current.busyAction === 'preserving-media') {
          stateRef.current = { ...stateRef.current, busyAction: '' };
          setState(prev => prev.busyAction === 'preserving-media' ? { ...prev, busyAction: '' } : prev);
        }
      }
    }

    const cur = stateRef.current;
    const knownSourceName = cur.videoFileName || cur.sourceAsset?.fileName || '';
    const isReattachingMedia = Boolean(
      !cur.sourceMediaChanged
      &&
      !cur.videoFile
      && (cur.projectId || cur.videoFileName || cur.sourceAssetId || cur.segments.length)
      && knownSourceName
      && knownSourceName === file.name
    );
    const isExpiredSessionRelink = Boolean(
      !cur.sourceMediaChanged
      &&
      cur.relinkSourceMedia
      && cur.videoFile
      && knownSourceName
      && knownSourceName === file.name
    );
    const relinkSourceMedia = isReattachingMedia || isExpiredSessionRelink;
    const keepExistingWork = Boolean(
      cur.projectId
      || cur.videoFile
      || cur.videoFileName
      || cur.sourceAssetId
      || cur.segments.length
      || cur.exportHistory.length
    );
    sourceMediaEpochRef.current += 1;
    sourceUploadRef.current = null;
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    const nextUrl = typeof URL !== 'undefined' ? URL.createObjectURL(file) : '';
    const audioOnly = isAudioOnlyFile(file);
    setBusyMeta(null);
    setActiveSegmentId('');
    setTtsSpeakerId('');
    setCurrentTime(0);
    setMediaDuration(0);
    setState(prev => {
      return {
        ...prev,
        videoFile: file,
        videoFileName: file.name || null,
        sourceAssetId: null,
        sourceAsset: null,
        sourceMediaStatus: { state: 'saving', message: 'Media is ready locally. Saving a durable copy for this project…' },
        relinkSourceMedia,
        sourceMediaChanged: keepExistingWork && !relinkSourceMedia,
        videoUrl: nextUrl,
        isAudioOnly: audioOnly,
        hasAudioStream: true,
        jobId: '',
        detectedLanguage: prev.detectedLanguage,
        videoSize: null,
        segments: prev.segments,
        hasTranslation: prev.hasTranslation,
        translatedLanguage: prev.translatedLanguage,
        speakerNames: prev.speakerNames,
        exportHistory: prev.exportHistory,
        history: prev.history,
        busyAction: '',
        options: prev.options,
        status: {
          message: keepExistingWork
            ? `Loaded ${file.name}. Existing subtitle text, translations, timing, speakers, takes and export history were kept; review them against this source.`
            : `Loaded ${file.name}. Ready to generate or import subtitles.`,
          error: false,
        },
      };
    });
    return { accepted: true, relinked: isReattachingMedia, preservedWork: keepExistingWork };
  }, [onNotify]);

  const importSubtitleFile = useCallback(async file => {
    try {
      if (!file || typeof file.text !== 'function') {
        throw new ValidationError('Choose a readable .srt or .vtt subtitle file.', 'file', 'INVALID_SUBTITLE_FILE');
      }
      if (Number.isFinite(file.size) && file.size > MAX_SUBTITLE_FILE_BYTES) {
        throw new ValidationError('Subtitle files must be 2 MB or smaller.', 'file', 'SUBTITLE_FILE_TOO_LARGE');
      }
      const parsed = parseSubtitleFileText(await file.text(), file.name);
      const speakerNames = {};
      const segments = parsed.map(({ speakerName, ...segment }) => {
        if (speakerName) speakerNames[segment.speakerId] = speakerName;
        return segment;
      });
      setActiveSegmentId('');
      setTtsSpeakerId('');
      bumpTranscriptEpoch();
      setState(prev => ({
        ...prev,
        isAudioOnly: prev.videoFile ? prev.isAudioOnly : false,
        jobId: prev.videoFile ? prev.jobId : '',
        detectedLanguage: '',
        videoSize: prev.videoFile ? prev.videoSize : null,
        segments,
        hasTranslation: false,
        translatedLanguage: '',
        speakerNames,
        history: createEmptySubtitleHistory(),
        options: { ...prev.options, previewMode: 'original', spillApprovals: DEFAULT_OPTIONS.spillApprovals },
        status: { message: `Imported ${segments.length} subtitle cues from ${file.name}.`, error: false },
      }));
      onNotify?.({
        kind: 'success',
        title: 'Subtitles imported',
        message: `Imported ${segments.length} cues. Translate, edit, or generate voice per frame.`,
      });
      return true;
    } catch (error) {
      const message = error?.message || 'Could not import subtitle file.';
      services?.logger?.error?.('useVideoSubtitles.importSubtitleFile', error, { fileName: file?.name });
      setState(prev => ({ ...prev, status: { message, error: true } }));
      onNotify?.({ kind: 'error', title: 'Subtitle import failed', message });
      return false;
    }
  }, [onNotify, services, bumpTranscriptEpoch]);

  const clearWorkspace = useCallback(() => {
    sourceMediaEpochRef.current += 1;
    sourceUploadRef.current = null;
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setBusyMeta(null);
    setActiveSegmentId('');
    setTtsSpeakerId('');
    setCurrentTime(0);
    setMediaDuration(0);
    bumpTranscriptEpoch();
    setState(prev => ({
      ...prev,
      videoFile: null,
      videoFileName: null,
      sourceAssetId: null,
      sourceAsset: null,
      sourceMediaStatus: { state: 'empty', message: '' },
      relinkSourceMedia: false,
      sourceMediaChanged: false,
      videoUrl: '',
      isAudioOnly: false,
      hasAudioStream: true,
      jobId: '',
      detectedLanguage: '',
      videoSize: null,
      segments: [],
      hasTranslation: false,
      translatedLanguage: '',
      speakerNames: {},
      terminology: createEmptyProjectTerminology(),
      exportHistory: [],
      history: createEmptySubtitleHistory(),
      projectId: '',
      projectTitle: '',
      revision: 1,
      busyAction: '',
      options: { ...prev.options, spillApprovals: DEFAULT_OPTIONS.spillApprovals },
      status: { message: '', error: false },
    }));
  }, [bumpTranscriptEpoch]);

  const updateOption = useCallback((key, value) => {
    setState(prev => {
      const next = { ...prev.options, [key]: value };
      if (key === 'sourceLanguage') {
        const isKhmer = value === 'km';
        const wasKhmer = prev.options.sourceLanguage === 'km';
        const desiredTarget = (wasKhmer && !isKhmer && !prev.options.translateToKhmer)
          ? DEFAULT_KHMER_TARGET
          : prev.options.targetLanguage;
        next.targetLanguage = pickDefaultTargetLanguage(value, desiredTarget);
        next.translateToKhmer = !isKhmer;
        next.previewMode = isKhmer ? 'original' : 'translated';
      } else if (key === 'targetLanguage') {
        next.targetLanguage = normalizeTargetLanguageCode(value);
      } else if (key === 'translateToKhmer') {
        next.previewMode = value ? 'translated' : 'original';
      } else if (key === 'detectSpeakers' && !value && collectUniqueSpeakers(prev.segments).length <= 1) {
        next.includeSpeaker = false;
      }
      return { ...prev, options: next };
    });
  }, []);

  const updateSubtitleStyle = useCallback((key, value) => {
    setState(prev => ({
      ...prev,
      options: { ...prev.options, subtitleStyle: { ...prev.options.subtitleStyle, [key]: value } },
    }));
  }, []);

  const applySubtitleStylePreset = useCallback(style => {
    if (!style || typeof style !== 'object') return;
    setState(prev => ({
      ...prev,
      options: { ...prev.options, subtitleStyle: { ...prev.options.subtitleStyle, ...style } },
    }));
  }, []);

  const updateSpeakerName = useCallback((speakerId, name) => {
    setState(prev => ({ ...prev, speakerNames: { ...prev.speakerNames, [speakerId]: name } }));
  }, []);

  const seekToSegment = useCallback((seconds, segmentId) => {
    const el = videoRef.current;
    if (!Number.isFinite(seconds)) return;
    const safeSec = Math.max(0, seconds);
    if (el) {
      el.currentTime = safeSec;
      void el.play?.().catch(err => services?.logger?.debug?.('useVideoSubtitles.seekToSegment', err?.message || 'Playback skipped'));
    }
    setCurrentTime(safeSec);
    const targetId = segmentId || findActiveSegmentId(state.segments, safeSec);
    if (targetId) setActiveSegmentId(targetId);
  }, [services, state.segments]);

  const seekToTime = useCallback(seconds => {
    const el = videoRef.current;
    if (!Number.isFinite(seconds)) return;
    const safeSec = Math.max(0, seconds);
    if (el) el.currentTime = safeSec;
    setCurrentTime(safeSec);
    const nextId = findActiveSegmentId(state.segments, safeSec);
    setActiveSegmentId(prev => (prev === nextId ? prev : nextId));
  }, [state.segments]);

  const handleVideoMetadata = useCallback(videoEl => {
    const width = Number(videoEl?.videoWidth) || 0;
    const height = Number(videoEl?.videoHeight) || 0;
    const dur = Number(videoEl?.duration);
    if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
    if (width <= 0 || height <= 0) return;
    setState(prev => ({ ...prev, videoSize: { width, height } }));
  }, []);

  const handleVideoTimeUpdate = useCallback((currTime, dur) => {
    if (Number.isFinite(currTime)) {
      setCurrentTime(currTime);
      const nextId = findActiveSegmentId(state.segments, currTime);
      setActiveSegmentId(prev => (prev === nextId ? prev : nextId));
    }
    if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
  }, [state.segments]);

  const recordExportHistory = useCallback((presetId, spec = {}) => {
    setState(prev => ({
      ...prev,
      exportHistory: recordPresetExport(prev.exportHistory, presetId, spec),
    }));
  }, []);

  const exportFile = useCallback((format, overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    const sourceLang = (state.detectedLanguage && state.detectedLanguage !== 'auto')
      ? state.detectedLanguage
      : (state.options.sourceLanguage && state.options.sourceLanguage !== 'auto' ? state.options.sourceLanguage : '');
    const langInfo = resolvePresetLanguageInfo({
      languageMode: overrides?.languageMode,
      useTranslation: overrides?.useTranslation ?? useTranslation,
      bilingual: overrides?.bilingual ?? bilingual,
      detectedLanguage: sourceLang,
      translatedLanguage: state.translatedLanguage,
      selectedTargetLanguage: state.options.targetLanguage,
    });
    const includeSpeaker = overrides?.includeSpeaker ?? effectiveIncludeSpeaker;
    if (!state.hasTranslation && (langInfo.useTranslation || langInfo.bilingual) && !hasAnyTranslatedText(state.segments)) {
      const msg = 'Translate at least one subtitle cue before exporting translated or bilingual subtitles.';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      if (throwOnError) throw new ValidationError(msg, 'languageMode', 'MISSING_TRANSLATION_CUES');
      return false;
    }
    const hasExportableText = state.segments.some(seg => Boolean(pickSegmentText(seg, langInfo.useTranslation, langInfo.bilingual)));
    if (!hasExportableText) {
      const msg = 'No subtitle text to export.';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      if (throwOnError) throw new Error(msg);
      return false;
    }
    const spec = {
      segments: state.segments,
      speakerNames: state.speakerNames,
      includeSpeaker,
      useTranslation: langInfo.useTranslation,
      bilingual: langInfo.bilingual,
      language: langInfo.bcp47,
    };
    const presetMap = { srt: EXPORT_PRESET_IDS.SUBTITLE_SRT, vtt: EXPORT_PRESET_IDS.SUBTITLE_VTT, txt: EXPORT_PRESET_IDS.SUBTITLE_TXT };
    const presetId = presetMap[format] || EXPORT_PRESET_IDS.SUBTITLE_TXT;
    const fallbackName = state.videoFile?.name || state.videoFileName || resolveExportFilenameStem({ projectTitle: state.projectTitle, fallback: 'video' });
    const filenameOverride = overrides?.filename || (
      overrides && (overrides.filenameStem || overrides.includeLanguageSuffix)
        ? formatPresetFilename(presetId, {
            filenameStem: overrides.filenameStem,
            videoFileName: state.videoFile?.name || state.videoFileName,
            projectTitle: state.projectTitle,
            languageCode: langInfo.bcp47,
            includeLanguageSuffix: Boolean(overrides.includeLanguageSuffix),
          })
        : ''
    );
    const payload = buildExportPayload(format, state.videoFile, spec, { fallbackName, filenameOverride });
    if (!payload.data) {
      const msg = 'No subtitle text to export.';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      if (throwOnError) throw new Error(msg);
      return false;
    }
    downloadBlobOrText(payload);
    const durationSeconds = state.segments.reduce((m, seg) => Math.max(m, Number(seg?.end) || 0), 0);
    setState(prev => ({
      ...prev,
      exportHistory: recordPresetExport(prev.exportHistory, presetId, {
        filename: payload.filename,
        durationSeconds: durationSeconds || null,
        languageCode: langInfo.bcp47,
        languageLabel: langInfo.label,
      }),
      status: { message: `Exported ${payload.filename}.`, error: false },
    }));
    return true;
  }, [
    state.segments,
    state.speakerNames,
    state.videoFile,
    state.videoFileName,
    state.projectTitle,
    state.detectedLanguage,
    state.translatedLanguage,
    state.options.sourceLanguage,
    state.options.targetLanguage,
    effectiveIncludeSpeaker,
    useTranslation,
    bilingual,
  ]);

  const copyDialogue = useCallback(async () => {
    const text = buildDialogueText({
      segments: state.segments,
      speakerNames: state.speakerNames,
      includeTimestamps: true,
      useTranslation,
      includeSpeaker: effectiveIncludeSpeaker,
      bilingual,
    });
    if (!text) {
      setState(prev => ({ ...prev, status: { message: 'No subtitle text to copy.', error: true } }));
      return;
    }
    try {
      await globalThis.navigator?.clipboard?.writeText(text);
      setState(prev => ({ ...prev, status: { message: 'Copied speaker dialogue script to clipboard.', error: false } }));
    } catch (err) {
      services?.logger?.debug?.('useVideoSubtitles.copyDialogue', err?.message || 'Clipboard write failed');
      setState(prev => ({ ...prev, status: { message: 'Could not copy automatically. Download .txt instead.', error: true } }));
    }
  }, [state.segments, state.speakerNames, effectiveIncludeSpeaker, useTranslation, bilingual, services]);

  const setStatus = useCallback(status => {
    setState(prev => ({ ...prev, status }));
  }, []);

  const clearExpiredJobId = useCallback(() => {
    setState(prev => (
      prev.jobId
        ? {
          ...prev,
          jobId: '',
          relinkSourceMedia: Boolean(prev.segments.length && prev.videoFile && !prev.sourceMediaChanged),
        }
        : prev
    ));
  }, []);

  const hydrateSourceMediaAsset = useCallback(async ({ projectId, assetId, epoch, snapshot }) => {
    const isCurrent = () => (
      sourceMediaEpochRef.current === epoch
      && stateRef.current.projectId === projectId
      && stateRef.current.sourceAssetId === assetId
    );
    const setRestoreState = next => {
      if (!isCurrent()) return;
      const updated = { ...stateRef.current, ...next };
      stateRef.current = updated;
      setState(prev => (
        prev.projectId === projectId && prev.sourceAssetId === assetId
          ? { ...prev, ...next }
          : prev
      ));
    };

    try {
      const assetRepository = services?.assetRepository;
      if (typeof assetRepository?.getAssetBinary !== 'function') {
        throw new Error('Media storage is unavailable. Re-link the source file or try again when storage is ready.');
      }
      const binary = await assetRepository.getAssetBinary(assetId);
      if (!isCurrent()) return false;
      if (!binary) {
        const message = 'Saved source media is missing. Re-link the original file to preview or process it; subtitle text exports remain available.';
        setRestoreState({
          sourceMediaStatus: { state: 'missing', message },
          status: { message, error: true },
        });
        return false;
      }

      const file = createSourceMediaFile(binary, snapshot);
      const videoUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
      if (!isCurrent()) {
        revokeUrl(videoUrl);
        return false;
      }
      setRestoreState({
        videoFile: file,
        videoFileName: file.name || snapshot?.payload?.videoFileName || null,
        videoUrl,
        isAudioOnly: isAudioOnlyFile(file),
        hasAudioStream: true,
        sourceMediaStatus: {
          state: 'ready',
          message: `Restored ${file.name || 'saved media'} from project storage.`,
        },
        status: { message: `Source media restored: ${file.name || 'saved media'}.`, error: false },
      });
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      const message = error?.message || 'Saved source media could not be restored. Retry or re-link the original file.';
      services?.logger?.warn?.('useVideoSubtitles.restoreSourceMedia', message, { projectId, assetId });
      setRestoreState({
        sourceMediaStatus: { state: 'error', message },
        status: { message, error: true },
      });
      return false;
    }
  }, [services]);

  const retrySourceMediaRestore = useCallback(async () => {
    const current = stateRef.current;
    if (!current.sourceAssetId) {
      const message = 'This project has no saved source-media asset. Choose the original video or audio file to re-link it.';
      setState(prev => ({
        ...prev,
        sourceMediaStatus: { state: 'missing', message },
        status: { message, error: true },
      }));
      return false;
    }
    const epoch = ++sourceMediaEpochRef.current;
    const snapshot = {
      id: current.projectId,
      sourceAssetId: current.sourceAssetId,
      sourceAsset: current.sourceAsset,
      payload: { videoFileName: current.videoFileName },
    };
    setState(prev => ({
      ...prev,
      sourceMediaStatus: { state: 'restoring', message: 'Restoring saved source media…' },
    }));
    return hydrateSourceMediaAsset({
      projectId: current.projectId,
      assetId: current.sourceAssetId,
      epoch,
      snapshot,
    });
  }, [hydrateSourceMediaAsset]);

  const loadProjectFromSnapshot = useCallback(snapshot => {
    if (!snapshot) return;
    const isSubtitleType = snapshot.kind === 'subtitle' || snapshot.type === 'subtitles' || snapshot.type === 'dubbing';
    if (!isSubtitleType) return;
    const payload = snapshot.payload || {};
    const title = snapshot.title || snapshot.name || 'Untitled project';
    const snapshotDuration = Number(payload.mediaDuration);
    const projectId = snapshot.id || '';
    const sourceAssetId = snapshot.sourceAssetId || snapshot.sourceAsset?.id || null;
    const videoFileName = typeof payload.videoFileName === 'string' ? payload.videoFileName : null;
    const epoch = ++sourceMediaEpochRef.current;
    sourceUploadRef.current = null;
    const activeTask = abortRef.current;
    abortRef.current = null;
    activeTask?.abort();
    setBusyMeta(null);
    setActiveSegmentId('');
    setCurrentTime(0);
    setMediaDuration(Number.isFinite(snapshotDuration) && snapshotDuration > 0 ? snapshotDuration : 0);
    bumpTranscriptEpoch();
    const nextState = {
      ...stateRef.current,
      projectId,
      projectTitle: title,
      revision: snapshot.revision || 1,
      sourceAssetId,
      sourceAsset: snapshot.sourceAsset || null,
      videoFile: null,
      videoFileName,
      videoUrl: '',
      isAudioOnly: snapshot.sourceAsset?.kind === 'audio',
      hasAudioStream: true,
      jobId: '',
      relinkSourceMedia: Boolean(
        sourceAssetId
        && (payload.segments?.length || snapshot.segments?.length)
        && !payload.sourceReviewRequired
      ),
      sourceMediaChanged: Boolean(payload.sourceReviewRequired),
      busyAction: '',
      detectedLanguage: payload.detectedLanguage || '',
      segments: Array.isArray(payload.segments) ? payload.segments : (Array.isArray(snapshot.segments) ? snapshot.segments : []),
      hasTranslation: Boolean(payload.hasTranslation),
      translatedLanguage: payload.translatedLanguage || '',
      speakerNames: typeof payload.speakerNames === 'object' && payload.speakerNames ? payload.speakerNames : {},
      terminology: normalizeProjectTerminology(snapshot.terminology ?? payload.terminology ?? payload.subtitleOptions?.terminology),
      exportHistory: normalizeExportHistory(snapshot.exportHistory ?? payload.exportHistory ?? payload.subtitleOptions?.exportHistory),
      history: createEmptySubtitleHistory(),
      options: normalizeRestoredSubtitleOptions(payload.subtitleOptions, stateRef.current.options),
      sourceMediaStatus: sourceAssetId
        ? { state: 'restoring', message: 'Restoring saved source media…' }
        : videoFileName
          ? { state: 'missing', message: 'This project has no durable source-media asset. Re-link the original file to preview or process it.' }
          : { state: 'empty', message: '' },
      status: {
        message: sourceAssetId
          ? `Project loaded: ${title}. Restoring its saved media…`
          : `Project loaded: ${title}`,
        error: false,
      },
    };
    stateRef.current = nextState;
    setState(nextState);
    if (sourceAssetId) {
      void hydrateSourceMediaAsset({ projectId, assetId: sourceAssetId, epoch, snapshot });
    }
  }, [bumpTranscriptEpoch, hydrateSourceMediaAsset]);

  const applyExternalProjectUpdate = useCallback(snapshot => {
    if (!snapshot) return;
    const isSubtitleType = snapshot.kind === 'subtitle' || snapshot.type === 'subtitles' || snapshot.type === 'dubbing';
    if (!isSubtitleType) return;
    const payload = snapshot.payload || {};
    const nextSegments = Array.isArray(payload.segments)
      ? payload.segments
      : (Array.isArray(snapshot.segments) ? snapshot.segments : null);
    setState(prev => {
      const rawOpts = typeof payload.subtitleOptions === 'object' && payload.subtitleOptions ? payload.subtitleOptions : null;
      return {
        ...prev,
        revision: snapshot.revision || prev.revision,
        detectedLanguage: payload.detectedLanguage || prev.detectedLanguage,
        segments: nextSegments ?? prev.segments,
        hasTranslation: payload.hasTranslation !== undefined ? Boolean(payload.hasTranslation) : prev.hasTranslation,
        translatedLanguage: payload.translatedLanguage || prev.translatedLanguage,
        sourceMediaChanged: payload.sourceReviewRequired !== undefined
          ? Boolean(payload.sourceReviewRequired)
          : prev.sourceMediaChanged,
        speakerNames: typeof payload.speakerNames === 'object' && payload.speakerNames ? payload.speakerNames : prev.speakerNames,
        history: nextSegments !== null ? createEmptySubtitleHistory() : prev.history,
        options: rawOpts ? normalizeRestoredSubtitleOptions(rawOpts, prev.options) : prev.options,
        terminology: snapshot.terminology !== undefined || payload.terminology !== undefined
          ? normalizeProjectTerminology(snapshot.terminology ?? payload.terminology ?? payload.subtitleOptions?.terminology)
          : prev.terminology,
        exportHistory: snapshot.exportHistory !== undefined || payload.exportHistory !== undefined
          ? normalizeExportHistory(snapshot.exportHistory ?? payload.exportHistory ?? payload.subtitleOptions?.exportHistory)
          : prev.exportHistory,
      };
    });
  }, []);

  useEffect(() => {
    if (!autoRestoreLatest || !projectRepository) {
      setState(prev => ({ ...prev, projectsReady: true }));
      return undefined;
    }
    let active = true;
    const restoreLatestProject = async () => {
      try {
        const page = await projectRepository.listProjects({ limit: 50, offset: 0 });
        const latest = page.items.find(project => project.kind === 'subtitle');
        if (latest) {
          const snapshot = await projectRepository.getProject(latest.id);
          const current = stateRef.current;
          const hasLocalWork = Boolean(current.projectId || current.videoFile || current.segments.length);
          if (active && snapshot && !hasLocalWork) loadProjectFromSnapshot(snapshot);
        }
      } catch (error) {
        services?.logger?.error?.('useVideoSubtitles.restoreProject', error);
      } finally {
        if (active) setState(prev => ({ ...prev, projectsReady: true }));
      }
    };
    void restoreLatestProject();
    return () => { active = false; };
  }, [autoRestoreLatest, projectRepository, loadProjectFromSnapshot, services]);

  const buildProjectSnapshot = useCallback(() => {
    const current = stateRef.current;
    return createSubtitleProjectSnapshot({
      id: current.projectId || undefined,
      title: current.projectTitle || current.videoFileName || current.videoFile?.name || 'Untitled project',
      videoFileName: current.videoFileName || current.videoFile?.name || null,
      sourceAssetId: current.sourceAssetId || null,
      sourceAsset: current.sourceAsset || null,
      mediaDuration: Number.isFinite(Number(mediaDuration)) && Number(mediaDuration) > 0 ? Number(mediaDuration) : undefined,
      segments: current.segments,
      speakerNames: current.speakerNames,
      subtitleOptions: current.options,
      detectedLanguage: current.detectedLanguage,
      translatedLanguage: current.translatedLanguage,
      hasTranslation: current.hasTranslation,
      sourceReviewRequired: current.sourceMediaChanged,
      terminology: current.terminology,
      exportHistory: current.exportHistory,
    });
  }, [mediaDuration]);

  const ensureSourceMediaPersisted = useCallback(async ({
    markDirty = true,
    requireAvailable = false,
  } = {}) => {
    const current = stateRef.current;
    if (current.sourceAssetId || !current.videoFile) {
      if (requireAvailable && current.videoFileName && !current.sourceAssetId && !current.videoFile) {
        const message = 'The saved source file is unavailable and has no durable asset. Re-link it before replacing or resetting this project.';
        setState(prev => ({
          ...prev,
          sourceMediaStatus: { state: 'missing', message },
          status: { message, error: true },
        }));
        throw new Error(message);
      }
      return true;
    }

    const file = current.videoFile;
    const projectId = current.projectId || null;
    const epoch = sourceMediaEpochRef.current;
    const inFlight = sourceUploadRef.current;
    let uploadPromise;
    if (inFlight?.file === file && inFlight.projectId === projectId && inFlight.epoch === epoch) {
      uploadPromise = inFlight.promise;
    } else {
      const upload = uploadSubtitleSourceMedia({
        file,
        assetRepository: services?.assetRepository,
        projectId,
      }).then(sourceAsset => {
        const latest = stateRef.current;
        if (
          sourceMediaEpochRef.current !== epoch
          || latest.projectId !== (projectId || '')
          || latest.videoFile !== file
        ) {
          return false;
        }
        const updated = {
          ...latest,
          sourceAssetId: sourceAsset.id,
          sourceAsset,
          sourceMediaStatus: {
            state: 'ready',
            message: `Source media saved to project storage: ${sourceAsset.fileName}.`,
          },
          status: { message: `Source media saved: ${sourceAsset.fileName}.`, error: false },
        };
        stateRef.current = updated;
        setState(prev => (
          prev.projectId === (projectId || '') && prev.videoFile === file
            ? {
              ...prev,
              sourceAssetId: sourceAsset.id,
              sourceAsset,
              sourceMediaStatus: updated.sourceMediaStatus,
              status: updated.status,
            }
            : prev
        ));
        return true;
      }).catch(error => {
        const latest = stateRef.current;
        if (
          sourceMediaEpochRef.current === epoch
          && latest.projectId === (projectId || '')
          && latest.videoFile === file
        ) {
          const message = error?.message || 'Source media could not be saved. Retry before leaving or replacing this project.';
          const updated = {
            ...latest,
            sourceMediaStatus: { state: 'error', message },
            status: { message, error: true },
          };
          stateRef.current = updated;
          setState(prev => (
            prev.projectId === (projectId || '') && prev.videoFile === file
              ? { ...prev, sourceMediaStatus: updated.sourceMediaStatus, status: updated.status }
              : prev
          ));
        }
        throw error;
      }).finally(() => {
        if (sourceUploadRef.current?.promise === uploadPromise) sourceUploadRef.current = null;
      });
      uploadPromise = upload;
      sourceUploadRef.current = { file, projectId, epoch, promise: uploadPromise };
      const latest = {
        ...stateRef.current,
        sourceMediaStatus: { state: 'saving', message: 'Saving a durable copy of the source media…' },
      };
      stateRef.current = latest;
      setState(prev => (
        prev.projectId === (projectId || '') && prev.videoFile === file
          ? { ...prev, sourceMediaStatus: latest.sourceMediaStatus }
          : prev
      ));
    }

    const persisted = await uploadPromise;
    if (!persisted) return false;
    if (markDirty) autosaveRef.current?.markDirty?.();
    return true;
  }, [services]);

  const buildSnapshot = useCallback(() => {
    const current = stateRef.current;
    if (!current.projectId && !current.videoFileName && !current.videoFile && !current.segments.length && !current.sourceAssetId) return null;
    return buildProjectSnapshot();
  }, [buildProjectSnapshot]);

  const autosave = useProjectAutosave({
    projectId: state.projectId,
    initialRevision: state.revision || 1,
    buildSnapshot,
    enabled: Boolean(state.projectsReady),
    debounceMs: 1500,
    workspace: 'subtitles',
    deps: [
      state.segments,
      state.videoFileName,
      state.sourceAssetId,
      state.sourceAsset,
      state.sourceMediaChanged,
      mediaDuration,
      state.speakerNames,
      state.options,
      state.projectTitle,
      state.detectedLanguage,
      state.translatedLanguage,
      state.terminology,
      state.exportHistory,
    ],
    hidden,
    projectRepository,
    logger: services?.logger,
    beforeSave: () => ensureSourceMediaPersisted({ markDirty: false }),
    onSaveSuccess: saved => {
      const nextId = saved?.id;
      const nextTitle = saved?.title || state.projectTitle || buildSnapshot()?.title;
      const nextRev = saved?.revision;
      setState(prev => ({
        ...prev,
        ...(nextId && !prev.projectId ? { projectId: nextId, projectTitle: nextTitle } : {}),
        ...(nextRev ? { revision: nextRev } : {}),
      }));
    },
    onConflict: () => {
      onNotify?.({
        kind: 'warning',
        title: 'Project Conflict',
        message: 'This subtitle project was modified in another session. Unsaved edits remain in memory.',
      });
    },
  });
  autosaveRef.current = autosave;
  prepareMediaReplacementRef.current = async ({ allowMissingSource = false } = {}) => {
    const persisted = await ensureSourceMediaPersisted({
      markDirty: false,
      requireAvailable: !allowMissingSource,
    });
    if (!persisted) return false;
    autosaveRef.current?.markDirty?.();
    return autosaveRef.current?.flush?.() ?? true;
  };

  const handleRestoreDraft = useCallback(snapshot => {
    autosave.resetProject(snapshot?.id || '', snapshot?.revision || 1);
    loadProjectFromSnapshot(snapshot);
    autosave.markDirty();
  }, [autosave, loadProjectFromSnapshot]);

  const currentProjectSnapshot = useMemo(() => ({
    id: state.projectId,
    title: state.projectTitle,
    revision: state.revision || 1,
    sourceAssetId: state.sourceAssetId || null,
    sourceAsset: state.sourceAsset || null,
    segments: state.segments,
    terminology: state.terminology,
    exportHistory: state.exportHistory,
      payload: {
        segments: state.segments,
        videoFileName: state.videoFileName,
        sourceReviewRequired: Boolean(state.sourceMediaChanged),
        speakerNames: state.speakerNames,
      subtitleOptions: state.options,
      terminology: state.terminology,
      exportHistory: state.exportHistory,
    },
  }), [state.projectId, state.projectTitle, state.revision, state.sourceAssetId, state.sourceAsset, state.segments, state.videoFileName, state.speakerNames, state.options, state.terminology, state.exportHistory, state.sourceMediaChanged]);

  const recovery = useProjectRecovery({
    projectId: state.projectId,
    workspace: 'subtitles',
    currentProject: currentProjectSnapshot,
    onRestoreDraft: handleRestoreDraft,
    onProjectUpdated: loadProjectFromSnapshot,
    projectRepository,
    assetRepository: services?.assetRepository,
    logger: services?.logger,
    onNotify,
  });

  const preserveSourceMediaForNewProject = useCallback(async () => {
    const persisted = await ensureSourceMediaPersisted({ markDirty: false, requireAvailable: true });
    if (!persisted) return false;
    return true;
  }, [ensureSourceMediaPersisted]);

  const confirmSourceMediaReview = useCallback(() => {
    const current = stateRef.current;
    if (!current.sourceMediaChanged) return true;
    const next = {
      ...current,
      sourceMediaChanged: false,
      relinkSourceMedia: Boolean(current.videoFile && current.segments.length && !current.jobId),
      status: { message: 'Existing subtitles were reviewed for the current media source.', error: false },
    };
    stateRef.current = next;
    setState(prev => (
      prev.projectId === current.projectId && prev.videoFile === current.videoFile
        ? {
          ...prev,
          sourceMediaChanged: false,
          relinkSourceMedia: next.relinkSourceMedia,
          status: next.status,
        }
        : prev
    ));
    autosaveRef.current?.markDirty?.();
    return true;
  }, []);

  const prepareForProjectTransition = useCallback(async () => {
    const current = stateRef.current;
    const hasWork = Boolean(
      current.projectId
      || current.videoFile
      || current.videoFileName
      || current.sourceAssetId
      || current.segments.length
      || current.exportHistory.length
    );
    if (!hasWork) return true;
    const persisted = await ensureSourceMediaPersisted({ markDirty: false, requireAvailable: true });
    if (!persisted) return false;
    autosave.markDirty();
    return autosave.flush();
  }, [autosave, ensureSourceMediaPersisted]);

  const persistCurrentProject = useCallback(async () => {
    const persisted = await ensureSourceMediaPersisted({ markDirty: false });
    if (!persisted) return false;
    return autosave.saveNow();
  }, [autosave, ensureSourceMediaPersisted]);

  const getTtsHandoff = useCallback((speakerId = ttsSpeakerId, selectedIds = null) => {
    const idSet = selectedIds?.length ? new Set(selectedIds) : null;
    const scopedSegments = idSet ? state.segments.filter(seg => idSet.has(seg.id)) : state.segments;
    return buildBoundedTtsHandoff({ segments: scopedSegments, useTranslation, speakerId });
  }, [state.segments, useTranslation, ttsSpeakerId]);

  const editActions = useSegmentEditingActions({
    segments: state.segments,
    stateRef,
    setState,
    setActiveSegmentId,
    useTranslation,
    mediaDuration,
    onNotify,
  });
  const setProjectTerminology = useCallback(nextTerminology => {
    setState(prev => ({
      ...prev,
      terminology: normalizeProjectTerminology(nextTerminology),
    }));
  }, []);

  const applySpellingTerminology = useCallback((segmentId = '') => {
    const current = stateRef.current;
    const terms = activeEffectiveTermsRef.current || [];
    const sourceLang = resolveSubtitleSourceLanguage(current);
    const result = applySpellingTermsToSegments(current.segments, terms, { sourceLanguage: sourceLang, segmentId });
    if (!result.updatedCount) {
      setState(prev => ({ ...prev, status: { message: 'All checked cue spellings already match approved terminology.', error: false } }));
      return 0;
    }
    const msg = `Applied approved spelling to ${result.updatedCount} ${result.updatedCount === 1 ? 'cue' : 'cues'}.`;
    setState(prev => commitUndoableState(prev, { segments: result.segments, status: { message: msg, error: false } }));
    onNotify?.({ kind: 'success', title: 'Spelling terminology applied', message: msg });
    return result.updatedCount;
  }, [activeEffectiveTermsRef, stateRef, onNotify]);

  const applyTranslationTerminology = useCallback(async (segmentId = '') => {
    const terms = activeEffectiveTermsRef.current || [];
    const current = stateRef.current;
    const sourceLang = resolveSubtitleSourceLanguage(current);
    const targetLang = current.translatedLanguage || normalizeTargetLanguageCode(current.options.targetLanguage);
    const origById = new Map(current.segments.map(seg => [seg.id, seg.translatedText || '']));
    const origSourceById = new Map(current.segments.map(seg => [seg.id, seg.text || '']));
    const localResult = applyTranslationTermsToSegments(current.segments, terms, { sourceLanguage: sourceLang, targetLanguage: targetLang, segmentId });
    const updatesById = collectTranslatedUpdates(current.segments, localResult.segments);
    const unresolved = localResult.segments.filter(seg => (
      (!segmentId || seg.id === segmentId) &&
      inspectSegmentTerminology(seg, terms, { sourceLanguage: sourceLang, targetLanguage: targetLang }).translationGaps.length > 0
    ));
    let mtError = null;
    const retranslatedIds = new Set();
    const mediaTerms = unresolved.length > 0 ? toMediaTerminologyPayload(terms) : null;
    if (unresolved.length > 0 && mediaTerms && gateway?.translateSegments && !current.busyAction) {
      try {
        if (!sourceLang || sourceLang === 'auto') {
          throw new Error('Choose the source language before re-translating cues.');
        }
        const res = await gateway.translateSegments({
          segments: unresolved,
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          terminology: mediaTerms,
        });
        for (const item of (res?.segments || [])) {
          if (item?.id && typeof item.translatedText === 'string') {
            updatesById.set(item.id, item.translatedText);
            retranslatedIds.add(item.id);
          }
        }
      } catch (err) {
        mtError = err;
        services?.logger?.warn?.('useVideoSubtitles.applyTranslationTerminology', err?.message || 'Retranslation failed');
      }
    }
    const changedIds = [...updatesById.keys()].filter(id => updatesById.get(id) !== (origById.get(id) || ''));
    const unresolvedCount = localResult.segments.filter(seg => {
      if (segmentId && seg.id !== segmentId) return false;
      const candidate = updatesById.has(seg.id) ? { ...seg, translatedText: updatesById.get(seg.id) } : seg;
      return inspectSegmentTerminology(candidate, terms, { sourceLanguage: sourceLang, targetLanguage: targetLang }).translationGaps.length > 0;
    }).length;
    const outcome = buildTranslationTermOutcome({ changedCount: changedIds.length, mtError, unresolvedCount });
    setState(prev => commitUndoableState(prev, {
      segments: changedIds.length > 0 ? mergeTranslationUpdates(prev.segments, updatesById, origById, retranslatedIds, origSourceById) : prev.segments,
      status: outcome.status,
    }));
    if (outcome.notify) onNotify?.(outcome.notify);
    return changedIds.length;
  }, [activeEffectiveTermsRef, stateRef, gateway, services, onNotify]);

  const asyncActions = useSubtitleAsyncActions({
    state, stateRef, setState, setBusyMeta, setActiveSegmentId, mediaDuration, setMediaDuration, bumpTranscriptEpoch, effectiveIncludeSpeaker, hasSubtitleText, effectiveTermsRef: activeEffectiveTermsRef, gateway, abortRef, health, refreshHealth, markOnline, onNotify, onUnlockSound,
  });

  return {
    videoRef,
    health,
    refreshHealth,
    state,
    retrySourceMediaRestore,
    busyMeta,
    activeSegmentId,
    currentTime,
    mediaDuration,
    transcriptEpoch,
    ttsSpeakerId,
    setTtsSpeakerId,
    projectId: state.projectId,
    projectTitle: state.projectTitle,
    autosave,
    recovery,
    flushProjectSave: persistCurrentProject,
    prepareForProjectTransition,
    loadProjectFromSnapshot,
    applyExternalProjectUpdate,
    setProjectTerminology,
    applySpellingTerminology,
    applyTranslationTerminology,
    exportHistory: state.exportHistory,
    recordExportHistory,
    preserveSourceMediaForNewProject,
    confirmSourceMediaReview,
    projectRepository,
    speakers,
    effectiveIncludeSpeaker,
    hasSubtitleText,
    hasTranslation,
    targetLanguageMeta,
    translatedLanguageMeta,
    canTranslate,
    useTranslation,
    bilingual,
    vttUrl,
    setStatus,
    hasPersistableWork: () => Boolean(
      stateRef.current.projectId
      || stateRef.current.videoFile
      || stateRef.current.videoFileName
      || stateRef.current.sourceAssetId
      || stateRef.current.segments.length
      || stateRef.current.exportHistory.length
    ),
    getCurrentProjectSnapshot: () => (
      stateRef.current.projectId
      || stateRef.current.videoFile
      || stateRef.current.videoFileName
      || stateRef.current.sourceAssetId
      || stateRef.current.segments.length
      || stateRef.current.exportHistory.length
        ? currentProjectSnapshot
        : null
    ),
    clearExpiredJobId,
    selectVideoFile,
    importSubtitleFile,
    clearWorkspace,
    updateOption,
    updateSubtitleStyle,
    applySubtitleStylePreset,
    updateSpeakerName,
    seekToSegment,
    seekToTime,
    handleVideoMetadata,
    handleVideoTimeUpdate,
    exportFile,
    copyDialogue,
    getTtsHandoff,
    canUndo: (state.history?.past?.length || 0) > 0,
    canRedo: (state.history?.future?.length || 0) > 0,
    undoCount: state.history?.past?.length || 0,
    redoCount: state.history?.future?.length || 0,
    ...editActions,
    ...asyncActions,
  };
}

function resolveSubtitleSourceLanguage(current) {
  const detected = current?.detectedLanguage;
  if (detected && detected !== 'auto') return detected;
  return current?.options?.sourceLanguage || '';
}

function collectTranslatedUpdates(prevSegments, nextSegments) {
  const updates = new Map();
  for (let i = 0; i < prevSegments.length; i += 1) {
    const prev = prevSegments[i];
    const next = nextSegments[i];
    if (prev && next && next.translatedText !== prev.translatedText) {
      updates.set(prev.id, next.translatedText);
    }
  }
  return updates;
}

function mergeTranslationUpdates(prevSegments, updatesById, origById, retranslatedIds = null, origSourceById = null) {
  let changed = false;
  const segments = prevSegments.map(seg => {
    if (!updatesById.has(seg.id)) return seg;
    const nextText = updatesById.get(seg.id);
    if (nextText === (seg.translatedText || '')) return seg;
    if ((seg.translatedText || '') !== (origById.get(seg.id) || '')) return seg;
    const sourceChangedInFlight = Boolean(origSourceById && (seg.text || '') !== (origSourceById.get(seg.id) || ''));
    const wasRetranslated = Boolean(retranslatedIds?.has(seg.id));
    if (wasRetranslated && sourceChangedInFlight) return seg;
    changed = true;
    if ((!wasRetranslated && seg.translationStale) || sourceChangedInFlight) {
      return applySubtitleSegmentPatch(seg, {
        translatedText: nextText,
        translationStale: true,
        keepTranslationBaseline: true,
      });
    }
    return applySubtitleSegmentPatch(seg, { translatedText: nextText });
  });
  return changed ? segments : prevSegments;
}

function buildTranslationTermOutcome({ changedCount, mtError, unresolvedCount }) {
  if (mtError) {
    const detail = mtError?.message || 'Failed to apply approved translation terms via local translator.';
    return {
      status: { message: detail, error: true },
      notify: { kind: 'error', title: 'Translation terminology failed', message: detail },
    };
  }
  if (changedCount > 0) {
    const suffix = changedCount === 1 ? 'cue' : 'cues';
    const message = unresolvedCount > 0
      ? `Applied approved translation terminology to ${changedCount} ${suffix}; ${unresolvedCount} still need manual review.`
      : `Applied approved translation terminology to ${changedCount} ${suffix}.`;
    return {
      status: { message, error: false },
      notify: { kind: 'success', title: 'Translation terminology applied', message },
    };
  }
  if (unresolvedCount > 0) {
    const message = 'Some cues still need approved translation terms; retry when subtitle processing is idle or translate again.';
    return {
      status: { message, error: true },
      notify: { kind: 'warning', title: 'Translation terminology incomplete', message },
    };
  }
  return {
    status: { message: 'All checked cue translations already follow approved terminology.', error: false },
    notify: null,
  };
}
