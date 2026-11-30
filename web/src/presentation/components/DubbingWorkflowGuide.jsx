/**
 * @fileoverview State-derived guide for the existing video dubbing workflow.
 */

import React from 'react';
import { Icon } from './Icon.jsx';

const WORKFLOW_STEPS = Object.freeze([
  { id: 'media', label: 'Add media' },
  { id: 'transcript', label: 'Transcribe & review' },
  { id: 'narration', label: 'Generate narration' },
  { id: 'export', label: 'Preview & export' },
]);

function resolveCurrentStep({
  hasVideo,
  isAudioOnly,
  segmentCount,
  eligibleVoiceCount,
  readyVoiceCount,
  selectedCount,
}) {
  if (!hasVideo || isAudioOnly) return 'media';
  if (segmentCount === 0) return 'transcript';
  if (eligibleVoiceCount === 0 || readyVoiceCount < eligibleVoiceCount || selectedCount < segmentCount) {
    return 'narration';
  }
  return 'export';
}

function resolveStepStatus(stepId, {
  hasVideo,
  isAudioOnly,
  segmentCount,
  eligibleVoiceCount,
  readyVoiceCount,
  selectedCount,
  hasExportedDub,
  currentStep,
}) {
  if (stepId === 'media' && hasVideo && !isAudioOnly) return 'complete';
  if (stepId === 'transcript' && segmentCount > 0) return 'complete';
  if (stepId === 'narration' && eligibleVoiceCount > 0 && readyVoiceCount >= eligibleVoiceCount && selectedCount >= segmentCount) {
    return 'complete';
  }
  if (stepId === 'export' && hasExportedDub) return 'complete';
  return stepId === currentStep ? 'current' : 'upcoming';
}

function statusLabel(status) {
  if (status === 'complete') return 'Done';
  if (status === 'current') return 'Current';
  return 'Upcoming';
}

function resolveStepContent(ctx) {
  if (ctx.currentStep === 'media') {
    return {
      title: 'Add video or audio',
      description: ctx.isAudioOnly
        ? 'This clip is audio-only. Use the media picker below to replace it, or import existing captions. Audio-only clips can produce a voiceover WAV; a video is required for dubbed MP4 export.'
        : 'Choose a video or audio clip in the preview panel below, or import existing captions (.srt/.vtt).',
    };
  }

  if (ctx.currentStep === 'transcript') {
    return {
      title: 'Generate or import subtitles',
      description: 'Use “Generate subtitles from media” in the toolbar above, or import existing captions in the preview panel. Review the wording and timing; translation is optional for original-language dubbing.',
    };
  }

  if (ctx.currentStep === 'narration') {
    if (ctx.eligibleVoiceCount === 0) {
      return {
        title: 'Review dialogue before generating',
        description: 'There is no non-empty dialogue in the selected speech language yet. Add or translate text in the cue list; translation is optional.',
        actionLabel: 'Review dialogue',
        action: ctx.onReviewCues,
      };
    }
    if (ctx.voiceBusy) {
      return {
        title: 'Generating narration',
        description: ctx.batchProgress
          ? `Generating cue ${Math.min(ctx.batchProgress.completed + 1, ctx.batchProgress.total)} of ${ctx.batchProgress.total}. Completed cues are retained if the job is interrupted.`
          : 'Voice generation is running. You can cancel it from the narration controls.',
        actionLabel: 'Generating…',
        action: ctx.onReviewNarration,
        disabled: true,
      };
    }
    if (ctx.readyVoiceCount >= ctx.eligibleVoiceCount) {
      return {
        title: 'Narration is ready',
        description: `Current voice audio is ready for all ${ctx.eligibleVoiceCount} non-empty cues. Preview it before export.`,
        actionLabel: ctx.selectedCount < ctx.segmentCount ? 'Select all cues' : 'Preview narration',
        action: ctx.selectedCount < ctx.segmentCount ? ctx.onSelectAll : ctx.onReviewNarration,
      };
    }
    const remaining = Math.max(0, ctx.eligibleVoiceCount - ctx.readyVoiceCount);
    return {
      title: 'Generate narration',
      description: `${remaining} ${remaining === 1 ? 'cue needs' : 'cues need'} current voice audio. Select all cues for a complete dub; matching completed cues are reused. If generation stops, retry it from Batch Jobs.`,
      actionLabel: ctx.selectedCount < ctx.segmentCount ? 'Select all cues' : 'Generate narration',
      action: ctx.selectedCount < ctx.segmentCount ? ctx.onSelectAll : ctx.onGenerateNarration,
      secondaryLabel: !ctx.hasTranslation && ctx.canTranslate ? `Translate to ${ctx.targetLanguageLabel}` : '',
      secondaryAction: ctx.onTranslate,
    };
  }

  if (!ctx.hasMediaJob && ctx.hasVideo) {
    return {
      title: 'Link the video for MP4 export',
      description: 'The saved dialogue and edits will be preserved while the video is linked to the local export service.',
      actionLabel: 'Link video',
      action: ctx.onLinkVideo,
    };
  }
  if (ctx.unresolvedMismatchCount > 0 && ctx.audioMode !== 'original') {
    const word = ctx.unresolvedMismatchCount === 1 ? 'timing issue' : 'timing issues';
    return {
      title: 'Review dubbing timing',
      description: `${ctx.unresolvedMismatchCount} ${word} need attention before export. Extend safe cue timing or adjust the voice clip; speech is never silently truncated.`,
      actionLabel: 'Review timing',
      action: ctx.onReviewTiming,
    };
  }
  return {
    title: ctx.hasExportedDub ? 'Export another version' : 'Preview and export',
    description: ctx.canExport
      ? 'Preview the narration, choose how original audio and subtitles should be handled, then export the MP4.'
      : 'Review export options and resolve any remaining prerequisites before creating the MP4.',
    actionLabel: ctx.hasExportedDub ? 'Export another MP4' : (ctx.canExport ? 'Preview & export' : 'Review export options'),
    action: ctx.onOpenExport,
    disabled: !ctx.canExport && ctx.unresolvedMismatchCount > 0 && ctx.audioMode !== 'original',
  };
}

