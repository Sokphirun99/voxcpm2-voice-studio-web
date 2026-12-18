/**
 * @fileoverview Presentation hook managing subtitle frame selection, inline/batch VoxCPM2 voice synthesis, playback, and WAV export.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MIN_SPILL_CUE_DURATION_SEC,
  assertNoUnresolvedDurationMismatches,
  createSpillApproval,
  detectDurationMismatches,
  isSpillApprovalValid,
  trimClipWavToInterval,
} from '../../domain/durationMismatch.js';
import { SynthesisCancelledError, ValidationError } from '../../domain/errors.js';
import { stabilizeRecordValues } from '../../domain/stableReferences.js';
import {
  DEFAULT_DUB_MIX_SETTINGS,
  DEFAULT_DUB_SUBTITLE_MODE,
  EXPORT_PRESET_IDS,
  VIDEO_AUDIO_MODES,
  VIDEO_SUBTITLE_MODES,
  assertVideoAudioMode,
  assertVideoSubtitleMode,
  clampDubMixField,
  formatPresetFilename,
  hasCustomDubMixSettings,
  normalizeDubMixSettings,
  normalizeVideoAudioMode,
  normalizeVideoSubtitleMode,
  resolveDubVideoCodec,
  validateDubMixSettings,
} from '../../domain/exportPresets.js';
import { resolveLanguageDisplayMeta } from '../../domain/subtitleLanguages.js';
import { isSegmentTranslationStale, pickSegmentText } from '../../domain/subtitles.js';
import {
  DEFAULT_DUB_AUDIO_MODE,
  DEFAULT_TIME_ALIGNED_SUFFIX,
  SUBTITLE_VOICEOVER_PAUSE_MS,
  assembleTimelineAlignedVoiceover,
  buildCombinedVoiceoverBlob,
  buildDubDownloadFilename,
  buildDubExportClips,
  buildSubtitleVoiceoverPlan,
  buildSubtitleSpeechSignature,
  buildSubtitleSynthesisCommand,
  buildTimeAlignedDubDownloadFilename,
  buildVoiceoverDownloadFilename,
  extractActiveSubtitleTakeSpec,
  extractSubtitleTakeSpec,
  normalizeSubtitleVoiceoverGapMs,
  normalizeSpeakerVoiceMap,
  resolveSubtitleSpeechText,
  resolveSubtitleVoiceId,
  resolveSubtitleDubNarrationScope,
  isSubtitleVoiceoverTargetCurrent,
  selectOrderedSegments,
} from '../../domain/subtitleTts.js';
import { BUILT_IN_VOICES, DEFAULT_CHARACTER_ID, findCharacterById } from '../../domain/voiceLibrary.js';
import { tryReadWavDurationSeconds } from '../../domain/wavCodec.js';
import { useStudioServices } from '../StudioContext.jsx';
import { captureDubExportIdentity, isDubExportIdentityCurrent, useSubtitleDubExport } from './useSubtitleDubExport.js';

function createBlobUrl(blob) {
  if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
  return URL.createObjectURL(blob);
}

function revokeBlobUrl(url) {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function triggerFileDownload(blob, filename) {
  if (!blob || typeof document === 'undefined' || typeof URL === 'undefined') return;
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.setTimeout?.(() => URL.revokeObjectURL(href), 1500);
}

function buildAnchorTag(anchor) {
  if (!anchor) return '';
  const sourceKey = anchor.takeId || anchor.fileName || anchor.source || 'pinned';
  return `${sourceKey}:${anchor.exactClone ? '1' : '0'}:${anchor.promptText || ''}`;
}

async function resolveRecordingDuration(recording) {
  if (Number.isFinite(recording?.audioDurationSeconds) && recording.audioDurationSeconds > 0) {
    return recording.audioDurationSeconds;
  }
  if (recording?.blob && typeof recording.blob.arrayBuffer === 'function') {
    const measured = tryReadWavDurationSeconds(await recording.blob.arrayBuffer());
    return measured > 0 ? measured : null;
  }
  return null;
}

function buildClipRecord({ recording, text, character, signature, durationSeconds = null }) {
  const effectiveDur = Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : (Number.isFinite(recording?.audioDurationSeconds) && recording.audioDurationSeconds > 0 ? recording.audioDurationSeconds : null);
  return {
    blob: recording.blob,
    url: createBlobUrl(recording.blob),
    text,
    characterId: character.id,
    characterName: character.name,
    durationSeconds: effectiveDur,
    signature,
    seed: recording.seed ?? null,
    takeId: recording?.id || null,
    preTrimClip: null,
  };
}

function sumClipDurations(clips) {
  let total = 0;
  let hasAny = false;
  for (const clip of clips) {
    if (Number.isFinite(clip.durationSeconds) && clip.durationSeconds > 0) {
      total += clip.durationSeconds;
      hasAny = true;
    }
  }
  return hasAny ? total : null;
}

function collectCombinedTargetClips(segments, selectedIds, segmentClips, requestedScope = 'all') {
  const scope = requestedScope === 'selected' ? 'selected' : 'all';
  const scoped = scope === 'selected' ? selectOrderedSegments(segments, selectedIds) : (segments || []);
  return { scope, matched: scoped.filter(seg => Boolean(segmentClips[seg.id]?.blob)) };
}

function resolveCombinedVoiceLabel(clips) {
  const names = [...new Set(clips.map(clip => clip.characterName).filter(Boolean))];
  if (names.length === 1) return names[0];
  return names.length > 1 ? `${names.length} voices` : '';
}

function isCancellationError(err) {
  return err instanceof SynthesisCancelledError || err?.name === 'SynthesisCancelledError' || err?.name === 'AbortError';
}

class StaleSubtitleInputError extends Error {
  constructor() {
    super('The project or dialogue changed during narration. The generated result was not attached; generate again.');
    this.name = 'StaleSubtitleInputError';
    this.code = 'STALE_SUBTITLE_INPUT';
  }
}

function buildVoiceoverTargets({ plan, characters, anchors, context }) {
  const targets = plan.targets.map(target => {
    const character = characters.find(item => item?.id === target.voiceId) || null;
    const anchor = target.voiceId ? anchors?.[target.voiceId] || null : null;
    return {
      ...target,
      segmentId: target.seg.id,
      character,
      anchor,
      context,
    };
  });
  return { ...plan, targets };
}

function isVoiceoverTargetCurrent(target, generationContextRef) {
  const current = generationContextRef.current;
  const segment = current.segmentsById?.get(target.segmentId);
  return isSubtitleVoiceoverTargetCurrent({ target, segment, current });
}

function handleVoiceError({ err, generatedCount, logger, onStatus, onNotify, onEngineFailure }) {
  if (err instanceof StaleSubtitleInputError || err?.code === 'STALE_SUBTITLE_INPUT') {
    onStatus?.({ message: err.message, error: false });
    return;
  }
  if (isCancellationError(err)) {
    const note = generatedCount > 0
      ? `Voice generation cancelled (${generatedCount} frame${generatedCount === 1 ? '' : 's'} kept).`
      : 'Voice generation cancelled.';
    onStatus?.({ message: note, error: false });
    return;
  }
  const message = err?.message || 'Could not generate subtitle voice. Check VoxCPM2 engine.';
  logger?.error?.('useSubtitleVoiceover.generate', err, { generatedCount });
  onStatus?.({ message, error: true });
  onNotify?.({ kind: 'error', title: err instanceof ValidationError ? 'Check subtitle text' : 'Voice generation failed', message });
  if (!(err instanceof ValidationError)) onEngineFailure?.();
}

function useClipPlayback({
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
}) {
  const audioRef = useRef(null);
  const previewTakeUrlRef = useRef('');
  const playSeqRef = useRef(0);
  const pendingTakeRef = useRef({ segmentId: '', takeId: '' });

  const revokePreviewTakeUrl = useCallback(() => {
    if (!previewTakeUrlRef.current) return;
    revokeBlobUrl(previewTakeUrlRef.current);
    previewTakeUrlRef.current = '';
  }, []);

  const clearPlayingState = useCallback(() => {
    setPlayingSegmentId('');
    setPlayingTake({ segmentId: '', takeId: '' });
  }, [setPlayingSegmentId, setPlayingTake]);

  const stopPlayback = useCallback(() => {
    playSeqRef.current += 1;
    pendingTakeRef.current = { segmentId: '', takeId: '' };
    const audio = audioRef.current;
    if (audio) {
      audio.pause?.();
      audio.currentTime = 0;
    }
    revokePreviewTakeUrl();
    clearPlayingState();
  }, [revokePreviewTakeUrl, clearPlayingState]);

  const cancelPendingTakePlayback = useCallback((segId, takeId = '') => {
    const pending = pendingTakeRef.current;
    if (pending.segmentId !== segId) return;
    if (takeId && pending.takeId !== takeId) return;
    playSeqRef.current += 1;
    pendingTakeRef.current = { segmentId: '', takeId: '' };
  }, []);

  useEffect(() => () => {
    playSeqRef.current += 1;
    pendingTakeRef.current = { segmentId: '', takeId: '' };
    const audio = audioRef.current;
    if (audio) {
      audio.pause?.();
      audio.src = '';
      audioRef.current = null;
    }
    revokePreviewTakeUrl();
  }, [revokePreviewTakeUrl]);

  const ensureAudioElement = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.addEventListener?.('ended', () => {
        revokePreviewTakeUrl();
        clearPlayingState();
      });
      audioRef.current.addEventListener?.('error', () => {
        revokePreviewTakeUrl();
        clearPlayingState();
      });
    }
    return audioRef.current;
  }, [revokePreviewTakeUrl, clearPlayingState]);

  const startAudioUrl = useCallback((url, nextSegmentId, nextTake) => {
    const audio = ensureAudioElement();
    audio.pause?.();
    audio.src = url;
    setPlayingSegmentId(nextSegmentId);
    setPlayingTake(nextTake);
    const playPromise = audio.play?.();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
        logger?.debug?.('useSubtitleVoiceover.play', err?.message || 'Playback interrupted');
        revokePreviewTakeUrl();
        clearPlayingState();
      });
    }
  }, [ensureAudioElement, setPlayingSegmentId, setPlayingTake, logger, revokePreviewTakeUrl, clearPlayingState]);

  const togglePlaySegment = useCallback(segId => {
    const clip = segmentClips[segId];
    if (!clip?.url || typeof Audio === 'undefined') return;
    if (playingSegmentId === segId && !playingTake.takeId) {
      stopPlayback();
      return;
    }
    playSeqRef.current += 1;
    revokePreviewTakeUrl();
    startAudioUrl(clip.url, segId, { segmentId: '', takeId: '' });
  }, [segmentClips, playingSegmentId, playingTake.takeId, stopPlayback, revokePreviewTakeUrl, startAudioUrl]);

  const resolveTakeAudioClip = useCallback(async (seg, spec) => {
    const cached = takeClipCacheRef.current.get(spec.audioAssetId);
    if (cached?.blob) return cached;
    if (!assetRepository?.getAssetBinary) return null;
    const hydrated = await buildHydratedSubtitleClip({
      seg, spec, assetRepository, characters, anchorTag, pronunciationSignature, logger, withUrl: false,
    });
    if (hydrated?.blob && spec.audioAssetId) {
      takeClipCacheRef.current.set(spec.audioAssetId, hydrated);
    }
    return hydrated;
  }, [takeClipCacheRef, assetRepository, characters, anchorTag, pronunciationSignature, logger]);

  const togglePlaySegmentTake = useCallback(async (segId, takeId) => {
    if (typeof Audio === 'undefined' || !segId || !takeId) return;
    if (playingTake.segmentId === segId && playingTake.takeId === takeId) {
      stopPlayback();
      return;
    }
    const seg = (segmentsRef.current || []).find(item => item?.id === segId);
    const spec = extractSubtitleTakeSpec(seg, takeId);
    if (!spec?.audioAssetId) return;
    const activeClip = segmentClips[segId];
    if (activeClip?.url && activeClip.audioAssetId === spec.audioAssetId) {
      playSeqRef.current += 1;
      revokePreviewTakeUrl();
      startAudioUrl(activeClip.url, '', { segmentId: segId, takeId });
      return;
    }
    const seq = ++playSeqRef.current;
    pendingTakeRef.current = { segmentId: segId, takeId };
    try {
      const clip = await resolveTakeAudioClip(seg, spec);
      if (!mountedRef.current || seq !== playSeqRef.current || !clip?.blob) return;
      pendingTakeRef.current = { segmentId: '', takeId: '' };
      const previewUrl = createBlobUrl(clip.blob);
      if (!previewUrl) return;
      revokePreviewTakeUrl();
      previewTakeUrlRef.current = previewUrl;
      startAudioUrl(previewUrl, '', { segmentId: segId, takeId });
    } catch (err) {
      if (seq === playSeqRef.current) pendingTakeRef.current = { segmentId: '', takeId: '' };
      logger?.warn?.('useSubtitleVoiceover.playTake', err?.message || 'Could not play subtitle take', { segId, takeId });
    }
  }, [playingTake.segmentId, playingTake.takeId, stopPlayback, segmentsRef, segmentClips, revokePreviewTakeUrl, startAudioUrl, resolveTakeAudioClip, mountedRef, logger]);

  return { togglePlaySegment, togglePlaySegmentTake, stopPlayback, cancelPendingTakePlayback };
}

function useCombinedVoiceoverState({ segments, selectedIds, segmentClips, pauseGapMs, narrationScope, logger }) {
  const [combinedClip, setCombinedClip] = useState(null);
  const combinedUrlRef = useRef('');
  const seqRef = useRef(0);

  const replaceCombined = useCallback(next => {
    revokeBlobUrl(combinedUrlRef.current);
    combinedUrlRef.current = next?.url || '';
    setCombinedClip(next);
  }, []);

  useEffect(() => () => {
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

  return { combinedClip, clearCombined: () => replaceCombined(null) };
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
  useEffect(() => () => { revokeBlobUrl(urlRef.current); urlRef.current = ''; }, []);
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
  const isAlignmentSettled = () => settledSeqRef.current === seqRef.current;
  return { alignedClip, isAlignmentSettled, clearAligned: () => replace(null) };
}

function useVoiceSelectionState(segments) {
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    const validIds = new Set((segments || []).map(seg => seg.id));
    setSelectedIds(prev => {
      const next = prev.filter(id => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [segments]);

  const toggleSelectSegment = useCallback(segId => {
    setSelectedIds(prev => (prev.includes(segId) ? prev.filter(id => id !== segId) : [...prev, segId]));
  }, []);

  const toggleSelectAll = useCallback(() => {
    const allIds = (segments || []).map(seg => seg.id);
    setSelectedIds(prev => (prev.length === allIds.length && allIds.length > 0 ? [] : allIds));
  }, [segments]);

  const selectSegments = useCallback(ids => {
    const validIds = new Set((segments || []).map(seg => seg.id));
    setSelectedIds([...new Set(ids || [])].filter(id => validIds.has(id)));
  }, [segments]);

  const clearSelection = useCallback(() => setSelectedIds([]), []);
  return { selectedIds, toggleSelectSegment, toggleSelectAll, selectSegments, clearSelection };
}

async function synthesizeOneFrame({ synthesizeSpeech, text, character, anchor, cachedUpload, seed, terminology, speechLanguage, signal, onReferenceUploaded }) {
  const command = buildSubtitleSynthesisCommand({
    text,
    character,
    anchor,
    cachedUpload,
    seed,
    terminology,
    sourceLanguage: speechLanguage,
  });
  return synthesizeSpeech.execute({ ...command, signal, onReferenceUploaded });
}

async function persistGeneratedSubtitleFrame({ assetRepository, recording, segId, text, character, signature, durationSeconds, projectId, onAttachSegmentTake, logger, isCurrent }) {
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  const { outputAssetId } = await uploadSubtitleFrameAsset({
    assetRepository, recording, segId, idx: 0, projectId, logger,
  });
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  if (outputAssetId) {
    onAttachSegmentTake?.(segId, {
      takeId: recording?.id || null,
      audioAssetId: outputAssetId,
      text,
      characterId: character.id,
      characterName: character.name,
      signature,
      durationSeconds,
      seed: recording?.seed ?? null,
    });
  }
  return outputAssetId;
}

async function resolveSynthesizedClipRecord(ctx) {
  const { res, seg, text, activeCharacter, signature, assetRepository, projectId, onAttachSegmentTake, logger, isCurrent } = ctx;
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  const durationSeconds = await resolveRecordingDuration(res.recording);
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  const outputAssetId = await persistGeneratedSubtitleFrame({
    assetRepository, recording: res.recording, segId: seg.id, text, character: activeCharacter,
    signature, durationSeconds, projectId, onAttachSegmentTake, logger, isCurrent,
  });
  const record = buildClipRecord({
    recording: res.recording, text, character: activeCharacter, signature, durationSeconds,
  });
  return outputAssetId ? { ...record, audioAssetId: outputAssetId } : record;
}

function useVoiceSynthesisActions(ctx) {
  const {
    synthesizeSpeech, logger, segments, segmentsRef, selectedIds,
    characters, anchors, generationContextRef,
    lockedSeeds, segmentClipsRef, cachedUploadsRef, abortRef, exportControllerRef,
    terminology, pronunciationSignature, speechLanguage,
    assetRepository, projectId, onAttachSegmentTake,
    queueTimingFit, setBusy, setGeneratingSegmentId, setBatchProgress, storeClip, onStatus, onNotify, onUnlockSound, onEngineFailure,
  } = ctx;

  const planTargets = useCallback(ids => {
    const current = generationContextRef.current;
    const plan = buildSubtitleVoiceoverPlan({
      segments: segmentsRef.current || segments,
      selectedIds: ids,
      useTranslation: current.useTranslation,
      speakerVoiceMap: current.speakerVoiceMap,
      fallbackVoiceId: current.fallbackVoiceId,
      anchorTagsByVoiceId: current.anchorTagsByVoiceId,
      pronunciationSignature: current.pronunciationSignature,
      speechLanguage: current.speechLanguage,
      existingClips: segmentClipsRef.current,
    });
    const targetContext = {
      projectId: current.projectId,
      transcriptEpoch: current.transcriptEpoch,
      videoFile: current.videoFile,
      useTranslation: current.useTranslation,
      speechLanguage: current.speechLanguage,
      pronunciationSignature: current.pronunciationSignature,
      hasRevisionConflict: current.hasRevisionConflict,
    };
    return buildVoiceoverTargets({ plan, characters, anchors, context: targetContext });
  }, [segments, segmentsRef, generationContextRef, segmentClipsRef, characters, anchors]);

  const rejectUnavailableVoices = useCallback(targets => {
    const unavailable = targets.find(target => !target.character);
    if (!unavailable) return false;
    const message = `The voice profile “${unavailable.voiceId}” is unavailable. Reassign ${unavailable.seg.speakerId || 'this cue'} before generating narration.`;
    onStatus?.({ message, error: true });
    onNotify?.({ kind: 'error', title: 'Voice profile unavailable', message });
    return true;
  }, [onStatus, onNotify]);

  const rejectProjectConflict = useCallback(() => {
    if (!generationContextRef.current?.hasRevisionConflict) return false;
    const message = 'Resolve the project revision conflict before generating narration.';
    onStatus?.({ message, error: true });
    onNotify?.({ kind: 'error', title: 'Project conflict', message });
    return true;
  }, [generationContextRef, onStatus, onNotify]);

  const cancelVoiceGeneration = useCallback(() => { abortRef.current?.abort(); }, [abortRef]);

  const runVoiceJob = useCallback(async ({ initialSegId, initialMsg, execute }) => {
    if (abortRef.current || exportControllerRef.current || !synthesizeSpeech?.execute) return;
    onUnlockSound?.();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setGeneratingSegmentId(initialSegId);
    onStatus?.({ message: initialMsg, error: false });
    let generatedCount = 0;
    try {
      generatedCount = await execute(controller.signal);
    } catch (err) {
      handleVoiceError({ err, generatedCount, logger, onStatus, onNotify, onEngineFailure });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      setGeneratingSegmentId('');
      setBatchProgress(null);
    }
  }, [abortRef, exportControllerRef, synthesizeSpeech, onUnlockSound, setBusy, setGeneratingSegmentId, setBatchProgress, logger, onStatus, onNotify, onEngineFailure]);

  const generateSegmentVoice = useCallback(async segment => {
    if (rejectProjectConflict()) return;
    const plan = planTargets([segment?.id]);
    if (plan.missingTextIds.length) {
      const msg = 'Refresh the translated dialogue for this cue before generating translated narration.';
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'Translation needs review', message: msg });
      return;
    }
    if (!plan.targets.length) {
      const msg = 'Add subtitle text to this frame before generating voice.';
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'Empty subtitle frame', message: msg });
      return;
    }
    const target = plan.targets[0];
    if (rejectUnavailableVoices([target])) return;
    const { seg, text, character, anchor, signature, anchorTag } = target;
    await runVoiceJob({
      initialSegId: seg.id,
      initialMsg: `Generating voice (${character.name})…`,
      execute: async signal => {
        const res = await synthesizeOneFrame({
          synthesizeSpeech, text, character, anchor,
          cachedUpload: cachedUploadsRef.current[character.id] || null,
          seed: lockedSeeds?.[character.id] ?? '',
          terminology, speechLanguage, signal,
          onReferenceUploaded: fileData => { cachedUploadsRef.current[character.id] = fileData; },
        });
        if (signal.aborted) throw new SynthesisCancelledError();
        const isCurrent = () => isVoiceoverTargetCurrent(target, generationContextRef);
        if (!isCurrent()) throw new StaleSubtitleInputError();
        const clipRecord = await resolveSynthesizedClipRecord({
          res, seg, text, activeCharacter: character, signature, assetRepository, projectId,
          onAttachSegmentTake, logger, isCurrent,
        });
        if (!isCurrent()) throw new StaleSubtitleInputError();
        storeClip(seg.id, clipRecord);
        queueTimingFit([seg.id]);
        const doneMsg = `Voice ready for frame (${character.name}).`;
        onStatus?.({ message: doneMsg, error: false });
        onNotify?.({ kind: 'success', title: 'Subtitle voice ready', message: doneMsg });
        return 1;
      },
    });
  }, [queueTimingFit, rejectProjectConflict, planTargets, rejectUnavailableVoices, lockedSeeds, terminology, speechLanguage, cachedUploadsRef, synthesizeSpeech, runVoiceJob, generationContextRef, storeClip, assetRepository, projectId, onAttachSegmentTake, logger, onStatus, onNotify]);

  const generateSelectedVoices = useCallback(async () => {
    if (rejectProjectConflict()) return;
    const plan = planTargets(selectedIds);
    const targets = plan.targets;
    if (plan.missingTextIds.length) {
      const msg = `Refresh translated dialogue for all ${plan.missingTextIds.length} selected cue${plan.missingTextIds.length === 1 ? '' : 's'} before generating; no partial narration was started.`;
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'Translation needs review', message: msg });
      return;
    }
    if (!targets.length) {
      const msg = 'Select at least one non-empty subtitle frame first.';
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'No frames selected', message: msg });
      return;
    }
    if (rejectUnavailableVoices(targets)) return;
    await runVoiceJob({
      initialSegId: targets[0].seg.id,
      initialMsg: `Generating voice 1 of ${targets.length}…`,
      execute: async signal => {
        let done = 0;
        const sessions = new Map();
        for (let i = 0; i < targets.length; i++) {
          if (signal.aborted) throw new SynthesisCancelledError();
          const target = targets[i];
          const { seg, text, character, anchor, anchorTag, signature } = target;
          const isCurrent = () => isVoiceoverTargetCurrent(target, generationContextRef);
          if (!isCurrent()) throw new StaleSubtitleInputError();
          if (target.isCurrent && segmentClipsRef.current[seg.id]?.signature === signature) {
            done += 1;
            continue;
          }
          let session = sessions.get(character.id);
          if (!session) {
            session = { anchor, upload: cachedUploadsRef.current[character.id] || null };
            sessions.set(character.id, session);
          }
          setGeneratingSegmentId(seg.id);
          setBatchProgress({ completed: i, total: targets.length, currentSegmentId: seg.id });
          onStatus?.({ message: `Generating voice ${i + 1} of ${targets.length} (${character.name})…`, error: false });
          const res = await synthesizeOneFrame({
            synthesizeSpeech, text, character, anchor: session.anchor,
            cachedUpload: session.upload, seed: lockedSeeds?.[character.id] ?? '',
            terminology, speechLanguage, signal,
            onReferenceUploaded: fileData => {
              session.upload = fileData;
              if (anchor) cachedUploadsRef.current[character.id] = fileData;
            },
          });
          if (signal.aborted) throw new SynthesisCancelledError();
          if (!isCurrent()) throw new StaleSubtitleInputError();
          if (!session.anchor && res.recording?.anchorBlob) {
            const promptText = String(res.recording.anchorTranscript || text || '').trim();
            session.anchor = {
              characterId: character.id,
              blob: res.recording.anchorBlob,
              promptText,
              exactClone: Boolean(promptText),
              seed: res.recording.seed ?? null,
            };
            session.upload = res.uploadedFileData || session.upload;
          }
          const clipRecord = await resolveSynthesizedClipRecord({
            res, seg, text, activeCharacter: character, signature, assetRepository, projectId,
            onAttachSegmentTake, logger, isCurrent,
          });
          if (!isCurrent()) throw new StaleSubtitleInputError();
          storeClip(seg.id, clipRecord);
          done += 1;
        }
        queueTimingFit(targets.map(target => target.seg.id));
        const summary = `Voice ready for ${targets.length} selected ${targets.length === 1 ? 'frame' : 'frames'}.`;
        onStatus?.({ message: summary, error: false });
        onNotify?.({ kind: 'success', title: 'Selected voiceover ready', message: summary });
        return done;
      },
    });
  }, [queueTimingFit, rejectProjectConflict, planTargets, selectedIds, rejectUnavailableVoices, lockedSeeds, terminology, speechLanguage, segmentClipsRef, cachedUploadsRef, synthesizeSpeech, runVoiceJob, setGeneratingSegmentId, setBatchProgress, generationContextRef, storeClip, assetRepository, projectId, onAttachSegmentTake, logger, onStatus, onNotify]);

  return { generateSegmentVoice, generateSelectedVoices, cancelVoiceGeneration, planTargets, rejectUnavailableVoices, rejectProjectConflict };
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

function narrationReadinessMessage({ readiness, segmentClips, isClipStale }) {
  if (readiness.selectionRequired) return 'Select one or more dialogue cues before exporting selected-cue narration.';
  if (!readiness.segments.length) return 'The narration scope contains no dialogue cues.';
  if (readiness.missingTranslationIds.length || readiness.staleTranslationIds.length) {
    return `Translated narration is incomplete: ${readiness.missingTranslationIds.length} missing and ${readiness.staleTranslationIds.length} stale cues in the ${readiness.scope} scope.`;
  }
  const missing = readiness.segments.filter(segment => !segmentClips?.[segment.id]?.blob || isClipStale(segment)).length;
  return missing ? `Generate current narration for all ${missing} cues in the ${readiness.scope} scope.` : '';
}

function notifyNarrationReadinessFailure(message, { onStatus, onNotify, throwOnError = false } = {}) {
  if (!message) return false;
  onStatus?.({ message, error: true });
  onNotify?.({ kind: 'error', title: 'Narration export blocked', message });
  if (throwOnError) throw new Error(message);
  return true;
}

function useMismatchControls({ segments, segmentClipsRef, setSpillApprovals, mediaDuration, storeClip, assetRepository, projectId, onAttachSegmentTake, onStatus, onNotify, logger }) {
  const approveSegmentSpill = useCallback(segId => {
    const idx = (segments || []).findIndex(seg => seg.id === segId);
    const segment = idx >= 0 ? segments[idx] : null;
    const clip = segmentClipsRef.current[segId];
    if (!segment || !clip) return false;
    const approval = createSpillApproval(segment, clip);
    const nextSeg = idx < segments.length - 1 ? segments[idx + 1] : null;
    if (!isSpillApprovalValid(approval, { segment, clip, nextSegment: nextSeg, mediaDuration })) {
      const cueSpan = (Number(segment.end) || 0) - Math.max(0, Number(segment.start) || 0);
      const msg = cueSpan < MIN_SPILL_CUE_DURATION_SEC
        ? `Cannot allow spill: extend Cue #${idx + 1} to at least ${MIN_SPILL_CUE_DURATION_SEC.toFixed(2)}s first.`
        : 'Cannot allow spill: speech collides with the next cue or video end.';
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'Spill blocked', message: msg });
      return false;
    }
    setSpillApprovals(prev => ({ ...prev, [segId]: approval }));
    onStatus?.({ message: `Allowed speech spill for Cue #${idx + 1} into trailing pause.`, error: false });
    return true;
  }, [segments, segmentClipsRef, setSpillApprovals, mediaDuration, onStatus, onNotify]);

  const revokeSegmentSpill = useCallback(segId => {
    setSpillApprovals(prev => {
      if (!(segId in prev)) return prev;
      const { [segId]: _removed, ...rest } = prev;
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
      const preTrimClip = clip.preTrimClip || {
        blob: clip.blob, durationSeconds: clip.durationSeconds, audioAssetId: clip.audioAssetId || null,
      };
      const { outputAssetId } = await uploadSubtitleFrameAsset({
        assetRepository, recording: { blob: res.blob }, segId, idx, projectId, logger,
      });
      if (outputAssetId) {
        onAttachSegmentTake?.(segId, {
          audioAssetId: outputAssetId, text: clip.text, characterId: clip.characterId,
          characterName: clip.characterName, signature: clip.signature, durationSeconds: res.durationSeconds,
          seed: clip.seed ?? null, preTrimAssetId: preTrimClip.audioAssetId || null,
          preTrimDuration: preTrimClip.durationSeconds ?? null,
        });
      }
      storeClip(segId, {
        ...clip, blob: res.blob, url: createBlobUrl(res.blob), durationSeconds: res.durationSeconds,
        preTrimClip, ...(outputAssetId ? { audioAssetId: outputAssetId } : {}),
      });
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
      onAttachSegmentTake?.(segId, {
        audioAssetId: prevAssetId, text: clip.text, characterId: clip.characterId,
        characterName: clip.characterName, signature: clip.signature,
        durationSeconds: clip.preTrimClip.durationSeconds, seed: clip.seed ?? null,
      });
    }
    storeClip(segId, {
      ...clip,
      blob: clip.preTrimClip.blob,
      url: createBlobUrl(clip.preTrimClip.blob),
      durationSeconds: clip.preTrimClip.durationSeconds,
      audioAssetId: prevAssetId,
      preTrimClip: null,
    });
    onStatus?.({ message: 'Restored original untrimmed clip audio.', error: false });
    return true;
  }, [segmentClipsRef, storeClip, onAttachSegmentTake, onStatus]);

  return { approveSegmentSpill, revokeSegmentSpill, trimSegmentClipToInterval, undoTrimSegmentClip };
}

function resolveSafeTrimSeconds(segments, idx, mediaDuration, targetDurationSec) {
  if (Number.isFinite(targetDurationSec) && targetDurationSec > 0) return targetDurationSec;
  const seg = segments[idx];
  const start = Math.max(0, Number(seg.start) || 0);
  const cueDur = Math.max(0, (Number(seg.end) || 0) - start);
  const nextSeg = idx < segments.length - 1 ? segments[idx + 1] : null;
  const nextCap = nextSeg ? Math.max(0, (Number(nextSeg.start) || 0) - start) : Infinity;
  const mediaCap = Number.isFinite(mediaDuration) && mediaDuration > 0 ? Math.max(0, mediaDuration - start) : Infinity;
  return Math.min(cueDur, nextCap, mediaCap);
}

/**
 * Coordinates per-frame and multi-selected subtitle Text-to-Speech synthesis, inline audio playback, combined WAV downloads, and time-aligned dubbed MP4 export.
 * Inputs: `{ segments, useTranslation, videoFile, jobId, vocalSeparationJobId, isAudioOnly, voiceCatalog, onStatus, onNotify, onUnlockSound, onEngineFailure }`.
 * Outputs: selection state, character state, per-frame clip map, combined voiceover clip, playback, synthesis, and dub export handlers.
 * Side effects: invokes `services.synthesizeSpeech` and `services.mediaSubtitleGateway.exportDubbedVideo`, plays browser audio, and manages/revokes `blob:` URLs.
 * Failure modes: surfaces validation, cancellation, and engine errors cleanly via status/toasts without discarding prior clips.
 * @param {object} config - Hook configuration.
 * @returns {object} Subtitle voiceover controller.
 */
