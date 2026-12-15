/** @fileoverview State-derived guide for dubbing inside the subtitle workspace. */

import React from 'react';
import { deriveDubbingWorkflow } from '../../domain/dubbingWorkflow.js';
import { Icon } from './Icon.jsx';
import { DubbingSpeakerAssignments } from './DubbingSpeakerAssignments.jsx';

const STEP_COPY = Object.freeze({
  media: ({ hasVideo, isAudioOnly }) => ({
    title: isAudioOnly ? 'Audio source is ready' : hasVideo ? 'Video source is ready' : 'Add a source or captions',
    description: 'Choose a video or audio source, or import existing captions. A video is needed for MP4 output; audio and captions can still produce an aligned voiceover WAV.',
    actionLabel: hasVideo || isAudioOnly ? 'Review dialogue' : 'Choose video or audio',
    action: hasVideo || isAudioOnly ? 'review' : 'linkMedia',
  }),
  transcript: ({ hasMedia }) => ({
    title: hasMedia ? 'Generate or review dialogue' : 'Review imported dialogue',
    description: hasMedia
      ? 'Generate subtitles from the source or import captions, then review the words, speakers and timing before generating voices.'
      : 'Review the imported cue text and timing. A source video can be linked later for MP4 export.',
    actionLabel: hasMedia ? 'Review dialogue' : 'Import or review captions',
    action: hasMedia ? 'review' : 'import',
  }),
  language: ({ speechMode, missingTranslationCount, staleTranslationCount, targetLanguageLabel }) => ({
    title: 'Choose narration language',
    description: speechMode === 'translated'
      ? `${missingTranslationCount} cue${missingTranslationCount === 1 ? '' : 's'} need reviewed ${targetLanguageLabel} text${staleTranslationCount ? `; ${staleTranslationCount} translation${staleTranslationCount === 1 ? ' is' : 's are'} stale` : ''}. Translate or review them, or choose original dialogue.`
      : 'Original dialogue is selected. Translation is optional; choose translated dialogue above when you want speech in another language.',
    actionLabel: speechMode === 'translated' && missingTranslationCount + staleTranslationCount > 0 ? `Translate or retry ${targetLanguageLabel}` : 'Review dialogue',
    action: speechMode === 'translated' && missingTranslationCount + staleTranslationCount > 0 ? 'translate' : 'review',
  }),
  voices: ({ unassignedSpeakerCount }) => ({
    title: 'Assign speaker voices',
    description: `${unassignedSpeakerCount} speaker${unassignedSpeakerCount === 1 ? ' needs' : 's need'} a voice profile. Existing cue-level voice overrides take precedence over the speaker mapping.`,
  }),
  narration: ({ voiceBusy, batchProgress, eligibleVoiceCount, readyVoiceCount, selectedCount, segmentCount }) => {
    if (!eligibleVoiceCount) return {
      title: 'Review dialogue before generating',
      description: 'There is no non-empty dialogue in the selected speech language. Add or translate cue text; translated narration never falls back to original text.',
      actionLabel: 'Review dialogue',
      action: 'review',
    };
    if (voiceBusy) return {
      title: 'Generating narration',
      description: batchProgress
        ? `Generated ${batchProgress.completed} of ${batchProgress.total} cues. Completed audio is retained if this job is cancelled.`
        : 'Voice generation is running. You can cancel it from the narration controls.',
      actionLabel: 'Generating…',
      action: 'narration',
      disabled: true,
    };
    if (readyVoiceCount >= eligibleVoiceCount) return {
      title: 'Narration is ready',
      description: `Current voice audio is ready for ${readyVoiceCount} of ${eligibleVoiceCount} eligible cues.`,
      actionLabel: selectedCount < eligibleVoiceCount ? 'Select all cues' : 'Preview narration',
      action: selectedCount < eligibleVoiceCount ? 'selectAll' : 'narration',
    };
    const missing = eligibleVoiceCount - readyVoiceCount;
    return {
      title: 'Generate narration',
      description: `${missing} of ${eligibleVoiceCount} eligible cues need current audio. Matching clips are reused; cancelled or failed work remains available for retry.`,
      actionLabel: selectedCount < eligibleVoiceCount ? 'Select all cues' : 'Generate missing narration',
      action: selectedCount < eligibleVoiceCount ? 'selectAll' : 'generate',
    };
  },
  timing: ({ unresolvedMismatchCount }) => ({
    title: 'Review timing and mix',
    description: `${unresolvedMismatchCount} speech timing issue${unresolvedMismatchCount === 1 ? '' : 's'} need review before dubbing export. Speech is not silently shortened.`,
    actionLabel: 'Review timing',
    action: 'timing',
  }),
  export: ({ hasVideo, isAudioOnly, hasMediaJob, canExport, missingExportScopeCount, exportScope, hasExportedDub }) => {
    if (isAudioOnly) return {
      title: 'Export aligned voiceover',
      description: 'This source is audio-only. An aligned voiceover WAV is available when current narration is ready; dubbed MP4 needs a video source.',
      actionLabel: 'Open export options',
      action: 'export',
    };
    if (!hasMediaJob && hasVideo) return {
      title: 'Link the video for MP4 export',
      description: 'The saved dialogue and edits remain in this project while the source video is linked to the local export service.',
      actionLabel: 'Link video',
      action: 'link',
    };
    if (missingExportScopeCount > 0) return {
      title: exportScope === 'selected' ? 'Complete selected narration scope' : 'Complete dialogue narration',
      description: `${missingExportScopeCount} cue${missingExportScopeCount === 1 ? '' : 's'} in the ${exportScope === 'selected' ? 'selected' : 'all-dialogue'} MP4 export scope still need current audio.`,
      actionLabel: 'Review narration',
      action: 'narration',
    };
    return {
      title: hasExportedDub ? 'Export another version' : 'Preview and export',
      description: canExport
        ? 'Preview the timeline, check the selected audio and subtitle modes, then export the current project.'
        : 'Review output options and resolve any remaining prerequisites. Earlier export history does not certify the current edits.',
      actionLabel: hasExportedDub ? 'Export another MP4' : 'Review export options',
      action: 'export',
    };
  },
});

