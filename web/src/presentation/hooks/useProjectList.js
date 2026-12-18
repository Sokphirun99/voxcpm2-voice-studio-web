/**
 * @fileoverview Project list, search, sort, pagination, and Home recent-project query state.
 */

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { StudioContext } from '../StudioContext.jsx';

export const PROJECT_FILTER_ALL = 'all';
export const PROJECT_PAGE_SIZE = 50;
export const PROJECT_SORT_UPDATED = 'updated';
export const PROJECT_SORT_TITLE = 'title';
export const DEFAULT_PROJECT_TYPE = 'tts';
export const DEFAULT_PROJECT_STATUS = 'draft';
export const DEFAULT_PROJECT_TITLE = 'Untitled project';
export const PROJECT_COPY_SUFFIX = ' (Copy)';
export const PROJECT_EMPTY_TIMESTAMP = '—';
export const HOME_RECENT_PROJECT_LIMIT = 4;

export const PROJECT_SORT_OPTIONS = Object.freeze([
  { id: PROJECT_SORT_UPDATED, label: 'Last updated' },
  { id: PROJECT_SORT_TITLE, label: 'Title A–Z' },
]);

export const PROJECT_TYPE_OPTIONS = Object.freeze([
  { id: 'all', label: 'All types' },
  { id: 'tts', label: 'Text to speech' },
  { id: 'subtitles', label: 'Video to subtitle' },
  { id: 'dubbing', label: 'Dubbing' },
]);

export const PROJECT_TYPE_LABELS = Object.freeze({
  tts: 'Text to speech',
  subtitles: 'Video to subtitle',
  dubbing: 'Dubbing',
});

export const PROJECT_STATUS_LABELS = Object.freeze({
  draft: 'Draft',
  ready: 'Ready',
  archived: 'Archived',
});

/**
 * Normalizes project type from record.
 * @param {object|null|undefined} project - Candidate project object.
 * @returns {string} Normalized type string ('tts' | 'subtitles' | 'dubbing').
 */
export function resolveProjectType(project) {
  if (!project) return DEFAULT_PROJECT_TYPE;
  const candidate = project.type || (project.kind === 'subtitle' ? 'subtitles' : project.kind);
  if (candidate === 'subtitles' || candidate === 'subtitle') return 'subtitles';
  if (candidate === 'dubbing' || candidate === 'dub') return 'dubbing';
  return DEFAULT_PROJECT_TYPE;
}

/**
 * Normalizes project status.
 * @param {object|null|undefined} project - Candidate project object.
 * @returns {string} Status string ('draft' | 'ready' | 'archived').
 */
export function resolveProjectStatus(project) {
  if (!project?.status) return DEFAULT_PROJECT_STATUS;
  const candidate = String(project.status).toLowerCase();
  return PROJECT_STATUS_LABELS[candidate] ? candidate : DEFAULT_PROJECT_STATUS;
}

/**
 * Resolves project title or fallback name.
 * @param {object|null|undefined} project - Candidate project object.
 * @returns {string} Clean project title string.
 */
export function resolveProjectTitle(project) {
  if (!project) return DEFAULT_PROJECT_TITLE;
  const title = (project.title || project.name || '').trim();
  return title || DEFAULT_PROJECT_TITLE;
}

/**
 * Formats ISO timestamp for project list presentation.
 * @param {string|null|undefined} isoString - ISO date string.
 * @returns {string} Human-readable timestamp or fallback.
 */
