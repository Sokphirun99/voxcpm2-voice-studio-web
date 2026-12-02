import React from 'react';
import { getSpeechCreationSteps } from '../speechWorkflowPresentation.js';

const STEP_STATE_LABELS = Object.freeze({
  complete: 'Done',
  current: 'Current',
  invalid: 'Fix input',
  ready: 'Ready',
  upcoming: 'Next',
});

/**
 * Shows the four simple TTS stages as a non-interactive, state-derived progress guide.
 * @param {object} props - Current text, voice, generation, and output state.
 * @returns {React.ReactElement} Accessible ordered workflow steps.
 */
export function SpeechCreationFlow({ script, characterSelected, canGenerate, isOverLimit, busy, hasRecording }) {
  const steps = getSpeechCreationSteps({ script, characterSelected, canGenerate, isOverLimit, busy, hasRecording });
  return (
    <nav className="tts-simple-flow" aria-label="Speech creation steps">
      <ol>
        {steps.map((step, index) => (
          <li key={step.id} data-state={step.state} aria-current={['current', 'invalid'].includes(step.state) ? 'step' : undefined}>
            <span className="tts-step-number" aria-hidden="true">{index + 1}</span>
            <span className="tts-step-copy">
              <strong>{step.title}</strong>
              <span className="tts-step-status">{STEP_STATE_LABELS[step.state]}</span>
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