const RATE_LIMIT_RETRY_DELAY_MS = 500;

function isRateLimitedError(err) {
  return err?.status === 429 || err?.statusCode === 429 || err?.code === 'RATE_LIMIT_EXCEEDED';
}

async function withRateLimitRetry(operation, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      if (!isRateLimitedError(err) || attempt === retries) throw err;
      await new Promise(resolve => globalThis.setTimeout(resolve, RATE_LIMIT_RETRY_DELAY_MS * (attempt + 1)));
    }
  }
  return undefined;
}

async function uploadSubtitleFrameAsset({ assetRepository, recording, segId, idx, projectId, logger }) {
  if (!assetRepository?.uploadAsset || !recording?.blob) return { outputAssetId: null, artifact: null };
  const fileName = `frame-${String(idx + 1).padStart(2, '0')}.wav`;
  try {
    const uploaded = await withRateLimitRetry(() => assetRepository.uploadAsset({
      bytes: recording.blob,
      fileName,
      kind: 'audio',
      mimeType: recording.blob.type || 'audio/wav',
      projectId: projectId || undefined,
    }));
    const assetId = uploaded?.asset?.id || null;
    if (!assetId) return { outputAssetId: null, artifact: null };
    return {
      outputAssetId: assetId,
      artifact: { itemId: segId, segmentId: segId, assetId, takeId: recording.id || null, kind: 'audio', fileName, mimeType: recording.blob.type || 'audio/wav', sizeBytes: recording.blob.size || 0 },
    };
  } catch (err) {
    logger?.warn?.('useSubtitleVoiceover.uploadSubtitleFrameAsset', err?.message || 'Could not persist subtitle frame audio asset');
    return { outputAssetId: null, artifact: null };
  }
}

