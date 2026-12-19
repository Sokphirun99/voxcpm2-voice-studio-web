/**
 * @fileoverview Subtitle voiceover clip playback and persisted-take hydration hooks.
 */

import { useCallback, useEffect, useRef } from 'react';
import { extractActiveSubtitleTakeSpec, extractSubtitleTakeSpec } from '../../domain/subtitleTts.js';
import {
  buildHydratedSubtitleClip,
  createBlobUrl,
  revokeBlobUrl,
} from '../subtitles/subtitleVoiceoverClipUtils.js';

/**
 * Manages inline active-clip and alternate-take playback with blob URL cleanup and race protection.
 * Inputs: segments/clips refs, repositories, character/anchor metadata, mounted flag, playback state setters, and logger.
 * Outputs: `{ togglePlaySegment, togglePlaySegmentTake, stopPlayback, cancelPendingTakePlayback }`.
 * Side effects: creates/pauses an `Audio` element, creates/revokes preview blob URLs, and updates playing state.
 * Failure modes: no-ops when Audio is unavailable and logs playback failures without throwing.
 * @param {object} params - Clip playback dependencies.
 * @returns {object} Clip playback handlers.
 */
export function useClipPlayback({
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

/**
 * Hydrates persisted active takes into playback clips, avoiding duplicate in-flight fetches and stale epoch commits.
 * Inputs: take hydration context and lifecycle refs.
 * Outputs: none.
 * Side effects: fetches asset binaries, caches hydrated takes, and stores clips.
 * Failure modes: logs hydration failures and skips stale/unmounted results.
 * @param {object} opts - Hydration options.
 * @returns {void}
 */
export function useHydratePersistedSubtitleTakes(opts) {
  const {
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
  } = opts;
  const inFlightRef = useRef(new Set());

  const hydrateSingleSegmentTake = useCallback((ctx, seg, spec) => {
    const cached = ctx.takeClipCacheRef?.current?.get(spec.audioAssetId);
    if (cached?.blob) {
      ctx.storeHydratedClip(seg.id, { ...cached, url: createBlobUrl(cached.blob) });
      return;
    }
    const cacheKey = `${seg.id}:${spec.audioAssetId}`;
    if (ctx.inFlightRef.current.has(cacheKey)) return;
    ctx.inFlightRef.current.add(cacheKey);
    const startEpoch = ctx.hydrationEpochRef.current;
    void buildHydratedSubtitleClip({
      seg,
      spec,
      assetRepository: ctx.assetRepository,
      characters: ctx.characters,
      anchorTag: ctx.anchorTag,
      pronunciationSignature: ctx.pronunciationSignature,
      logger: ctx.logger,
      withUrl: false,
    })
      .then(clip => {
        if (!ctx.mountedRef.current || ctx.hydrationEpochRef.current !== startEpoch || !clip?.blob) return;
        ctx.takeClipCacheRef?.current?.set(spec.audioAssetId, clip);
        const liveSeg = (ctx.segmentsRef.current || []).find(item => item?.id === seg.id);
        const liveSpec = extractActiveSubtitleTakeSpec(liveSeg);
        if (!liveSpec || liveSpec.audioAssetId !== spec.audioAssetId) return;
        if (ctx.segmentClipsRef.current[seg.id]?.audioAssetId === spec.audioAssetId) return;
        ctx.storeHydratedClip(seg.id, { ...clip, url: createBlobUrl(clip.blob) });
      })
      .catch(err => ctx.logger?.warn?.('useSubtitleVoiceover.hydratePersistedTake', err?.message || 'Could not restore take audio', { segId: seg.id, audioAssetId: spec.audioAssetId }))
      .finally(() => { ctx.inFlightRef.current.delete(cacheKey); });
  }, []);

  useEffect(() => {
    if (!Array.isArray(segments) || segments.length === 0) return;
    const ctx = {
      inFlightRef,
      hydrationEpochRef,
      segmentsRef,
      segmentClipsRef,
      takeClipCacheRef,
      assetRepository,
      characters,
      anchorTag,
      pronunciationSignature,
      mountedRef,
      storeHydratedClip,
      logger,
    };
    for (const seg of segments) {
      const spec = extractActiveSubtitleTakeSpec(seg);
      if (!spec?.audioAssetId || generatingSegmentId === seg.id) continue;
      if (segmentClips?.[seg.id]?.audioAssetId === spec.audioAssetId) continue;
      if (!takeClipCacheRef?.current?.has(spec.audioAssetId) && !assetRepository?.getAssetBinary) continue;
      hydrateSingleSegmentTake(ctx, seg, spec);
    }
  }, [segments, segmentClips, hydrationEpochRef, segmentsRef, segmentClipsRef, takeClipCacheRef, assetRepository, characters, anchorTag, pronunciationSignature, generatingSegmentId, mountedRef, storeHydratedClip, logger, hydrateSingleSegmentTake]);
}
