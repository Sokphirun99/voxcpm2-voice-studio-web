import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSubtitleWorkflow } from '../../src/presentation/subtitleWorkflowPresentation.js';

test('subtitle workflow derives empty, media-only, imported, translated, and stale stages from project state', () => {
  assert.equal(deriveSubtitleWorkflow().currentStep, 'import');
  assert.equal(deriveSubtitleWorkflow({ hasMedia: true }).currentStep, 'generate');
  assert.equal(deriveSubtitleWorkflow({ cueCount: 2 }).currentStep, 'review');
  assert.equal(deriveSubtitleWorkflow({ cueCount: 2, translatedCueCount: 1 }).currentStep, 'translate');
  assert.equal(deriveSubtitleWorkflow({ cueCount: 2, translatedCueCount: 2 }).currentStep, 'export');
  assert.equal(
    deriveSubtitleWorkflow({ cueCount: 2, translatedCueCount: 2, staleTranslationCount: 1 }).currentStep,
    'translate'
  );
  assert.equal(
    deriveSubtitleWorkflow({ cueCount: 2, translatedCueCount: 2, translationTargetMatches: false }).currentStep,
    'translate'
  );
});

test('a translation in progress remains the active workflow stage', () => {
  const workflow = deriveSubtitleWorkflow({
    cueCount: 2,
    translatedCueCount: 2,
    busyAction: 'translate',
  });

  assert.equal(workflow.currentStep, 'translate');
  assert.equal(workflow.isTranslating, true);
  assert.equal(workflow.steps.find(step => step.id === 'translate')?.status, 'current');
});