function syncTrackedJobUi(productionJobs, job) {
  if (job && productionJobs?.syncJob) productionJobs.syncJob(job);
  else if (productionJobs?.refreshJobs) void productionJobs.refreshJobs();
}

async function startTrackedSubtitleJob({ jobRepository, spec, workerSessionId, productionJobs, logger }) {
  if (!jobRepository?.enqueueJob) return null;
  let createdId = null;
  try {
    const { job: created } = await jobRepository.enqueueJob(spec);
    createdId = created.id;
    await jobRepository.updateJob(created.id, { action: 'prepare', workerSessionId });
    const started = (await jobRepository.updateJob(created.id, { action: 'start', workerSessionId }))?.job;
    syncTrackedJobUi(productionJobs, started || created);
    return created.id;
  } catch (err) {
    logger?.error?.('useSubtitleVoiceover.startTrackedSubtitleJob', err, { type: spec?.type, createdId });
    if (createdId && jobRepository?.cancelJob) {
      await jobRepository.cancelJob(createdId, { finalize: true }).catch(cleanupErr => {
        logger?.warn?.('useSubtitleVoiceover.cleanupOrphanedJob', cleanupErr?.message || 'Could not cancel partially created job', { createdId });
      });
    }
    return null;
  }
}

async function finalizeTrackedSubtitleJob({ jobRepository, jobId, outcome, err, reason = '', productionJobs, logger }) {
  if (!jobRepository || !jobId) return;
  let finalJob = null;
  try {
    if (outcome === 'completed') {
      try {
        finalJob = (await withRateLimitRetry(() => jobRepository.updateJob(jobId, { action: 'complete' })))?.job;
      } catch (completeErr) {
        logger?.warn?.('useSubtitleVoiceover.completeFallbackInterrupt', completeErr?.message || 'Could not finalize completed job; marking interrupted', { jobId });
        finalJob = (await withRateLimitRetry(() => jobRepository.interruptJob(jobId, {
          reason: 'Interrupted before all frame artifacts were recorded. Retry to finish remaining frames.',
        })))?.job;
      }
    } else if (outcome === 'interrupted') {
      finalJob = (await withRateLimitRetry(() => jobRepository.interruptJob(jobId, {
        reason: reason || 'Interrupted before completion. Retry to resume remaining frames.',
      })))?.job;
    } else if (outcome === 'cancelled') {
      finalJob = (await withRateLimitRetry(() => jobRepository.cancelJob(jobId, { finalize: true })))?.job;
    } else {
      finalJob = (await withRateLimitRetry(() => jobRepository.updateJob(jobId, {
        action: 'fail', code: err?.code || 'VOICEOVER_ERROR', message: err?.message || 'Subtitle voiceover failed.',
      })))?.job;
    }
  } catch (updateErr) {
    logger?.error?.('useSubtitleVoiceover.finalizeTrackedSubtitleJob', updateErr, { jobId, outcome });
  } finally {
    syncTrackedJobUi(productionJobs, finalJob);
  }
}

