/**
 * @fileoverview Subtitle voiceover synthesis orchestration: single/batch VoxCPM2 generation, tracked production jobs, cancellation, and job hydration.
 */

import { useCallback } from 'react';
import { StaleSubtitleInputError, SynthesisCancelledError, ValidationError } from '../../domain/errors.js';
import { buildSegmentTakeAttachment, buildTrackedSubtitleJobSpec, buildVoiceoverTargets } from '../../domain/subtitleVoiceoverPayloads.js';
import {
  isVoiceoverCancellationError,
  isVoiceoverTargetCurrentInContext,
} from '../../domain/subtitleVoiceoverState.js';
import { buildSubtitleVoiceoverPlan } from '../../domain/subtitleTts.js';
import {
  buildClipRecord,
  resolveRecordingDuration,
  resolveSynthesizedClipRecord,
} from '../subtitles/subtitleVoiceoverClipUtils.js';
import {
  assertSubtitleJobNotCancelled,
  finalizeTrackedSubtitleJob,
  processTrackedSubtitleTarget,
  startSubtitleJobHeartbeat,
  startTrackedSubtitleJob,
  synthesizeSubtitleFrame,
} from '../subtitles/subtitleVoiceJobRunner.js';

function isVoiceoverTargetCurrent(target, generationContextRef) {
  return isVoiceoverTargetCurrentInContext(target, generationContextRef?.current);
}

