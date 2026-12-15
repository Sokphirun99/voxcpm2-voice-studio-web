/**
 * @fileoverview Coordinates source-media selection, preservation, and relinking.
 */

import { useCallback, useRef } from 'react';
import { isAudioOnlyFile } from '../../domain/subtitles.js';
import { resolveSourceMediaSelection } from '../../domain/sourceMediaIdentity.js';
import { fingerprintMediaFile } from '../../data/mediaFingerprint.js';
import {
  hasAllowedSubtitleSourceMediaExtension,
  MAX_SUBTITLE_SOURCE_MEDIA_BYTES,
} from '../../data/subtitleSourceMedia.js';

/**
 * Keeps replacement, fingerprint checks, and prior-work preservation in one media lifecycle.
 * @param {object} deps - Workspace refs, lifecycle actions, and state setters.
 * @returns {(file: File) => Promise<object>} Guarded media selection action.
 */
export function useSubtitleMediaSelection({
  stateRef,
  setState,
  sourceMediaEpochRef,
  abortRef,
  invalidatePendingUpload,
  prepareMediaReplacement,
  setBusyMeta,
  setPlaybackPosition,
  setTtsSpeakerId,
  setMediaDuration,
  onNotify,
}) {
  const mediaSelectionEpochRef = useRef(0);

  const selectVideoFile = useCallback(async file => {
    if (!file) return { accepted: false, relinked: false };
    if (!hasAllowedSubtitleSourceMediaExtension(file.name) && !String(file.type || '').startsWith('video/') && !String(file.type || '').startsWith('audio/')) {
      const msg = 'Choose a valid video or audio file (.mp4, .mov, .mkv, .webm, .wav, .mp3).';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      onNotify?.({ kind: 'error', title: 'Unsupported file', message: msg });
      return { accepted: false, relinked: false };
    }
    if (file.size > MAX_SUBTITLE_SOURCE_MEDIA_BYTES) {
      const msg = 'Media exceeds the 500 MB local processing cap.';
      setState(prev => ({ ...prev, status: { message: msg, error: true } }));
      onNotify?.({ kind: 'error', title: 'File too large', message: msg });
      return { accepted: false, relinked: false };
    }

    const current = stateRef.current;
    if (current.videoFile === file) return { accepted: true, relinked: false };
    const selectionEpoch = ++mediaSelectionEpochRef.current;
    const startingEpoch = sourceMediaEpochRef.current;
    const hadExistingWork = Boolean(
      current.projectId
      || current.videoFile
      || current.videoFileName
      || current.sourceAssetId
      || current.segments.length
      || current.exportHistory.length
    );
    if (hadExistingWork) {
      stateRef.current = { ...current, busyAction: 'preserving-media' };
      setState(prev => ({ ...prev, busyAction: 'preserving-media' }));
    }
    const candidateFingerprintPromise = fingerprintMediaFile(file);
    const candidateFingerprint = hadExistingWork ? await candidateFingerprintPromise : null;
    if (
      hadExistingWork
      && (
        mediaSelectionEpochRef.current !== selectionEpoch
        || sourceMediaEpochRef.current !== startingEpoch
        || stateRef.current.videoFile !== current.videoFile
      )
    ) {
      if (
        mediaSelectionEpochRef.current === selectionEpoch
        && stateRef.current.videoFile === current.videoFile
        && stateRef.current.busyAction === 'preserving-media'
      ) {
        const next = { ...stateRef.current, busyAction: '' };
        stateRef.current = next;
        setState(prev => prev.busyAction === 'preserving-media' ? { ...prev, busyAction: '' } : prev);
      }
      return { accepted: false, relinked: false };
    }
    const isRelinkingMissingSource = Boolean(
      !current.videoFile
      && (current.projectId || current.videoFileName || current.segments.length)
    );
    if (hadExistingWork) {
      try {
        const preserved = await prepareMediaReplacement({
          allowMissingSource: isRelinkingMissingSource,
        });
        if (preserved === false) {
          throw new Error('The current subtitle project could not be saved with its source media. The selected file was not opened.');
        }
        if (
          mediaSelectionEpochRef.current !== selectionEpoch
          ||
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
    const savedFingerprint = cur.sourceMediaFingerprint
      || (cur.videoFile ? await fingerprintMediaFile(cur.videoFile) : null);
    if (
      mediaSelectionEpochRef.current !== selectionEpoch
      || sourceMediaEpochRef.current !== startingEpoch
      || stateRef.current.videoFile !== cur.videoFile
    ) {
      return { accepted: false, relinked: false };
    }
    const mediaSelection = resolveSourceMediaSelection({
      current: cur,
      savedFingerprint,
      candidateFingerprint,
    });
    const {
      isSameSource,
      relinkSourceMedia,
      keepExistingWork,
      sourceMediaChanged,
    } = mediaSelection;
    if (mediaSelectionEpochRef.current !== selectionEpoch) {
      return { accepted: false, relinked: false };
    }
    sourceMediaEpochRef.current += 1;
    const selectedSourceEpoch = sourceMediaEpochRef.current;
    invalidatePendingUpload();
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    const nextUrl = typeof URL !== 'undefined' ? URL.createObjectURL(file) : '';
    const audioOnly = isAudioOnlyFile(file);
    setBusyMeta(null);
    setPlaybackPosition(0, '');
    setTtsSpeakerId('');
    setMediaDuration(0);
    setState(prev => {
      return {
        ...prev,
        videoFile: file,
        videoFileName: file.name || null,
        sourceAssetId: isSameSource ? cur.sourceAssetId : null,
        sourceAsset: isSameSource ? cur.sourceAsset : null,
        sourceMediaFingerprint: candidateFingerprint,
        sourceMediaStatus: { state: 'saving', message: 'Media is ready locally. Saving a durable copy for this project…' },
        relinkSourceMedia,
        sourceMediaChanged,
        videoUrl: nextUrl,
        isAudioOnly: audioOnly,
        hasAudioStream: true,
        jobId: '',
        vocalSeparationJobId: '',
        detectedLanguage: prev.detectedLanguage,
        videoSize: null,
        segments: prev.segments,
        hasTranslation: prev.hasTranslation,
        translatedLanguage: prev.translatedLanguage,
        speakerNames: prev.speakerNames,
        exportHistory: prev.exportHistory,
        history: prev.history,
        busyAction: '',
        options: { ...prev.options, separateVocals: false },
        status: {
          message: keepExistingWork
            ? `Loaded ${file.name}. Existing subtitle text, translations, timing, speakers, takes and export history were kept; review them against this source.`
            : `Loaded ${file.name}. Ready to generate or import subtitles.`,
          error: false,
        },
      };
    });
    if (!hadExistingWork) {
      void candidateFingerprintPromise.then(fingerprint => {
        if (
          !fingerprint
          || sourceMediaEpochRef.current !== selectedSourceEpoch
          || stateRef.current.videoFile !== file
        ) {
          return;
        }
        const next = { ...stateRef.current, sourceMediaFingerprint: fingerprint };
        stateRef.current = next;
        setState(prev => (
          prev.videoFile === file
            ? { ...prev, sourceMediaFingerprint: fingerprint }
            : prev
        ));
      });
    }
    return { accepted: true, relinked: relinkSourceMedia, preservedWork: keepExistingWork };
  }, [
    stateRef, setState, sourceMediaEpochRef, abortRef, invalidatePendingUpload,
    prepareMediaReplacement, setBusyMeta, setPlaybackPosition, setTtsSpeakerId,
    setMediaDuration, onNotify,
  ]);
  return selectVideoFile;
}