const SUBTITLE_JOB_HEARTBEAT_MS = 10_000;

async function assertSubtitleJobNotCancelled({ jobRepository, jobId, signal, logger }) {
  if (signal?.aborted) throw new SynthesisCancelledError();
  if (!jobRepository || !jobId) return;
  const res = await jobRepository.getJob(jobId).catch(err => {
    logger?.debug?.('useSubtitleVoiceover.assertSubtitleJobNotCancelled', err?.message || 'Could not poll job status', { jobId });
    return null;
  });
  const status = (res?.job ?? res)?.status;
  if (status === 'cancel_requested' || status === 'cancelled') throw new SynthesisCancelledError();
}

function startSubtitleJobHeartbeat({ jobRepository, jobId, workerSessionId, controller, userCancelledRef, productionJobs, logger }) {
  if (!jobRepository?.updateJob || !jobId) return undefined;
  const timer = globalThis.setInterval?.(() => {
    void jobRepository.updateJob(jobId, { action: 'heartbeat', workerSessionId })
      .then(res => {
        const latest = res?.job;
        if (!latest) return;
        syncTrackedJobUi(productionJobs, latest);
        if (latest.status === 'cancel_requested' || latest.status === 'cancelled') {
          if (userCancelledRef) userCancelledRef.current = true;
          controller?.abort();
        }
      })
      .catch(err => {
        logger?.debug?.('useSubtitleVoiceover.heartbeat', err?.message || 'Heartbeat skipped', { jobId });
      });
  }, SUBTITLE_JOB_HEARTBEAT_MS);
  timer?.unref?.();
  return timer;
}

