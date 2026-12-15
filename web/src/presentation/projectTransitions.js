/**
 * @fileoverview Coordinates safe project opening and new-project transitions.
 */

import { workspaceForProject } from './workspaceRegistry.js';

async function resolveProjectSnapshot(project, repo, logger) {
  if (!project) return null;
  if (!project.id || typeof repo?.getProject !== 'function') return project;
  try {
    const fetched = await repo.getProject(project.id);
    if (!fetched) throw new Error('Project details are unavailable.');
    return fetched;
  } catch (error) {
    logger?.error?.('Studio.resolveProjectSnapshot', error, { projectId: project.id });
    throw error;
  }
}

function getAutosaveFailureReason(autosave) {
  if (autosave?.isConflict) return 'conflict';
  if (autosave?.isError) return 'save-failed';
  return null;
}

async function flushAutosaveBeforeProjectSwitch(autosave) {
  if (!autosave) return { ok: true };
  const previousFailure = getAutosaveFailureReason(autosave);
  if (previousFailure) return { ok: false, reason: previousFailure };

  const hasPendingWork = Boolean(
    autosave.isDirty || autosave.isSaving || autosave.hasUnsavedChanges?.()
  );
  if (!hasPendingWork) return { ok: true };

  if (typeof autosave.flush === 'function') {
    const ok = await autosave.flush();
    if (ok) return { ok: true };
    return { ok: false, reason: getAutosaveFailureReason(autosave) || 'save-failed' };
  }

  if (typeof autosave.saveNow === 'function') await autosave.saveNow();
  const failure = getAutosaveFailureReason(autosave);
  const stillPending = Boolean(
    autosave.isSaving || autosave.isDirty || autosave.hasUnsavedChanges?.()
  );
  return failure || stillPending
    ? { ok: false, reason: failure || 'save-failed' }
    : { ok: true };
}

export async function flushWorkspaceEditorBeforeProjectSwitch(editorRef) {
  const editor = editorRef?.current;
  const autosave = editor?.autosave;
  if (
    editor?.hasPersistableWork?.() === false
    && !autosave?.isSaving
    && !autosave?.getProjectId?.()
  ) return { ok: true };
  try {
    const prepared = await editor?.prepareForProjectTransition?.();
    if (prepared === false) {
      return { ok: false, reason: getAutosaveFailureReason(autosave) || 'save-failed' };
    }
  } catch {
    return { ok: false, reason: getAutosaveFailureReason(autosave) || 'save-failed' };
  }
  return flushAutosaveBeforeProjectSwitch(autosave);
}

export async function flushWorkspaceBeforeProjectSwitch(ttsRef, subtitlesRef) {
  const outcomes = await Promise.all([
    flushWorkspaceEditorBeforeProjectSwitch(ttsRef),
    flushWorkspaceEditorBeforeProjectSwitch(subtitlesRef),
  ]);
  return outcomes.find(outcome => !outcome.ok) || { ok: true };
}

export function notifyProjectSwitchBlocked(onNotify, reason) {
  const conflict = reason === 'conflict';
  onNotify?.({
    kind: 'error',
    title: conflict ? 'Project conflict' : 'Work could not be saved',
    message: conflict
      ? 'Resolve the revision conflict in the current editor before opening another project. Your unsaved edits remain in place.'
      : 'The current editor could not be saved. Retry saving before opening another project; your work remains in place.',
  });
}

function reserveProjectTransition(transitionRef, onTransitionChange) {
  const ref = transitionRef || { current: 0 };
  const requestId = (Number(ref.current) || 0) + 1;
  ref.current = requestId;
  onTransitionChange?.(true);
  return { ref, requestId };
}

function isCurrentProjectTransition(transitionRef, requestId) {
  return transitionRef?.current === requestId;
}

function finishProjectTransition(transitionRef, requestId, onTransitionChange) {
  if (!isCurrentProjectTransition(transitionRef, requestId)) return;
  onTransitionChange?.(false);
}

function getProjectChangeVersions(ttsRef, subtitlesRef) {
  return [
    ttsRef.current?.autosave?.getChangeVersion?.(),
    subtitlesRef.current?.autosave?.getChangeVersion?.(),
  ];
}

function projectChangeVersionChanged(previous, ttsRef, subtitlesRef) {
  const current = getProjectChangeVersions(ttsRef, subtitlesRef);
  return previous.some((version, index) => version !== undefined && current[index] !== version);
}

