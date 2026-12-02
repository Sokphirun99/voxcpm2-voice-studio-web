/**
 * Pure presentation rules for the guided subtitle workflow.
 */

export const SUBTITLE_WORKFLOW_STEPS = Object.freeze([
  { id: 'import', label: 'Import' },
  { id: 'generate', label: 'Generate' },
  { id: 'review', label: 'Review' },
  { id: 'translate', label: 'Translate (optional)' },
  { id: 'export', label: 'Preview & export' },
]);

export function deriveSubtitleWorkflow({
  hasMedia = false,
  cueCount = 0,
  translatedCueCount = 0,
  staleTranslationCount = 0,
  translationTargetMatches = true,
  busyAction = '',
} = {}) {
  const hasCues = cueCount > 0;
  const isTranslating = busyAction === 'translate';
  const translationNeedsReview = staleTranslationCount > 0
    || (translatedCueCount > 0 && !translationTargetMatches);
  let currentStep = 'import';
  if (isTranslating || translationNeedsReview || (hasCues && translatedCueCount > 0 && translatedCueCount < cueCount)) {
    currentStep = 'translate';
  } else if (hasCues && translatedCueCount >= cueCount && translatedCueCount > 0) {
    currentStep = 'export';
  } else if (hasCues) {
    currentStep = 'review';
  } else if (hasMedia || busyAction === 'extract') {
    currentStep = 'generate';
  }

  const steps = SUBTITLE_WORKFLOW_STEPS.map(step => {
    let status = 'upcoming';
    if (step.id === 'import' && (hasMedia || hasCues)) status = 'complete';
    if (step.id === 'generate' && hasCues) status = 'complete';
    if (step.id === 'review' && hasCues) status = currentStep === 'review' ? 'current' : 'ready';
    if (step.id === 'translate') {
      if (
        translatedCueCount >= cueCount
        && translatedCueCount > 0
        && translationTargetMatches
        && staleTranslationCount === 0
      ) status = 'complete';
      else if (hasCues) status = currentStep === 'translate' ? 'current' : 'optional';
    }
    if (step.id === 'export' && hasCues) status = currentStep === 'export' ? 'current' : 'ready';
    if (step.id === currentStep) status = 'current';
    return { ...step, status };
  });

  return { currentStep, steps, isTranslating };
}