/**
 * Summarizes the current dubbing stage and links to existing workflow controls.
 * Translation remains optional, and each action delegates to the existing media,
 * subtitle, synthesis, and export handlers.
 */
export function DubbingWorkflowGuide({
  hasVideo = false,
  isAudioOnly = false,
  hasMediaJob = false,
  segmentCount = 0,
  eligibleVoiceCount = 0,
  readyVoiceCount = 0,
  selectedCount = 0,
  hasTranslation = false,
  canTranslate = false,
  targetLanguageLabel = 'the selected language',
  hasExportedDub = false,
  canExport = false,
  unresolvedMismatchCount = 0,
  audioMode = 'duck',
  voiceBusy = false,
  batchProgress = null,
  onReviewCues,
  onReviewNarration,
  onSelectAll,
  onGenerateNarration,
  onTranslate,
  onLinkVideo,
  onReviewTiming,
  onOpenExport,
  onNavigate,
}) {
  const currentStep = resolveCurrentStep({
    hasVideo,
    isAudioOnly,
    segmentCount,
    eligibleVoiceCount,
    readyVoiceCount,
    selectedCount,
  });
  const context = {
    hasVideo,
    isAudioOnly,
    hasMediaJob,
    segmentCount,
    eligibleVoiceCount,
    readyVoiceCount,
    selectedCount,
    hasTranslation,
    canTranslate,
    targetLanguageLabel,
    hasExportedDub,
    canExport,
    unresolvedMismatchCount,
    audioMode,
    voiceBusy,
    batchProgress,
    currentStep,
    onReviewCues,
    onReviewNarration,
    onSelectAll,
    onGenerateNarration,
    onTranslate,
    onLinkVideo,
    onReviewTiming,
    onOpenExport,
  };
  const current = resolveStepContent(context);
  const completeCount = WORKFLOW_STEPS.filter(step => resolveStepStatus(step.id, context) === 'complete').length;

  return (
    <section className="subtitle-workflow-guide" aria-label="Guided video dubbing workflow">
      <div className="subtitle-workflow-heading">
        <div>
          <h2>Video dubbing</h2>
          <p>Translate only when you want speech in another language. Original-language dubbing works too.</p>
        </div>
        <span className="subtitle-workflow-progress">{completeCount} of 4 steps complete</span>
      </div>
      <ol className="subtitle-workflow-steps">
        {WORKFLOW_STEPS.map((step, index) => {
          const status = resolveStepStatus(step.id, context);
          const isCurrent = step.id === currentStep;
          return (
            <li key={step.id} data-state={status}>
              <button
                type="button"
                aria-label={`Step ${index + 1}: ${step.label} (${statusLabel(status)})`}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onNavigate?.(step.id)}
              >
                <span className="subtitle-workflow-number" aria-hidden="true">
                  {status === 'complete' ? <Icon name="check_circle" /> : index + 1}
                </span>
                <span className="subtitle-workflow-step-label">{step.label}</span>
                <span className="subtitle-workflow-step-status">{statusLabel(status)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="subtitle-workflow-current" aria-live="polite">
        <div className="subtitle-workflow-current-copy">
          <span className="subtitle-workflow-current-label">
            Step {WORKFLOW_STEPS.findIndex(step => step.id === currentStep) + 1} of 4
          </span>
          <strong>{current.title}</strong>
          <p>{current.description}</p>
          {currentStep === 'transcript' && hasTranslation && (
            <span className="subtitle-workflow-optional-note">Translation is available to review; you can keep the original language instead.</span>
          )}
        </div>
        {(current.actionLabel || current.secondaryLabel) && (
          <div className="subtitle-workflow-actions">
            {current.actionLabel && (
              <button
                type="button"
                id="subtitle-workflow-action"
                className="button button-primary"
                disabled={Boolean(current.disabled)}
                onClick={current.action}
              >
                {current.actionLabel}
              </button>
            )}
            {current.secondaryLabel && (
              <button
                type="button"
                id="subtitle-workflow-secondary-action"
                className="button subtle-button"
                onClick={current.secondaryAction}
              >
                {current.secondaryLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
