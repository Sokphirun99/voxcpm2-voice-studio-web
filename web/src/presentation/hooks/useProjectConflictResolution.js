/**
 * @fileoverview Explicit resolution actions for optimistic project revision conflicts.
 */

import { useCallback, useRef, useState } from 'react';
import { clearProjectDraft, saveProjectDraft } from '../../data/projectRecoveryStorage.js';

function createForkSnapshot(snapshot) {
  const fork = {
    ...snapshot,
    id: '',
    revision: undefined,
    createdAt: undefined,
    updatedAt: undefined,
    deletedAt: null,
  };
  return fork;
}

function readChangeVersion(autosave) {
  const version = autosave?.getChangeVersion?.();
  return Number.isFinite(version) ? version : null;
}

function didEditorChange(autosave, expectedVersion) {
  return expectedVersion !== null && readChangeVersion(autosave) !== expectedVersion;
}

/**
 * Provides safe, explicit choices after autosave detects a remote revision conflict.
 *
 * @param {object} options - Autosave, repository, workspace, snapshot and resolution callbacks.
 * @returns {object} Conflict actions and their pending/error state.
 */
export function useProjectConflictResolution({
  autosave,
  projectRepository,
  workspace = 'tts',
  buildSnapshot,
  prepareSnapshotForNewProject,
  onSaveAsNew,
  onLoadLatest,
  storage,
  logger,
} = {}) {
  const [isResolvingConflict, setIsResolvingConflict] = useState(false);
  const [resolutionError, setResolutionError] = useState('');
  const resolvingRef = useRef(false);

  const beginResolution = useCallback(() => {
    if (resolvingRef.current) return false;
    resolvingRef.current = true;
    setIsResolvingConflict(true);
    setResolutionError('');
    return true;
  }, []);

  const endResolution = useCallback(() => {
    resolvingRef.current = false;
    setIsResolvingConflict(false);
  }, []);

  const saveLocalAsNewProject = useCallback(async () => {
    if (!autosave?.isConflict || !beginResolution()) return false;
    const previousProjectId = autosave.getProjectId?.() || autosave.projectId || null;
    const editorVersion = readChangeVersion(autosave);
    try {
      const localSnapshot = buildSnapshot?.();
      if (!localSnapshot || typeof localSnapshot !== 'object') {
        throw new Error('Local project changes are unavailable to save as a new project.');
      }
      const prepared = await prepareSnapshotForNewProject?.(localSnapshot) ?? localSnapshot;
      if (didEditorChange(autosave, editorVersion)) {
        throw new Error('The editor changed while preparing the copy. Your latest edits remain in this editor; try saving the copy again.');
      }
      const snapshot = createForkSnapshot(prepared);
      const create = projectRepository?.createProject;
      const save = projectRepository?.saveProject;
      if (typeof create !== 'function' && typeof save !== 'function') {
        throw new Error('Project storage is unavailable; local changes remain in this editor.');
      }
      const result = typeof create === 'function'
        ? await create(snapshot)
        : await save(snapshot);
      const saved = result?.project || result;
      if (!saved?.id) {
        throw new Error('Project storage did not confirm the new copy. Local changes remain in this editor.');
      }
      if (didEditorChange(autosave, editorVersion)) {
        throw new Error('The copy was saved, but the editor changed while storage was responding. Your latest edits remain here with the conflict still open.');
      }

      clearProjectDraft({
        projectId: previousProjectId,
        workspace,
        storage,
        logger,
      });
      clearProjectDraft({
        projectId: previousProjectId,
        workspace,
        conflict: true,
        storage,
        logger,
      });
      autosave.resetProject?.(saved.id, saved.revision || 1);
      onSaveAsNew?.(saved, snapshot);
      return true;
    } catch (error) {
      logger?.error?.('useProjectConflictResolution.saveLocalAsNewFailed', error);
      setResolutionError(error?.message || 'Local changes could not be saved as a new project.');
      return false;
    } finally {
      endResolution();
    }
  }, [
    autosave,
    beginResolution,
    buildSnapshot,
    endResolution,
    logger,
    onSaveAsNew,
    prepareSnapshotForNewProject,
    projectRepository,
    storage,
    workspace,
  ]);

  const loadLatestProject = useCallback(async () => {
    if (!autosave?.isConflict || !beginResolution()) return false;
    const projectId = autosave.getProjectId?.() || autosave.projectId || null;
    try {
      if (!projectId || typeof projectRepository?.getProject !== 'function') {
        throw new Error('The latest project revision is unavailable. Local changes remain in this editor.');
      }
      const latest = await projectRepository.getProject(projectId, { requireAuthoritative: true });
      const latestRevision = Number(latest?.revision);
      if (!latest?.id || latest.id !== projectId || latest.localOnly === true
        || !Number.isSafeInteger(latestRevision) || latestRevision < 1) {
        throw new Error('The latest project revision could not be verified. Local changes remain in this editor.');
      }

      const localSnapshot = buildSnapshot?.();
      if (!localSnapshot || typeof localSnapshot !== 'object') {
        throw new Error('Local project changes are unavailable to preserve.');
      }
      const draft = saveProjectDraft({
        draft: {
          projectId,
          workspace,
          snapshot: createForkSnapshot(localSnapshot),
          revision: latestRevision,
          timestamp: new Date().toISOString(),
          conflict: true,
        },
        storage,
        logger,
        conflictSlot: 'latest',
      });
      if (!draft) {
        throw new Error('Local changes could not be stored for recovery. The latest project was not loaded.');
      }

      autosave.resetProject?.(latest.id, latestRevision);
      onLoadLatest?.(latest);
      return true;
    } catch (error) {
      logger?.error?.('useProjectConflictResolution.loadLatestFailed', error);
      setResolutionError(error?.message || 'The latest project could not be loaded.');
      return false;
    } finally {
      endResolution();
    }
  }, [
    autosave,
    beginResolution,
    buildSnapshot,
    endResolution,
    logger,
    onLoadLatest,
    projectRepository,
    storage,
    workspace,
  ]);

  return {
    isResolvingConflict,
    resolutionError,
    saveLocalAsNewProject,
    loadLatestProject,
  };
}
