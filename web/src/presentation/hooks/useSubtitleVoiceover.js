/**
 * @fileoverview Thin facade composing subtitle voiceover selection, clip/take state, playback, synthesis, mismatch remedies, and dubbing export hooks.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_DUB_MIX_SETTINGS,
  DEFAULT_DUB_SUBTITLE_MODE,
  clampDubMixField,
  normalizeDubMixSettings,
  normalizeVideoAudioMode,
  normalizeVideoSubtitleMode,
} from '../../domain/exportPresets.js';
import {
  DEFAULT_DUB_AUDIO_MODE,
  SUBTITLE_VOICEOVER_PAUSE_MS,
  normalizeSpeakerVoiceMap,
  normalizeSubtitleVoiceoverGapMs,
} from '../../domain/subtitleTts.js';
import { buildAnchorTag } from '../../domain/subtitleVoiceoverPayloads.js';
import { pruneRecordToSegments } from '../../domain/subtitleVoiceoverState.js';
import { BUILT_IN_VOICES, DEFAULT_CHARACTER_ID, findCharacterById } from '../../domain/voiceLibrary.js';
import { useStudioServices } from '../StudioContext.jsx';
import { revokeBlobUrl } from '../subtitles/subtitleVoiceoverClipUtils.js';
import { useSubtitleVoiceoverDubbing } from './useSubtitleVoiceoverDubbing.js';
import { useMismatchControls } from './useSubtitleVoiceoverMismatch.js';
import { useClipPlayback, useHydratePersistedSubtitleTakes } from './useSubtitleVoiceoverPlayback.js';
import { useSubtitleVoiceoverSynthesis } from './useSubtitleVoiceoverSynthesis.js';
import {
  useSubtitleVoiceoverClips,
  useSubtitleVoiceoverTakes,
  useVoiceSelectionState,
} from './useSubtitleVoiceoverTakes.js';

/**
 * Coordinates per-frame and multi-selected subtitle Text-to-Speech synthesis, inline audio playback, combined WAV downloads, and time-aligned dubbed MP4 export.
 * Inputs: `{ segments, useTranslation, videoFile, jobId, vocalSeparationJobId, isAudioOnly, voiceCatalog, onStatus, onNotify, onUnlockSound, onEngineFailure }`.
 * Outputs: selection state, character state, per-frame clip map, combined voiceover clip, playback, synthesis, and dub export handlers.
 * Side effects: invokes `services.synthesizeSpeech` and `services.mediaSubtitleGateway.exportDubbedVideo`, plays browser audio, and manages/revokes `blob:` URLs.
 * Failure modes: surfaces validation, cancellation, and engine errors cleanly via status/toasts without discarding prior clips.
 * @param {object} config - Hook configuration.
 * @returns {object} Subtitle voiceover controller.
 */
