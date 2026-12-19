/**
 * @fileoverview Tracked subtitle voiceover job helpers: batching execution context, heartbeats, job state synchronization, and persisted take attachments.
 */

import { StaleSubtitleInputError, SynthesisCancelledError } from '../../domain/errors.js';
import { isVoiceoverTargetCurrentInContext } from '../../domain/subtitleVoiceoverState.js';
import { buildSegmentTakeAttachment } from '../../domain/subtitleVoiceoverPayloads.js';
import { buildSubtitleSynthesisCommand } from '../../domain/subtitleTts.js';
import {
  buildClipRecord,
  resolveRecordingDuration,
  uploadSubtitleFrameAsset,
  withRateLimitRetry,
} from './subtitleVoiceoverClipUtils.js';

/**
 * Executes one backend speech synthesis request for a subtitle frame.
 * Inputs: synthesizeSpeech use case, script/voice/anchor context, signal, and reference-upload callback.
 * Outputs: synthesis result `{ recording, uploadedFileData? }`.
 * Side effects: invokes the injected synthesis service.
 * Failure modes: propagates synthesis/abort errors to the caller.
 * @param {{ synthesizeSpeech: object, text: string, character: object, anchor?: object|null, cachedUpload?: object|null, seed?: number|string|null, terminology?: any, speechLanguage?: string, signal?: AbortSignal, onReferenceUploaded?: Function }} params - Synthesis request context.
 * @returns {Promise<object>} Synthesis result.
 */
