/**
 * State-derived milestones for the existing subtitle project's dubbing path.
 * This module does not own navigation or project state.
 */

export const DUBBING_WORKFLOW_STEPS = Object.freeze([
  Object.freeze({ id: 'media', label: 'Import' }),
  Object.freeze({ id: 'transcript', label: 'Dialogue' }),
  Object.freeze({ id: 'language', label: 'Language' }),
  Object.freeze({ id: 'voices', label: 'Voices' }),
  Object.freeze({ id: 'narration', label: 'Narration' }),
  Object.freeze({ id: 'timing', label: 'Timing & mix' }),
  Object.freeze({ id: 'export', label: 'Preview & export' }),
]);

function resolveReadiness({
  speechMode,
  missingTranslationCount,
  staleTranslationCount,
  speakerCount,
  unassignedSpeakerCount,
  eligibleVoiceCount,
  readyVoiceCount,
  exportScope,
  missingExportScopeCount,
  unresolvedMismatchCount,
  audioMode,
}) {
  const needsTranslation = speechMode === 'translated'
    && (missingTranslationCount > 0 || staleTranslationCount > 0);
  const needsVoiceAssignments = speakerCount > 1 && unassignedSpeakerCount > 0;
  const scopeNarrationReady = exportScope === 'selected'
    ? missingExportScopeCount === 0 && readyVoiceCount > 0
    : eligibleVoiceCount > 0 && readyVoiceCount >= eligibleVoiceCount;
  const needsNarration = audioMode !== 'original' && !scopeNarrationReady;
  const needsTimingReview = audioMode !== 'original' && unresolvedMismatchCount > 0;
  return { needsTranslation, needsVoiceAssignments, scopeNarrationReady, needsNarration, needsTimingReview };
}

function resolveCurrentStep({ hasInput, cueCount, needsTranslation, needsVoiceAssignments, needsNarration, needsTimingReview }) {
  if (!hasInput) return 'media';
  if (cueCount === 0) return 'transcript';
  if (needsTranslation) return 'language';
  if (needsVoiceAssignments) return 'voices';
  if (needsNarration) return 'narration';
  if (needsTimingReview) return 'timing';
  return 'export';
}

function buildStepCompletion({ hasInput, cueCount, speechMode, needsTranslation, speakerCount, needsVoiceAssignments, audioMode, scopeNarrationReady, needsTimingReview, hasExportedDub }) {
  return {
    media: hasInput,
    transcript: cueCount > 0,
    language: speechMode !== 'translated' || !needsTranslation,
    voices: speakerCount <= 1 || !needsVoiceAssignments,
    narration: audioMode === 'original' || scopeNarrationReady,
    timing: !needsTimingReview,
    export: Boolean(hasExportedDub),
  };
}

function resolveStepStatus(step, index, currentStep, currentIndex, completion) {
  if (step.id === currentStep) return 'current';
  if (completion[step.id]) return 'complete';
  return index < currentIndex ? 'attention' : 'upcoming';
}

function buildStepStatuses(currentStep, completion) {
  const currentIndex = DUBBING_WORKFLOW_STEPS.findIndex(step => step.id === currentStep);
  return DUBBING_WORKFLOW_STEPS.map((step, index) => ({
    ...step,
    status: resolveStepStatus(step, index, currentStep, currentIndex, completion),
  }));
}

export function deriveDubbingWorkflow({
  hasMedia = false,
  isAudioOnly = false,
  cueCount = 0,
  speechMode = 'original',
  missingTranslationCount = 0,
  staleTranslationCount = 0,
  speakerCount = 0,
  unassignedSpeakerCount = 0,
  eligibleVoiceCount = 0,
  readyVoiceCount = 0,
  exportScope = 'all',
  missingExportScopeCount = 0,
  unresolvedMismatchCount = 0,
  audioMode = 'duck',
  hasExportedDub = false,
} = {}) {
  const hasInput = Boolean(hasMedia || isAudioOnly || cueCount > 0);
  const readiness = resolveReadiness({
    speechMode,
    missingTranslationCount,
    staleTranslationCount,
    speakerCount,
    unassignedSpeakerCount,
    eligibleVoiceCount,
    readyVoiceCount,
    exportScope,
    missingExportScopeCount,
    unresolvedMismatchCount,
    audioMode,
  });
  const currentStep = resolveCurrentStep({ hasInput, cueCount, ...readiness });
  const completion = buildStepCompletion({
    hasInput,
    cueCount,
    speechMode,
    speakerCount,
    audioMode,
    hasExportedDub,
    ...readiness,
  });
  const steps = buildStepStatuses(currentStep, completion);
  return {
    currentStep,
    steps,
    completedCount: steps.filter(step => step.status === 'complete').length,
    needsTranslation: readiness.needsTranslation,
    needsVoiceAssignments: readiness.needsVoiceAssignments,
    needsNarration: readiness.needsNarration,
    needsTimingReview: readiness.needsTimingReview,
  };
}
