/**
 * @fileoverview Pure vocal-separation opt-in, offline readiness, and dub original-audio source resolution.
 */

import { resolveCanonicalVideoAudioMode, VIDEO_AUDIO_MODES } from './videoDubExport.js';

export const DUB_ORIGINAL_AUDIO_SOURCES = Object.freeze({
  FULL: 'full',
  BGM_STEM: 'bgm_stem',
});

export const VOCAL_SEPARATOR_STATUS = Object.freeze({
  CHECKING: 'checking',
  OFFLINE: 'offline',
  NOT_CACHED: 'not_cached',
  READY: 'ready',
});

const STATUS_COPY = Object.freeze({
  [VOCAL_SEPARATOR_STATUS.CHECKING]: Object.freeze({
    label: 'Checking offline cache…',
    detail: 'Checking whether the vocal-separation model is cached locally. It is never downloaded automatically.',
  }),
  [VOCAL_SEPARATOR_STATUS.OFFLINE]: Object.freeze({
    label: 'Media service offline',
    detail: 'Vocal separation is unavailable while the local media service is offline. This option stays off.',
  }),
  [VOCAL_SEPARATOR_STATUS.NOT_CACHED]: Object.freeze({
    label: 'Not cached offline',
    detail: 'The vocal-separation model is not cached on this Mac. Cache it once while online to enable this option; nothing is downloaded automatically.',
  }),
  [VOCAL_SEPARATOR_STATUS.READY]: Object.freeze({
    label: 'Cached offline',
    detail: 'Vocal separation runs fully offline for the next generated transcript. Exports dubbed from that job keep the separated background-music stem.',
  }),
});

/**
 * Resolves the vocal-separator cache badge and explanation from media-service health.
 * Inputs: media `health` state containing `checked`, `online`, and `vocalSeparatorReady`.
 * Outputs: `{ state, ready, label, detail }`; `ready` is true only when checked, online, and cached.
 * Side effects: none.
 * Failure modes: missing health is treated as still checking and never ready.
 * @param {{ checked?: boolean, online?: boolean, vocalSeparatorReady?: boolean }|null|undefined} health - Media health state.
 * @returns {{ state: string, ready: boolean, label: string, detail: string }} Normalized readiness presentation.
 */
export function resolveVocalSeparatorStatus(health) {
  const checked = Boolean(health?.checked);
  const online = health?.online !== false;
  let state = VOCAL_SEPARATOR_STATUS.CHECKING;
  if (checked) {
    if (!online) state = VOCAL_SEPARATOR_STATUS.OFFLINE;
    else if (health?.vocalSeparatorReady === true) state = VOCAL_SEPARATOR_STATUS.READY;
    else state = VOCAL_SEPARATOR_STATUS.NOT_CACHED;
  }
  return {
    state,
    ready: state === VOCAL_SEPARATOR_STATUS.READY,
    label: STATUS_COPY[state].label,
    detail: STATUS_COPY[state].detail,
  };
}

/**
 * Decides whether a transcription request may opt into vocal separation.
 * Inputs: requested user preference, media health, and whether the request only relinks media.
 * Outputs: true only when the user opted in and the cached separator is ready online.
 * Side effects: none.
 * Failure modes: never enables the feature without explicit opt-in and verified readiness.
 * @param {{ requested?: boolean, health?: object, relinking?: boolean }} params - Opt-in decision inputs.
 * @returns {boolean} True when `separate_vocals=true` should be sent.
 */
export function resolveTranscribeVocalSeparation({ requested = false, health = null, relinking = false }) {
  if (!requested || relinking) return false;
  return resolveVocalSeparatorStatus(health).ready;
}

/**
 * Resolves the original-audio source for a dubbing export from the job that produced it.
 * Inputs: current media job id, the job id that was transcribed with vocal separation, and the dub audio mode.
 * Outputs: `'bgm_stem'` for a matching dubbed job, otherwise `'full'`.
 * Side effects: none.
 * Failure modes: unrelated or missing jobs always fall back to the full original audio track.
 * @param {{ jobId?: string, vocalSeparationJobId?: string, audioMode?: string }} params - Job and mode context.
 * @returns {'full'|'bgm_stem'} Backend-compatible original audio source.
 */
export function resolveDubOriginalAudioSource({ jobId = '', vocalSeparationJobId = '', audioMode = '' }) {
  const currentJob = String(jobId || '');
  const separatedJob = String(vocalSeparationJobId || '');
  if (!currentJob || !separatedJob || currentJob !== separatedJob) return DUB_ORIGINAL_AUDIO_SOURCES.FULL;
  const canonicalMode = resolveCanonicalVideoAudioMode(audioMode);
  if (canonicalMode === VIDEO_AUDIO_MODES.ORIGINAL) return DUB_ORIGINAL_AUDIO_SOURCES.FULL;
  return DUB_ORIGINAL_AUDIO_SOURCES.BGM_STEM;
}
