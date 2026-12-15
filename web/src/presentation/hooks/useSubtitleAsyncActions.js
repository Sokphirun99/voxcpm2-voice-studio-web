/**
 * @fileoverview Coordinates transcription, translation, and subtitle burn-in requests.
 */

import { useCallback } from 'react';
import {
  applySubtitleSegmentPatch,
  collectUniqueSpeakers,
  createEmptySubtitleHistory,
  isAudioOnlyFile,
  isSameSubtitleLanguage,
  normalizeTargetLanguageCode,
  resolveTargetLanguageMeta,
} from '../../domain/subtitles.js';
import { ValidationError } from '../../domain/errors.js';
import { assertFeatureOfflineReady } from '../../domain/offlineReadiness.js';
import { resolveTranscribeVocalSeparation } from '../../domain/vocalSeparation.js';
import {
  EXPORT_PRESET_IDS,
  VIDEO_AUDIO_MODES,
  VIDEO_SUBTITLE_MODES,
  formatPresetFilename,
  recordPresetExport,
  resolvePresetLanguageInfo,
} from '../../domain/exportPresets.js';
import { commitUndoableState } from '../subtitleHistoryState.js';
import {
  applyExtractedSubtitleResult,
  assertExtractionOfflineReady,
  assertNotAborted,
  buildExtractSummary,
  downloadBlobOrText,
  hasAnyTranslatedText,
  resolveTranslationFlags,
  runSubtitleTask,
  toMediaTerminologyPayload,
} from './subtitleAsyncSupport.js';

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

export function useSubtitleAsyncActions({ state, stateRef, setState, setBusyMeta, setActiveSegmentId, mediaDuration, setMediaDuration, bumpTranscriptEpoch, effectiveIncludeSpeaker, hasSubtitleText, effectiveTermsRef, gateway, abortRef, health, refreshHealth, markOnline, onNotify, onUnlockSound, emptySpillApprovals }) {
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
    const separateVocals = !relinkingProject && resolveTranscribeVocalSeparation({
      requested: live.options.separateVocals,
      health,
    });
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
          separateVocals,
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
            vocalSeparationJobId: '',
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
        setState(prev => applyExtractedSubtitleResult(prev, res, shouldTranslate ? targetLanguage : '', elapsed, emptySpillApprovals, {
          vocalSeparationJobId: separateVocals ? res.jobId || '' : '',
        }));
        onNotify?.({ kind: 'success', title: 'Subtitles ready', message: buildExtractSummary(segs.length, spkCount, elapsed, res.verificationSummary) });
      },
    });
  }, [state.videoFile, state.jobId, state.segments.length, state.options, state.hasTranslation, state.translatedLanguage, stateRef, gateway, abortRef, setState, setBusyMeta, setActiveSegmentId, setMediaDuration, bumpTranscriptEpoch, refreshHealth, markOnline, onNotify, onUnlockSound, health]);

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
          segments: requestState.segments,
          sourceLanguage: sourceLang === 'auto' ? 'en' : sourceLang,
          targetLanguage,
          terminology: toMediaTerminologyPayload(effectiveTermsRef?.current),
          signal,
        });
        assertNotAborted(signal);
        markOnline();
        const summary = `Translated dialogue lines to ${targetMeta.shortLabel} in ${elapsedSecs()}s.`;
        const latest = stateRef.current;
        const latestById = new Map(latest.segments.map(segment => [segment.id, segment]));
        const eligibleResults = (Array.isArray(res?.segments) ? res.segments : []).filter(item => {
          const originalText = requestedSourceById.get(item?.id);
          const currentSegment = latestById.get(item?.id);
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
          const currentById = new Map(prev.segments.map(segment => [segment.id, segment]));
          const currentResults = eligibleResults.filter(item => (
            currentById.get(item.id)?.text === requestedSourceById.get(item.id)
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
            setState(prev => (prev.jobId ? { ...prev, jobId: '', vocalSeparationJobId: '' } : prev));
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