export async function synthesizeSubtitleFrame({
  synthesizeSpeech,
  text,
  character,
  anchor,
  cachedUpload,
  seed,
  terminology,
  speechLanguage,
  signal,
  onReferenceUploaded,
}) {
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

/**
 * Synchronizes one production job update into the batch jobs controller.
 * Inputs: productionJobs controller and latest job record.
 * Outputs: none.
 * Side effects: calls `syncJob` or refreshes the job list.
 * Failure modes: no-op when productionJobs is absent.
 * @param {object|null} productionJobs - Batch job controller.
 * @param {object|null} job - Latest job snapshot.
 * @returns {void}
 */
export function syncTrackedJobUi(productionJobs, job) {
  if (job && productionJobs?.syncJob) productionJobs.syncJob(job);
  else if (productionJobs?.refreshJobs) void productionJobs.refreshJobs();
}

/**
 * Enqueues and starts a tracked subtitle voiceover job, cleaning up partially created jobs on failure.
 * Inputs: job repository, job spec, worker session ID, production jobs controller, and logger.
 * Outputs: created job ID or `null`.
 * Side effects: writes job repository records and syncs UI state.
 * Failure modes: logs failures, cancels orphan jobs when possible, and returns null.
 * @param {{ jobRepository?: object|null, spec: object, workerSessionId: string, productionJobs?: object|null, logger?: object }} params - Job start context.
 * @returns {Promise<string|null>} Created job ID or null.
 */
export async function startTrackedSubtitleJob({ jobRepository, spec, workerSessionId, productionJobs, logger }) {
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

/**
 * Finalizes a tracked subtitle job as completed, interrupted, cancelled, or failed.
 * Inputs: job repository, job ID, outcome, error/reason metadata, production jobs controller, and logger.
 * Outputs: none.
 * Side effects: updates job repository state with retry and syncs UI.
 * Failure modes: logs finalize errors without throwing.
 * @param {{ jobRepository?: object|null, jobId?: string|null, outcome: 'completed'|'interrupted'|'cancelled'|'failed', err?: Error, reason?: string, productionJobs?: object|null, logger?: object }} params - Finalize context.
 * @returns {Promise<void>}
 */
export async function finalizeTrackedSubtitleJob({ jobRepository, jobId, outcome, err, reason = '', productionJobs, logger }) {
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

export const SUBTITLE_JOB_HEARTBEAT_MS = 10_000;

/**
 * Checks whether the tracked job or abort signal has been cancelled before continuing.
 * Inputs: job repository, job ID, abort signal, and logger.
 * Outputs: resolves when still active.
 * Side effects: polls job repository status when available.
 * Failure modes: throws `SynthesisCancelledError` when aborted/cancelled; polling errors are logged and ignored.
 * @param {{ jobRepository?: object|null, jobId?: string|null, signal?: AbortSignal, logger?: object }} params - Cancellation check context.
 * @returns {Promise<void>}
 */
export async function assertSubtitleJobNotCancelled({ jobRepository, jobId, signal, logger }) {
  if (signal?.aborted) throw new SynthesisCancelledError();
  if (!jobRepository || !jobId) return;
  const res = await jobRepository.getJob(jobId).catch(err => {
    logger?.debug?.('useSubtitleVoiceover.assertSubtitleJobNotCancelled', err?.message || 'Could not poll job status', { jobId });
    return null;
  });
  const status = (res?.job ?? res)?.status;
  if (status === 'cancel_requested' || status === 'cancelled') throw new SynthesisCancelledError();
}

/**
 * Starts a periodic heartbeat for a tracked subtitle job and aborts locally when cancellation is requested.
 * Inputs: job repository, job ID, worker session, controller, cancellation flag ref, production jobs, and logger.
 * Outputs: interval handle (possibly unref'd) or `undefined`.
 * Side effects: schedules interval updates and may abort the controller.
 * Failure modes: heartbeat errors are logged at debug level and skipped.
 * @param {{ jobRepository?: object|null, jobId?: string|null, workerSessionId: string, controller?: AbortController, userCancelledRef?: { current: boolean }, productionJobs?: object|null, logger?: object }} params - Heartbeat context.
 * @returns {ReturnType<typeof setInterval>|undefined} Interval handle.
 */
export function startSubtitleJobHeartbeat({ jobRepository, jobId, workerSessionId, controller, userCancelledRef, productionJobs, logger }) {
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

/**
 * Records one completed tracked subtitle frame on the job record.
 * Inputs: tracked job context, plan target, and output artifact metadata.
 * Outputs: boolean indicating whether the job item update succeeded (or tracking is disabled).
 * Side effects: updates the production job and batch UI.
 * Failure modes: logs item update errors and returns false.
 * @param {object} ctx - Tracked job execution context.
 * @param {object} target - Current voiceover target.
 * @param {{ outputAssetId?: string|null, artifact?: object|null, takeId?: string|null, durationSeconds?: number|null, seed?: any }} item - Completed item metadata.
 * @returns {Promise<boolean>} True when recorded or untracked.
 */
export async function recordTrackedSubtitleItem(ctx, target, { outputAssetId, artifact, takeId = null, durationSeconds = null, seed = null } = {}) {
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

/**
 * Stores and attaches a generated clip record for a tracked target.
 * Inputs: tracked context, target, recording, output asset ID, duration, clip, and store flag.
 * Outputs: none.
 * Side effects: optionally updates segment clips and emits `onAttachSegmentTake`.
 * Failure modes: no attachment when no output asset ID exists.
 * @param {object} ctx - Tracked job execution context.
 * @param {object} target - Voiceover target.
 * @param {{ recording?: object, outputAssetId?: string|null, durationSeconds?: number|null, clip?: object, store?: boolean }} params - Take attachment fields.
 * @returns {void}
 */
export function attachTrackedSubtitleTake(ctx, target, { recording, outputAssetId, durationSeconds, clip, store = false } = {}) {
  const { seg, text, character, signature } = target;
  if (clip && store) ctx.storeClip(seg.id, { ...clip, ...(outputAssetId ? { audioAssetId: outputAssetId } : {}) });
  if (!outputAssetId) return;
  ctx.onAttachSegmentTake?.(seg.id, buildSegmentTakeAttachment({
    takeId: recording?.id || null,
    audioAssetId: outputAssetId,
    text,
    characterId: character.id,
    characterName: character.name,
    signature,
    durationSeconds,
    seed: recording?.seed ?? null,
  }));
}

/**
 * Persists an existing current clip to storage and marks its tracked job item complete.
 * Inputs: tracked target context, target, and existing clip record.
 * Outputs: boolean indicating storage and job record success.
 * Side effects: uploads audio, updates job, and attaches take metadata.
 * Failure modes: throws `StaleSubtitleInputError` if context changed.
 * @param {object} ctx - Tracked job execution context.
 * @param {object} target - Voiceover target.
 * @param {object} existing - Existing clip record.
 * @returns {Promise<boolean>} True when persisted.
 */
export async function persistCachedTrackedSubtitleTarget(ctx, target, existing) {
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

/**
 * Synthesizes, persists, and records one target within a tracked batch job.
 * Inputs: tracked job execution context and plan target.
 * Outputs: boolean indicating persistence success for this target.
 * Side effects: updates generation progress/status, synthesizes speech, uploads audio, and updates job state.
 * Failure modes: throws stale/cancellation/synthesis errors for the caller to finalize the job.
 * @param {object} ctx - Tracked job execution context.
 * @param {object} target - Voiceover target to synthesize.
 * @returns {Promise<boolean>} True when the frame was persisted and recorded.
 */
export async function synthesizeTrackedSubtitleTarget(ctx, target) {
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
  const res = await synthesizeSubtitleFrame({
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

/**
 * Processes one batch target, reusing and persisting an existing current clip when available.
 * Inputs: tracked job execution context and plan target.
 * Outputs: boolean indicating persistence success.
 * Side effects: updates progress and may synthesize/upload audio.
 * Failure modes: throws `StaleSubtitleInputError` when the target is no longer current.
 * @param {object} ctx - Tracked job execution context.
 * @param {object} target - Voiceover target.
 * @returns {Promise<boolean>} True when processed successfully.
 */
export async function processTrackedSubtitleTarget(ctx, target) {
  const { idx, total } = ctx;
  const existing = ctx.segmentClipsRef.current[target.seg.id];
  const targetContext = {
    ...ctx,
    isCurrent: () => isVoiceoverTargetCurrentInContext(target, ctx.generationContextRef?.current),
  };
  if (!targetContext.isCurrent()) throw new StaleSubtitleInputError();
  if (target.isCurrent && existing?.signature === target.signature && existing?.blob) {
    ctx.setBatchProgress({ completed: idx + 1, total, currentSegmentId: target.seg.id });
    return persistCachedTrackedSubtitleTarget(targetContext, target, existing);
  }
  return synthesizeTrackedSubtitleTarget(targetContext, target);
}
