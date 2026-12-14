/**
 * @fileoverview Focused domain orchestrator for bounded locked-voice candidate synthesis,
 * verification retries, explicit status attribution, and strict cancellation handling.
 */

import { SynthesisCancelledError } from './errors.js';
import { resolveVerificationLanguage } from './speechVerification.js';
import {
  buildSkippedVoiceVerification,
  buildUnavailableVoiceVerification,
  buildVoiceVerificationSummary,
  resolveBoundedVoiceAttempts,
  selectBestVoiceCandidate,
  shouldRetryVoiceCandidate,
} from './voiceConsistency.js';

const CANCELLED_SYNTHESIS_MESSAGE = 'Speech generation cancelled.';
const CANCELLED_VERIFICATION_MESSAGE = 'Voice verification cancelled.';

/**
 * Throws `SynthesisCancelledError` immediately when an `AbortSignal` is already aborted.
 * @param {AbortSignal|null|undefined} signal - Optional abort signal.
 * @param {string} [message] - Human-readable cancellation message.
 */
export function assertNotCancelled(signal, message = CANCELLED_SYNTHESIS_MESSAGE) {
  if (signal?.aborted) {
    throw new SynthesisCancelledError(message);
  }
}

/**
 * Checks whether an error or active signal represents user/lifecycle cancellation.
 * @param {unknown} error - Caught error value.
 * @param {AbortSignal|null|undefined} signal - Active abort signal.
 * @returns {boolean} True when execution was cancelled.
 */
export function isVerificationCancellation(error, signal) {
  return Boolean(
    signal?.aborted
    || error instanceof SynthesisCancelledError
    || error?.name === 'SynthesisCancelledError'
    || error?.name === 'AbortError'
  );
}

function buildAttemptPayload(payload, attempt) {
  if (attempt === 0) return payload;
  return {
    ...payload,
    seed: (Number(payload.seed) + attempt) >>> 0,
  };
}

function resolveNonVerifyingOutcome({ referenceBlob, verifyVoiceConsistency, voiceVerifier }) {
  if (!referenceBlob) {
    return buildSkippedVoiceVerification({ reason: 'no_reference_audio' });
  }
  if (verifyVoiceConsistency === false) {
    return buildSkippedVoiceVerification({ reason: 'disabled', detail: 'Voice verification disabled.' });
  }
  if (!voiceVerifier?.verifyVoice) {
    return buildUnavailableVoiceVerification({ reason: 'Voice verification service is not configured.' });
  }
  return null;
}

async function runSingleVerification({ voiceVerifier, referenceBlob, candidateBlob, expectedText, signal, logger, index, attempt }) {
  assertNotCancelled(signal, CANCELLED_VERIFICATION_MESSAGE);
  try {
    const verification = await voiceVerifier.verifyVoice({
      referenceBlob,
      candidateBlob,
      expectedText,
      language: resolveVerificationLanguage(expectedText),
      checkWords: false,
      signal,
    });
    assertNotCancelled(signal, CANCELLED_VERIFICATION_MESSAGE);
    return { ok: true, verification };
  } catch (error) {
    if (isVerificationCancellation(error, signal)) {
      throw new SynthesisCancelledError(CANCELLED_VERIFICATION_MESSAGE);
    }
    logger?.warn?.('voiceVerificationOrchestrator.verifyVoice', error, { chunkIndex: index, attempt: attempt + 1 });
    return { ok: false, error };
  }
}

function buildFinalCandidateResult(synthesized, best, attempts, policy) {
  return {
    ...synthesized,
    blob: best.blob,
    seed: best.seed,
    referenceFile: best.referenceFile,
    voiceVerification: buildVoiceVerificationSummary(best.verification, attempts, policy),
  };
}

