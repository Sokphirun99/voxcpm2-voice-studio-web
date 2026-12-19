/**
 * @fileoverview Presentation-side blob URL, clip metadata, WAV upload, and take hydration utilities for subtitle voiceover.
 */

import { StaleSubtitleInputError } from '../../domain/errors.js';
import { isRateLimitedError } from '../../domain/subtitleVoiceoverState.js';
import { buildClipRecordData, buildSegmentTakeAttachment } from '../../domain/subtitleVoiceoverPayloads.js';
import { buildSubtitleSpeechSignature } from '../../domain/subtitleTts.js';
import { findCharacterById } from '../../domain/voiceLibrary.js';
import { tryReadWavDurationSeconds } from '../../domain/wavCodec.js';

export const RATE_LIMIT_RETRY_DELAY_MS = 500;

/**
 * Creates a blob URL when the environment and blob support it.
 * Inputs: optional Blob.
 * Outputs: object URL string or empty string.
 * Side effects: registers a browser blob URL.
 * Failure modes: returns `''` outside browser/URL-capable environments.
 * @param {Blob|null|undefined} blob - Blob to expose via URL.
 * @returns {string} Blob URL or empty string.
 */
export function createBlobUrl(blob) {
  if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
  return URL.createObjectURL(blob);
}

/**
 * Revokes a previously created blob URL when supported.
 * Inputs: URL string.
 * Outputs: none.
 * Side effects: releases browser blob URL memory.
 * Failure modes: no-op for empty URLs or unsupported environments.
 * @param {string} url - Blob URL to revoke.
 * @returns {void}
 */
