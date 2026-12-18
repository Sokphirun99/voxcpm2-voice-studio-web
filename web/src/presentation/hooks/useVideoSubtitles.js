/**
 * @fileoverview Presentation hook managing multi-speaker video subtitle extraction, live VTT preview, editing, translation, and MP4 burn-in.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { createMediaSubtitleGateway } from '../../data/mediaSubtitleGateway.js';
import { createSubtitlePlaybackStore } from '../subtitles/subtitlePlaybackStore.js';
import {
  DEFAULT_ENGLISH_TARGET,
  DEFAULT_KHMER_TARGET,
  MAX_SUBTITLE_FILE_BYTES,
  SUBTITLE_STYLE_DEFAULTS,
  applySpellingTermsToSegments,
  applySubtitleSegmentPatch,
  applyTranslationTermsToSegments,
  buildBoundedTtsHandoff,
  buildDialogueText,
  buildSrt,
  buildVtt,
  collectUniqueSpeakers,
  createEmptySubtitleHistory,
  findActiveSegmentId,
  isAudioOnlyFile,
  isSameSubtitleLanguage,
  normalizeTargetLanguageCode,
  parseSubtitleFileText,
  pickDefaultTargetLanguage,
  pickSegmentText,
  resolveTargetLanguageMeta,
} from '../../domain/subtitles.js';
import { ValidationError } from '../../domain/errors.js';
import {
  classifySourceMediaIdentity,
  SOURCE_MEDIA_IDENTITY,
} from '../../domain/sourceMediaIdentity.js';
import { fingerprintMediaFile } from '../../data/mediaFingerprint.js';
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
  normalizeSpillApprovalsMap,
  normalizeSpeakerVoiceMap,
  normalizeSubtitleVoiceoverGapMs,
} from '../../domain/subtitleTts.js';
import { assertFeatureOfflineReady } from '../../domain/offlineReadiness.js';
import { resolveVocalSeparatorStatus } from '../../domain/vocalSeparation.js';
import { createSubtitleProjectSnapshot } from '../../domain/projects.js';
import {
  TERM_CATEGORIES,
  createEmptyProjectTerminology,
  inspectSegmentTerminology,
  normalizeProjectTerminology,
} from '../../domain/terminology.js';
import { useStudioServices } from '../StudioContext.jsx';
import { useProjectAutosave } from './useProjectAutosave.js';
import { useProjectConflictResolution } from './useProjectConflictResolution.js';
import { useProjectRecovery } from './useProjectRecovery.js';
import { useSubtitleSourceMediaPersistence } from './useSubtitleSourceMediaPersistence.js';
import { useSubtitleEditingActions } from './useSubtitleEditing.js';
import { useSubtitleAsyncActions } from './useSubtitleAsyncActions.js';
import { useSubtitleMediaSelection } from './useSubtitleMediaSelection.js';
import {
  buildExportPayload,
  downloadBlobOrText,
  hasAnyTranslatedText,
  resolveTranslationFlags,
  revokeUrl,
  toMediaTerminologyPayload,
} from './subtitleAsyncSupport.js';
export { buildExtractSummary, resolveTranslationFlags } from './subtitleAsyncSupport.js';
import { commitUndoableState } from '../subtitleHistoryState.js';
import {
  createSourceMediaFile,
} from '../../data/subtitleSourceMedia.js';

const MEDIA_OFFLINE_POLL_MS = 10000;
const VTT_PREVIEW_DEBOUNCE_MS = 200;

const DEFAULT_OPTIONS = Object.freeze({
  sourceLanguage: 'km',
  targetLanguage: DEFAULT_ENGLISH_TARGET,
  detectSpeakers: false,
  speakerCount: '0',
  doubleCheckKhmer: false,
  separateVocals: false,
  translateToKhmer: false,
  includeSpeaker: false,
  previewMode: 'original',
  subtitleStyle: SUBTITLE_STYLE_DEFAULTS,
  dubAudioMode: VIDEO_AUDIO_MODES.DUCK,
  dubSubtitleMode: DEFAULT_DUB_SUBTITLE_MODE,
  dubMixSettings: DEFAULT_DUB_MIX_SETTINGS,
  voiceId: '',
  dubbingSpeechMode: '',
  dubNarrationScope: 'all',
  speakerVoiceMap: Object.freeze({}),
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
    // Vocal separation is an explicit per-transcription opt-in; never restore it silently.
    separateVocals: false,
    voiceId: typeof src.voiceId === 'string' ? src.voiceId : baseOpts.voiceId,
    dubbingSpeechMode: src.dubbingSpeechMode === 'original' || src.dubbingSpeechMode === 'translated'
      ? src.dubbingSpeechMode
      : baseOpts.dubbingSpeechMode,
    dubNarrationScope: src.dubNarrationScope === 'selected' ? 'selected' : 'all',
    speakerVoiceMap: src.speakerVoiceMap !== undefined
      ? normalizeSpeakerVoiceMap(src.speakerVoiceMap)
      : baseOpts.speakerVoiceMap,
    voiceoverPauseMs: src.voiceoverPauseMs !== undefined
      ? normalizeSubtitleVoiceoverGapMs(src.voiceoverPauseMs)
      : baseOpts.voiceoverPauseMs,
    spillApprovals: src.spillApprovals !== undefined
      ? normalizeSpillApprovalsMap(src.spillApprovals)
      : baseOpts.spillApprovals,
  };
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
  const [health, setHealth] = useState({ checked: false, online: true, burnInSupported: true, diarizationReady: false, vocalSeparatorReady: false, models: null, reason: '' });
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
        vocalSeparatorReady: prev.vocalSeparatorReady,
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
  const [playbackStore] = useState(createSubtitlePlaybackStore);
  const activeSegmentId = useStore(playbackStore, state => state.activeSegmentId);
  const currentTime = useStore(playbackStore, state => state.currentTime);
  const { setPlaybackPosition, setActiveSegmentId } = playbackStore.getState();
  const [ttsSpeakerId, setTtsSpeakerId] = useState('');
  const [mediaDuration, setMediaDuration] = useState(0);
  const [transcriptEpoch, setTranscriptEpoch] = useState(0);
  const bumpTranscriptEpoch = useCallback(() => setTranscriptEpoch(n => n + 1), []);
  const [state, setState] = useState({
    videoFile: null,
    videoFileName: null,
    sourceAssetId: null,
    sourceAsset: null,
    sourceMediaFingerprint: null,
    sourceMediaStatus: { state: 'empty', message: '' },
    relinkSourceMedia: false,
    sourceMediaChanged: false,
    videoUrl: '',
    isAudioOnly: false,
    hasAudioStream: true,
    jobId: '',
    vocalSeparationJobId: '',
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
  const autosaveRef = useRef(null);
  const sourceMediaPersistence = useSubtitleSourceMediaPersistence({
    stateRef,
    setState,
    sourceMediaEpochRef,
    autosaveRef,
    services,
  });
  const {
    ensureSourceMediaPersisted,
    invalidatePendingUpload,
    prepareForProjectTransition,
    persistCurrentProject,
    preserveSourceMediaForNewProject,
  } = sourceMediaPersistence;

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

  const selectVideoFile = useSubtitleMediaSelection({
    stateRef, setState, sourceMediaEpochRef, abortRef, invalidatePendingUpload,
    prepareMediaReplacement: sourceMediaPersistence.prepareMediaReplacement,
    setBusyMeta, setPlaybackPosition, setTtsSpeakerId, setMediaDuration, onNotify,
  });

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
  }, [onNotify, services, bumpTranscriptEpoch, setActiveSegmentId]);

  const clearWorkspace = useCallback(() => {
    sourceMediaEpochRef.current += 1;
    invalidatePendingUpload();
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setBusyMeta(null);
    setPlaybackPosition(0, '');
    setTtsSpeakerId('');
    setMediaDuration(0);
    bumpTranscriptEpoch();
    setState(prev => ({
      ...prev,
      videoFile: null,
      videoFileName: null,
      sourceAssetId: null,
      sourceAsset: null,
      sourceMediaFingerprint: null,
      sourceMediaStatus: { state: 'empty', message: '' },
      relinkSourceMedia: false,
      sourceMediaChanged: false,
      videoUrl: '',
      isAudioOnly: false,
      hasAudioStream: true,
      jobId: '',
      vocalSeparationJobId: '',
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
      options: { ...prev.options, separateVocals: false, spillApprovals: DEFAULT_OPTIONS.spillApprovals },
      status: { message: '', error: false },
    }));
  }, [bumpTranscriptEpoch, invalidatePendingUpload, setPlaybackPosition]);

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
    const targetId = segmentId || findActiveSegmentId(state.segments, safeSec);
    setPlaybackPosition(safeSec, targetId || undefined);
  }, [services, state.segments, setPlaybackPosition]);

  const seekToTime = useCallback(seconds => {
    const el = videoRef.current;
    if (!Number.isFinite(seconds)) return;
    const safeSec = Math.max(0, seconds);
    if (el) el.currentTime = safeSec;
    const nextId = findActiveSegmentId(state.segments, safeSec);
    setPlaybackPosition(safeSec, nextId);
  }, [state.segments, setPlaybackPosition]);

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
      const nextId = findActiveSegmentId(state.segments, currTime);
      setPlaybackPosition(currTime, nextId);
    }
    if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
  }, [state.segments, setPlaybackPosition]);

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
          vocalSeparationJobId: '',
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
      const actualFingerprint = await fingerprintMediaFile(file);
      const savedFingerprint = snapshot?.payload?.sourceMediaFingerprint || null;
      const restoredIdentity = classifySourceMediaIdentity({
        savedFingerprint,
        candidateFingerprint: actualFingerprint,
      });
      const identityMismatch = Boolean(savedFingerprint)
        && restoredIdentity !== SOURCE_MEDIA_IDENTITY.SAME;
      const videoUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
      if (!isCurrent()) {
        revokeUrl(videoUrl);
        return false;
      }
      setRestoreState({
        videoFile: file,
        videoFileName: file.name || snapshot?.payload?.videoFileName || null,
        sourceMediaFingerprint: actualFingerprint || savedFingerprint,
        ...(identityMismatch ? { sourceMediaChanged: true } : {}),
        videoUrl,
        isAudioOnly: isAudioOnlyFile(file),
        hasAudioStream: true,
        sourceMediaStatus: {
          state: 'ready',
          message: identityMismatch
            ? `The restored media does not match the project's saved fingerprint. Review the subtitles before processing.`
            : `Restored ${file.name || 'saved media'} from project storage.`,
        },
        status: {
          message: identityMismatch
            ? 'Saved media identity changed; review the source and current subtitles.'
            : `Source media restored: ${file.name || 'saved media'}.`,
          error: identityMismatch,
        },
      });
      if (!identityMismatch && !snapshot.payload?.sourceReviewRequired && !isAudioOnlyFile(file) && gateway?.prepareVideo) {
        const stillLinked = () => isCurrent() && stateRef.current.videoFile === file && !stateRef.current.jobId;
        try {
          const job = await gateway.prepareVideo(file);
          if (stillLinked() && job.jobId) {
            setRestoreState({
              jobId: job.jobId,
              videoSize: job.videoSize,
              hasAudioStream: job.hasAudioStream,
              relinkSourceMedia: false,
            });
          }
        } catch (error) {
          if (stillLinked()) {
            setRestoreState({ status: { message: 'Could not prepare MP4 export. Re-link the saved video to retry.', error: true } });
            services?.logger?.warn?.('useVideoSubtitles.prepareVideo', error);
          }
        }
      }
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
  }, [services, gateway]);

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
      payload: {
        videoFileName: current.videoFileName,
        sourceMediaFingerprint: current.sourceMediaFingerprint,
      },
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
    const sourceMediaFingerprint = typeof payload.sourceMediaFingerprint === 'string'
      ? payload.sourceMediaFingerprint
      : null;
    const epoch = ++sourceMediaEpochRef.current;
    invalidatePendingUpload();
    const activeTask = abortRef.current;
    abortRef.current = null;
    activeTask?.abort();
    setBusyMeta(null);
    setPlaybackPosition(0, '');
    setMediaDuration(Number.isFinite(snapshotDuration) && snapshotDuration > 0 ? snapshotDuration : 0);
    bumpTranscriptEpoch();
    const nextState = {
      ...stateRef.current,
      projectId,
      projectTitle: title,
      revision: snapshot.revision || 1,
      sourceAssetId,
      sourceAsset: snapshot.sourceAsset || null,
      sourceMediaFingerprint,
      videoFile: null,
      videoFileName,
      videoUrl: '',
      isAudioOnly: snapshot.sourceAsset?.kind === 'audio',
      hasAudioStream: true,
      jobId: '',
      vocalSeparationJobId: '',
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
  }, [bumpTranscriptEpoch, hydrateSourceMediaAsset, invalidatePendingUpload, setPlaybackPosition]);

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
        sourceMediaFingerprint: payload.sourceMediaFingerprint !== undefined
          ? payload.sourceMediaFingerprint
          : prev.sourceMediaFingerprint,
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
      sourceMediaFingerprint: current.sourceMediaFingerprint || null,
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
      state.sourceMediaFingerprint,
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

  const handleRestoreDraft = useCallback(snapshot => {
    autosave.resetProject(snapshot?.id || '', snapshot?.revision || 1, { saveAfterRestore: true });
    loadProjectFromSnapshot(snapshot);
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
        sourceMediaFingerprint: state.sourceMediaFingerprint || null,
        speakerNames: state.speakerNames,
      subtitleOptions: state.options,
      terminology: state.terminology,
      exportHistory: state.exportHistory,
    },
  }), [state.projectId, state.projectTitle, state.revision, state.sourceAssetId, state.sourceAsset, state.sourceMediaFingerprint, state.segments, state.videoFileName, state.speakerNames, state.options, state.terminology, state.exportHistory, state.sourceMediaChanged]);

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

  const conflictResolution = useProjectConflictResolution({
    autosave,
    projectRepository,
    workspace: 'subtitles',
    buildSnapshot,
    prepareSnapshotForNewProject: async () => {
      const persisted = await ensureSourceMediaPersisted({
        markDirty: false,
        requireAvailable: true,
      });
      if (!persisted) throw new Error('Source media could not be preserved for the new project.');
      return buildProjectSnapshot();
    },
    onSaveAsNew: (saved, forkSnapshot) => {
      const current = stateRef.current;
      const next = {
        ...current,
        projectId: saved.id,
        projectTitle: saved.title || current.projectTitle,
        revision: saved.revision || 1,
        sourceAssetId: saved.sourceAssetId || forkSnapshot.sourceAssetId || current.sourceAssetId,
        sourceAsset: saved.sourceAsset || forkSnapshot.sourceAsset || current.sourceAsset,
      };
      stateRef.current = next;
      setState(prev => ({
        ...prev,
        projectId: next.projectId,
        projectTitle: next.projectTitle,
        revision: next.revision,
        sourceAssetId: next.sourceAssetId,
        sourceAsset: next.sourceAsset,
      }));
      onNotify?.({
        kind: 'success',
        title: 'Local edits saved as a new project',
        message: 'The remote version was left unchanged.',
      });
    },
    onLoadLatest: latest => {
      loadProjectFromSnapshot(latest);
      recovery.checkForDraft(latest);
      void recovery.verifyAssets(latest);
      onNotify?.({
        kind: 'info',
        title: 'Latest project loaded',
        message: 'Your local edits are available in the recovery banner as a separate draft.',
      });
    },
    logger: services?.logger,
  });
  const autosaveWithConflictResolution = { ...autosave, ...conflictResolution };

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

  const getTtsHandoff = useCallback((speakerId = ttsSpeakerId, selectedIds = null) => {
    const idSet = selectedIds?.length ? new Set(selectedIds) : null;
    const scopedSegments = idSet ? state.segments.filter(seg => idSet.has(seg.id)) : state.segments;
    return buildBoundedTtsHandoff({ segments: scopedSegments, useTranslation, speakerId });
  }, [state.segments, useTranslation, ttsSpeakerId]);

  const editActions = useSubtitleEditingActions({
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
    state, stateRef, setState, setBusyMeta, setActiveSegmentId, mediaDuration, setMediaDuration, bumpTranscriptEpoch, effectiveIncludeSpeaker, hasSubtitleText, effectiveTermsRef: activeEffectiveTermsRef, gateway, abortRef, health, refreshHealth, markOnline, onNotify, onUnlockSound, emptySpillApprovals: DEFAULT_OPTIONS.spillApprovals,
  });

  const applyProjectRename = useCallback(snapshot => {
    if (!snapshot?.id) return;
    const nextRevision = Number(snapshot.revision) > 0 ? Number(snapshot.revision) : 1;
    setState(prev => {
      if (prev.projectId !== snapshot.id) return prev;
      return {
        ...prev,
        projectTitle: snapshot.title || snapshot.name || prev.projectTitle,
        revision: nextRevision,
      };
    });
    autosave.resetProject(snapshot.id, nextRevision);
  }, [autosave.resetProject]);

  return {
    videoRef,
    health,
    vocalSeparatorStatus: resolveVocalSeparatorStatus(health),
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
    autosave: autosaveWithConflictResolution,
    recovery,
    flushProjectSave: persistCurrentProject,
    prepareForProjectTransition,
    loadProjectFromSnapshot,
    applyExternalProjectUpdate,
    applyProjectRename,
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