function createTrackedSubtitleSpec({ targets, projectTitle, videoFile, projectId, activeCharacter, items, artifacts, lockedSeeds, terminology, speechLanguage }) {
  return {
    type: 'subtitle_voiceover',
    title: `${projectTitle || videoFile?.name || 'Subtitle Voiceover'} (${targets.length} frames)`,
    projectId: projectId || null,
    projectTitle: projectTitle || videoFile?.name || '',
    items,
    artifacts,
    metadata: {
      sourceWorkspace: 'subtitles',
      voiceId: activeCharacter.id,
      voiceIds: [...new Set(targets.map(target => target.voiceId))],
      voiceAssignments: Object.fromEntries(targets.map(target => [target.seg.id, target.voiceId])),
      seed: lockedSeeds?.[activeCharacter.id] ?? '',
      terminology,
      speechLanguage,
    },
  };
}

async function recordTrackedSubtitleItem(ctx, target, { outputAssetId, artifact, takeId = null, durationSeconds = null, seed = null } = {}) {
  if (!ctx.trackedJobId) return true;
  const { seg, signature } = target;
  const updated = (await withRateLimitRetry(() => ctx.jobRepository.updateJob(ctx.trackedJobId, {
    action: 'item_complete',
    itemId: seg.id,
    outputAssetId,
    takeId,
    durationSeconds,
    seed,
    artifact: artifact ? { ...artifact, durationSeconds, signature } : undefined,
  })).catch(err => {
    ctx.logger?.warn?.('useSubtitleVoiceover.itemComplete', err?.message || 'Could not record completed frame', {
      trackedJobId: ctx.trackedJobId,
      segId: seg.id,
    });
    return null;
  }))?.job;
  if (updated) syncTrackedJobUi(ctx.productionJobs, updated);
  return Boolean(updated);
}

function attachTrackedSubtitleTake(ctx, target, { recording, outputAssetId, durationSeconds, clip, store = false } = {}) {
  const { seg, text, character, signature } = target;
  if (clip && store) ctx.storeClip(seg.id, { ...clip, ...(outputAssetId ? { audioAssetId: outputAssetId } : {}) });
  if (!outputAssetId) return;
  ctx.onAttachSegmentTake?.(seg.id, {
    takeId: recording?.id || null,
    audioAssetId: outputAssetId,
    text,
    characterId: character.id,
    characterName: character.name,
    signature,
    durationSeconds,
    seed: recording?.seed ?? null,
  });
}

async function persistCachedTrackedSubtitleTarget(ctx, target, existing) {
  const { idx, trackedJobId, assetRepository, projectId, logger } = ctx;
  const { seg } = target;
  if (!trackedJobId || existing.audioAssetId) return true;
  const { outputAssetId, artifact } = await uploadSubtitleFrameAsset({
    assetRepository,
    recording: { blob: existing.blob, id: existing.takeId || null },
    segId: seg.id,
    idx,
    projectId,
    logger,
  });
  if (!ctx.isCurrent()) throw new StaleSubtitleInputError();
  attachTrackedSubtitleTake(ctx, target, {
    recording: { id: existing.takeId || null, seed: existing.seed ?? null },
    outputAssetId,
    durationSeconds: existing.durationSeconds ?? null,
    clip: existing,
    store: Boolean(outputAssetId),
  });
  const jobUpdated = await recordTrackedSubtitleItem(ctx, target, {
    outputAssetId,
    artifact,
    takeId: existing.takeId || null,
    durationSeconds: existing.durationSeconds ?? null,
    seed: existing.seed ?? null,
  });
  return (!assetRepository?.uploadAsset || Boolean(outputAssetId)) && jobUpdated;
}

async function synthesizeTrackedSubtitleTarget(ctx, target) {
  const { idx, total, trackedJobId, workerSessionId, signal, session } = ctx;
  const { seg, text, character, anchor, signature } = target;
  ctx.setGeneratingSegmentId(seg.id);
  ctx.setBatchProgress({ completed: idx, total, currentSegmentId: seg.id });
  ctx.onStatus?.({ message: `Generating voice ${idx + 1} of ${total} (${character.name})…`, error: false });
  if (trackedJobId) {
    await withRateLimitRetry(() => ctx.jobRepository.updateJob(trackedJobId, {
      action: 'item_start', itemId: seg.id, workerSessionId,
    })).catch(err => {
      ctx.logger?.debug?.('useSubtitleVoiceover.itemStart', err?.message || 'Could not mark item running', { trackedJobId, segId: seg.id });
    });
  }
  if (!ctx.isCurrent()) throw new StaleSubtitleInputError();
  const voiceSession = session.get(character.id) || { anchor, upload: ctx.cachedUploadsRef.current[character.id] || null };
  session.set(character.id, voiceSession);
  const res = await synthesizeOneFrame({
    synthesizeSpeech: ctx.synthesizeSpeech,
    text,
    character,
    anchor: voiceSession.anchor,
    cachedUpload: voiceSession.upload,
    seed: ctx.lockedSeeds?.[character.id] ?? '',
    terminology: ctx.terminology,
    speechLanguage: ctx.speechLanguage,
    signal,
    onReferenceUploaded: fileData => {
      voiceSession.upload = fileData;
      if (anchor) ctx.cachedUploadsRef.current[character.id] = fileData;
    },
  });
  if (signal?.aborted) throw new SynthesisCancelledError();
  if (!ctx.isCurrent()) throw new StaleSubtitleInputError();
  if (!voiceSession.anchor && res.recording?.anchorBlob) {
    const promptText = String(res.recording.anchorTranscript || text || '').trim();
    voiceSession.anchor = {
      characterId: character.id,
      blob: res.recording.anchorBlob,
      promptText,
      exactClone: Boolean(promptText),
      seed: res.recording.seed ?? null,
    };
    voiceSession.upload = res.uploadedFileData || voiceSession.upload;
  }
  const durationSeconds = await resolveRecordingDuration(res.recording);
  if (!ctx.isCurrent()) throw new StaleSubtitleInputError();
  const { outputAssetId, artifact } = await uploadSubtitleFrameAsset({
    assetRepository: ctx.assetRepository,
    recording: res.recording,
    segId: seg.id,
    idx,
    projectId: ctx.projectId,
    logger: ctx.logger,
  });
  if (!ctx.isCurrent()) throw new StaleSubtitleInputError();
  const clip = buildClipRecord({ recording: res.recording, text, character, signature, durationSeconds });
  attachTrackedSubtitleTake(ctx, target, { recording: res.recording, outputAssetId, durationSeconds, clip, store: true });
  const jobUpdated = await recordTrackedSubtitleItem(ctx, target, {
    outputAssetId,
    artifact,
    takeId: res.recording?.id || null,
    durationSeconds,
    seed: res.recording?.seed ?? null,
  });
  return (!ctx.assetRepository?.uploadAsset || Boolean(outputAssetId)) && jobUpdated;
}

async function processTrackedSubtitleTarget(ctx) {
  const { target, idx, total } = ctx;
  const existing = ctx.segmentClipsRef.current[target.seg.id];
  const targetContext = { ...ctx, isCurrent: () => isVoiceoverTargetCurrent(target, ctx.generationContextRef) };
  if (!targetContext.isCurrent()) throw new StaleSubtitleInputError();
  if (target.isCurrent && existing?.signature === target.signature && existing?.blob) {
    ctx.setBatchProgress({ completed: idx + 1, total, currentSegmentId: target.seg.id });
    return persistCachedTrackedSubtitleTarget(targetContext, target, existing);
  }
  return synthesizeTrackedSubtitleTarget(targetContext, target);
}

async function fetchOptionalPreTrimClip(assetRepository, spec, logger) {
  if (!spec.preTrimAssetId) return null;
  const rawPre = await assetRepository.getAssetBinary(spec.preTrimAssetId).catch(err => {
    logger?.debug?.('useSubtitleVoiceover.hydratePreTrim', err?.message || 'Pre-trim clip unavailable', { preTrimAssetId: spec.preTrimAssetId });
    return null;
  });
  if (!rawPre?.bytes) return null;
  return {
    blob: new Blob([rawPre.bytes], { type: rawPre.mimeType || 'audio/wav' }),
    durationSeconds: spec.preTrimDuration,
    audioAssetId: spec.preTrimAssetId,
  };
}

async function buildHydratedSubtitleClip({ seg, spec, assetRepository, characters, anchorTag, pronunciationSignature, logger, withUrl = true }) {
  const fetched = await assetRepository.getAssetBinary(spec.audioAssetId);
  if (!fetched?.bytes) return null;
  const blob = new Blob([fetched.bytes], { type: fetched.mimeType || 'audio/wav' });
  const durationSeconds = await resolveRecordingDuration({ blob, audioDurationSeconds: spec.durationSeconds });
  const character = findCharacterById(characters, spec.characterId);
  const text = spec.text || seg.translatedText || seg.text || '';
  const signature = spec.signature || buildSubtitleSpeechSignature({
    text, characterId: character.id, anchorTag, pronunciationTag: pronunciationSignature,
  });
  const preTrimClip = await fetchOptionalPreTrimClip(assetRepository, spec, logger);
  const base = buildClipRecord({ recording: { blob, seed: spec.seed, audioDurationSeconds: durationSeconds }, text, character, signature, durationSeconds });
  if (!withUrl && base.url) revokeBlobUrl(base.url);
  return {
    ...base,
    url: withUrl ? base.url : '',
    takeId: spec.takeId || null,
    audioAssetId: spec.audioAssetId,
    preTrimClip,
  };
}

