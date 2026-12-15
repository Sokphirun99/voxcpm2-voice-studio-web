/**
 * @fileoverview Custom hook and utilities for listing, searching, filtering, and mutating Voice Studio projects.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createProject, generateProjectId } from '../../domain/projects.js';
import {
  PROJECT_MUTATION,
  describeProjectMutationFailure,
} from '../projectMutationGuards.js';
import {
  DEFAULT_PROJECT_STATUS,
  DEFAULT_PROJECT_TYPE,
  PROJECT_COPY_SUFFIX,
  PROJECT_FILTER_ALL,
  PROJECT_SORT_UPDATED,
  resolveProjectTitle,
  resolveContextServices,
  useDeletedProjectListState,
  useProjectListState,
} from './useProjectList.js';

export * from './useProjectList.js';

async function persistNewProject(repo, trimmed, type) {
  const id = generateProjectId();
  const entity = createProject({
    id,
    name: trimmed,
    title: trimmed,
    type: type || DEFAULT_PROJECT_TYPE,
    status: DEFAULT_PROJECT_STATUS,
  });
  const saveAction = repo.createProject ? repo.createProject.bind(repo) : repo.saveProject.bind(repo);
  const saved = await saveAction(entity);
  return saved?.project || entity;
}

function useCreateProjectHandler({ repo, loadProjects, onNotify, logger, setBusy, setError, setCreateModalOpen }) {
  return useCallback(async ({ title, type }) => {
    const trimmed = (title || '').trim();
    if (!trimmed) { setError('Project title is required.'); return null; }
    if (!repo) return null;
    setBusy(true);
    try {
      const created = await persistNewProject(repo, trimmed, type);
      setCreateModalOpen(false);
      await loadProjects();
      onNotify?.({ kind: 'success', title: 'Project created', message: `Created "${trimmed}".` });
      return created;
    } catch (error) {
      setError(error?.message || 'Failed to create project.');
      logger?.error?.('useProjects.createProject', error);
      return null;
    } finally { setBusy(false); }
  }, [repo, loadProjects, onNotify, logger, setBusy, setError, setCreateModalOpen]);
}

async function persistProjectRename(repo, project, trimmed, coordination) {
  if (typeof coordination?.beforeRename === 'function') {
    const gate = await coordination.beforeRename(project.id);
    if (gate && gate.ok === false) {
      return { blocked: true, message: gate.message || 'The project could not be renamed right now.' };
    }
  }
  const existing = await repo.getProject(project.id);
  if (!existing) throw new Error('Project not found. It may have been deleted in another session.');
  const updated = createProject({ ...existing, name: trimmed, title: trimmed });
  const saved = await repo.saveProject(updated, { expectedRevision: existing.revision });
  return { project: saved?.project || updated };
}

function useRenameProjectHandler({ repo, loadProjects, onNotify, logger, setBusy, setError, setRenameTarget, coordination }) {
  return useCallback(async (project, newTitle) => {
    const trimmed = (newTitle || '').trim();
    if (!project?.id || !trimmed || !repo) return false;
    setBusy(true);
    try {
      const outcome = await persistProjectRename(repo, project, trimmed, coordination);
      if (outcome.blocked) {
        setError(outcome.message);
        return false;
      }
      setRenameTarget(null);
      coordination?.onRenamed?.(outcome.project);
      await loadProjects();
      onNotify?.({ kind: 'success', title: 'Project renamed', message: `Renamed to "${trimmed}".` });
      return true;
    } catch (error) {
      setError(describeProjectMutationFailure(error, PROJECT_MUTATION.RENAME));
      logger?.error?.('useProjects.renameProject', error);
      return false;
    } finally { setBusy(false); }
  }, [repo, loadProjects, onNotify, logger, setBusy, setError, setRenameTarget, coordination]);
}

function useDuplicateProjectHandler({ repo, loadProjects, onNotify, logger, setBusy, setError }) {
  return useCallback(async project => {
    if (!project?.id || !repo) return null;
    setBusy(true);
    try {
      const originalTitle = resolveProjectTitle(project);
      const result = await repo.duplicateProject(project.id, { title: `${originalTitle}${PROJECT_COPY_SUFFIX}` });
      await loadProjects();
      onNotify?.({ kind: 'success', title: 'Project duplicated', message: `Duplicated "${originalTitle}".` });
      return result?.project || null;
    } catch (error) {
      setError(error?.message || 'Failed to duplicate project.');
      logger?.error?.('useProjects.duplicateProject', error);
      return null;
    } finally { setBusy(false); }
  }, [repo, loadProjects, onNotify, logger, setBusy, setError]);
}

/**
 * Extracts a normalized non-empty project UUID string while ignoring DOM/React event objects.
 * Inputs: projectOrId (string, project record with string id, event object, or null/undefined).
 * Outputs: trimmed string project id or empty string when invalid.
 * Side effects: none.
 * Failure modes: returns empty string for non-strings, synthetic events, or missing id fields.
 * @param {string|object|null|undefined} projectOrId - Project id string or entity record.
 * @returns {string} Trimmed project identifier or empty string.
 */
