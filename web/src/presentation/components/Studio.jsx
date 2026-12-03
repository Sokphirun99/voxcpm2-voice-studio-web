/**
 * @fileoverview Top-level Voice Studio shell coordinating top-level function workspaces and shared Character Domain state.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CHARACTER_ID, findCharacterById } from '../../domain/voiceLibrary.js';
import { clearLastActiveProject, getLastActiveProject, saveLastActiveProject } from '../../data/projectRecoveryStorage.js';
import { useStudioServices } from '../StudioContext.jsx';
import { useAppVersionCheck } from '../hooks/useAppVersionCheck.js';
import { useCharacterActions } from '../hooks/useCharacterActions.js';
import { useEngineStatus } from '../hooks/useEngineStatus.js';
import { useNotifications } from '../hooks/useNotifications.js';
import { useOfflineReadiness } from '../hooks/useOfflineReadiness.js';
import { useRecentProjects } from '../hooks/useProjects.js';
import { useProductionJobs } from '../hooks/useProductionJobs.js';
import { useGlobalTerminology } from '../hooks/useTerminology.js';
import { useVoiceAnchors } from '../hooks/useVoiceAnchors.js';
import { useVoiceLibrary } from '../hooks/useVoiceLibrary.js';
import { BatchJobsWorkspace } from './BatchJobsWorkspace.jsx';
import { HomeWorkspace } from './HomeWorkspace.jsx';
import { Icon } from './Icon.jsx';
import { OfflineReadinessBadge } from './OfflineReadinessBadge.jsx';
import { ModelsSetupWorkspace } from './ModelsSetupWorkspace.jsx';
import { ProjectsWorkspace } from './ProjectsWorkspace.jsx';
import { DEFAULT_WORKSPACES, Sidebar } from './Sidebar.jsx';
import { TextToSpeechWorkspace, buildVoiceActions, clearCharacterLockedSeed, finalizeCharacterGeneration } from './TextToSpeechWorkspace.jsx';
import { ToastRegion } from './ToastRegion.jsx';
import { VideoSubtitleWorkspace } from './VideoSubtitleWorkspace.jsx';
import { VoiceLibraryWorkspace } from './VoiceLibraryWorkspace.jsx';
import { DEFAULT_WORKSPACE_ID, isMediaWorkspace, isWorkspaceId, workspaceForProject } from '../workspaceRegistry.js';

export { buildVoiceActions, finalizeCharacterGeneration };

/**
 * Renders a non-destructive update banner when a newer build is ready while the workspace is busy.
 * @param {{ visible: boolean, onReload: () => void }} props - Update banner props.
 * @returns {React.ReactElement|null} Banner element or null.
 */
export function UpdateBanner({ visible, onReload }) {
  if (!visible) return null;
  return (
    <div className="update-banner" id="app-update-banner" role="status">
      <span>A new Voice Studio update is ready.</span>
      <button type="button" className="button update-reload-button" id="reload-app-button" onClick={onReload}>
        Reload now
      </button>
    </div>
  );
}

/**
 * Renders a top popup alert exclusively when VoxCPM2 goes offline so online state remains silent.
 * @param {{ visible: boolean, reason: string|null, checking?: boolean, onRetry: () => void, onDismiss: () => void }} props - Alert props.
 * @returns {React.ReactElement|null} Top alert banner or null when online.
 */
export function EngineAlertBanner({ visible, reason, checking = false, onRetry, onDismiss }) {
  if (!visible) return null;
  return (
    <div className="engine-alert-popup" id="engine-offline-banner" role="alert">
      <span className="engine-alert-dot" aria-hidden="true" />
      <div className="engine-alert-body">
        <strong>VoxCPM2 offline</strong>
        <span id="engine-offline-reason">{reason || 'Cannot reach VoxCPM2 engine on port 8808.'}</span>
      </div>
      <div className="engine-alert-actions">
        <button type="button" className="button subtle-button engine-retry-button" id="retry-engine-check"
          disabled={checking} onClick={onRetry}>{checking ? 'Checking…' : 'Retry'}</button>
        <button type="button" className="button subtle-button engine-dismiss-button" id="dismiss-engine-alert"
          aria-label="Dismiss offline message" onClick={onDismiss}><Icon name="xmark" /></button>
      </div>
    </div>
  );
}