function statusLabel(status) {
  if (status === 'complete') return 'Done';
  if (status === 'current') return 'Current';
  if (status === 'attention') return 'Needs attention';
  return 'Upcoming';
}

function resolveStepCopy(context) {
  return STEP_COPY[context.currentStep]?.(context) || STEP_COPY.export(context);
}

function invokeAction(action, handlers) {
  handlers[action]?.();
}

export function DubbingWorkflowGuide({
  hasVideo = false,
  isAudioOnly = false,
  hasMediaJob = false,
  segmentCount = 0,
  speechMode = 'original',
  missingTranslationCount = 0,
  staleTranslationCount = 0,
  targetLanguageLabel = 'the selected language',
  speakerAssignments = [],
  characters = [],
  anchors = {},
  selectedVoiceId = '',
  unassignedSpeakerCount = 0,
  eligibleVoiceCount = 0,
  readyVoiceCount = 0,
  missingExportScopeCount = 0,
  narrationScope = 'all',
  exportScope = 'all',
  selectedCount = 0,
  hasExportedDub = false,
  canTranslate = false,
  canExport = false,
  unresolvedMismatchCount = 0,
  audioMode = 'duck',
  voiceBusy = false,
  dubBusy = false,
  busy = false,
  batchProgress = null,
  onSpeechModeChange,
  onNarrationScopeChange,
  onSpeakerVoiceChange,
  onUseSelectedVoiceForAll,
  onTranslate,
  onReviewCues,
  onReviewNarration,
  onSelectAll,
  onGenerateNarration,
  onLinkVideo,
  onReviewTiming,
  onOpenExport,
  onCancelDubExport,
  onImportMedia,
  onImportCaptions,
  onNavigate,
}) {
  const workflow = deriveDubbingWorkflow({
    hasMedia: hasVideo,
    isAudioOnly,
    cueCount: segmentCount,
    speechMode,
    missingTranslationCount,
    staleTranslationCount,
    speakerCount: speakerAssignments.length,
    unassignedSpeakerCount,
    eligibleVoiceCount,
    readyVoiceCount,
    exportScope,
    missingExportScopeCount,
    unresolvedMismatchCount,
    audioMode,
    hasExportedDub,
  });
  const context = {
    currentStep: workflow.currentStep,
    hasVideo,
    isAudioOnly,
    hasMediaJob,
    segmentCount,
    speechMode,
    missingTranslationCount,
    staleTranslationCount,
    targetLanguageLabel,
    unassignedSpeakerCount,
    eligibleVoiceCount,
    readyVoiceCount,
    missingExportScopeCount,
    exportScope,
    selectedCount,
    hasExportedDub,
    canExport,
    unresolvedMismatchCount,
  };
  const current = resolveStepCopy(context);
  const handlers = {
    import: onImportCaptions,
    linkMedia: onImportMedia,
    review: onReviewCues,
    translate: onTranslate,
    voices: onReviewNarration,
    narration: onReviewNarration,
    selectAll: onSelectAll,
    generate: onGenerateNarration,
    timing: onReviewTiming,
    link: onLinkVideo,
    export: onOpenExport,
  };
  const stepIndex = workflow.steps.findIndex(step => step.id === workflow.currentStep);

  return (
    <section className="subtitle-workflow-guide" aria-label="Guided video dubbing workflow">
      <div className="subtitle-workflow-heading">
        <div>
          <h2>Video dubbing</h2>
          <p>Keep the original dialogue or choose reviewed translations. Dubbing uses this subtitle project.</p>
        </div>
        <span className="subtitle-workflow-progress">{workflow.completedCount} of {workflow.steps.length} steps complete</span>
      </div>
      <ol className="subtitle-workflow-steps">
        {workflow.steps.map((step, index) => {
          const isCurrent = step.id === workflow.currentStep;
          return (
            <li key={step.id} data-state={step.status}>
              <button
                type="button"
                aria-label={`Step ${index + 1}: ${step.label} (${statusLabel(step.status)})`}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onNavigate?.(step.id)}
              >
                <span className="subtitle-workflow-number" aria-hidden="true">
                  {step.status === 'complete' ? <Icon name="check_circle" /> : index + 1}
                </span>
                <span className="subtitle-workflow-step-label">{step.label}</span>
                <span className="subtitle-workflow-step-status">{statusLabel(step.status)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="subtitle-workflow-current" aria-live="polite">
        <div className="subtitle-workflow-current-copy">
          <span className="subtitle-workflow-current-label">Step {stepIndex + 1} of {workflow.steps.length}</span>
          <strong>{current.title}</strong>
          <p>{current.description}</p>
          <fieldset id="subtitle-dub-speech-mode" className="subtitle-dub-language-choice" disabled={busy || voiceBusy}>
            <legend>Dialogue language for narration</legend>
            <label>
              <input type="radio" name="subtitle-dub-speech-mode" value="original" checked={speechMode === 'original'} onChange={() => onSpeechModeChange?.('original')} />
              <span>Original ({targetLanguageLabel === 'the selected language' ? 'source language' : 'source'})</span>
            </label>
            <label>
              <input type="radio" name="subtitle-dub-speech-mode" value="translated" checked={speechMode === 'translated'} onChange={() => onSpeechModeChange?.('translated')} />
              <span>Translated ({targetLanguageLabel})</span>
            </label>
            {!canTranslate && speechMode !== 'original' && <small>Choose a different target language before translating.</small>}
          </fieldset>
          <fieldset className="subtitle-dub-language-choice subtitle-dub-narration-scope" disabled={busy || voiceBusy || dubBusy}>
            <legend>Narration export scope</legend>
            <label>
              <input type="radio" name="subtitle-dub-narration-scope" value="all" checked={narrationScope === 'all'} onChange={() => onNarrationScopeChange?.('all')} />
              <span>All dialogue cues</span>
            </label>
            <label>
              <input type="radio" name="subtitle-dub-narration-scope" value="selected" checked={narrationScope === 'selected'} disabled={selectedCount === 0} onChange={() => onNarrationScopeChange?.('selected')} />
              <span>Selected cues ({selectedCount})</span>
            </label>
            <small>Translated exports require a current translation and voice clip for every cue in this scope.</small>
          </fieldset>
        </div>
        {(current.actionLabel || (speechMode === 'translated' && canTranslate && missingTranslationCount > 0)) && (
          <div className="subtitle-workflow-actions">
            {speechMode === 'translated' && canTranslate && missingTranslationCount > 0 && (
              <button type="button" className="button subtle-button" onClick={onTranslate}>
                Translate missing cues
              </button>
            )}
            {current.actionLabel && (
              <button
                type="button"
                id="subtitle-workflow-action"
                className="button button-primary"
                disabled={Boolean(current.disabled) || (current.action === 'translate' && !canTranslate)}
                onClick={() => invokeAction(current.action, handlers)}
              >
                {current.actionLabel}
              </button>
            )}
            {workflow.currentStep === 'media' && (
              <button type="button" className="button subtle-button" onClick={onImportCaptions}>
                Import captions
              </button>
            )}
            {dubBusy && (
              <button type="button" className="button subtle-button cancel-button" onClick={onCancelDubExport}>
                Cancel MP4 export
              </button>
            )}
          </div>
        )}
      </div>
      {workflow.currentStep === 'voices' && (
        <DubbingSpeakerAssignments
          speakers={speakerAssignments}
          characters={characters}
          anchors={anchors}
          disabled={busy || voiceBusy}
          selectedVoiceId={selectedVoiceId}
          onChange={onSpeakerVoiceChange}
          onUseSelectedForAll={onUseSelectedVoiceForAll}
        />
      )}
    </section>
  );
}