function hydrateSingleSegmentTake(ctx, seg, spec) {
  const { inFlightRef, hydrationEpochRef, segmentsRef, segmentClipsRef, takeClipCacheRef, assetRepository, characters, anchorTag, pronunciationSignature, mountedRef, storeHydratedClip, logger } = ctx;
  const cached = takeClipCacheRef?.current?.get(spec.audioAssetId);
  if (cached?.blob) {
    storeHydratedClip(seg.id, { ...cached, url: createBlobUrl(cached.blob) });
    return;
  }
  const cacheKey = `${seg.id}:${spec.audioAssetId}`;
  if (inFlightRef.current.has(cacheKey)) return;
  inFlightRef.current.add(cacheKey);
  const startEpoch = hydrationEpochRef.current;
  void buildHydratedSubtitleClip({ seg, spec, assetRepository, characters, anchorTag, pronunciationSignature, logger, withUrl: false })
    .then(clip => {
      if (!mountedRef.current || hydrationEpochRef.current !== startEpoch || !clip?.blob) return;
      takeClipCacheRef?.current?.set(spec.audioAssetId, clip);
      const liveSeg = (segmentsRef.current || []).find(item => item?.id === seg.id);
      const liveSpec = extractActiveSubtitleTakeSpec(liveSeg);
      if (!liveSpec || liveSpec.audioAssetId !== spec.audioAssetId) return;
      if (segmentClipsRef.current[seg.id]?.audioAssetId === spec.audioAssetId) return;
      storeHydratedClip(seg.id, { ...clip, url: createBlobUrl(clip.blob) });
    })
    .catch(err => logger?.warn?.('useSubtitleVoiceover.hydratePersistedTake', err?.message || 'Could not restore take audio', { segId: seg.id, audioAssetId: spec.audioAssetId }))
    .finally(() => { inFlightRef.current.delete(cacheKey); });
}