export function resolveProjectId(projectOrId) {
  if (typeof projectOrId === 'string') return projectOrId.trim();
  if (!projectOrId || typeof projectOrId !== 'object') return '';
  if (typeof projectOrId.preventDefault === 'function' || 'nativeEvent' in projectOrId || 'currentTarget' in projectOrId) {
    return '';
  }
  return typeof projectOrId.id === 'string' ? projectOrId.id.trim() : '';
}

function useDeleteProjectHandler({ repo, loadProjects, onDeleteProject, onNotify, logger, setBusy, setError, setDeleteTarget, coordination }) {
  return useCallback(async projectOrId => {
    const resolvedId = resolveProjectId(projectOrId);
    if (!resolvedId || !repo) return false;
    setBusy(true);
    try {
      if (typeof coordination?.beforeDelete === 'function') {
        const gate = await coordination.beforeDelete(resolvedId);
        if (gate && gate.ok === false) {
          setError(gate.message || 'The project could not be deleted right now.');
          return false;
        }
      }
      const existing = await repo.getProject(resolvedId);
      if (existing) {
        await repo.deleteProject(resolvedId, { expectedRevision: existing.revision });
      } else {
        onNotify?.({
          kind: 'info',
          title: 'Project already deleted',
          message: 'This project was already removed in another session.',
        });
      }
      setDeleteTarget(null);
      onDeleteProject?.(resolvedId);
      await loadProjects();
      onNotify?.({ kind: 'success', title: 'Project deleted', message: 'The project was removed from your library.' });
      return true;
    } catch (error) {
      setError(describeProjectMutationFailure(error, PROJECT_MUTATION.DELETE));
      logger?.error?.('useProjects.deleteProject', error);
      return false;
    } finally { setBusy(false); }
  }, [repo, loadProjects, onDeleteProject, onNotify, logger, setBusy, setError, setDeleteTarget, coordination]);
}

function useRestoreProjectHandler({ repo, loadProjects, onNotify, logger, setBusy, setError }) {
  return useCallback(async projectOrId => {
    const resolvedId = resolveProjectId(projectOrId);
    if (!resolvedId || !repo || typeof repo.restoreProject !== 'function') return false;
    setBusy(true);
    try {
      await repo.restoreProject(resolvedId);
      await loadProjects();
      onNotify?.({ kind: 'success', title: 'Project restored', message: 'The project is back in your library.' });
      return true;
    } catch (error) {
      setError(describeProjectMutationFailure(error, PROJECT_MUTATION.DELETE));
      logger?.error?.('useProjects.restoreProject', error);
      return false;
    } finally { setBusy(false); }
  }, [repo, loadProjects, onNotify, logger, setBusy, setError]);
}

function useOpenProjectHandler({ repo, onOpenProject, logger, setError }) {
  return useCallback(async project => {
    if (!project?.id) return;
    try {
      let fullProject = project;
      if (repo && (!project.payload && !project.segments)) {
        const fetched = await repo.getProject(project.id);
        if (fetched) fullProject = fetched;
      }
      return await onOpenProject?.(fullProject);
    } catch (error) {
      setError(error?.message || 'Failed to open project.');
      logger?.error?.('useProjects.openProject', error);
    }
  }, [repo, onOpenProject, logger, setError]);
}

function useProjectModalState(setError) {
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  return {
    createModalOpen, setCreateModalOpen,
    renameTarget, setRenameTarget,
    deleteTarget, setDeleteTarget,
    openCreateModal: () => { setError(null); setCreateModalOpen(true); },
    closeCreateModal: () => { setError(null); setCreateModalOpen(false); },
    openRenameModal: project => { setError(null); setRenameTarget(project); },
    closeRenameModal: () => { setError(null); setRenameTarget(null); },
    openDeleteModal: project => { setError(null); setDeleteTarget(project); },
    closeDeleteModal: () => { setError(null); setDeleteTarget(null); },
  };
}

