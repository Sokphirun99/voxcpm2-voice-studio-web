/**
 * @fileoverview Pure coordination rules for renaming and deleting projects with
 * live editor and processing-task state. No React or repository access.
 */

import { ACTIVE_JOB_STATUSES, JOB_STATUS } from '../domain/productionJobs.js';

export const PROJECT_MUTATION = Object.freeze({
  RENAME: 'rename',
  DELETE: 'delete',
});

export const PROJECT_MUTATION_BLOCKER = Object.freeze({
  ACTIVE_JOBS: 'ACTIVE_JOBS',
  DIRTY_EDITOR: 'DIRTY_EDITOR',
  SAVING_EDITOR: 'SAVING_EDITOR',
  CONFLICT_EDITOR: 'CONFLICT_EDITOR',
  RECOVERY_DRAFT: 'RECOVERY_DRAFT',
});

function normalizeProjectId(value) {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  return typeof value.id === 'string' ? value.id.trim() : '';
}

/**
 * Summarizes the live state that can make deleting or renaming a project unsafe.
 * Inputs: project identifier, mutation action, job records and editor descriptors.
 * Outputs: counts plus a `blockers` list and `canMutate` boolean.
 * Side effects: none.
 * Failure modes: returns a permissive summary for a missing project id.
 * @param {{ projectId: string, action?: string, jobs?: Array<object>, editors?: Array<object> }} options - Coordination inputs.
 * @returns {Readonly<object>} Immutable mutation assessment.
 */
export function assessProjectMutation({
  projectId,
  action = PROJECT_MUTATION.DELETE,
  jobs = [],
  editors = [],
} = {}) {
  const resolvedId = normalizeProjectId(projectId);
  const scopedJobs = (Array.isArray(jobs) ? jobs : []).filter(
    job => job && !job.deletedAt && job.projectId === resolvedId
  );
  const activeJobs = scopedJobs.filter(job => ACTIVE_JOB_STATUSES.has(job.status));
  const interruptedJobs = scopedJobs.filter(job => job.status === JOB_STATUS.INTERRUPTED);
  const scopedEditors = (Array.isArray(editors) ? editors : []).filter(
    editor => editor && editor.projectId === resolvedId
  );
  const dirtyEditors = scopedEditors.filter(editor => editor.isDirty);
  const savingEditors = scopedEditors.filter(editor => editor.isSaving);
  const conflictedEditors = scopedEditors.filter(editor => editor.isConflict);
  const draftEditors = scopedEditors.filter(editor => editor.hasRecoveryDraft);
  const blockers = [];

  if (action === PROJECT_MUTATION.DELETE) {
    if (activeJobs.length > 0) {
      blockers.push(Object.freeze({
        code: PROJECT_MUTATION_BLOCKER.ACTIVE_JOBS,
        count: activeJobs.length,
      }));
    }
    if (dirtyEditors.length > 0) {
      blockers.push(Object.freeze({
        code: PROJECT_MUTATION_BLOCKER.DIRTY_EDITOR,
        count: dirtyEditors.length,
      }));
    }
    if (savingEditors.length > 0) {
      blockers.push(Object.freeze({
        code: PROJECT_MUTATION_BLOCKER.SAVING_EDITOR,
        count: savingEditors.length,
      }));
    }
    if (conflictedEditors.length > 0) {
      blockers.push(Object.freeze({
        code: PROJECT_MUTATION_BLOCKER.CONFLICT_EDITOR,
        count: conflictedEditors.length,
      }));
    }
    if (draftEditors.length > 0) {
      blockers.push(Object.freeze({
        code: PROJECT_MUTATION_BLOCKER.RECOVERY_DRAFT,
        count: draftEditors.length,
      }));
    }
  }

  return Object.freeze({
    projectId: resolvedId,
    action,
    activeJobCount: activeJobs.length,
    interruptedJobCount: interruptedJobs.length,
    activeEditorCount: scopedEditors.length,
    dirtyEditorCount: dirtyEditors.length,
    conflictedEditorCount: conflictedEditors.length,
    recoveryDraftCount: draftEditors.length,
    blockers: Object.freeze(blockers),
    canMutate: blockers.length === 0,
  });
}

function plural(count, single, multiple) {
  return count === 1 ? single : multiple;
}

/**
 * Builds one actionable sentence for the first blocking condition.
 * Inputs: assessment produced by `assessProjectMutation`.
 * Outputs: user-facing explanation or an empty string when allowed.
 * Side effects: none.
 * Failure modes: returns a generic message for unknown blocker codes.
 * @param {object} assessment - Mutation assessment.
 * @returns {string} Human-readable blocker message.
 */
export function describeProjectMutationBlockers(assessment) {
  const blocker = assessment?.blockers?.[0];
  if (!blocker) return '';
  const count = blocker.count || 1;
  switch (blocker.code) {
    case PROJECT_MUTATION_BLOCKER.ACTIVE_JOBS:
      return `This project has ${count} active processing ${plural(count, 'task', 'tasks')}. Cancel ${plural(count, 'it', 'them')} in Batch Jobs before deleting the project.`;
    case PROJECT_MUTATION_BLOCKER.DIRTY_EDITOR:
      return 'Save or discard the unsaved changes in the editor before deleting this project.';
    case PROJECT_MUTATION_BLOCKER.SAVING_EDITOR:
      return 'Wait for the editor to finish saving, then try deleting this project again.';
    case PROJECT_MUTATION_BLOCKER.CONFLICT_EDITOR:
      return 'Resolve the revision conflict in the editor before deleting this project.';
    case PROJECT_MUTATION_BLOCKER.RECOVERY_DRAFT:
      return 'Restore or discard this project’s recoverable draft in the editor before deleting the project.';
    default:
      return 'This project cannot be deleted while other work is using it.';
  }
}

/**
 * Detects revision conflicts from repository/domain errors without depending on a concrete class.
 * Inputs: thrown error value.
 * Outputs: true for HTTP 409, REVISION_CONFLICT or ConflictError.
 * Side effects: none.
 * Failure modes: returns false for non-objects.
 * @param {unknown} error - Candidate error.
 * @returns {boolean} Whether this is a revision conflict.
 */
export function isProjectRevisionConflict(error) {
  if (!error || typeof error !== 'object') return false;
  return error.status === 409
    || error.statusCode === 409
    || error.code === 'REVISION_CONFLICT'
    || error.name === 'ConflictError';
}

/**
 * Produces an actionable message for a failed rename/delete without leaking revisions.
 * Inputs: thrown error and the attempted action.
 * Outputs: concise explanation.
 * Side effects: none.
 * Failure modes: falls back to the original message or a generic sentence.
 * @param {unknown} error - Repository error.
 * @param {string} action - `rename` or `delete`.
 * @returns {string} User-facing message.
 */
export function describeProjectMutationFailure(error, action) {
  if (isProjectRevisionConflict(error)) {
    return action === PROJECT_MUTATION.RENAME
      ? 'This project changed in another session, so the rename was not applied. Your editor content was not overwritten. Reload Projects and try again.'
      : 'This project changed in another session, so it was not deleted. Reload Projects and try again.';
  }
  if (error?.name === 'StorageUnavailableError' || error?.code === 'STORAGE_UNAVAILABLE') {
    return 'Project storage is offline. Check that the storage service is running, then try again.';
  }
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  return message || 'The project could not be updated.';
}