export function revokeBlobUrl(url) {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

/**
 * Triggers a browser download for a Blob with a chosen filename.
 * Inputs: Blob and filename.
 * Outputs: none.
 * Side effects: creates temporary anchor, clicks it, and revokes the URL after 1.5s.
 * Failure modes: no-op outside DOM/URL-capable environments.
 * @param {Blob|null|undefined} blob - File contents.
 * @param {string} filename - Download filename.
 * @returns {void}
 */
export function triggerFileDownload(blob, filename) {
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

/**
 * Resolves a recording's duration from explicit metadata or by inspecting its WAV blob.
 * Inputs: recording object `{ audioDurationSeconds?, blob? }`.
 * Outputs: duration in seconds or `null` when unreadable.
 * Side effects: reads WAV header bytes from the blob.
 * Failure modes: returns `null` for non-WAV or invalid blobs.
 * @param {object|null|undefined} recording - Recording metadata.
 * @returns {Promise<number|null>} Duration in seconds or null.
 */
export async function resolveRecordingDuration(recording) {
  if (Number.isFinite(recording?.audioDurationSeconds) && recording.audioDurationSeconds > 0) {
    return recording.audioDurationSeconds;
  }
  if (recording?.blob && typeof recording.blob.arrayBuffer === 'function') {
    const measured = tryReadWavDurationSeconds(await recording.blob.arrayBuffer());
    return measured > 0 ? measured : null;
  }
  return null;
}

/**
 * Builds a playback/storage clip record and allocates its blob URL.
 * Inputs: recording metadata, text, character, signature, and optional explicit duration.
 * Outputs: clip record object.
 * Side effects: creates a blob URL for the recording blob.
 * Failure modes: returns an empty URL when blob URLs are unavailable.
 * @param {{ recording: object, text: string, character: { id: string, name: string }, signature: string, durationSeconds?: number|null }} params - Clip fields.
 * @returns {object} Clip record.
 */
export function buildClipRecord({ recording, text, character, signature, durationSeconds = null }) {
  return buildClipRecordData({
    recording,
    text,
    character,
    signature,
    durationSeconds,
    url: createBlobUrl(recording?.blob),
  });
}

/**
 * Executes an async storage operation with bounded retries on HTTP 429/rate-limit errors.
 * Inputs: operation callback and retry count.
 * Outputs: operation result.
 * Side effects: waits between attempts.
 * Failure modes: rethrows the final rate-limit or operation error.
 * @template T
 * @param {() => Promise<T>} operation - Operation to attempt.
 * @param {number} [retries=2] - Maximum retry attempts after the initial call.
 * @returns {Promise<T>} Operation result.
 */
export async function withRateLimitRetry(operation, retries = 2) {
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

/**
 * Uploads one generated subtitle frame WAV to the asset repository with retry and failure logging.
 * Inputs: asset repository, recording, cue/index, project ID, and logger.
 * Outputs: `{ outputAssetId, artifact }`; IDs are null when upload is unavailable or fails.
 * Side effects: uploads bytes via repository.
 * Failure modes: logs and returns null IDs instead of throwing.
 * @param {{ assetRepository: object|null, recording: object, segId: string, idx: number, projectId?: string, logger?: object }} params - Upload context.
 * @returns {Promise<{ outputAssetId: string|null, artifact: object|null }>} Upload result.
 */
export async function uploadSubtitleFrameAsset({ assetRepository, recording, segId, idx, projectId, logger }) {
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
      artifact: {
        itemId: segId,
        segmentId: segId,
        assetId,
        takeId: recording.id || null,
        kind: 'audio',
        fileName,
        mimeType: recording.blob.type || 'audio/wav',
        sizeBytes: recording.blob.size || 0,
      },
    };
  } catch (err) {
    logger?.warn?.('useSubtitleVoiceover.uploadSubtitleFrameAsset', err?.message || 'Could not persist subtitle frame audio asset');
    return { outputAssetId: null, artifact: null };
  }
}

/**
 * Fetches an optional pre-trim backup WAV asset referenced by a take specification.
 * Inputs: asset repository, take spec, and logger.
 * Outputs: pre-trim clip blob record or `null`.
 * Side effects: performs an asset repository read.
 * Failure modes: logs debug detail and returns null when unavailable.
 * @param {object} assetRepository - Asset repository port.
 * @param {{ preTrimAssetId?: string, preTrimDuration?: number }} spec - Take specification.
 * @param {object} logger - Logger port.
 * @returns {Promise<{ blob: Blob, durationSeconds: number|undefined, audioAssetId: string }|null>} Pre-trim clip record.
 */
export async function fetchOptionalPreTrimClip(assetRepository, spec, logger) {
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

/**
 * Rebuilds a persisted subtitle take clip by fetching its audio binary and optional pre-trim backup.
 * Inputs: segment, take spec, repositories, character catalog, anchor/pronunciation tags, logger, and URL mode.
 * Outputs: hydrated clip record or `null` when bytes are missing.
 * Side effects: reads assets and optionally creates a blob URL.
 * Failure modes: returns null for missing binary payloads.
 * @param {{ seg: object, spec: object, assetRepository: object, characters: Array<object>, anchorTag: string, pronunciationSignature: string, logger?: object, withUrl?: boolean }} params - Hydration context.
 * @returns {Promise<object|null>} Hydrated clip record.
 */
export async function buildHydratedSubtitleClip({
  seg,
  spec,
  assetRepository,
  characters,
  anchorTag,
  pronunciationSignature,
  logger,
  withUrl = true,
}) {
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
  const base = buildClipRecord({
    recording: { blob, seed: spec.seed, audioDurationSeconds: durationSeconds },
    text,
    character,
    signature,
    durationSeconds,
  });
  if (!withUrl && base.url) revokeBlobUrl(base.url);
  return {
    ...base,
    url: withUrl ? base.url : '',
    takeId: spec.takeId || null,
    audioAssetId: spec.audioAssetId,
    preTrimClip,
  };
}

/**
 * Builds a standard take attachment payload from a persisted synthesis result.
 * Inputs: segment ID, recording, output asset ID, speech text, character, signature, and duration.
 * Outputs: `{ segId, payload }` ready for `onAttachSegmentTake`.
 * Side effects: none.
 * Failure modes: throws `StaleSubtitleInputError` when the current-input check fails.
 * @param {{ assetRepository: object|null, recording: object, segId: string, text: string, character: object, signature: string, durationSeconds: number|null, projectId?: string, onAttachSegmentTake?: Function, logger?: object, isCurrent?: Function }} params - Persisted frame context.
 * @returns {Promise<{ segId: string, payload: object }|null>} Attachment payload or null when upload unavailable.
 */
export async function persistGeneratedSubtitleFrame({
  assetRepository,
  recording,
  segId,
  text,
  character,
  signature,
  durationSeconds,
  projectId,
  onAttachSegmentTake,
  logger,
  isCurrent,
}) {
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  const { outputAssetId } = await uploadSubtitleFrameAsset({
    assetRepository, recording, segId, idx: 0, projectId, logger,
  });
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  if (!outputAssetId) return null;
  const payload = buildSegmentTakeAttachment({
    takeId: recording?.id || null,
    audioAssetId: outputAssetId,
    text,
    characterId: character.id,
    characterName: character.name,
    signature,
    durationSeconds,
    seed: recording?.seed ?? null,
  });
  onAttachSegmentTake?.(segId, payload);
  return { segId, payload };
}

/**
 * Resolves and persists one synthesized frame into a clip record and optional take attachment.
 * Inputs: synthesis result, cue metadata, asset repository, project ID, and current-input predicate.
 * Outputs: clip record with optional `audioAssetId`.
 * Side effects: uploads frame audio and notifies `onAttachSegmentTake`.
 * Failure modes: throws `StaleSubtitleInputError` when inputs change mid-flight.
 * @param {object} ctx - Synthesis persistence context.
 * @returns {Promise<object>} Clip record.
 */
export async function resolveSynthesizedClipRecord(ctx) {
  const { res, seg, text, activeCharacter, signature, assetRepository, projectId, onAttachSegmentTake, logger, isCurrent } = ctx;
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  const durationSeconds = await resolveRecordingDuration(res.recording);
  if (!isCurrent?.()) throw new StaleSubtitleInputError();
  const attachment = await persistGeneratedSubtitleFrame({
    assetRepository, recording: res.recording, segId: seg.id, text, character: activeCharacter,
    signature, durationSeconds, projectId, onAttachSegmentTake, logger, isCurrent,
  });
  const record = buildClipRecord({
    recording: res.recording, text, character: activeCharacter, signature, durationSeconds,
  });
  return attachment ? { ...record, audioAssetId: attachment.payload.audioAssetId } : record;
}