function handleVoiceError({ err, generatedCount, logger, onStatus, onNotify, onEngineFailure }) {
  if (err instanceof StaleSubtitleInputError || err?.code === 'STALE_SUBTITLE_INPUT') {
    onStatus?.({ message: err.message, error: false });
    return;
  }
  if (isVoiceoverCancellationError(err)) {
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

/**
 * Owns subtitle voice synthesis callbacks for single frames and multi-selected tracked batches.
 * Inputs: synthesis services, segments/selection, generation context refs, storage callbacks, and notifier hooks.
 * Outputs: `{ generateSegmentVoice, generateSelectedVoices, cancelVoiceGeneration, planTargets, rejectUnavailableVoices, rejectProjectConflict, hydrateClipsFromJob }`.
 * Side effects: serializes synthesis requests, creates/aborts controllers, starts tracked jobs/heartbeats, uploads audio, and stores clips.
 * Failure modes: surfaces validation/cancellation/engine errors via status/toasts and finalizes tracked jobs appropriately.
 * @param {object} ctx - Synthesis hook dependencies.
 * @returns {object} Synthesis controller.
 */
export function useSubtitleVoiceoverSynthesis(ctx) {
  const {
    synthesizeSpeech, logger, segments, segmentsRef, selectedIds,
    characters, anchors, generationContextRef,
    lockedSeeds, segmentClipsRef, cachedUploadsRef, abortRef, exportControllerRef,
    terminology, pronunciationSignature, speechLanguage,
    assetRepository, projectId, onAttachSegmentTake,
    queueTimingFit, setBusy, setGeneratingSegmentId, setBatchProgress, storeClip, storeHydratedClip,
    onStatus, onNotify, onUnlockSound, onEngineFailure,
    productionJobs = null, jobRepository = null, projectTitle = '', videoFile = null,
    activeCharacter, activeAnchor, anchorTag,
    userCancelledRef, mountedRef,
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

  const cancelVoiceGenerationBasic = useCallback(() => { abortRef.current?.abort(); }, [abortRef]);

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
    const { seg, text, character, anchor, signature } = target;
    await runVoiceJob({
      initialSegId: seg.id,
      initialMsg: `Generating voice (${character.name})…`,
      execute: async signal => {
        const res = await synthesizeSubtitleFrame({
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

  const generateSelectedVoicesBasic = useCallback(async () => {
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
          const { seg, text, character, anchor, signature } = target;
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
          const res = await synthesizeSubtitleFrame({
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

  const generateSelectedVoicesTracked = useCallback(async () => {
    if (rejectProjectConflict()) return;
    const plan = planTargets(selectedIds);
    const targets = plan.targets;
    if (plan.missingTextIds.length) {
      const msg = `Refresh translated dialogue for all ${plan.missingTextIds.length} selected cue${plan.missingTextIds.length === 1 ? '' : 's'} before generating; no partial narration was started.`;
      onStatus?.({ message: msg, error: true });
      onNotify?.({ kind: 'error', title: 'Translation needs review', message: msg });
      return;
    }
    if (!targets.length) return generateSelectedVoicesBasic();
    if (rejectUnavailableVoices(targets)) return;
    if (abortRef.current || exportControllerRef.current || !synthesizeSpeech?.execute) return;
    const controller = new AbortController();
    abortRef.current = controller;
    userCancelledRef.current = false;
    onUnlockSound?.();
    setBusy(true);
    setGeneratingSegmentId(targets[0].seg.id);
    setBatchProgress({ completed: 0, total: targets.length, currentSegmentId: targets[0].seg.id });
    const { items, artifacts } = plan;
    const workerSessionId = productionJobs?.workerSessionId || 'subtitle-fg';
    let trackedJobId = null;
    let heartbeat;
    try {
      trackedJobId = await startTrackedSubtitleJob({
        jobRepository, workerSessionId, productionJobs, logger,
        spec: buildTrackedSubtitleJobSpec({
          targets, projectTitle, videoFile, projectId, activeCharacter,
          items, artifacts, lockedSeeds, terminology, speechLanguage,
        }),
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
          synthesizeSpeech, terminology, speechLanguage,
          cachedUploadsRef, assetRepository, projectId, storeClip, onAttachSegmentTake, productionJobs, logger,
        }, targets[i]);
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
      if (isVoiceoverCancellationError(err) || controller.signal.aborted) {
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
        setBusy(false);
        setGeneratingSegmentId('');
        setBatchProgress(null);
      }
    }
  }, [
    queueTimingFit, segments, selectedIds, activeCharacter, activeAnchor, anchorTag, pronunciationSignature,
    segmentClipsRef, productionJobs, jobRepository, assetRepository, logger, projectTitle, projectId,
    videoFile, lockedSeeds, terminology, speechLanguage, abortRef, onUnlockSound, setBusy,
    exportControllerRef, setGeneratingSegmentId, setBatchProgress, cachedUploadsRef, onStatus, synthesizeSpeech,
    storeClip, onAttachSegmentTake, onNotify, onEngineFailure, generationContextRef,
    rejectProjectConflict, planTargets, rejectUnavailableVoices, generateSelectedVoicesBasic,
    userCancelledRef, mountedRef,
  ]);

  const generateSelectedVoices = jobRepository ? generateSelectedVoicesTracked : generateSelectedVoicesBasic;
  const cancelVoiceGeneration = useCallback(() => {
    userCancelledRef.current = true;
    cancelVoiceGenerationBasic();
  }, [userCancelledRef, cancelVoiceGenerationBasic]);

  const hydrateClipsFromJob = useCallback(async job => {
    if (!job || job.type !== 'subtitle_voiceover' || !assetRepository?.getAssetBinary) return 0;
    if (!generationContextRef.current.segmentsById?.size) return 0;
    const artifactByItem = new Map((job.artifacts || []).map(art => [art.itemId || art.segmentId, art]));
    let hydrated = 0;
    for (const item of job.items || []) {
      const segId = item?.segmentId || item?.itemId;
      const assetId = item?.outputAssetId || artifactByItem.get(segId)?.assetId || null;
      if (item?.status !== 'completed' || !segId || !assetId) continue;
      const plan = planTargets([segId]);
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
        onAttachSegmentTake?.(segId, buildSegmentTakeAttachment({
          takeId: item.takeId || null,
          audioAssetId: assetId,
          text: existing.text || item.metadata?.text || '',
          characterId: existing.characterId || target.voiceId,
          characterName: existing.characterName || target.character.name,
          signature: target.signature,
          durationSeconds: existing.durationSeconds ?? item.durationSeconds ?? null,
          seed: existing.seed ?? item.seed ?? null,
        }));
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
        onAttachSegmentTake?.(segId, buildSegmentTakeAttachment({
          takeId: item.takeId || null,
          audioAssetId: assetId,
          text: target.text,
          characterId: target.character.id,
          characterName: target.character.name,
          signature: target.signature,
          durationSeconds,
          seed: item.seed ?? null,
        }));
        hydrated += 1;
      } catch (err) {
        logger?.warn?.('useSubtitleVoiceover.hydrateClipsFromJob', err?.message || 'Could not hydrate subtitle clip from batch job', { segId, assetId, jobId: job.id });
      }
    }
    return hydrated;
  }, [assetRepository, planTargets, generationContextRef, segmentClipsRef, storeHydratedClip, onAttachSegmentTake, logger, mountedRef]);

  return {
    generateSegmentVoice,
    generateSelectedVoices,
    cancelVoiceGeneration,
    planTargets,
    rejectUnavailableVoices,
    rejectProjectConflict,
    hydrateClipsFromJob,
  };
}
