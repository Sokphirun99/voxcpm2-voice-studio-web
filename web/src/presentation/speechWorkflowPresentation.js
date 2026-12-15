import { formatGenerationMetrics } from '../domain/audioValidation.js';

const SIMPLE_STAGE_LABELS = Object.freeze({
  prepare: 'Preparing text',
  cache: 'Preparing text',
  reference: 'Preparing text',
  generate: 'Generating audio',
  finish: 'Finishing audio',
  ready: 'Audio ready',
});

const DETAIL_STAGE_LABELS = Object.freeze({
  prepare: 'Text checked',
  cache: 'Matching audio checked',
  reference: 'Voice sample prepared',
  generate: 'Speech generated',
  finish: 'Audio finished',
  ready: 'Audio ready',
});

const SPEECH_CREATION_STEP_TITLES = Object.freeze([
  ['input', 'Enter text'],
  ['voice', 'Choose voice'],
  ['generate', 'Generate speech'],
  ['output', 'Listen and download'],
]);

/**
 * Derives simple-flow progress from the current speech workspace without changing its state.
 * @param {object} options - Current input, voice, generation and recording state.
 * @returns {Array<{id: string, title: string, state: string}>} Ordered simple-flow steps.
 */
export function getSpeechCreationSteps({
  script = '',
  characterSelected = false,
  canGenerate = false,
  isOverLimit = false,
  busy = false,
  hasRecording = false,
} = {}) {
  const hasValidScript = Boolean(String(script).trim()) && !isOverLimit;
  const states = {
    input: isOverLimit ? 'invalid' : hasValidScript ? 'complete' : 'current',
    voice: hasValidScript ? (characterSelected ? 'complete' : 'current') : 'upcoming',
    generate: busy ? 'current' : hasRecording ? 'complete' : canGenerate ? 'ready' : 'upcoming',
    output: hasRecording ? 'ready' : 'upcoming',
  };
  return SPEECH_CREATION_STEP_TITLES.map(([id, title]) => ({ id, title, state: states[id] }));
}

/**
 * Replaces internal stage names with concise progress copy for the simple workflow.
 * @param {object} options - Synthesis status, workflow stages, and current recording.
 * @returns {string} User-facing progress message.
 */
export function getSpeechProgressMessage({ busy = false, workflowRun = null, status = null, recording = null } = {}) {
  if (status?.error) return status.message || 'Speech generation failed.';
  if (workflowRun?.status === 'failed') return status?.message || 'Speech generation failed. Try again.';
  if (workflowRun?.status === 'cancelled') return 'Generation cancelled';
  if (busy) {
    const activeStage = Array.isArray(workflowRun?.stages) ? workflowRun.stages.at(-1) : '';
    return SIMPLE_STAGE_LABELS[activeStage] || 'Preparing text';
  }
  if (workflowRun?.status === 'done' || recording) {
    const metrics = recording ? formatGenerationMetrics(recording) : '';
    return metrics ? `Audio ready · ${metrics}` : 'Audio ready';
  }
  if (/^no audio generated yet\.?$/i.test(status?.message || '')) {
    return 'Your audio will appear here after you generate speech.';
  }
  return status?.message || 'Your audio will appear here after you generate speech.';
}

/**
 * Maps engine orchestration stage IDs to optional, expanded details.
 * @param {object|null} workflowRun - Current speech workflow run.
 * @returns {string[]} Labels for stages already visited.
 */
export function getSpeechStageDetails(workflowRun) {
  if (!Array.isArray(workflowRun?.stages)) return [];
  return workflowRun.stages.map(stage => DETAIL_STAGE_LABELS[stage]).filter(Boolean);
}
