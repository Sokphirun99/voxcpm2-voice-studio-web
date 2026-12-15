/**
 * @fileoverview State-derived guide for importing, reviewing, translating, and exporting subtitles.
 */

import React from 'react';
import { Icon } from './Icon.jsx';
import { deriveSubtitleWorkflow, SUBTITLE_WORKFLOW_STEPS } from '../subtitleWorkflowPresentation.js';

export { deriveSubtitleWorkflow } from '../subtitleWorkflowPresentation.js';

function stepStatusLabel(status) {
  if (status === 'complete') return 'Done';
  if (status === 'current') return 'Current';
  if (status === 'optional') return 'Optional';
  if (status === 'ready') return 'Ready';
  return 'Next';
}

function resolveContent({
  currentStep,
  hasMedia,
  cueCount,
  translatedCueCount,
  staleTranslationCount,
  isTranslating,
  canTranslate,
  targetLanguageLabel,
  translatedLanguageLabel,
  translationTargetMatches,
}) {
  if (currentStep === 'import') {
    return {
      title: 'Start with media or existing captions',
      description: 'Choose a video or audio file, or import an .srt/.vtt file to work on subtitles without media.',
      primaryLabel: 'Choose video or audio',
      primaryAction: 'import-media',
      secondaryLabel: 'Import subtitles',
      secondaryAction: 'import-subtitles',
    };
  }
  if (currentStep === 'generate') {
    return hasMedia
      ? {
        title: isTranslating ? 'Translating subtitles' : 'Generate subtitles',
        description: isTranslating
          ? 'Translation is running. Existing cues and edits remain in this project.'
          : 'Use the selected source language and existing subtitle service. You can also import captions instead.',
        primaryLabel: isTranslating ? 'Translating…' : 'Generate subtitles',
        primaryAction: 'generate',
        secondaryLabel: 'Import subtitles',
        secondaryAction: 'import-subtitles',
        primaryDisabled: isTranslating,
      }
      : {
        title: 'Import subtitles',
        description: 'This project can be edited and exported as text without a video or audio file.',
        primaryLabel: 'Import subtitles',
        primaryAction: 'import-subtitles',
      };
  }
  if (currentStep === 'review') {
    return {
      title: 'Review and correct your subtitles',
      description: `${cueCount} ${cueCount === 1 ? 'cue is' : 'cues are'} ready. Check wording, timing, and speaker names before export.`,
      primaryLabel: 'Review subtitles',
      primaryAction: 'review',
      secondaryLabel: canTranslate ? `Translate to ${targetLanguageLabel}` : 'Export original subtitles',
      secondaryAction: canTranslate ? 'translate' : 'export',
      tertiaryLabel: canTranslate ? 'Export original subtitles' : '',
      tertiaryAction: 'export',
    };
  }
  if (currentStep === 'translate') {
    const remaining = Math.max(0, cueCount - translatedCueCount);
    if (staleTranslationCount > 0) {
      return {
        title: 'Review stale translations',
        description: `${staleTranslationCount} translated ${staleTranslationCount === 1 ? 'cue no longer matches' : 'cues no longer match'} the edited source text. Review or retranslate them; the original subtitles remain exportable.`,
        primaryLabel: 'Review stale cues',
        primaryAction: 'review',
        secondaryLabel: canTranslate ? `Translate to ${targetLanguageLabel}` : 'Export original subtitles',
        secondaryAction: canTranslate ? 'translate' : 'export',
        tertiaryLabel: canTranslate ? 'Export original subtitles' : '',
        tertiaryAction: 'export',
      };
    }
    if (!translationTargetMatches && translatedCueCount > 0) {
      return {
        title: `Translate to ${targetLanguageLabel}`,
        description: `The reviewed ${translatedLanguageLabel} translation is still preserved. Translating to ${targetLanguageLabel} requires confirmation before replacing translated text.`,
        primaryLabel: `Translate to ${targetLanguageLabel}`,
        primaryAction: 'translate',
        secondaryLabel: 'Review current translation',
        secondaryAction: 'review',
      };
    }
    return {
      title: isTranslating ? 'Translating subtitles' : 'Review the translation',
      description: isTranslating
        ? 'The translation service is working. Use the existing Cancel control if needed; completed and edited cues stay in the project.'
        : `Translation is partial: ${remaining} ${remaining === 1 ? 'cue has' : 'cues have'} no translated text. Review or retry those cues; original subtitles remain exportable.`,
      primaryLabel: isTranslating ? 'Translating…' : 'Review translations',
      primaryAction: 'review',
      secondaryLabel: 'Continue with original subtitles',
      secondaryAction: 'export',
      primaryDisabled: isTranslating,
    };
  }
  return {
    title: 'Preview and export',
    description: translatedCueCount > 0
      ? 'Preview original, translated, or bilingual subtitles, then choose a supported export.'
      : 'Translation is optional. Preview the original subtitles and export SRT, VTT, or text.',
    primaryLabel: 'Preview & export',
      primaryAction: 'export',
      secondaryLabel: 'Review subtitles',
      secondaryAction: 'review',
  };
}