function WorkspaceNotices({ engineMeta, refreshEngine, versionCheck }) {
  return (
    <div className="workspace-notices">
      <EngineAlertBanner visible={engineMeta.showAlert} reason={engineMeta.reason} checking={engineMeta.checking}
        onRetry={refreshEngine} onDismiss={engineMeta.dismissAlert} />
      <UpdateBanner visible={versionCheck.updateAvailable} onReload={versionCheck.reloadNow} />
    </div>
  );
}

function StartNewProjectDialog({ workspace, busy = false, error = '', onContinue, onStart, onClose }) {
  const dialogRef = useRef(null);
  const isOpen = Boolean(workspace);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!isOpen && dialog.open) {
      dialog.close?.();
    } else if (!isOpen) {
      dialog.removeAttribute('open');
    }
  }, [isOpen]);

  const close = () => {
    if (dialogRef.current?.open) dialogRef.current.close?.();
    onClose?.();
  };
  const workflow = workspace === 'tts' ? 'audio' : 'subtitle';
  return (
    <dialog
      ref={dialogRef}
      className="project-modal"
      id="start-new-project-dialog"
      aria-labelledby="start-new-project-title"
      aria-describedby="start-new-project-description"
      onCancel={event => { event.preventDefault?.(); close(); }}
      onClose={onClose}
    >
      <div className="project-modal-header">
        <h2 id="start-new-project-title">Start a new {workflow} project?</h2>
        <button type="button" className="button subtle-button close-btn" aria-label="Close dialog" onClick={close} disabled={busy}>
          <Icon name="xmark" />
        </button>
      </div>
      <div className="project-modal-body">
        <p id="start-new-project-description">
          Your current work will be saved before this editor is cleared. Linked media, recoverable project data, and generated output stay with the current project.
        </p>
        {error && <div className="project-modal-error" role="alert">{error}</div>}
      </div>
      <div className="project-modal-actions">
        <button type="button" className="button subtle-button" onClick={onContinue} disabled={busy} autoFocus>
          Continue current project
        </button>
        <button type="button" id="start-new-project-confirm" className="button button-primary" onClick={onStart} disabled={busy}>
          {busy ? 'Saving current work…' : 'Start a new project'}
        </button>
      </div>
    </dialog>
  );
}

function selectWorkspace(id, setActiveWorkspace, ttsRef) {
  if (!isWorkspaceId(id)) return;
  setActiveWorkspace(id);
  if (id === 'tts') ttsRef.current?.focusScript?.();
}

function useSharedCharacterCatalog({ ttsRef, subtitlesRef, onNotify, onUnlockSound, canVerifyProjectReferences }) {
  const library = useVoiceLibrary();
  const anchorApi = useVoiceAnchors();
  const [selectedCharacterId, setSelectedCharacterId] = useState(DEFAULT_CHARACTER_ID);
  const [lockedSeeds, setLockedSeeds] = useState({});
  const [actionStatus, setActionStatus] = useState(null);
  const [mutationBusy, setMutationBusy] = useState(false);

  const activeCharacter = useMemo(
    () => findCharacterById(library.allVoices, selectedCharacterId),
    [library.allVoices, selectedCharacterId]
  );
  const activeAnchor = anchorApi.anchors[activeCharacter.id] || null;
  const actions = useCharacterActions({
    activeCharacter,
    library,
    anchorApi,
    onCharacterSelected: setSelectedCharacterId,
    onClearLockedSeed: id => clearCharacterLockedSeed(setLockedSeeds, id),
    onCancelCharacterSynthesis: id => ttsRef.current?.cancelIfCharacter?.(id),
    onCloseLibrary: () => ttsRef.current?.closeLibrary?.(),
    onStatus: next => {
      setActionStatus(next);
      ttsRef.current?.setStatus?.(next);
    },
    onNotify,
    onUnlockSound,
    onMutationLockChange: setMutationBusy,
    canVerifyProjectReferences,
    getCurrentProjectSnapshots: () => [
      ttsRef.current?.getCurrentProjectSnapshot?.(),
      subtitlesRef.current?.getCurrentProjectSnapshot?.(),
    ],
  });

  return { library, anchorApi, activeCharacter, activeAnchor, lockedSeeds, setLockedSeeds, actions, actionStatus, mutationBusy };
}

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

