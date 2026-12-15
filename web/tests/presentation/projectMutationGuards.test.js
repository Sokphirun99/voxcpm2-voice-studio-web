/**
 * @fileoverview Unit tests for project mutation coordination guards.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_MUTATION,
  PROJECT_MUTATION_BLOCKER,
  assessProjectMutation,
  describeProjectMutationBlockers,
  describeProjectMutationFailure,
  isProjectRevisionConflict,
} from '../../src/presentation/projectMutationGuards.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';

test('assessProjectMutation blocks deletion for active jobs and ignores other projects or terminal jobs', () => {
  const jobs = [
    { id: 'job-1', projectId: PROJECT_ID, status: 'queued' },
    { id: 'job-2', projectId: PROJECT_ID, status: 'running' },
    { id: 'job-3', projectId: PROJECT_ID, status: 'completed' },
    { id: 'job-4', projectId: '22222222-2222-4222-8222-222222222222', status: 'running' },
    { id: 'job-5', projectId: PROJECT_ID, status: 'interrupted' },
  ];
  const assessment = assessProjectMutation({ projectId: PROJECT_ID, action: PROJECT_MUTATION.DELETE, jobs });
  assert.equal(assessment.activeJobCount, 2);
  assert.equal(assessment.interruptedJobCount, 1);
  assert.equal(assessment.canMutate, false);
  assert.deepEqual(assessment.blockers.map(blocker => blocker.code), [PROJECT_MUTATION_BLOCKER.ACTIVE_JOBS]);
  assert.match(describeProjectMutationBlockers(assessment), /2 active processing tasks/);
  assert.match(describeProjectMutationBlockers(assessment), /Cancel them in Batch Jobs/);
});

test('assessProjectMutation blocks deletion for dirty, saving, conflicted and recoverable editors', () => {
  const editors = [
    { projectId: PROJECT_ID, isDirty: true },
    { projectId: PROJECT_ID, isSaving: true },
    { projectId: PROJECT_ID, isConflict: true },
    { projectId: PROJECT_ID, hasRecoveryDraft: true },
    { projectId: '22222222-2222-4222-8222-222222222222', isDirty: true },
  ];
  const assessment = assessProjectMutation({ projectId: PROJECT_ID, action: PROJECT_MUTATION.DELETE, editors });
  assert.equal(assessment.canMutate, false);
  assert.deepEqual(assessment.blockers.map(blocker => blocker.code), [
    PROJECT_MUTATION_BLOCKER.DIRTY_EDITOR,
    PROJECT_MUTATION_BLOCKER.SAVING_EDITOR,
    PROJECT_MUTATION_BLOCKER.CONFLICT_EDITOR,
    PROJECT_MUTATION_BLOCKER.RECOVERY_DRAFT,
  ]);
  assert.match(describeProjectMutationBlockers(assessment), /unsaved changes/);
});

test('assessProjectMutation allows deletion for a clean active editor and never blocks rename on unsaved state', () => {
  const editors = [{ projectId: PROJECT_ID, isDirty: false, isSaving: false }];
  const deletion = assessProjectMutation({ projectId: PROJECT_ID, action: PROJECT_MUTATION.DELETE, editors });
  assert.equal(deletion.canMutate, true);
  assert.equal(deletion.activeEditorCount, 1);

  const rename = assessProjectMutation({
    projectId: PROJECT_ID,
    action: PROJECT_MUTATION.RENAME,
    editors: [{ projectId: PROJECT_ID, isDirty: true }],
    jobs: [{ projectId: PROJECT_ID, status: 'running' }],
  });
  assert.equal(rename.canMutate, true, 'Rename flushes the editor instead of blocking on dirty state');
});

test('describeProjectMutationFailure distinguishes conflicts, offline storage and plain errors', () => {
  assert.equal(isProjectRevisionConflict({ status: 409 }), true);
  assert.equal(isProjectRevisionConflict({ code: 'REVISION_CONFLICT' }), true);
  assert.equal(isProjectRevisionConflict({ name: 'ConflictError' }), true);
  assert.equal(isProjectRevisionConflict(new Error('nope')), false);
  assert.match(
    describeProjectMutationFailure({ status: 409 }, PROJECT_MUTATION.RENAME),
    /Your editor content was not overwritten/,
  );
  assert.match(
    describeProjectMutationFailure({ code: 'STORAGE_UNAVAILABLE' }, PROJECT_MUTATION.DELETE),
    /storage service is running/,
  );
  assert.equal(describeProjectMutationFailure(new Error('Disk full'), PROJECT_MUTATION.DELETE), 'Disk full');
});