function useHydratePersistedSubtitleTakes(opts) {
  const { segments, segmentClips, hydrationEpochRef, segmentsRef, segmentClipsRef, takeClipCacheRef, assetRepository, characters, anchorTag, pronunciationSignature, generatingSegmentId, mountedRef, storeHydratedClip, logger } = opts;
  const inFlightRef = useRef(new Set());
  useEffect(() => {
    if (!Array.isArray(segments) || segments.length === 0) return;
    const ctx = { inFlightRef, hydrationEpochRef, segmentsRef, segmentClipsRef, takeClipCacheRef, assetRepository, characters, anchorTag, pronunciationSignature, mountedRef, storeHydratedClip, logger };
    for (const seg of segments) {
      const spec = extractActiveSubtitleTakeSpec(seg);
      if (!spec?.audioAssetId || generatingSegmentId === seg.id) continue;
      if (segmentClips?.[seg.id]?.audioAssetId === spec.audioAssetId) continue;
      if (!takeClipCacheRef?.current?.has(spec.audioAssetId) && !assetRepository?.getAssetBinary) continue;
      hydrateSingleSegmentTake(ctx, seg, spec);
    }
  }, [segments, segmentClips, hydrationEpochRef, segmentsRef, segmentClipsRef, takeClipCacheRef, assetRepository, characters, anchorTag, pronunciationSignature, generatingSegmentId, mountedRef, storeHydratedClip, logger]);
}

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
  const anchorTag = buildAnchorTag(activeAnchor);
  const anchorTagsByVoiceId = useMemo(() => Object.fromEntries(
    characters.map(character => [character.id, buildAnchorTag(anchors[character.id] || null)])
  ), [characters, anchors]);
  const effectiveTotalDuration = totalDuration || mediaDuration || 0;

  const [segmentClips, setSegmentClips] = useState({});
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

  const segmentClipsRef = useRef(segmentClips);
  segmentClipsRef.current = segmentClips;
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
  const clipUrlsRef = useRef(new Map());
  const takeClipCacheRef = useRef(new Map());
  const hydrationEpochRef = useRef(0);
  const cachedUploadsRef = useRef({});
  const abortRef = useRef(null);
  const exportControllerRef = useRef(null);
  const mountedRef = useRef(true);
  const userCancelledRef = useRef(false);

  const { selectedIds, toggleSelectSegment, toggleSelectAll, selectSegments, clearSelection } = useVoiceSelectionState(segments);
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
  const previewNarrationScope = selectedIds.length ? 'selected' : 'all';
  const voiceoverReadiness = useMemo(() => resolveSubtitleDubNarrationScope({
    segments, selectedIds, useTranslation, scope: previewNarrationScope,
  }), [segments, selectedIds, useTranslation, previewNarrationScope]);
  const { combinedClip, clearCombined } = useCombinedVoiceoverState({ segments, selectedIds, segmentClips, pauseGapMs, narrationScope: previewNarrationScope, logger });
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

  const storeHydratedClip = useCallback((segId, clip) => {
    const prevUrl = clipUrlsRef.current.get(segId);
    if (prevUrl) revokeBlobUrl(prevUrl);
    clipUrlsRef.current.set(segId, clip.url);
    if (clip?.audioAssetId && clip?.blob) {
      takeClipCacheRef.current.set(clip.audioAssetId, { ...clip, url: '' });
    }
    setSegmentClips(prev => ({ ...prev, [segId]: clip }));
  }, []);

  const dropSegmentClipEntry = useCallback((segId, { clearSpill = true } = {}) => {
    const prevUrl = clipUrlsRef.current.get(segId);
    if (prevUrl) {
      revokeBlobUrl(prevUrl);
      clipUrlsRef.current.delete(segId);
    }
    setSegmentClips(prev => {
      if (!(segId in prev)) return prev;
      const { [segId]: _removed, ...rest } = prev;
      return rest;
    });
    if (clearSpill) {
      setSpillApprovals(prev => {
        if (!(segId in prev)) return prev;
        const { [segId]: _removed, ...rest } = prev;
        return rest;
      });
    }
  }, [setSpillApprovals]);

  const storeClip = useCallback((segId, clip) => {
    storeHydratedClip(segId, clip);
    setSpillApprovals(prev => {
      if (!(segId in prev)) return prev;
      const { [segId]: _removed, ...rest } = prev;
      return rest;
    });
  }, [storeHydratedClip, setSpillApprovals]);

  const removeSegmentClip = useCallback(segId => {
    cancelPendingTakePlayback(segId);
    if (playingSegmentId === segId || playingTake.segmentId === segId) stopPlayback();
    dropSegmentClipEntry(segId);
    onClearSegmentTakes?.(segId);
  }, [playingSegmentId, playingTake.segmentId, cancelPendingTakePlayback, stopPlayback, dropSegmentClipEntry, onClearSegmentTakes]);

  const selectSegmentTake = useCallback((segId, takeId) => {
    if (!segId || !takeId) return false;
    const seg = (segmentsRef.current || []).find(item => item?.id === segId);
    const spec = extractSubtitleTakeSpec(seg, takeId);
    if (!spec) return false;
    cancelPendingTakePlayback(segId);
    if (playingSegmentId === segId || playingTake.segmentId === segId) stopPlayback();
    onSelectSegmentTake?.(segId, takeId);
    const cached = spec.audioAssetId ? takeClipCacheRef.current.get(spec.audioAssetId) : null;
    if (cached?.blob) {
      storeClip(segId, { ...cached, url: createBlobUrl(cached.blob) });
    } else {
      dropSegmentClipEntry(segId);
    }
    return true;
  }, [playingSegmentId, playingTake.segmentId, cancelPendingTakePlayback, stopPlayback, onSelectSegmentTake, storeClip, dropSegmentClipEntry]);

  const deleteSegmentTake = useCallback((segId, takeId) => {
    if (!segId || !takeId) return false;
    const seg = (segmentsRef.current || []).find(item => item?.id === segId);
    const takes = Array.isArray(seg?.takes) ? seg.takes : [];
    const targetTake = takes.find(t => t?.id === takeId || t?.takeId === takeId);
    if (!targetTake) return false;
    cancelPendingTakePlayback(segId, takeId);
    if (playingTake.segmentId === segId && playingTake.takeId === takeId) stopPlayback();
    if (targetTake.isSelected && playingSegmentId === segId) stopPlayback();
    const remaining = takes.filter(t => t?.id !== takeId && t?.takeId !== takeId);
    onDeleteSegmentTake?.(segId, takeId);
    if (remaining.length === 0) {
      dropSegmentClipEntry(segId);
      return true;
    }
    if (targetTake.isSelected) {
      const nextActive = remaining.find(t => t?.isSelected) || remaining[remaining.length - 1];
      const nextAssetId = nextActive?.audioAssetId || '';
      const cached = nextAssetId ? takeClipCacheRef.current.get(nextAssetId) : null;
      if (cached?.blob) {
        storeClip(segId, { ...cached, url: createBlobUrl(cached.blob) });
      } else {
        dropSegmentClipEntry(segId);
      }
    }
    return true;
  }, [playingSegmentId, playingTake.segmentId, playingTake.takeId, cancelPendingTakePlayback, stopPlayback, onDeleteSegmentTake, dropSegmentClipEntry, storeClip]);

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
  }, [stopPlayback, clearSelection, clearCombined, clearAligned, spillApprovalsProp]);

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
    segments, segmentClips, hydrationEpochRef, segmentsRef, segmentClipsRef, takeClipCacheRef, assetRepository, characters, anchorTag,
    pronunciationSignature, generatingSegmentId, mountedRef, storeHydratedClip, logger,
  });

  useEffect(() => {
    const validIds = new Set((segments || []).map(seg => seg.id));
    setSegmentClips(prev => {
      let changed = false;
      const next = {};
      for (const [id, clip] of Object.entries(prev)) {
        if (validIds.has(id)) {
          next[id] = clip;
        } else {
          changed = true;
          revokeBlobUrl(clipUrlsRef.current.get(id));
          clipUrlsRef.current.delete(id);
        }
      }
      return changed ? next : prev;
    });
    setSpillApprovals(prev => {
      const keys = Object.keys(prev);
      if (!keys.some(id => !validIds.has(id))) return prev;
      return Object.fromEntries(keys.filter(id => validIds.has(id)).map(id => [id, prev[id]]));
    });
  }, [segments, setSpillApprovals]);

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

  const isClipStale = useCallback(segment => {
    const clip = segmentClips[segment?.id];
    if (!clip) return false;
    const text = resolveSubtitleSpeechText(segment, useTranslation);
    const voiceId = resolveSubtitleVoiceId(segment, {
      speakerVoiceMap: normalizedSpeakerVoiceMap,
      fallbackVoiceId: activeCharacter.id,
    });
    const resolvedAnchorTag = anchorTagsByVoiceId[voiceId] || '';
    const expected = buildSubtitleSpeechSignature({
      text,
      characterId: voiceId,
      anchorTag: resolvedAnchorTag,
      pronunciationTag: pronunciationSignature,
      languageTag: speechLanguage,
    });
    return !characters.some(character => character.id === voiceId) || clip.signature !== expected;
  }, [segmentClips, useTranslation, activeCharacter.id, normalizedSpeakerVoiceMap, anchorTagsByVoiceId, pronunciationSignature, speechLanguage, characters]);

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

  const synthesis = useVoiceSynthesisActions({
    synthesizeSpeech, logger, segments, segmentsRef, selectedIds, useTranslation, activeCharacter,
    speakerVoiceMap: normalizedSpeakerVoiceMap, characters, anchors, anchorTagsByVoiceId, generationContextRef,
    lockedSeeds, segmentClipsRef, cachedUploadsRef, abortRef, exportControllerRef,
    terminology, pronunciationSignature, speechLanguage,
    assetRepository, projectId, onAttachSegmentTake,
    queueTimingFit, setBusy: setVoiceBusy, setGeneratingSegmentId, setBatchProgress, storeClip,
    onStatus, onNotify, onUnlockSound, onEngineFailure,
  });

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

  const canExportAlignedVoice = Boolean(alignedClip?.blob)
    && !voiceoverMismatchReport.hasUnresolved
    && !voiceoverReadiness.selectionRequired
    && !voiceoverReadiness.missingTranslationIds.length
    && !voiceoverReadiness.staleTranslationIds.length
    && missingVoiceoverCount === 0;
  const canExportDub = useMemo(() => {
    if (!jobId || isAudioOnly || !mediaSubtitleGateway?.exportDubbedVideo) return false;
    if (hasRevisionConflict) return false;
    if (dubAudioMode !== VIDEO_AUDIO_MODES.REPLACE && hasAudioStream === false) return false;
    if (dubAudioMode !== VIDEO_AUDIO_MODES.ORIGINAL) {
      if (
        !dubNarrationReadiness.segments.length
        || dubNarrationReadiness.selectionRequired
        || dubNarrationReadiness.missingTranslationIds.length
        || dubNarrationReadiness.staleTranslationIds.length
        || missingDubNarrationCount > 0
        || dubMismatchReport.hasUnresolved
      ) return false;
    }
    if (dubSubtitleMode !== VIDEO_SUBTITLE_MODES.NONE) {
      if (dubSubtitleMode === VIDEO_SUBTITLE_MODES.BURNED && burnInSupported === false) return false;
      const useTrans = Boolean(subtitleContext?.useTranslation);
      const biling = Boolean(subtitleContext?.bilingual);
      const rendered = segments.filter(s => Boolean(pickSegmentText(s, useTrans, biling)));
      if (!rendered.length) return false;
      if (rendered.some(s => !(Number(s?.end) > Number(s?.start)) || Number(s?.start) < 0)) return false;
      if ((useTrans || biling) && segments.some(segment => (
        String(segment?.text || '').trim()
        && (!String(segment?.translatedText || '').trim() || isSegmentTranslationStale(segment))
      ))) return false;
    }
    return true;
  }, [
    jobId, isAudioOnly, mediaSubtitleGateway, hasRevisionConflict, dubAudioMode, hasAudioStream,
    dubNarrationReadiness, missingDubNarrationCount, dubMismatchReport.hasUnresolved, dubSubtitleMode,
    burnInSupported, subtitleContext, segments, segmentClips, useTranslation, isClipStale,
  ]);

  const downloadSegmentVoice = useCallback((segment, index) => {
    const clip = segmentClips[segment?.id];
    if (!clip?.blob) return;
    const tag = String((index ?? 0) + 1).padStart(2, '0');
    triggerFileDownload(clip.blob, buildVoiceoverDownloadFilename(effectiveNameSource, `-frame-${tag}`));
  }, [segmentClips, effectiveNameSource]);

  const downloadCombinedVoice = useCallback((overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    if (notifyNarrationReadinessFailure(narrationReadinessMessage({
      readiness: voiceoverReadiness, segmentClips, isClipStale,
    }), { onStatus, onNotify, throwOnError })) return;
    if (!combinedClip?.blob) {
      if (throwOnError) throw new Error('No voiceover audio is ready to export.');
      return;
    }
    const scopedIds = voiceoverReadiness.segments.map(segment => segment.id);
    if (scopedIds.some((id, index) => combinedClip.segmentIds?.[index] !== id)
      || combinedClip.segmentIds?.length !== scopedIds.length) {
      const message = 'The combined WAV does not match the current narration scope. Rebuild the voice preview and try again.';
      onStatus?.({ message, error: true });
      if (throwOnError) throw new Error(message);
      return;
    }
    const suffix = combinedClip.scope === 'selected' ? '-selected-voiceover' : '-voiceover';
    const filename = overrides?.filename || buildVoiceoverDownloadFilename(effectiveNameSource, suffix);
    triggerFileDownload(combinedClip.blob, filename);
    const langMeta = resolveLanguageDisplayMeta(audioLanguage || speechLanguage);
    onExportRecorded?.(EXPORT_PRESET_IDS.SUBTITLE_VOICEOVER_WAV, {
      filename,
      durationSeconds: combinedClip.durationSeconds ?? combinedClip.duration ?? null,
      languageCode: langMeta.bcp47,
      languageLabel: langMeta.label,
    });
  }, [combinedClip, effectiveNameSource, audioLanguage, speechLanguage, onExportRecorded, voiceoverReadiness, segmentClips, isClipStale, onStatus, onNotify]);

  const downloadAlignedVoice = useCallback(async (overrides = null) => {
    const throwOnError = Boolean(overrides?.throwOnError);
    if (notifyNarrationReadinessFailure(narrationReadinessMessage({
      readiness: voiceoverReadiness, segmentClips, isClipStale,
    }), { onStatus, onNotify, throwOnError })) return;
    if (blockIfDurationMismatched({ exportMismatchReport: voiceoverMismatchReport, onStatus, onNotify, throwOnError })) return;
    const langMeta = resolveLanguageDisplayMeta(audioLanguage || speechLanguage);
    const scopedIds = voiceoverReadiness.segments.map(segment => segment.id);
    const alignedMatchesScope = alignedClip?.scope === voiceoverReadiness.scope
      && scopedIds.length === alignedClip?.segmentIds?.length
      && scopedIds.every((id, index) => alignedClip.segmentIds[index] === id);
    if (isAlignmentSettled() && alignedClip?.blob && alignedMatchesScope) {
      const suffix = alignedClip.scope === 'selected' ? '-selected-aligned-dub' : DEFAULT_TIME_ALIGNED_SUFFIX;
      const filename = overrides?.filename || buildTimeAlignedDubDownloadFilename(effectiveNameSource, suffix);
      triggerFileDownload(alignedClip.blob, filename);
      onExportRecorded?.(EXPORT_PRESET_IDS.SUBTITLE_ALIGNED_WAV, {
        filename,
        durationSeconds: alignedClip.durationSeconds ?? alignedClip.duration ?? null,
        languageCode: langMeta.bcp47,
        languageLabel: langMeta.label,
      });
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
        onExportRecorded?.(EXPORT_PRESET_IDS.SUBTITLE_ALIGNED_WAV, {
          filename,
          durationSeconds: fresh.durationSeconds ?? fresh.duration ?? null,
          languageCode: langMeta.bcp47,
          languageLabel: langMeta.label,
        });
      }
    } catch (err) {
      const message = err?.message || 'Could not export time-aligned WAV.';
      onStatus?.({ message, error: true });
      onNotify?.({ kind: 'error', title: 'Aligned WAV export failed', message });
      if (throwOnError) throw err;
    }
  }, [alignedClip, isAlignmentSettled, segments, selectedIds, segmentClips, effectiveTotalDuration, audioMaster, spillApprovals, logger, effectiveNameSource, audioLanguage, speechLanguage, voiceoverReadiness, previewNarrationScope, isClipStale, voiceoverMismatchReport, exportIdentityRef, onStatus, onNotify, onExportRecorded]);

  const generateSelectedVoicesTracked = useCallback(async () => {
    if (synthesis.rejectProjectConflict()) return;
    const plan = synthesis.planTargets(selectedIds);
    const targets = plan.targets;
    if (plan.missingTextIds.length) {
      const msg = `Refresh translated dialogue for all ${plan.missingTextIds.length} selected cue${plan.missingTextIds.length === 1 ? '' : 's'} before generating; no partial narration was started.`;
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'Translation needs review', message: msg });
      return;
    }
    if (!targets.length) return synthesis.generateSelectedVoices();
    if (synthesis.rejectUnavailableVoices(targets)) return;
    if (abortRef.current || exportControllerRef.current || !synthesizeSpeech?.execute) return;
    const controller = new AbortController();
    abortRef.current = controller;
    userCancelledRef.current = false;
    onUnlockSound?.();
    setVoiceBusy(true);
    setGeneratingSegmentId(targets[0].seg.id);
    setBatchProgress({ completed: 0, total: targets.length, currentSegmentId: targets[0].seg.id });
    const { items, artifacts } = plan;
    const workerSessionId = productionJobs?.workerSessionId || 'subtitle-fg';
    let trackedJobId = null;
    let heartbeat;
    try {
      trackedJobId = await startTrackedSubtitleJob({
        jobRepository, workerSessionId, productionJobs, logger,
        spec: createTrackedSubtitleSpec({ targets, projectTitle, videoFile, projectId, activeCharacter, items, artifacts, lockedSeeds, terminology, speechLanguage }),
      });
      if (controller.signal.aborted || !mountedRef.current) throw new SynthesisCancelledError();
      heartbeat = startSubtitleJobHeartbeat({
        jobRepository, jobId: trackedJobId, workerSessionId, controller, userCancelledRef, productionJobs, logger,
      });
      if (trackedJobId) {
        productionJobs?.registerAbortHandler?.(trackedJobId, () => {
          userCancelledRef.current = true;
          controller.abort();
        });
      }
      const session = new Map();
      let allPersisted = true;
      for (let i = 0; i < targets.length; i += 1) {
        await assertSubtitleJobNotCancelled({ jobRepository, jobId: trackedJobId, signal: controller.signal, logger });
        const persisted = await processTrackedSubtitleTarget({
          target: targets[i], idx: i, total: targets.length, trackedJobId, workerSessionId,
          signal: controller.signal, session, generationContextRef, lockedSeeds,
          segmentClipsRef, setBatchProgress, setGeneratingSegmentId, onStatus, jobRepository,
          synthesizeSpeech, seed: lockedSeeds?.[activeCharacter.id] ?? '', terminology, speechLanguage,
          cachedUploadsRef, assetRepository, projectId, storeClip, onAttachSegmentTake, productionJobs, logger,
        });
        if (!persisted) allPersisted = false;
      }
      await assertSubtitleJobNotCancelled({ jobRepository, jobId: trackedJobId, signal: controller.signal, logger });
      if (!allPersisted && trackedJobId) {
        await finalizeTrackedSubtitleJob({
          jobRepository,
          jobId: trackedJobId,
          outcome: 'interrupted',
          reason: 'Some generated frames could not be saved to storage. Resume / Retry to persist remaining frames.',
          productionJobs,
          logger,
        });
        if (mountedRef.current) onStatus?.({ message: 'Some frames could not be saved to storage. Retry from Batch Jobs to finish.', error: true });
        return;
      }
      await finalizeTrackedSubtitleJob({ jobRepository, jobId: trackedJobId, outcome: 'completed', productionJobs, logger });
      queueTimingFit(targets.map(target => target.seg.id));
      const summary = `Voice ready for ${targets.length} selected ${targets.length === 1 ? 'frame' : 'frames'} (${activeCharacter.name}).`;
      onStatus?.({ message: summary, error: false });
      onNotify?.({ kind: 'success', title: 'Selected voiceover ready', message: summary });
    } catch (err) {
      if (err instanceof StaleSubtitleInputError || err?.code === 'STALE_SUBTITLE_INPUT') {
        await finalizeTrackedSubtitleJob({
          jobRepository,
          jobId: trackedJobId,
          outcome: 'interrupted',
          reason: 'The project or dialogue changed during narration. Start a new generation for the current dialogue.',
          productionJobs,
          logger,
        });
        if (mountedRef.current) onStatus?.({ message: err.message, error: false });
        return;
      }
      if (isCancellationError(err) || controller.signal.aborted) {
        const outcome = !mountedRef.current && !userCancelledRef.current ? 'interrupted' : 'cancelled';
        await finalizeTrackedSubtitleJob({ jobRepository, jobId: trackedJobId, outcome, productionJobs, logger });
        if (mountedRef.current) onStatus?.({ message: 'Voiceover generation cancelled.', error: false });
        return;
      }
      await finalizeTrackedSubtitleJob({ jobRepository, jobId: trackedJobId, outcome: 'failed', err, productionJobs, logger });
      logger?.error?.('useSubtitleVoiceover.generateSelectedVoices', err);
      const msg = err?.message || 'Could not generate selected subtitle voiceover.';
      if (mountedRef.current) {
        onStatus?.({ message: msg, error: true });
        onNotify?.({ kind: 'error', title: 'Subtitle voiceover failed', message: msg });
      }
      if (err?.status >= 500 || err?.code === 'ENGINE_UNAVAILABLE') onEngineFailure?.();
    } finally {
      if (heartbeat !== undefined) globalThis.clearInterval?.(heartbeat);
      if (trackedJobId) productionJobs?.registerAbortHandler?.(trackedJobId, null);
      if (abortRef.current === controller) abortRef.current = null;
      userCancelledRef.current = false;
      if (mountedRef.current) {
        setVoiceBusy(false);
        setGeneratingSegmentId('');
        setBatchProgress(null);
      }
    }
  }, [
    queueTimingFit, segments, selectedIds, useTranslation, synthesis, activeCharacter, anchorTag, pronunciationSignature,
    segmentClipsRef, productionJobs, jobRepository, assetRepository, logger, projectTitle, projectId,
    videoFile, lockedSeeds, terminology, speechLanguage, abortRef, onUnlockSound, setVoiceBusy,
    exportControllerRef,
    setGeneratingSegmentId, setBatchProgress, activeAnchor, cachedUploadsRef, onStatus, synthesizeSpeech,
    storeClip, onAttachSegmentTake, onNotify, onEngineFailure, generationContextRef,
  ]);

  const cancelVoiceGeneration = useCallback(() => {
    userCancelledRef.current = true;
    synthesis.cancelVoiceGeneration();
  }, [synthesis]);

  const hydrateClipsFromJob = useCallback(async job => {
    if (!job || job.type !== 'subtitle_voiceover' || !assetRepository?.getAssetBinary) return 0;
    if (!generationContextRef.current.segmentsById?.size) return 0;
    const artifactByItem = new Map((job.artifacts || []).map(art => [art.itemId || art.segmentId, art]));
    let hydrated = 0;
    for (const item of job.items || []) {
      const segId = item?.segmentId || item?.itemId;
      const assetId = item?.outputAssetId || artifactByItem.get(segId)?.assetId || null;
      if (item?.status !== 'completed' || !segId || !assetId) continue;
      const plan = synthesis.planTargets([segId]);
      const target = plan.targets[0];
      if (!target?.character) continue;
      const recordedVoiceId = item.metadata?.voiceId
        || job.metadata?.voiceAssignments?.[segId]
        || job.metadata?.voiceId
        || '';
      const recordedText = item.metadata?.text;
      const sig = item.inputSignature || item.metadata?.signature || artifactByItem.get(segId)?.signature || '';
      if ((recordedVoiceId && recordedVoiceId !== target.voiceId)
        || (typeof recordedText === 'string' && recordedText !== target.text)
        || (sig && sig !== target.signature)
        || !isVoiceoverTargetCurrent(target, generationContextRef)) continue;
      const existing = segmentClipsRef.current[segId];
      if (existing?.blob && existing.signature === target.signature) {
        if (!isVoiceoverTargetCurrent(target, generationContextRef)) continue;
        onAttachSegmentTake?.(segId, {
          takeId: item.takeId || null, audioAssetId: assetId, text: existing.text || item.metadata?.text || '',
          characterId: existing.characterId || target.voiceId,
          characterName: existing.characterName || target.character.name, signature: target.signature,
          durationSeconds: existing.durationSeconds ?? item.durationSeconds ?? null, seed: existing.seed ?? item.seed ?? null,
        });
        continue;
      }
      try {
        const fetched = await assetRepository.getAssetBinary(assetId);
        if (!mountedRef.current || !fetched?.bytes || !isVoiceoverTargetCurrent(target, generationContextRef)) continue;
        const blob = new Blob([fetched.bytes], { type: fetched.mimeType || 'audio/wav' });
        const durationSeconds = await resolveRecordingDuration({ blob, audioDurationSeconds: item.durationSeconds });
        if (!mountedRef.current || !isVoiceoverTargetCurrent(target, generationContextRef)) continue;
        storeHydratedClip(segId, {
          ...buildClipRecord({ recording: { blob, seed: item.seed ?? null, audioDurationSeconds: durationSeconds }, text: target.text, character: target.character, signature: target.signature, durationSeconds }),
          audioAssetId: assetId,
        });
        onAttachSegmentTake?.(segId, {
          takeId: item.takeId || null, audioAssetId: assetId, text: target.text, characterId: target.character.id,
          characterName: target.character.name, signature: target.signature, durationSeconds, seed: item.seed ?? null,
        });
        hydrated += 1;
      } catch (err) {
        logger?.warn?.('useSubtitleVoiceover.hydrateClipsFromJob', err?.message || 'Could not hydrate subtitle clip from batch job', { segId, assetId, jobId: job.id });
      }
    }
    return hydrated;
  }, [assetRepository, synthesis, generationContextRef, storeHydratedClip, onAttachSegmentTake, logger]);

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
    hydrateClipsFromJob,
    ...remedies,
    ...synthesis,
    cancelVoiceGeneration,
    generateSelectedVoices: jobRepository ? generateSelectedVoicesTracked : synthesis.generateSelectedVoices,
  };
}