export function SubtitleWorkflowGuide({
  hasMedia = false,
  cueCount = 0,
  translatedCueCount = 0,
  staleTranslationCount = 0,
  translationTargetMatches = true,
  busyAction = '',
  canTranslate = false,
  targetLanguageLabel = 'the selected language',
  translatedLanguageLabel = 'the current language',
  onAction,
  onNavigate,
}) {
  const workflow = deriveSubtitleWorkflow({
    hasMedia,
    cueCount,
    translatedCueCount,
    staleTranslationCount,
    translationTargetMatches,
    busyAction,
  });
  const current = resolveContent({
    currentStep: workflow.currentStep,
    hasMedia,
    cueCount,
    translatedCueCount,
    staleTranslationCount,
    isTranslating: workflow.isTranslating,
    canTranslate,
    targetLanguageLabel,
    translatedLanguageLabel,
    translationTargetMatches,
  });
  const currentIndex = SUBTITLE_WORKFLOW_STEPS.findIndex(step => step.id === workflow.currentStep);

  return (
    <section className="subtitle-workflow-guide subtitle-primary-workflow" aria-label="Guided subtitle workflow">
      <div className="subtitle-workflow-heading">
        <div>
          <h2>Subtitle workflow</h2>
          <p>Review and export the original text without translating; translation is optional.</p>
        </div>
        <div className="subtitle-workflow-header-actions">
          <span className="subtitle-workflow-progress">{cueCount} {cueCount === 1 ? 'cue' : 'cues'}</span>
          {cueCount > 0 && (
            <button
              type="button"
              className="button subtle-button subtitle-workflow-dub-handoff"
              onClick={() => onAction?.('dubbing')}
            >
              Continue to dubbing
            </button>
          )}
        </div>
      </div>
      <nav aria-label="Subtitle workflow stages">
        <ol className="subtitle-workflow-steps">
          {workflow.steps.map((step, index) => {
            const active = step.id === workflow.currentStep;
            return (
              <li key={step.id} data-state={step.status}>
                <button
                  type="button"
                  aria-current={active ? 'step' : undefined}
                  onClick={() => onNavigate?.(step.id)}
                >
                  <span className="subtitle-workflow-number" aria-hidden="true">
                    {step.status === 'complete' ? <Icon name="check_circle" /> : index + 1}
                  </span>
                  <span className="subtitle-workflow-step-label">{step.label}</span>
                  <span className="subtitle-workflow-step-status">{stepStatusLabel(step.status)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="subtitle-workflow-current" aria-live="polite">
        <div className="subtitle-workflow-current-copy">
          <span className="subtitle-workflow-current-label">
            Step {currentIndex + 1} of {SUBTITLE_WORKFLOW_STEPS.length}
          </span>
          <strong>{current.title}</strong>
          <p>{current.description}</p>
          {workflow.currentStep === 'review' && canTranslate && (
            <span className="subtitle-workflow-optional-note">
              Translation to {targetLanguageLabel} is optional; original-language export is always available.
            </span>
          )}
        </div>
        <div className="subtitle-workflow-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={Boolean(current.primaryDisabled)}
            onClick={() => onAction?.(current.primaryAction)}
          >
            {current.primaryLabel}
          </button>
          {current.secondaryLabel && (
            <button
              type="button"
              className="button subtle-button"
              onClick={() => onAction?.(current.secondaryAction)}
            >
              {current.secondaryLabel}
            </button>
          )}
          {current.tertiaryLabel && (
            <button
              type="button"
              className="button subtle-button"
              onClick={() => onAction?.(current.tertiaryAction)}
            >
              {current.tertiaryLabel}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