/**
 * Synthesizes one speech chunk with bounded locked-voice verification retries and explicit state reporting.
 * Inputs: `synthesizeAttempt` callback, synthesis payload, reference/anchor context, optional `voiceVerifier`,
 * `verifyVoiceConsistency`, `maxConsistencyAttempts`, `policy`, `signal`, `onProgress`, and `logger`.
 * Outputs: `{ blob, seed, referenceFile, voiceVerification }` with versioned status (`verified`|`failed`|`unavailable`|`skipped`).
 * Side effects: invokes injected synthesis and verification ports and reports retry progress.
 * Failure modes: throws `SynthesisCancelledError` on abort or propagates synthesis errors.
 * @param {object} params - Orchestration inputs.
 * @returns {Promise<{ blob: Blob, seed: number|null, referenceFile: object|null, voiceVerification: object }>} Verified candidate result.
 */
export async function synthesizeCandidateWithVerification(params) {
  const {
    synthesizeAttempt, payload, referenceFile, wasCached, anchor, signal, onReferenceUploaded,
    voiceVerifier, referenceBlob, expectedText, verifyVoiceConsistency, maxConsistencyAttempts,
    policy, onProgress, index = 0, total = 1, logger = null,
  } = params;
  assertNotCancelled(signal, CANCELLED_SYNTHESIS_MESSAGE);

  const nonVerifyingSummary = resolveNonVerifyingOutcome({ referenceBlob, verifyVoiceConsistency, voiceVerifier });
  if (nonVerifyingSummary) {
    const synthesized = await synthesizeAttempt({
      payload, referenceFile, wasCached, anchor, signal, onReferenceUploaded,
    });
    assertNotCancelled(signal, CANCELLED_SYNTHESIS_MESSAGE);
    return {
      ...synthesized,
      seed: synthesized.seed ?? payload.seed,
      voiceVerification: nonVerifyingSummary,
    };
  }

  const maxAttempts = resolveBoundedVoiceAttempts(maxConsistencyAttempts);
  const candidates = [];
  let activeReferenceFile = referenceFile;
  let canReuploadReference = wasCached;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    assertNotCancelled(signal, CANCELLED_SYNTHESIS_MESSAGE);
    const attemptPayload = buildAttemptPayload(payload, attempt);
    const synthesized = await synthesizeAttempt({
      payload: attemptPayload,
      referenceFile: activeReferenceFile,
      wasCached: canReuploadReference,
      anchor,
      signal,
      onReferenceUploaded,
    });
    activeReferenceFile = synthesized.referenceFile || activeReferenceFile;
    canReuploadReference = Boolean(activeReferenceFile && anchor?.blob);
    const candidateSeed = synthesized.seed ?? attemptPayload.seed;

    const check = await runSingleVerification({
      voiceVerifier, referenceBlob, candidateBlob: synthesized.blob, expectedText, signal, logger, index, attempt,
    });
    if (!check.ok) {
      if (candidates.length > 0) {
        return buildFinalCandidateResult(synthesized, selectBestVoiceCandidate(candidates, policy), attempt + 1, policy);
      }
      return {
        ...synthesized,
        seed: candidateSeed,
        voiceVerification: buildUnavailableVoiceVerification({
          reason: check.error?.message || 'Voice verification service is unavailable.',
          attempts: attempt + 1,
        }),
      };
    }

    candidates.push({
      blob: synthesized.blob,
      seed: candidateSeed,
      verification: check.verification,
      referenceFile: synthesized.referenceFile,
    });
    const best = selectBestVoiceCandidate(candidates, policy);
    if (!shouldRetryVoiceCandidate(check.verification, policy) || attempt + 1 >= maxAttempts) {
      return buildFinalCandidateResult(synthesized, best, attempt + 1, policy);
    }

    assertNotCancelled(signal, CANCELLED_VERIFICATION_MESSAGE);
    onProgress?.({
      completed: index,
      total,
      voiceConsistencyRetry: true,
      attempt: attempt + 1,
      maxAttempts,
    });
  }
  return null;
}