export function useSubtitleVoiceover({
  segments = [],
  useTranslation = false,
  videoFile = null,
  videoFileName = '',
  jobId = '',
  vocalSeparationJobId = '',
  isAudioOnly = false,
  hasAudioStream = true,
  burnInSupported = true,
  voiceCatalog = null,
  mediaDuration = 0,
  totalDuration = 0,
  transcriptEpoch = 0,
  terminology = null,
  pronunciationSignature = '',
  sourceLanguage = '',
  speechLanguage = '',
  audioLanguage = '',
  subtitleContext = null,
  dubAudioModeProp = undefined,
  onChangeDubAudioMode = null,
  dubSubtitleModeProp = undefined,
  onChangeDubSubtitleMode = null,
  dubNarrationScopeProp = undefined,
  onChangeDubNarrationScope = null,
  dubMixSettingsProp = undefined,
  onChangeDubMixSettings = null,
  selectedVoiceIdProp = undefined,
  onChangeSelectedVoiceId = null,
  speakerVoiceMap = {},
  pauseGapMsProp = undefined,
  onChangePauseGapMs = null,
  spillApprovalsProp = undefined,
  onChangeSpillApprovals = null,
  onFitSpeech = null,
  onAttachSegmentTake = null,
  onClearSegmentTakes = null,
  onSelectSegmentTake = null,
  onDeleteSegmentTake = null,
  projectId = '',
  projectRevision = 1,
  hasRevisionConflict = false,
  sourceAssetId = '',
  sourceMediaFingerprint = '',
  projectTitle = '',
  productionJobs = null,
  onStatus,
  onNotify,
  onUnlockSound,
  onEngineFailure,
  onMediaJobExpired = null,
  onExportRecorded = null,
} = {}) {
  const effectiveNameSource = useMemo(() => {
    if (videoFile?.name) return videoFile;
    if (videoFileName) return { name: videoFileName };
    if (projectTitle) return { name: projectTitle };
    return null;
  }, [videoFile, videoFileName, projectTitle]);
  const { synthesizeSpeech, mediaSubtitleGateway, audioMaster, logger, jobRepository = null, assetRepository = null } = useStudioServices();
  const characters = useMemo(
    () => (voiceCatalog?.characters?.length ? voiceCatalog.characters : BUILT_IN_VOICES),
    [voiceCatalog?.characters]
  );
  const anchors = voiceCatalog?.anchors || {};
  const lockedSeeds = voiceCatalog?.lockedSeeds || {};
  const normalizedSpeakerVoiceMap = useMemo(() => normalizeSpeakerVoiceMap(speakerVoiceMap), [speakerVoiceMap]);
  const [selectedVoiceIdState, setSelectedVoiceIdState] = useState(
    () => voiceCatalog?.defaultCharacterId || DEFAULT_CHARACTER_ID
  );
  const selectedVoiceId = selectedVoiceIdProp ? findCharacterById(characters, selectedVoiceIdProp).id : selectedVoiceIdState;
  const activeCharacter = useMemo(() => findCharacterById(characters, selectedVoiceId), [characters, selectedVoiceId]);
  const activeAnchor = anchors[activeCharacter.id] || null;
  const anchorTag = useMemo(() => buildAnchorTag(activeAnchor), [activeAnchor]);
  const anchorTagsByVoiceId = useMemo(() => Object.fromEntries(
    characters.map(character => [character.id, buildAnchorTag(anchors[character.id] || null)])
  ), [characters, anchors]);
  const effectiveTotalDuration = totalDuration || mediaDuration || 0;

  const [spillApprovalsState, setSpillApprovalsState] = useState({});
  const [pauseGapMsState, setPauseGapMsState] = useState(SUBTITLE_VOICEOVER_PAUSE_MS);
  const [dubAudioModeState, setDubAudioModeState] = useState(() => normalizeVideoAudioMode(dubAudioModeProp, DEFAULT_DUB_AUDIO_MODE));
  const [dubSubtitleModeState, setDubSubtitleModeState] = useState(() => normalizeVideoSubtitleMode(dubSubtitleModeProp, DEFAULT_DUB_SUBTITLE_MODE));
  const [dubNarrationScopeState, setDubNarrationScopeState] = useState(() => dubNarrationScopeProp === 'selected' ? 'selected' : 'all');
  const [dubMixSettingsState, setDubMixSettingsState] = useState(() => normalizeDubMixSettings(dubMixSettingsProp));
  const [dubBusy, setDubBusy] = useState(false);
  const [playingSegmentId, setPlayingSegmentId] = useState('');
  const [playingTake, setPlayingTake] = useState({ segmentId: '', takeId: '' });
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [generatingSegmentId, setGeneratingSegmentId] = useState('');
  const [batchProgress, setBatchProgress] = useState(null);

  const dubAudioMode = dubAudioModeProp !== undefined ? normalizeVideoAudioMode(dubAudioModeProp, dubAudioModeState) : dubAudioModeState;
  const dubSubtitleMode = dubSubtitleModeProp !== undefined ? normalizeVideoSubtitleMode(dubSubtitleModeProp, dubSubtitleModeState) : dubSubtitleModeState;
  const dubNarrationScope = dubNarrationScopeProp === 'selected' || (dubNarrationScopeProp === undefined && dubNarrationScopeState === 'selected')
    ? 'selected'
    : 'all';
  const dubMixSettings = useMemo(
    () => (dubMixSettingsProp !== undefined ? normalizeDubMixSettings(dubMixSettingsProp) : dubMixSettingsState),
    [dubMixSettingsProp, dubMixSettingsState]
  );
  const pauseGapMs = pauseGapMsProp !== undefined ? normalizeSubtitleVoiceoverGapMs(pauseGapMsProp) : pauseGapMsState;
  const spillApprovals = spillApprovalsProp !== undefined ? spillApprovalsProp : spillApprovalsState;
  const spillApprovalsRef = useRef(spillApprovals);
  spillApprovalsRef.current = spillApprovals;

  const setSelectedVoiceId = useCallback(rawId => {
    setSelectedVoiceIdState(rawId);
    onChangeSelectedVoiceId?.(rawId);
  }, [onChangeSelectedVoiceId]);

  const setPauseGapMs = useCallback(rawMs => {
    const next = normalizeSubtitleVoiceoverGapMs(rawMs);
    setPauseGapMsState(next);
    onChangePauseGapMs?.(next);
  }, [onChangePauseGapMs]);

  const setSpillApprovals = useCallback(updater => {
    const base = spillApprovalsRef.current || {};
    const next = typeof updater === 'function' ? updater(base) : (updater || {});
    if (next === base) return;
    setSpillApprovalsState(next);
    onChangeSpillApprovals?.(next);
  }, [onChangeSpillApprovals]);

  const setDubAudioMode = useCallback(rawMode => {
    const next = normalizeVideoAudioMode(rawMode);
    setDubAudioModeState(next);
    onChangeDubAudioMode?.(next);
  }, [onChangeDubAudioMode]);

  const setDubSubtitleMode = useCallback(rawMode => {
    const next = normalizeVideoSubtitleMode(rawMode);
    setDubSubtitleModeState(next);
    onChangeDubSubtitleMode?.(next);
  }, [onChangeDubSubtitleMode]);

  const setDubNarrationScope = useCallback(rawScope => {
    const next = rawScope === 'selected' ? 'selected' : 'all';
    setDubNarrationScopeState(next);
    onChangeDubNarrationScope?.(next);
  }, [onChangeDubNarrationScope]);

  const updateDubMixSetting = useCallback((field, rawValue) => {
    setDubMixSettingsState(prev => {
      const base = dubMixSettingsProp !== undefined ? normalizeDubMixSettings(dubMixSettingsProp) : prev;
      const next = Object.freeze({ ...base, [field]: clampDubMixField(field, rawValue) });
      onChangeDubMixSettings?.(next);
      return next;
    });
  }, [dubMixSettingsProp, onChangeDubMixSettings]);

  const resetDubMixSettings = useCallback(() => {
    setDubMixSettingsState(DEFAULT_DUB_MIX_SETTINGS);
    onChangeDubMixSettings?.(DEFAULT_DUB_MIX_SETTINGS);
  }, [onChangeDubMixSettings]);

  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const segmentsById = useMemo(() => new Map((segments || []).map(segment => [segment.id, segment])), [segments]);
  const generationContextRef = useRef(null);
  generationContextRef.current = {
    projectId,
    transcriptEpoch,
    videoFile,
    useTranslation: Boolean(useTranslation),
    speechLanguage,
    pronunciationSignature,
    hasRevisionConflict: Boolean(hasRevisionConflict),
    speakerVoiceMap: normalizedSpeakerVoiceMap,
    fallbackVoiceId: activeCharacter.id,
    anchorTagsByVoiceId,
    segmentsById,
  };
  const cachedUploadsRef = useRef({});
  const abortRef = useRef(null);
  const exportControllerRef = useRef(null);
  const mountedRef = useRef(true);
  const userCancelledRef = useRef(false);

  const { selectedIds, toggleSelectSegment, toggleSelectAll, selectSegments, clearSelection } = useVoiceSelectionState(segments);
  const clipStore = useSubtitleVoiceoverClips({ setSpillApprovals });
  const {
    segmentClips,
    setSegmentClips,
    segmentClipsRef,
    clipUrlsRef,
    takeClipCacheRef,
    hydrationEpochRef,
    storeHydratedClip,
    storeClip,
  } = clipStore;
  const { togglePlaySegment, togglePlaySegmentTake, stopPlayback, cancelPendingTakePlayback } = useClipPlayback({
    segmentsRef,
    segmentClips,
    takeClipCacheRef,
    assetRepository,
    characters,
    anchorTag,
    pronunciationSignature,
    mountedRef,
    playingSegmentId,
    setPlayingSegmentId,
    playingTake,
    setPlayingTake,
    logger,
  });
  const { removeSegmentClip, selectSegmentTake, deleteSegmentTake, isClipStale } = useSubtitleVoiceoverTakes({
    useTranslation,
    characters,
    activeCharacter,
    normalizedSpeakerVoiceMap,
    anchorTagsByVoiceId,
    pronunciationSignature,
    speechLanguage,
    segmentsRef,
    playingSegmentId,
    playingTake,
    cancelPendingTakePlayback,
    stopPlayback,
    clipStore,
    onClearSegmentTakes,
    onSelectSegmentTake,
    onDeleteSegmentTake,
  });

  const {
    combinedClip,
    alignedClip,
    clearCombined,
    clearAligned,
    exportMismatchReport,
    allDurationMismatches,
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
  } = useSubtitleVoiceoverDubbing({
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
  });

  const remedies = useMismatchControls({
    segments,
    segmentClipsRef,
    setSpillApprovals,
    mediaDuration: effectiveTotalDuration,
    storeClip,
    assetRepository,
    projectId,
    onAttachSegmentTake,
    onStatus,
    onNotify,
    logger,
  });

  const synthesis = useSubtitleVoiceoverSynthesis({
    synthesizeSpeech,
    logger,
    segments,
    segmentsRef,
    selectedIds,
    characters,
    anchors,
    generationContextRef,
    lockedSeeds,
    segmentClipsRef,
    cachedUploadsRef,
    abortRef,
    exportControllerRef,
    terminology,
    pronunciationSignature,
    speechLanguage,
    assetRepository,
    projectId,
    onAttachSegmentTake,
    queueTimingFit,
    setBusy: setVoiceBusy,
    setGeneratingSegmentId,
    setBatchProgress,
    storeClip,
    storeHydratedClip,
    onStatus,
    onNotify,
    onUnlockSound,
    onEngineFailure,
    productionJobs,
    jobRepository,
    projectTitle,
    videoFile,
    activeCharacter,
    activeAnchor,
    anchorTag,
    userCancelledRef,
    mountedRef,
  });

  const clearInMemoryVoiceover = useCallback(() => {
    hydrationEpochRef.current += 1;
    abortRef.current?.abort();
    exportControllerRef.current?.abort();
    stopPlayback();
    clearSelection();
    clearCombined();
    clearAligned();
    for (const url of clipUrlsRef.current.values()) revokeBlobUrl(url);
    clipUrlsRef.current.clear();
    takeClipCacheRef.current.clear();
    setSegmentClips({});
    if (spillApprovalsProp === undefined) setSpillApprovalsState({});
  }, [stopPlayback, clearSelection, clearCombined, clearAligned, spillApprovalsProp, setSegmentClips]);

  const resetVoiceover = useCallback(() => {
    clearInMemoryVoiceover();
    setSpillApprovals({});
  }, [clearInMemoryVoiceover, setSpillApprovals]);

  const lastEpochRef = useRef(transcriptEpoch);
  useEffect(() => {
    if (transcriptEpoch === lastEpochRef.current) return;
    lastEpochRef.current = transcriptEpoch;
    clearInMemoryVoiceover();
  }, [transcriptEpoch, clearInMemoryVoiceover]);

  useHydratePersistedSubtitleTakes({
    segments,
    segmentClips,
    hydrationEpochRef,
    segmentsRef,
    segmentClipsRef,
    takeClipCacheRef,
    assetRepository,
    characters,
    anchorTag,
    pronunciationSignature,
    generatingSegmentId,
    mountedRef,
    storeHydratedClip,
    logger,
  });

  useEffect(() => {
    const prunedClips = pruneRecordToSegments(segmentClipsRef.current, segments);
    if (prunedClips.changed) {
      setSegmentClips(prunedClips.next);
      for (const id of prunedClips.removedIds) {
        revokeBlobUrl(clipUrlsRef.current.get(id));
        clipUrlsRef.current.delete(id);
      }
    }
    setSpillApprovals(previous => pruneRecordToSegments(previous, segments).next);
  }, [segments, setSpillApprovals, setSegmentClips]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hydrationEpochRef.current += 1;
      abortRef.current?.abort();
      exportControllerRef.current?.abort();
      for (const url of clipUrlsRef.current.values()) revokeBlobUrl(url);
      clipUrlsRef.current.clear();
      takeClipCacheRef.current.clear();
    };
  }, []);

  return {
    characters,
    anchors,
    selectedVoiceId: activeCharacter.id,
    setSelectedVoiceId,
    pauseGapMs,
    setPauseGapMs,
    dubAudioMode,
    setDubAudioMode,
    dubSubtitleMode,
    setDubSubtitleMode,
    setDubNarrationScope,
    dubMixSettings,
    updateDubMixSetting,
    resetDubMixSettings,
    dubBusy,
    canExportAlignedVoice,
    canExportDub,
    exportDubbedVideo,
    cancelDubExport,
    activeCharacter,
    selectedIds,
    selectedCount: selectedIds.length,
    allSelected: segments.length > 0 && selectedIds.length === segments.length,
    toggleSelectSegment,
    toggleSelectAll,
    selectSegments,
    clearSelection,
    segmentClips,
    spillApprovals,
    allDurationMismatches,
    fitSpeech,
    exportDurationMismatches: exportMismatchReport,
    dubDurationMismatches: dubMismatchReport,
    combinedClip,
    alignedClip,
    playingSegmentId,
    playingTake,
    voiceBusy,
    generatingSegmentId,
    batchProgress,
    isClipStale,
    missingDubNarrationCount,
    missingDubTranslationCount,
    dubNarrationScope: { ...dubNarrationReadiness, configuredScope: dubNarrationScope },
    togglePlaySegment,
    togglePlaySegmentTake,
    stopPlayback,
    selectSegmentTake,
    deleteSegmentTake,
    removeSegmentClip,
    resetVoiceover,
    downloadSegmentVoice,
    downloadCombinedVoice,
    downloadAlignedVoice,
    hydrateClipsFromJob: synthesis.hydrateClipsFromJob,
    ...remedies,
    ...synthesis,
    cancelVoiceGeneration: synthesis.cancelVoiceGeneration,
    generateSelectedVoices: synthesis.generateSelectedVoices,
  };
}