export function formatProjectTimestamp(isoString) {
  if (!isoString) return PROJECT_EMPTY_TIMESTAMP;
  const timestamp = Date.parse(isoString);
  if (Number.isNaN(timestamp)) return PROJECT_EMPTY_TIMESTAMP;
  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function resolveContextServices(customRepo, customLogger) {
  const context = useContext(StudioContext);
  return {
    repo: customRepo || context?.projectRepository || null,
    logger: customLogger || context?.logger || null,
  };
}

export function buildProjectFilterParams(filterType, searchQuery, { offset = 0, sort = PROJECT_SORT_UPDATED } = {}) {
  const type = filterType === PROJECT_FILTER_ALL ? undefined : filterType;
  const search = searchQuery.trim() || undefined;
  const normalizedSort = sort === PROJECT_SORT_TITLE ? PROJECT_SORT_TITLE : PROJECT_SORT_UPDATED;
  const normalizedOffset = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
  return {
    type,
    search,
    limit: PROJECT_PAGE_SIZE,
    offset: normalizedOffset,
    ...(normalizedSort === PROJECT_SORT_UPDATED ? {} : { sort: normalizedSort }),
  };
}

/**
 * Appends a page of project summaries without duplicating IDs.
 * Inputs: current list and incoming page.
 * Outputs: new array preserving current order and adding unseen IDs.
 * Side effects: none.
 * Failure modes: ignores entries without a usable ID.
 * @param {Array<object>} current - Already loaded projects.
 * @param {Array<object>} incoming - Next page of projects.
 * @returns {Array<object>} Deduplicated combined list.
 */
export function mergeProjectPages(current, incoming) {
  const merged = [];
  const seen = new Set();
  for (const project of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const id = typeof project?.id === 'string' ? project.id : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(project);
  }
  return merged;
}

export async function fetchProjectList({
  repo,
  filterType,
  searchQuery,
  currentId,
  requestIdRef,
  setProjects,
  setError,
  logger,
  offset = 0,
  sort = PROJECT_SORT_UPDATED,
  append = false,
  setPageMeta = null,
}) {
  try {
    const params = buildProjectFilterParams(filterType, searchQuery, { offset, sort });
    const result = await repo.listProjects(params);
    if (currentId !== requestIdRef.current) return null;
    const items = Array.isArray(result?.items) ? result.items : [];
    setProjects(previous => (append ? mergeProjectPages(previous, items) : items));
    setPageMeta?.({
      total: Number.isSafeInteger(result?.total) && result.total >= 0 ? result.total : null,
      hasMore: Boolean(result?.hasMore),
      offline: result?.offline === true || result?.authoritative === false,
    });
    return result;
  } catch (error) {
    if (currentId !== requestIdRef.current) return null;
    setError(error?.message || 'Failed to load projects.');
    logger?.error?.('useProjects.loadProjects', error);
    return null;
  }
}

/**
 * Sorts project records by their last update and selects the Home preview window.
 * Inputs: projects (list result).
 * Outputs: up to four non-deleted projects, newest update first.
 * Side effects: none.
 * Failure modes: returns an empty list for invalid input.
 * @param {Array<object>} projects - Project records from the repository.
 * @returns {Array<object>} Most recently updated projects.
 */
export function selectRecentProjects(projects) {
  if (!Array.isArray(projects)) return [];
  return projects
    .filter(project => project && !project.deletedAt)
    .map((project, index) => {
      const timestamp = Date.parse(project.updatedAt || '');
      return { project, index, updatedAt: Number.isFinite(timestamp) ? timestamp : 0 };
    })
    .sort((left, right) => right.updatedAt - left.updatedAt || left.index - right.index)
    .slice(0, HOME_RECENT_PROJECT_LIMIT)
    .map(entry => entry.project);
}

/**
 * Loads an independent, unfiltered Home recent-project snapshot.
 * Inputs: `{ repo, currentId, requestIdRef, setProjects, setError, logger }`.
 * Outputs: none.
 * Side effects: queries repository and updates the supplied state setters.
 * Failure modes: stores a readable load error while keeping the previous list.
 * @param {object} options - Request and state dependencies.
 */
export async function fetchRecentProjectList({ repo, setOffline, currentId, requestIdRef, setProjects, setError, logger }) {
  try {
    const result = await repo.listProjects({ limit: HOME_RECENT_PROJECT_LIMIT, offset: 0 });
    if (currentId !== requestIdRef.current) return;
    setOffline?.(Boolean(result?.offline || result?.authoritative === false));
    setProjects(selectRecentProjects(result?.items || []));
  } catch (error) {
    if (currentId !== requestIdRef.current) return;
    setError(error?.message || 'Failed to load recent projects.');
    logger?.error?.('useRecentProjects.loadProjects', error);
  }
}

/**
 * Loads Home recents independently from Projects search/filter state.
 * Inputs: `{ projectRepository, initialProjects, logger }`.
 * Outputs: `{ projects, loading, loaded, error, offline, refresh }`.
 * Side effects: requests the first four unfiltered project records on mount and refresh.
 * Failure modes: retains previous recents and reports the repository error.
 * @param {object} options - Repository and initial state options.
 * @returns {object} Home recent-project controller.
 */
export function useRecentProjects({ projectRepository: customRepo, initialProjects = [], logger: customLogger } = {}) {
  const { repo, logger } = resolveContextServices(customRepo, customLogger);
  const [offline, setOffline] = useState(false);
  const [projects, setProjects] = useState(selectRecentProjects(initialProjects));
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!repo) {
      setProjects([]);
      setOffline(false);
      setLoading(false);
      setLoaded(true);
      setError(null);
      return;
    }
    const currentId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    await fetchRecentProjectList({
      repo, setOffline, currentId, requestIdRef, setProjects, setError, logger,
    });
    if (currentId === requestIdRef.current) {
      setLoaded(true);
      setLoading(false);
    }
  }, [repo, logger]);

  useEffect(() => { void refresh(); }, [refresh]);
  return { projects, loading, loaded, error, offline, refresh };
}

