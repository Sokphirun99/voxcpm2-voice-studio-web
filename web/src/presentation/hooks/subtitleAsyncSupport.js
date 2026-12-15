/**
 * @fileoverview Shared pure helpers for subtitle async workflows and exports.
 */

import {
  applySubtitleSegmentPatch,
  buildDialogueText,
  buildSrt,
  buildVtt,
  collectUniqueSpeakers,
  createEmptySubtitleHistory,
  isAudioOnlyFile,
  isSameSubtitleLanguage,
  normalizeTargetLanguageCode,
  pickDefaultTargetLanguage,
} from '../../domain/subtitles.js';
import { assertFeatureOfflineReady } from '../../domain/offlineReadiness.js';
import { TERM_CATEGORIES } from '../../domain/terminology.js';

function formatElapsedSec(startedAt) {
  return ((Date.now() - startedAt) / 1000).toFixed(1);
}

export function hasAnyTranslatedText(segments) {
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

export function assertNotAborted(signal) {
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

export async function runSubtitleTask({ abortRef, setState, setBusyMeta, busyAction, baseMessage, cancelMessage, errorTitle, fallbackError, resetTranslationOnStart = false, hadTranslation = false, hadTranslatedLanguage = '', onError, onNotify, onUnlockSound, throwOnError = false, run }) {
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

export function revokeUrl(url) {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function buildExportName(file, suffix, fallbackName = '') {
  const sourceName = file?.name || fallbackName || 'video';
  const stem = sourceName.replace(/\.[^.]+$/, '') || 'video';
  return `${stem}${suffix}`;
}

export function buildExportPayload(format, videoFile, spec, { fallbackName = '', filenameOverride = '' } = {}) {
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

export function assertExtractionOfflineReady(options, models, isOnline) {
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

export function downloadBlobOrText({ data, mimeType, filename }) {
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

export function applyExtractedSubtitleResult(prev, res, targetLanguage, elapsed, emptySpillApprovals, { vocalSeparationJobId = '' } = {}) {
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
    vocalSeparationJobId: vocalSeparationJobId || '',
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
      spillApprovals: emptySpillApprovals,
    },
    busyAction: '',
    status: { message: buildExtractSummary(segments.length, speakerCount, elapsed, res.verificationSummary), error: false },
  };
}

export function toMediaTerminologyPayload(effectiveTerms) {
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