function buildProjectsController({ list, trash, modals, actions, busy, filterState, deleteActivity = null }) {
  return {
    projects: list.projects, loading: list.loading, loadingMore: list.loadingMore, loaded: list.loaded, busy, error: list.error,
    total: list.total, hasMore: list.hasMore, offline: list.offline, sort: filterState.sort,
    filterType: filterState.filterType, searchQuery: filterState.searchQuery, showDeleted: filterState.showDeleted,
    createModalOpen: modals.createModalOpen, renameTarget: modals.renameTarget, deleteTarget: modals.deleteTarget,
    deleteActivity: deleteActivity || null,
    deletedProjects: trash.projects, deletedLoading: trash.loading, deletedLoadingMore: trash.loadingMore,
    deletedLoaded: trash.loaded, deletedError: trash.error, deletedTotal: trash.total, deletedHasMore: trash.hasMore,
    setFilterType: filterState.setFilterType, setSearchQuery: filterState.setSearchQuery, setSort: filterState.setSort,
    setShowDeleted: filterState.setShowDeleted, loadMoreDeleted: trash.loadMore,
    setError: list.setError, loadProjects: list.loadProjects, loadMore: list.loadMore,
    openCreateModal: modals.openCreateModal, closeCreateModal: modals.closeCreateModal,
    openRenameModal: modals.openRenameModal, closeRenameModal: modals.closeRenameModal,
    openDeleteModal: modals.openDeleteModal, closeDeleteModal: modals.closeDeleteModal,
    createProject: actions.create, renameProject: actions.rename, duplicateProject: actions.duplicate, deleteProject: actions.remove,
    restoreProject: actions.restore,
    confirmDelete: targetOrEvent => {
      const explicitId = resolveProjectId(targetOrEvent);
      return actions.remove(explicitId || resolveProjectId(modals.deleteTarget));
    },
    openProject: actions.open,
  };
}

function useRefreshOnShow(hidden, loadProjects) {
  const prevHiddenRef = useRef(Boolean(hidden));
  useEffect(() => {
    if (prevHiddenRef.current && !hidden) void loadProjects();
    prevHiddenRef.current = Boolean(hidden);
  }, [hidden, loadProjects]);
}

/**
 * Presentation hook managing Voice Studio project listing, filtering, search, and CRUD lifecycle.
 * Inputs: `{ hidden, onOpenProject, onDeleteProject, onNotify, projectRepository, initialProjects, logger }`.
 * Outputs: Project state bundle with query actions, modal toggles, and mutation triggers.
 * Side effects: queries project repository on mount, filter changes, and workspace reveal; notifies parent on delete.
 * Failure modes: captures errors into error state and logs diagnostic traces.
 * @param {object} [options] - Hook options.
 * @returns {object} Projects controller bundle.
 */
export function useProjects({
  hidden = false,
  onOpenProject,
  onDeleteProject,
  onNotify,
  projectRepository: customRepo,
  initialProjects = [],
  logger: customLogger,
  beforeProjectRename = null,
  onProjectRenamed = null,
  beforeProjectDelete = null,
  assessProjectMutation = null,
} = {}) {
  const { repo, logger } = resolveContextServices(customRepo, customLogger);
  const [filterType, setFilterType] = useState(PROJECT_FILTER_ALL);
  const [searchQuery, setSearchQuery] = useState('');
  const [sort, setSort] = useState(PROJECT_SORT_UPDATED);
  const [showDeleted, setShowDeleted] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = useProjectListState({ repo, filterType, searchQuery, sort, logger, initialProjects });
  const trash = useDeletedProjectListState({ repo, filterType, searchQuery, sort, logger, enabled: showDeleted });
  useRefreshOnShow(hidden, list.loadProjects);
  const modals = useProjectModalState(list.setError);
  const refreshLists = useCallback(async () => {
    await list.loadProjects();
    if (showDeleted) await trash.loadProjects();
  }, [list.loadProjects, trash.loadProjects, showDeleted]);
  const create = useCreateProjectHandler({ repo, loadProjects: list.loadProjects, onNotify, logger, setBusy, setError: list.setError, setCreateModalOpen: modals.setCreateModalOpen });
  const rename = useRenameProjectHandler({
    repo, loadProjects: list.loadProjects, onNotify, logger, setBusy, setError: list.setError, setRenameTarget: modals.setRenameTarget,
    coordination: beforeProjectRename || onProjectRenamed
      ? { beforeRename: beforeProjectRename, onRenamed: onProjectRenamed }
      : null,
  });
  const duplicate = useDuplicateProjectHandler({ repo, loadProjects: list.loadProjects, onNotify, logger, setBusy, setError: list.setError });
  const remove = useDeleteProjectHandler({
    repo, loadProjects: refreshLists, onDeleteProject, onNotify, logger, setBusy, setError: list.setError, setDeleteTarget: modals.setDeleteTarget,
    coordination: beforeProjectDelete ? { beforeDelete: beforeProjectDelete } : null,
  });
  const restore = useRestoreProjectHandler({ repo, loadProjects: refreshLists, onNotify, logger, setBusy, setError: list.setError });
  const open = useOpenProjectHandler({ repo, onOpenProject, logger, setError: list.setError });
  const deleteActivity = modals.deleteTarget && typeof assessProjectMutation === 'function'
    ? assessProjectMutation(modals.deleteTarget, PROJECT_MUTATION.DELETE)
    : null;

  return buildProjectsController({
    list, trash, modals, actions: { create, rename, duplicate, remove, restore, open }, busy, deleteActivity,
    filterState: {
      filterType, searchQuery, sort, showDeleted, setFilterType, setSearchQuery, setSort, setShowDeleted,
    },
  });
}