export function useProjectListState({ repo, filterType, searchQuery, sort, logger, initialProjects = [] }) {
  const [projects, setProjects] = useState(initialProjects);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);
  const [pageMeta, setPageMeta] = useState({ total: null, hasMore: false, offline: false });
  const requestIdRef = useRef(0);

  const loadProjects = useCallback(async () => {
    if (!repo) {
      setProjects([]);
      setLoading(false);
      setLoadingMore(false);
      setLoaded(true);
      setPageMeta({ total: null, hasMore: false, offline: false });
      return;
    }
    const currentId = ++requestIdRef.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    await fetchProjectList({
      repo, filterType, searchQuery, sort, offset: 0, append: false,
      currentId, requestIdRef, setProjects, setError, logger, setPageMeta,
    });
    if (currentId === requestIdRef.current) {
      setLoaded(true);
      setLoading(false);
    }
  }, [repo, filterType, searchQuery, sort, logger]);

  const loadMore = useCallback(async () => {
    if (!repo || loading || loadingMore || !pageMeta.hasMore) return;
    const currentId = ++requestIdRef.current;
    const offset = projects.length;
    setLoadingMore(true);
    setError(null);
    await fetchProjectList({
      repo, filterType, searchQuery, sort, offset, append: true,
      currentId, requestIdRef, setProjects, setError, logger, setPageMeta,
    });
    if (currentId === requestIdRef.current) setLoadingMore(false);
  }, [repo, filterType, searchQuery, sort, loading, loadingMore, pageMeta.hasMore, projects.length, logger]);

  useEffect(() => { void loadProjects(); }, [loadProjects]);
  return {
    projects, loading, loadingMore, loaded, error, setError, loadProjects, loadMore,
    total: pageMeta.total, hasMore: pageMeta.hasMore, offline: pageMeta.offline,
  };
}

export function useDeletedProjectListState({ repo, filterType, searchQuery, sort, logger, enabled }) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);
  const [pageMeta, setPageMeta] = useState({ total: null, hasMore: false });
  const requestIdRef = useRef(0);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const buildDeletedParams = useCallback(offset => ({
    ...buildProjectFilterParams(filterType, searchQuery, { offset, sort }),
    deletedOnly: true,
  }), [filterType, searchQuery, sort]);

  const loadProjects = useCallback(async () => {
    if (!repo || !enabled) return;
    const currentId = ++requestIdRef.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    try {
      const result = await repo.listProjects(buildDeletedParams(0));
      if (currentId !== requestIdRef.current) return;
      setProjects(Array.isArray(result?.items) ? result.items : []);
      setPageMeta({
        total: Number.isSafeInteger(result?.total) && result.total >= 0 ? result.total : null,
        hasMore: Boolean(result?.hasMore),
      });
      setLoaded(true);
    } catch (err) {
      if (currentId !== requestIdRef.current) return;
      setError(err?.message || 'Failed to load deleted projects.');
      logger?.error?.('useProjects.loadDeletedProjects', err);
    } finally {
      if (currentId === requestIdRef.current) setLoading(false);
    }
  }, [repo, enabled, buildDeletedParams, logger]);

  const loadMore = useCallback(async () => {
    if (!repo || !enabled || loading || loadingMore || !pageMeta.hasMore) return;
    const currentId = ++requestIdRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await repo.listProjects(buildDeletedParams(projectsRef.current.length));
      if (currentId !== requestIdRef.current) return;
      const items = Array.isArray(result?.items) ? result.items : [];
      setProjects(previous => mergeProjectPages(previous, items));
      setPageMeta({
        total: Number.isSafeInteger(result?.total) && result.total >= 0 ? result.total : null,
        hasMore: Boolean(result?.hasMore),
      });
    } catch (err) {
      if (currentId !== requestIdRef.current) return;
      setError(err?.message || 'Failed to load deleted projects.');
      logger?.error?.('useProjects.loadMoreDeletedProjects', err);
    } finally {
      if (currentId === requestIdRef.current) setLoadingMore(false);
    }
  }, [repo, enabled, loading, loadingMore, pageMeta.hasMore, buildDeletedParams, logger]);

  useEffect(() => {
    if (enabled) void loadProjects();
  }, [enabled, loadProjects]);

  return {
    projects, loading, loadingMore, loaded, error, loadProjects, loadMore,
    total: pageMeta.total, hasMore: pageMeta.hasMore,
  };
}
