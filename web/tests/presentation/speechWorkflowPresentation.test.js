import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSpeechCreationSteps,
  getSpeechProgressMessage,
  getSpeechStageDetails,
} from '../../src/presentation/speechWorkflowPresentation.js';

test('simple speech flow marks input, voice, generation, and output from current workspace state', () => {
  assert.deepEqual(
    getSpeechCreationSteps({ script: '', characterSelected: true }),
    [
      { id: 'input', title: 'Enter text', state: 'current' },
      { id: 'voice', title: 'Choose voice', state: 'upcoming' },
      { id: 'generate', title: 'Generate speech', state: 'upcoming' },
      { id: 'output', title: 'Listen and download', state: 'upcoming' },
    ]
  );
  assert.deepEqual(
    getSpeechCreationSteps({ script: 'Hello', characterSelected: true, canGenerate: true }),
    [
      { id: 'input', title: 'Enter text', state: 'complete' },
      { id: 'voice', title: 'Choose voice', state: 'complete' },
      { id: 'generate', title: 'Generate speech', state: 'ready' },
      { id: 'output', title: 'Listen and download', state: 'upcoming' },
    ]
  );
  assert.equal(
    getSpeechCreationSteps({ script: 'Hello', characterSelected: true, busy: true })[2].state,
    'current'
  );
  assert.equal(
    getSpeechCreationSteps({ script: 'Hello', characterSelected: true, hasRecording: true })[3].state,
    'ready'
  );
  assert.equal(
    getSpeechCreationSteps({ script: 'Hello', characterSelected: true, isOverLimit: true })[0].state,
    'invalid'
  );
});

test('simple generation feedback hides cache and reference details behind plain-language stages', () => {
  const running = stages => ({ stages, status: 'running' });
  assert.equal(getSpeechProgressMessage({ busy: true, workflowRun: running(['prepare']) }), 'Preparing text');
  assert.equal(getSpeechProgressMessage({ busy: true, workflowRun: running(['prepare', 'cache']) }), 'Preparing text');
  assert.equal(getSpeechProgressMessage({ busy: true, workflowRun: running(['prepare', 'reference']) }), 'Preparing text');
  assert.equal(getSpeechProgressMessage({ busy: true, workflowRun: running(['prepare', 'generate']) }), 'Generating audio');
  assert.equal(getSpeechProgressMessage({ busy: true, workflowRun: running(['prepare', 'generate', 'finish']) }), 'Finishing audio');
  assert.equal(getSpeechProgressMessage({ workflowRun: { stages: ['prepare', 'generate', 'ready'], status: 'done' } }), 'Audio ready');
  assert.equal(
    getSpeechProgressMessage({ workflowRun: { stages: ['prepare'], status: 'cancelled' } }),
    'Generation cancelled'
  );
  assert.equal(
    getSpeechProgressMessage({ status: { message: 'Engine failed: unavailable', error: true } }),
    'Engine failed: unavailable'
  );
  assert.equal(
    getSpeechProgressMessage({ status: { message: 'No audio generated yet', error: false } }),
    'Your audio will appear here after you generate speech.'
  );
  assert.deepEqual(
    getSpeechStageDetails({ stages: ['prepare', 'cache', 'reference', 'generate', 'finish', 'ready'] }),
    ['Text checked', 'Matching audio checked', 'Voice sample prepared', 'Speech generated', 'Audio finished', 'Audio ready']
  );
});