export async function openWorkspaceProject({
  project,
  repo,
  logger,
  ttsRef,
  subtitlesRef,
  setActiveWorkspace,
  activateProject,
  onNotify,
  isWorkspaceBusy,
  transitionRef,
  transitionId,
  onTransitionChange,
}) {
  if (!project) return;
  const transition = transitionId === undefined
    ? reserveProjectTransition(transitionRef, onTransitionChange)
    : { ref: transitionRef, requestId: transitionId };
  const current = () => transition.ref
    ? isCurrentProjectTransition(transition.ref, transition.requestId)
    : true;
  if (transitionId !== undefined) onTransitionChange?.(true);
  try {
  const requestedWorkspace = workspaceForProject(project);
  if (isWorkspaceBusy?.(requestedWorkspace)) {
    onNotify?.({
      kind: 'warning',
      title: 'Project is busy',
      message: 'Wait for the current task in this editor to finish before opening another project.',
    });
    return false;
  }

  const persisted = await flushWorkspaceBeforeProjectSwitch(ttsRef, subtitlesRef);
  if (!current()) return false;
  if (!persisted.ok) {
    notifyProjectSwitchBlocked(onNotify, persisted.reason);
    return false;
  }

  const changeVersions = getProjectChangeVersions(ttsRef, subtitlesRef);
  let snapshot;
  try {
    snapshot = await resolveProjectSnapshot(project, repo, logger);
  } catch (error) {
    if (!current()) return false;
    onNotify?.({
      kind: 'error',
      title: 'Could not open project',
      message: error?.message || 'Project details could not be loaded.',
    });
    return false;
  }
  if (!current()) return false;
  if (!snapshot) return false;
  if (projectChangeVersionChanged(changeVersions, ttsRef, subtitlesRef)) {
    onNotify?.({
      kind: 'warning',
      title: 'New edits were kept',
      message: 'The editor changed while project details were loading. The project was not opened; your new edits remain in place.',
    });
    return false;
  }

  const workspace = workspaceForProject(snapshot);
  if (isWorkspaceBusy?.(workspace)) {
    onNotify?.({
      kind: 'warning',
      title: 'Project is busy',
      message: 'Wait for the current task in this editor to finish before opening another project.',
    });
    return false;
  }
  if (workspace === 'tts') {
    ttsRef.current?.loadProject?.(snapshot);
    setActiveWorkspace('tts');
    ttsRef.current?.focusScript?.();
  } else {
    subtitlesRef.current?.loadProject?.(snapshot);
    setActiveWorkspace(workspace);
  }
  if (snapshot.id) activateProject?.(snapshot.id, workspace);
  return true;
  } finally {
    finishProjectTransition(transition.ref, transition.requestId, onTransitionChange);
  }
}

export function shouldConfirmNewWorkspace(workspace, ttsRef, subtitlesRef) {
  const editor = workspace === 'tts' ? ttsRef.current : subtitlesRef.current;
  const autosave = editor?.autosave;
  if (typeof editor?.hasWork === 'function') return Boolean(editor.hasWork());
  return Boolean(
    autosave?.getProjectId?.()
    || autosave?.projectId
    || autosave?.isDirty
    || autosave?.isSaving
    || autosave?.hasUnsavedChanges?.()
  );
}

export async function startNewWorkspace({
  workspace,
  ttsRef,
  subtitlesRef,
  setActiveWorkspace,
  isWorkspaceBusy,
  onNotify,
  transitionRef,
  onTransitionChange,
}) {
  const { ref, requestId } = reserveProjectTransition(transitionRef, onTransitionChange);
  const current = () => isCurrentProjectTransition(ref, requestId);
  try {
    if (isWorkspaceBusy?.(workspace)) {
      onNotify?.({
        kind: 'warning',
        title: 'Project is busy',
        message: 'Wait for the current task in this editor to finish before starting another project.',
      });
      return false;
    }

    const editor = workspace === 'tts' ? ttsRef.current : subtitlesRef.current;
    if (typeof editor?.resetForNewProject !== 'function') {
      onNotify?.({
        kind: 'error',
        title: 'Could not start a new project',
        message: 'The editor could not be safely reset. Your current work remains in place.',
      });
      return false;
    }

    if (typeof editor.preserveRecoverableDraftForNewProject === 'function') {
      const preservedDraft = await editor.preserveRecoverableDraftForNewProject();
      if (!current()) return false;
      if (preservedDraft === false) {
        throw new Error('The recoverable draft could not be saved. Your current editor was not reset.');
      }
    }

    if (workspace !== 'tts' && typeof editor.preserveSourceMediaForNewProject === 'function') {
      const preserved = await editor.preserveSourceMediaForNewProject();
      if (!current()) return false;
      if (preserved === false) {
        throw new Error('Source media could not be protected. Your current editor was not reset.');
      }
    }

    const persisted = await flushWorkspaceBeforeProjectSwitch(ttsRef, subtitlesRef);
    if (!current()) return false;
    if (!persisted.ok) {
      notifyProjectSwitchBlocked(onNotify, persisted.reason);
      return false;
    }

    const reset = editor.resetForNewProject();
    if (reset === false) {
      throw new Error('The editor is busy and was not reset. Your current work remains in place.');
    }
    setActiveWorkspace(workspace);
    if (workspace === 'tts') editor.focusScript?.();
    return true;
  } catch (error) {
    if (current()) {
      onNotify?.({
        kind: 'error',
        title: 'Could not start a new project',
        message: error?.message || 'Current work could not be safely preserved. The editor was not reset.',
      });
    }
    return false;
  } finally {
    finishProjectTransition(ref, requestId, onTransitionChange);
  }
}

/**
 * Coordinates the top-level Voice Studio function workspaces (`Text to speech`, `Video to subtitle`) and shared character data.
 * Inputs: none (consumes Studio services via hooks).
 * Outputs: complete Voice Studio application shell.
 * Side effects: mounts function workspaces plus update and engine monitors.
 * Failure modes: per-workspace errors surface cleanly inside each workspace's status bar/banner.
 * @returns {React.ReactElement} Studio application root.
 */