export async function flushWorkspaceBeforeProjectSwitch(ttsRef, subtitlesRef) {
  const flushEditor = async editorRef => {
    const editor = editorRef.current;
    const autosave = editor?.autosave;
    if (
      editor?.hasPersistableWork?.() === false
      && !autosave?.isSaving
      && !autosave?.getProjectId?.()
    ) return Promise.resolve({ ok: true });
    try {
      const prepared = await editor?.prepareForProjectTransition?.();
      if (prepared === false) {
        return { ok: false, reason: getAutosaveFailureReason(autosave) || 'save-failed' };
      }
    } catch {
      return { ok: false, reason: getAutosaveFailureReason(autosave) || 'save-failed' };
    }
    return flushAutosaveBeforeProjectSwitch(autosave);
  };
  const outcomes = await Promise.all([
    flushEditor(ttsRef),
    flushEditor(subtitlesRef),
  ]);
  return outcomes.find(outcome => !outcome.ok) || { ok: true };
}

function notifyProjectSwitchBlocked(onNotify, reason) {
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
export function Studio() {
  const ttsRef = useRef(null);
  const subtitlesRef = useRef(null);
  const projectTransitionRef = useRef(0);
  const [speechWorkflowRun, setSpeechWorkflowRun] = useState(null);
  const [activeWorkspace, setActiveWorkspace] = useState(DEFAULT_WORKSPACE_ID);
  const [projectTransitionPending, setProjectTransitionPending] = useState(false);
  const [newProjectTarget, setNewProjectTarget] = useState(null);
  const [newProjectError, setNewProjectError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(() => !globalThis.matchMedia?.('(max-width: 1024px)').matches);
  const [externalScript, setExternalScript] = useState('');
  const [ttsState, setTtsState] = useState({ busy: false, hasScript: false, libraryOpen: false, projectId: '' });
  const [subtitleState, setSubtitleState] = useState({ busy: false, hasVideo: false, projectId: '' });
  const notifications = useNotifications();
  const services = useStudioServices();
  const recentProjects = useRecentProjects({
    projectRepository: services?.projectRepository,
    logger: services?.logger,
  });
  const [lastActiveProjectId, setLastActiveProjectId] = useState(
    () => getLastActiveProject({ logger: services?.logger })?.projectId || ''
  );
  const activateProject = useCallback((projectId, workspace) => {
    if (!projectId) return false;
    const saved = saveLastActiveProject({
      projectId,
      workspace: workspace === 'subtitles' ? 'subtitles' : 'tts',
      logger: services?.logger,
    });
    if (!saved) return false;
    setLastActiveProjectId(projectId);
    return true;
  }, [services?.logger]);
  const globalTerminology = useGlobalTerminology({
    terminologyRepository: services?.terminologyRepository,
    glossaryRepository: services?.glossaryRepository,
    logger: services?.logger,
  });
  const handleTtsStateChange = useCallback(next => {
    setTtsState(prev => (
      prev.busy === next.busy && prev.hasScript === next.hasScript
      && prev.libraryOpen === next.libraryOpen && prev.projectId === next.projectId
        ? prev
        : next
    ));
  }, []);
  const handleSubtitleStateChange = useCallback(next => {
    setSubtitleState(prev => (
      prev.busy === next.busy && prev.hasVideo === next.hasVideo && prev.projectId === next.projectId
        ? prev
        : next
    ));
  }, []);
  const isWorkspaceBusy = useCallback(
    workspace => workspace === 'tts' ? ttsState.busy : subtitleState.busy,
    [ttsState.busy, subtitleState.busy]
  );
  useEffect(() => {
    if (activeWorkspace === 'tts' && ttsState.projectId) {
      activateProject(ttsState.projectId, 'tts');
    }
  }, [activeWorkspace, ttsState.projectId, activateProject]);
  useEffect(() => {
    if (isMediaWorkspace(activeWorkspace) && subtitleState.projectId) {
      activateProject(subtitleState.projectId, 'subtitles');
    }
  }, [activeWorkspace, subtitleState.projectId, activateProject]);
  const handleSendToTts = useCallback(script => {
    setExternalScript(script);
    selectWorkspace('tts', setActiveWorkspace, ttsRef);
  }, []);
  const handleOpenProject = useCallback(project => {
    return openWorkspaceProject({
      project, repo: services?.projectRepository, logger: services?.logger,
      ttsRef, subtitlesRef, setActiveWorkspace, activateProject,
      onNotify: notifications.notify,
      isWorkspaceBusy,
      transitionRef: projectTransitionRef,
      onTransitionChange: setProjectTransitionPending,
    });
  }, [services, setActiveWorkspace, activateProject, notifications.notify, isWorkspaceBusy]);
  const beginNewProject = useCallback(workspace => startNewWorkspace({
    workspace,
    ttsRef,
    subtitlesRef,
    setActiveWorkspace,
    isWorkspaceBusy,
    onNotify: notifications.notify,
    transitionRef: projectTransitionRef,
    onTransitionChange: setProjectTransitionPending,
  }), [setActiveWorkspace, isWorkspaceBusy, notifications.notify]);
  const handleRequestNewProject = useCallback(workspace => {
    setNewProjectError('');
    if (shouldConfirmNewWorkspace(workspace, ttsRef, subtitlesRef)) {
      setNewProjectTarget(workspace);
      return;
    }
    void beginNewProject(workspace);
  }, [beginNewProject]);
  const handleDeleteProject = useCallback(deletedId => {
    if (!deletedId) return;
    if (getLastActiveProject({ logger: services?.logger })?.projectId === deletedId) {
      clearLastActiveProject({ logger: services?.logger });
      setLastActiveProjectId('');
    }
    ttsRef.current?.detachDeletedProject?.(deletedId);
    subtitlesRef.current?.detachDeletedProject?.(deletedId);
  }, [services]);
  const handleOpenProjectById = useCallback(async projectId => {
    if (!projectId || !services?.projectRepository) return;
    const { ref, requestId } = reserveProjectTransition(projectTransitionRef, setProjectTransitionPending);
    try {
      const project = await services.projectRepository.getProject(projectId);
      if (!isCurrentProjectTransition(ref, requestId)) return false;
      if (!project) {
        notifications.notify({ kind: 'error', title: 'Project not found', message: 'This batch job project was deleted or is unavailable.' });
        return false;
      }
      return await openWorkspaceProject({
        project, repo: services.projectRepository, logger: services.logger,
        ttsRef, subtitlesRef, setActiveWorkspace, activateProject,
        onNotify: notifications.notify,
        isWorkspaceBusy,
        transitionRef: ref,
        transitionId: requestId,
        onTransitionChange: setProjectTransitionPending,
      });
    } catch (err) {
      if (isCurrentProjectTransition(ref, requestId)) {
        services?.logger?.error?.('Studio.handleOpenProjectById', err, { projectId });
        notifications.notify({ kind: 'error', title: 'Could not open project', message: err?.message || 'Project failed to load.' });
      }
      return false;
    } finally {
      finishProjectTransition(ref, requestId, setProjectTransitionPending);
    }
  }, [services, setActiveWorkspace, notifications, activateProject, isWorkspaceBusy]);
  const handleResumeLastProject = useCallback(async () => {
    if (!lastActiveProjectId || !services?.projectRepository) return;
    const { ref, requestId } = reserveProjectTransition(projectTransitionRef, setProjectTransitionPending);
    try {
      const project = await services.projectRepository.getProject(lastActiveProjectId);
      if (!isCurrentProjectTransition(ref, requestId)) return false;
      if (!project) {
        notifications.notify({ kind: 'error', title: 'Project not found', message: 'Your last project is unavailable right now. Check Projects or try again when storage is available.' });
        return false;
      }
      return await openWorkspaceProject({
        project, repo: services.projectRepository, logger: services.logger,
        ttsRef, subtitlesRef, setActiveWorkspace, activateProject,
        onNotify: notifications.notify,
        isWorkspaceBusy,
        transitionRef: ref,
        transitionId: requestId,
        onTransitionChange: setProjectTransitionPending,
      });
    } catch (err) {
      if (isCurrentProjectTransition(ref, requestId)) {
        services?.logger?.error?.('Studio.handleResumeLastProject', err, { projectId: lastActiveProjectId });
        notifications.notify({ kind: 'error', title: 'Could not open project', message: err?.message || 'Project failed to load.' });
      }
      return false;
    } finally {
      finishProjectTransition(ref, requestId, setProjectTransitionPending);
    }
  }, [lastActiveProjectId, services, setActiveWorkspace, notifications, activateProject, isWorkspaceBusy]);
  const syncProjectFromJob = useCallback(async job => {
    if (!job) return;
    if (job.type === 'subtitle_voiceover') {
      void subtitlesRef.current?.syncVoiceoverJob?.(job);
    }
    if (!job.projectId || !services?.projectRepository) return;
    try {
      const updatedProject = await services.projectRepository.getProject(job.projectId);
      if (!updatedProject) return;
      ttsRef.current?.reloadProjectIfActive?.(job.projectId, updatedProject);
      subtitlesRef.current?.reloadProjectIfActive?.(job.projectId, updatedProject);
    } catch (err) {
      services?.logger?.error?.('Studio.syncProjectFromJob', err, { projectId: job.projectId, jobId: job.id });
    }
  }, [services]);
  const productionJobs = useProductionJobs({
    onNotify: notifications.notify,
    onJobCompleted: job => { void syncProjectFromJob(job); },
    onProjectUpdated: job => { void syncProjectFromJob(job); },
  });
  const handleConsumeExternalScript = useCallback(() => setExternalScript(''), []);
  const [, refreshEngine, engineMeta] = useEngineStatus();
  const { readiness: offlineReadiness } = useOfflineReadiness({ gateway: services?.diagnosticsGateway });
  const handleSelectModels = useCallback(() => {
    selectWorkspace('models', setActiveWorkspace, ttsRef);
  }, []);
  const handleWorkspaceSelection = useCallback(id => {
    if (!isWorkspaceId(id)) return;
    selectWorkspace(id, setActiveWorkspace, ttsRef);
    if (id === 'home' && activeWorkspace !== 'home') {
      void flushWorkspaceBeforeProjectSwitch(ttsRef, subtitlesRef)
        .then(outcome => {
          if (outcome.ok) return recentProjects.refresh();
          notifyProjectSwitchBlocked(notifications.notify, outcome.reason);
          return undefined;
        })
        .catch(error => services?.logger?.error?.('Studio.refreshHomeProjects', error));
    }
    if (globalThis.matchMedia?.('(max-width: 1024px)').matches) {
      setSidebarOpen(false);
      if (id !== 'tts') globalThis.document?.getElementById?.('sidebar-toggle')?.focus();
    }
  }, [activeWorkspace, services, recentProjects.refresh, notifications.notify]);
  const handleContinueCurrentProject = useCallback(() => {
    if (!newProjectTarget) return;
    const target = newProjectTarget;
    setNewProjectTarget(null);
    setNewProjectError('');
    handleWorkspaceSelection(target);
  }, [newProjectTarget, handleWorkspaceSelection]);
  const handleConfirmNewProject = useCallback(async () => {
    if (!newProjectTarget) return;
    setNewProjectError('');
    const started = await beginNewProject(newProjectTarget);
    if (started) {
      setNewProjectTarget(null);
      return;
    }
    setNewProjectError('The current work could not be safely saved. It remains open and unchanged.');
  }, [newProjectTarget, beginNewProject]);
  const catalog = useSharedCharacterCatalog({
    ttsRef,
    subtitlesRef,
    onNotify: notifications.notify,
    onUnlockSound: notifications.unlockSound,
    canVerifyProjectReferences: () => (
      !ttsState.busy
      && !subtitleState.busy
      && productionJobs.summary.active === 0
      && !projectTransitionPending
    ),
  });
  const voiceManagementBusy = Boolean(catalog.mutationBusy || ttsState.busy || subtitleState.busy || productionJobs.summary.active > 0);
  const canAutoReload = !ttsState.libraryOpen && !ttsState.busy && !ttsState.hasScript && !subtitleState.busy && !subtitleState.hasVideo && !(productionJobs.summary.active > 0);
  const versionCheck = useAppVersionCheck({ canAutoReload });
  const ttsNotices = <WorkspaceNotices engineMeta={engineMeta} refreshEngine={refreshEngine} versionCheck={versionCheck} />;
  const updateBanner = <UpdateBanner visible={versionCheck.updateAvailable} onReload={versionCheck.reloadNow} />;
  const sharedTts = {
    library: catalog.library,
    anchorApi: catalog.anchorApi,
    activeCharacter: catalog.activeCharacter,
    activeAnchor: catalog.activeAnchor,
    actionStatus: catalog.actionStatus,
    lockedSeeds: catalog.lockedSeeds,
    setLockedSeeds: catalog.setLockedSeeds,
    characterActions: catalog.actions,
    refreshEngine,
    offlineReadiness,
    onWorkflowRun: setSpeechWorkflowRun,
    workflowRun: speechWorkflowRun,
    onTtsStateChange: handleTtsStateChange,
    onNotify: notifications.notify,
    onUnlockSound: notifications.unlockSound,
    globalTerminology,
    productionJobs,
    voiceManagementBusy,
  };

  const subtitleVoiceCatalog = useMemo(() => ({
    characters: catalog.library.allVoices,
    anchors: catalog.anchorApi.anchors,
    defaultCharacterId: catalog.activeCharacter.id,
    lockedSeeds: catalog.lockedSeeds,
  }), [catalog.library.allVoices, catalog.anchorApi.anchors, catalog.activeCharacter.id, catalog.lockedSeeds]);

  return (
    <div className={`studio-window${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
      <Sidebar
        activeWorkspace={activeWorkspace}
        workspaces={DEFAULT_WORKSPACES}
        onSelectWorkspace={handleWorkspaceSelection}
         jobsBadgeCount={productionJobs.badgeCount}
         onClose={() => {
           setSidebarOpen(false);
           globalThis.document?.getElementById?.('sidebar-toggle')?.focus();
         }}
      />
      <div className="studio-sidebar-backdrop" aria-hidden="true" onClick={() => setSidebarOpen(false)} />
      <header className="studio-compact-header">
        <button
          type="button"
          id="sidebar-toggle"
          className="button sidebar-open"
          aria-label={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'}
          aria-controls="studio-sidebar"
          aria-expanded={sidebarOpen}
           title={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'}
           onClick={() => setSidebarOpen(open => !open)}
           onKeyDown={event => {
             if (event.key === 'Escape' && sidebarOpen) setSidebarOpen(false);
           }}
        >
          <Icon name="menu" />
        </button>
        <span>Voice Studio</span>
        <div className="studio-header-actions">
          <OfflineReadinessBadge readiness={offlineReadiness} onSelect={handleSelectModels} />
          <button
            type="button"
            id="notification-sound-toggle"
            className="button sound-toggle-button"
            aria-label="Sound alerts"
            aria-pressed={!notifications.soundMuted}
            title={notifications.soundMuted ? 'Unmute completion alert sound' : 'Mute completion alert sound'}
            onClick={notifications.toggleSoundMuted}
          >
            <Icon name={notifications.soundMuted ? 'volume_off' : 'volume_on'} />
          </button>
        </div>
      </header>
      <main className="studio-workspace" inert={projectTransitionPending || catalog.mutationBusy} aria-busy={projectTransitionPending || catalog.mutationBusy}>
        <HomeWorkspace
          hidden={activeWorkspace !== 'home'}
          projects={recentProjects.projects}
          projectsLoaded={recentProjects.loaded}
          projectsLoading={recentProjects.loading}
          projectsError={recentProjects.error}
          lastActiveProjectId={lastActiveProjectId}
          readiness={offlineReadiness}
          onCreateAudio={() => handleRequestNewProject('tts')}
          onCreateSubtitles={() => handleRequestNewProject('subtitles')}
          onInsertSample={text => {
            const inserted = ttsRef.current?.insertSampleIfEmpty?.(text) || false;
            if (inserted) handleWorkspaceSelection('tts');
            return inserted;
          }}
          onOpenProject={handleOpenProject}
          onResumeLastProject={handleResumeLastProject}
          onOpenProjects={() => handleWorkspaceSelection('projects')}
          onSelectModels={handleSelectModels}
        />
        <ProjectsWorkspace
          hidden={activeWorkspace !== 'projects'}
          onOpenProject={handleOpenProject}
          onDeleteProject={handleDeleteProject}
          onNotify={notifications.notify}
          projectRepository={services?.projectRepository}
          globalTerminology={globalTerminology}
        />
        <VoiceLibraryWorkspace
          hidden={activeWorkspace !== 'voices'}
          busy={voiceManagementBusy}
          library={catalog.library}
          anchors={catalog.anchorApi.anchors}
          selectedCharacterId={catalog.activeCharacter.id}
          actionStatus={catalog.actionStatus}
          onSelectVoice={voice => catalog.actions.handleSelectCharacter(voice, { fromLibrary: true })}
          onCreateCharacter={catalog.actions.handleCreateCharacter}
          onDeleteCharacter={catalog.actions.handleDeleteCharacter}
          onUnpinAnchor={catalog.actions.handleResetVoice}
        />
        <TextToSpeechWorkspace shared={sharedTts} notices={ttsNotices} hidden={activeWorkspace !== 'tts'} actionsRef={ttsRef}
          externalScript={externalScript} onConsumeExternalScript={handleConsumeExternalScript} autoRestoreLatest={false} />
        <VideoSubtitleWorkspace
          notices={updateBanner}
          hidden={!isMediaWorkspace(activeWorkspace)}
          voiceCatalog={subtitleVoiceCatalog}
          autoRestoreLatest={false}
          globalTerminology={globalTerminology}
          productionJobs={productionJobs}
          actionsRef={subtitlesRef}
          onRefreshEngine={refreshEngine}
          onSendToTts={handleSendToTts}
          onStateChange={handleSubtitleStateChange}
          onNotify={notifications.notify}
          onUnlockSound={notifications.unlockSound}
        />
        <BatchJobsWorkspace
          hidden={activeWorkspace !== 'jobs'}
          controller={productionJobs}
          onOpenProjectById={handleOpenProjectById}
          onNotify={notifications.notify}
        />
        <ModelsSetupWorkspace
          hidden={activeWorkspace !== 'models'}
          diagnosticsGateway={services?.diagnosticsGateway}
          speechWorkflowRun={speechWorkflowRun}
        />
      </main>
      <StartNewProjectDialog
        workspace={newProjectTarget}
        busy={projectTransitionPending}
        error={newProjectError}
        onContinue={handleContinueCurrentProject}
        onStart={() => { void handleConfirmNewProject(); }}
        onClose={() => {
          if (!projectTransitionPending) {
            setNewProjectTarget(null);
            setNewProjectError('');
          }
        }}
      />
      <ToastRegion toasts={notifications.toasts} onDismiss={notifications.dismiss} />
    </div>
  );
}
