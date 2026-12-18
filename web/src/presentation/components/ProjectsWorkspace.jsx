/**
 * @fileoverview Accessible Voice Studio workspace for browsing, searching, creating, and managing projects.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Blocks } from 'loading-dev';
import {
  PROJECT_FILTER_ALL,
  PROJECT_SORT_OPTIONS,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  PROJECT_TYPE_OPTIONS,
  formatProjectTimestamp,
  resolveProjectStatus,
  resolveProjectTitle,
  resolveProjectType,
  useProjects,
} from '../hooks/useProjects.js';
import { useStudioServices } from '../StudioContext.jsx';
import { describeProjectMutationBlockers } from '../projectMutationGuards.js';
import { useTerminology } from '../hooks/useTerminology.js';
import { Icon } from './Icon.jsx';
import { TerminologyManagerModal } from './TerminologyManagerModal.jsx';

const TYPE_ICONS = Object.freeze({
  tts: 'square_pencil',
  subtitles: 'subtitles',
  dubbing: 'waveform',
});

function useDialogSync(dialogRef, isOpen) {
  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    if (isOpen && !element.open) {
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
    } else if (!isOpen && element.open) {
      if (typeof element.close === 'function') element.close();
      else element.removeAttribute('open');
    }
  }, [dialogRef, isOpen]);
}

function handleBackdropClick(event, dialogRef, onClose) {
  if (event.target !== dialogRef.current) return;
  const rect = dialogRef.current.getBoundingClientRect();
  const isOutside = (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
  if (isOutside) onClose();
}

function ProjectsToolbar({ onCreate, onOpenTerminology, termCount = 0, busy }) {
  return (
    <header className="studio-toolbar">
      <h1>Projects</h1>
      <div className="toolbar-actions">
        {onOpenTerminology && (
          <button
            type="button"
            id="open-global-terminology"
            className="button subtle-button"
            disabled={busy}
            onClick={onOpenTerminology}
          >
            <Icon name="list_bullet" />
            <span>Terminology{termCount > 0 ? ` (${termCount})` : ''}</span>
          </button>
        )}
        <button
          type="button"
          id="new-project-btn"
          className="button generate"
          disabled={busy}
          onClick={onCreate}
        >
          <Icon name="plus" />
          <span>New project</span>
        </button>
      </div>
    </header>
  );
}

function ProjectsSearchField({ searchQuery, onSearchChange }) {
  return (
    <div className="projects-search-wrap">
      <Icon name="search" className="search-icon" />
      <input
        type="search"
        id="projects-search-input"
        className="projects-search-input"
        placeholder="Search projects"
        value={searchQuery}
        onChange={event => onSearchChange(event.target.value)}
        aria-label="Search projects by title"
      />
    </div>
  );
}

function handleChipArrowNav(event, index, onFilterChange) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  event.preventDefault();
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  const total = PROJECT_TYPE_OPTIONS.length;
  const nextOption = PROJECT_TYPE_OPTIONS[(index + delta + total) % total];
  if (!nextOption) return;
  onFilterChange(nextOption.id);
  document.getElementById(`filter-type-${nextOption.id}`)?.focus();
}

function FilterChipButton({ option, index, filterType, onFilterChange }) {
  const isActive = filterType === option.id;
  return (
    <button
      type="button"
      id={`filter-type-${option.id}`}
      className={`button subtle-button filter-chip ${isActive ? 'is-active' : ''}`}
      role="radio"
      aria-checked={isActive}
      tabIndex={isActive ? 0 : -1}
      onClick={() => onFilterChange(option.id)}
      onKeyDown={event => handleChipArrowNav(event, index, onFilterChange)}
    >
      <span>{option.label}</span>
    </button>
  );
}

function ProjectsFilterChips({ filterType, onFilterChange }) {
  return (
    <div className="projects-filter-chips" role="radiogroup" aria-label="Filter by project type">
      {PROJECT_TYPE_OPTIONS.map((option, index) => (
        <FilterChipButton
          key={option.id}
          option={option}
          index={index}
          filterType={filterType}
          onFilterChange={onFilterChange}
        />
      ))}
    </div>
  );
}

function ProjectsFilterBar({
  filterType, searchQuery, projectCount, total = null, hasMore = false, offline = false,
  sort, loading = false, showDeleted = false,
  onFilterChange, onSearchChange, onSortChange, onToggleDeleted,
}) {
  const knownTotal = Number.isSafeInteger(total) && total >= 0;
  const count = knownTotal ? total : projectCount;
  const noun = count === 1 ? 'project' : 'projects';
  const countLabel = offline
    ? `${projectCount} cached ${projectCount === 1 ? 'project' : 'projects'} · list may be incomplete`
    : loading && !knownTotal
      ? 'Loading projects…'
      : `${count} ${noun}${hasMore ? ` · showing ${projectCount}` : ''}`;
  return (
    <nav className="projects-filter-bar" aria-label="Project search and filters">
      <ProjectsSearchField searchQuery={searchQuery} onSearchChange={onSearchChange} />
      <ProjectsFilterChips filterType={filterType} onFilterChange={onFilterChange} />
      <label className="projects-sort-field" htmlFor="projects-sort-select">
        <span>Sort</span>
        <select
          id="projects-sort-select"
          className="select-input"
          value={sort}
          onChange={event => onSortChange(event.target.value)}
          aria-label="Sort projects"
        >
          {PROJECT_SORT_OPTIONS.map(option => (
            <option key={option.id} value={option.id}>{option.label}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        id="projects-trash-toggle"
        className={`button subtle-button filter-chip ${showDeleted ? 'is-active' : ''}`}
        aria-pressed={showDeleted}
        title={showDeleted ? 'Show active projects' : 'Show deleted projects'}
        onClick={onToggleDeleted}
      >
        <Icon name="trash" />
        <span>{showDeleted ? 'Back to projects' : 'Trash'}</span>
      </button>
      {!showDeleted && (
        <span id="projects-status-count" className="projects-count" role="status">{countLabel}</span>
      )}
    </nav>
  );
}

function ProjectCardHeader({ type, status }) {
  const iconName = TYPE_ICONS[type] || 'folder';
  const typeLabel = PROJECT_TYPE_LABELS[type] || type;
  const statusLabel = PROJECT_STATUS_LABELS[status] || status;
  return (
    <div className="project-card-header">
      <span className={`project-type-badge type-${type}`}>
        <Icon name={iconName} />
        <span>{typeLabel}</span>
      </span>
      <span className={`project-status-badge status-${status}`}>
        {statusLabel}
      </span>
    </div>
  );
}

function ProjectSecondaryActions({ project, onRename, onDuplicate, onDelete }) {
  return (
    <>
      <button type="button" id={`project-rename-${project.id}`} className="button subtle-button" title="Rename project" onClick={() => onRename(project)}>
        <Icon name="square_pencil" /><span>Rename</span>
      </button>
      <button type="button" id={`project-duplicate-${project.id}`} className="button subtle-button" title="Duplicate project" onClick={() => onDuplicate(project)}>
        <Icon name="copy" /><span>Duplicate</span>
      </button>
      <button type="button" id={`project-delete-${project.id}`} className="button subtle-button project-delete-btn" title="Delete project" onClick={() => onDelete(project)}>
        <Icon name="trash" /><span>Delete</span>
      </button>
    </>
  );
}

function ProjectCardActions({ project, onOpen, onRename, onDuplicate, onDelete }) {
  return (
    <div className="project-card-actions">
      <button type="button" id={`project-open-${project.id}`} className="button button-primary" onClick={() => onOpen(project)}>Open</button>
      <ProjectSecondaryActions project={project} onRename={onRename} onDuplicate={onDuplicate} onDelete={onDelete} />
    </div>
  );
}

function handleCardSelect(event, onOpen, project) {
  if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
    event.preventDefault();
    onOpen(project);
  }
}

function ProjectCard({ project, onOpen, onRename, onDuplicate, onDelete }) {
  const title = resolveProjectTitle(project);
  const type = resolveProjectType(project);
  const status = resolveProjectStatus(project);
  const updatedText = `Updated ${formatProjectTimestamp(project.updatedAt)}`;
  const onClick = event => (!event.defaultPrevented && !event.target.closest('button')) && onOpen(project);
  return (
    <article className="project-card" role="listitem" tabIndex={0}
      aria-labelledby={`project-title-${project.id}`} onClick={onClick} onKeyDown={e => handleCardSelect(e, onOpen, project)}>
      <ProjectCardHeader type={type} status={status} />
      <h3 id={`project-title-${project.id}`} className="project-card-title" title={title}>{title}</h3>
      <p className="project-card-timestamp">{updatedText}</p>
      <ProjectCardActions project={project} onOpen={onOpen} onRename={onRename} onDuplicate={onDuplicate} onDelete={onDelete} />
    </article>
  );
}

function EmptyProjectsView({ isFiltered = false }) {
  return (
    <div className="projects-empty" role="status">
      <Icon name="folder" className="empty-icon" />
      <p className="empty-title">{isFiltered ? 'No matching projects' : 'No projects yet'}</p>
      <p className="empty-description">
        {isFiltered
          ? 'Try a different search or filter.'
          : 'Create your first project to get started.'}
      </p>
    </div>
  );
}

function DeletedProjectCard({ project, busy, onRestore }) {
  const type = resolveProjectType(project);
  const status = resolveProjectStatus(project);
  const title = resolveProjectTitle(project);
  return (
    <article
      className="project-card is-deleted"
      role="listitem"
      aria-label={`Deleted project ${title}`}
      id={`project-card-${project.id}`}
    >
      <ProjectCardHeader type={type} status={status} />
      <h2 className="project-card-title" id={`project-card-title-${project.id}`}>{title}</h2>
      <p className="project-card-meta">Deleted {formatProjectTimestamp(project.deletedAt)}</p>
      <div className="project-card-actions">
        <button
          type="button"
          id={`project-restore-${project.id}`}
          className="button subtle-button"
          title="Restore project"
          disabled={busy}
          onClick={() => onRestore(project)}
        >
          <Icon name="undo" /><span>Restore</span>
        </button>
      </div>
    </article>
  );
}

function ProjectsTrashContent({ loading, projects, total, hasMore, busy, onRestore, onLoadMore }) {
  if (loading && projects.length === 0) {
    return (
      <div className="projects-loading" role="status">
        <Blocks size={24} className="generate-spinner" />
        <span>Loading deleted projects…</span>
      </div>
    );
  }
  if (projects.length === 0) {
    return (
      <div className="projects-empty" role="status">
        <Icon name="trash" className="empty-icon" />
        <p className="empty-title">Trash is empty</p>
        <p className="empty-description">Deleted projects you can restore will appear here.</p>
      </div>
    );
  }
  return (
    <>
      <p className="projects-trash-note" role="note">
        Deleted projects remain in storage until cleanup. Restoring brings the project back with a new revision; existing exports and files are unchanged.
      </p>
      <div className="projects-grid" role="list" aria-label="Deleted projects list">
        {projects.map(project => (
          <DeletedProjectCard key={project.id} project={project} busy={busy} onRestore={onRestore} />
        ))}
      </div>
      <div className="projects-load-more">
        {hasMore ? (
          <button
            type="button"
            id="projects-load-more-deleted-btn"
            className="button subtle-button"
            disabled={busy}
            onClick={onLoadMore}
          >
            Load more deleted projects
          </button>
        ) : null}
        <span className="projects-load-more-status" role="status">
          {Number.isSafeInteger(total) ? `Showing ${projects.length} of ${total} deleted projects` : `Showing ${projects.length} deleted projects`}
        </span>
      </div>
    </>
  );
}

function ProjectsContent({ offline, loading, projects, isFiltered, onOpen, onRename, onDuplicate, onDelete }) {
  if (loading && projects.length === 0) {
    return (
      <div className="projects-loading" role="status">
        <Blocks size={24} className="generate-spinner" />
        <span>Loading projects…</span>
      </div>
    );
  }
  if (projects.length === 0) {
    return offline ? null : <EmptyProjectsView isFiltered={isFiltered} />;
  }
  return (
    <div className="projects-grid" role="list" aria-label="Projects list">
      {projects.map(project => (
        <ProjectCard key={project.id} project={project} onOpen={onOpen} onRename={onRename} onDuplicate={onDuplicate} onDelete={onDelete} />
      ))}
    </div>
  );
}

function ProjectsLoadMore({ hasMore, loadingMore, projectCount, total, onLoadMore }) {
  if (!hasMore) return null;
  const totalLabel = Number.isSafeInteger(total) && total >= 0 ? total : null;
  return (
    <div className="projects-load-more">
      <button
        type="button"
        id="projects-load-more-btn"
        className="button subtle-button"
        disabled={loadingMore}
        onClick={onLoadMore}
      >
        {loadingMore ? 'Loading more…' : 'Load more projects'}
      </button>
      <span className="projects-load-more-status" role="status">
        {totalLabel === null
          ? `Showing ${projectCount} projects`
          : `Showing ${projectCount} of ${totalLabel} projects`}
      </span>
    </div>
  );
}

function ProjectsOfflineBanner({ projectCount, loading, onRetry }) {
  return (
    <div className="projects-offline-banner" role="status">
      <span>
        <Icon name="alert_circle" />
        {` Project storage unavailable. ${projectCount ? 'Showing cached results only.' : 'No cached results. Retry to check saved projects.'}`}
      </span>
      <button type="button" className="button subtle-button" disabled={loading} onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function NewProjectTitleField({ title, setTitle }) {
  return (
    <>
      <label htmlFor="new-project-title-input">Project title</label>
      <input type="text" id="new-project-title-input" className="text-input" value={title}
        onChange={event => setTitle(event.target.value)} placeholder="e.g. Khmer News Podcast Ep 1" autoFocus required />
    </>
  );
}

function NewProjectTypeField({ type, setType }) {
  return (
    <>
      <label htmlFor="new-project-type-select">Workspace type</label>
      <select id="new-project-type-select" className="select-input" value={type} onChange={event => setType(event.target.value)}>
        <option value="tts">Text to speech</option>
        <option value="subtitles">Video to subtitle</option>
        <option value="dubbing">Dubbing</option>
      </select>
    </>
  );
}

function NewProjectForm({ title, type, busy, setTitle, setType, onSubmit, onClose }) {
  return (
    <form className="project-modal-form" onSubmit={onSubmit}>
      <NewProjectTitleField title={title} setTitle={setTitle} />
      <NewProjectTypeField type={type} setType={setType} />
      <div className="project-modal-actions">
        <button type="button" className="button subtle-button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" id="create-project-submit-btn" className="button button-primary" disabled={busy || !title.trim()}>
          {busy ? 'Creating…' : 'Create project'}
        </button>
      </div>
    </form>
  );
}

function ModalHeader({ titleId, title, onClose }) {
  return (
    <div className="project-modal-header">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="button subtle-button close-btn" onClick={onClose} aria-label="Close modal">
        <Icon name="xmark" />
      </button>
    </div>
  );
}

function useNewProjectState(isOpen, initialType) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState('tts');
  useEffect(() => { if (isOpen) { setTitle(''); setType(initialType); } }, [isOpen, initialType]);
  return { title, setTitle, type, setType, reset: () => { setTitle(''); setType('tts'); } };
}

function submitNewProject(event, { title, type, busy, onCreate, onComplete }) {
  event.preventDefault();
  if (!title.trim() || busy) return;
  onCreate({ title: title.trim(), type }).then(res => { if (res) onComplete(); });
}

function NewProjectModal({ isOpen, initialType = 'tts', busy, error, onClose, onCreate }) {
  const dialogRef = useRef(null);
  const { title, setTitle, type, setType, reset } = useNewProjectState(isOpen, initialType);
  useDialogSync(dialogRef, isOpen);
  const handleClose = () => { reset(); onClose(); };
  const handleSubmit = e => submitNewProject(e, { title, type, busy, onCreate, onComplete: handleClose });
  return (
    <dialog ref={dialogRef} className="project-modal" id="new-project-modal" aria-labelledby="new-project-title"
      onClose={handleClose} onCancel={handleClose} onKeyDown={e => { if (e.key === 'Escape') handleClose(); }}
      onClick={e => handleBackdropClick(e, dialogRef, handleClose)}>
      <ModalHeader titleId="new-project-title" title="New Project" onClose={handleClose} />
      {error && <div className="project-modal-error" role="alert">{error}</div>}
      <NewProjectForm title={title} type={type} busy={busy} setTitle={setTitle} setType={setType} onSubmit={handleSubmit} onClose={handleClose} />
    </dialog>
  );
}

function RenameProjectForm({ title, setTitle, busy, onSubmit, onClose }) {
  return (
    <form className="project-modal-form" onSubmit={onSubmit}>
      <label htmlFor="rename-project-title-input">Title</label>
      <input type="text" id="rename-project-title-input" className="text-input" value={title} onChange={e => setTitle(e.target.value)} autoFocus required />
      <div className="project-modal-actions">
        <button type="button" className="button subtle-button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" id="rename-project-submit-btn" className="button button-primary" disabled={busy || !title.trim()}>Save</button>
      </div>
    </form>
  );
}

function submitRenameProject(event, { title, target, busy, onRename }) {
  event.preventDefault();
  if (title.trim() && !busy && target) onRename(target, title.trim());
}

function RenameProjectModal({ target, busy, error, onClose, onRename }) {
  const dialogRef = useRef(null);
  const [title, setTitle] = useState('');
  useDialogSync(dialogRef, Boolean(target));
  useEffect(() => { if (target) setTitle(target.title || target.name || ''); }, [target]);
  const handleSubmit = e => submitRenameProject(e, { title, target, busy, onRename });
  return (
    <dialog ref={dialogRef} className="project-modal" id="rename-project-modal" aria-labelledby="rename-project-title"
      onClose={onClose} onCancel={onClose} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
      onClick={e => handleBackdropClick(e, dialogRef, onClose)}>
      <ModalHeader titleId="rename-project-title" title="Rename Project" onClose={onClose} />
      {error && <div className="project-modal-error" role="alert">{error}</div>}
      <RenameProjectForm title={title} setTitle={setTitle} busy={busy} onSubmit={handleSubmit} onClose={onClose} />
    </dialog>
  );
}

function DeleteModalBody({ title, error, activity }) {
  const blockedMessage = activity && !activity.canMutate
    ? describeProjectMutationBlockers(activity)
    : '';
  return (
    <div className="project-modal-body">
      <p>Are you sure you want to delete <strong>&ldquo;{title}&rdquo;</strong>?</p>
      <p className="delete-warning">
        The project is removed from your library and moved to Trash. Files already exported outside Voice Studio are not deleted.
      </p>
      {blockedMessage && <p className="delete-blocked" role="alert">{blockedMessage}</p>}
      {error && <div className="project-modal-error" role="alert">{error}</div>}
    </div>
  );
}

function DeleteModalActions({ busy, blocked, onClose, onConfirm }) {
  return (
    <div className="project-modal-actions">
      <button type="button" id="delete-project-cancel-btn" className="button subtle-button" autoFocus onClick={onClose} disabled={busy}>Cancel</button>
      <button
        type="button"
        id="delete-project-confirm-btn"
        className="button button-danger"
        onClick={() => { void onConfirm(); }}
        disabled={busy || blocked}
        title={blocked ? 'Resolve the blocking work before deleting this project.' : undefined}
      >
        {busy ? 'Deleting…' : 'Delete project'}
      </button>
    </div>
  );
}

function DeleteConfirmModal({ target, busy, error, activity, onClose, onConfirm }) {
  const dialogRef = useRef(null);
  useDialogSync(dialogRef, Boolean(target));
  const title = target ? resolveProjectTitle(target) : '';
  const blocked = Boolean(activity && !activity.canMutate);
  return (
    <dialog ref={dialogRef} className="project-modal delete-modal" id="delete-project-modal" aria-labelledby="delete-project-title"
      onClose={onClose} onCancel={onClose} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
      onClick={e => handleBackdropClick(e, dialogRef, onClose)}>
      <div className="project-modal-header">
        <h2 id="delete-project-title">Delete Project</h2>
        <button type="button" className="button subtle-button close-btn" onClick={onClose} aria-label="Close modal"><Icon name="xmark" /></button>
      </div>
      <DeleteModalBody title={title} error={error} activity={activity} />
      <DeleteModalActions busy={busy} blocked={blocked} onClose={onClose} onConfirm={onConfirm} />
    </dialog>
  );
}

function ProjectModals({ api, initialType }) {
  return (
    <>
      <NewProjectModal initialType={initialType} isOpen={api.createModalOpen} busy={api.busy} error={api.error} onClose={api.closeCreateModal} onCreate={api.createProject} />
      <RenameProjectModal target={api.renameTarget} busy={api.busy} error={api.error} onClose={api.closeRenameModal} onRename={api.renameProject} />
      <DeleteConfirmModal target={api.deleteTarget} busy={api.busy} error={api.error} activity={api.deleteActivity} onClose={api.closeDeleteModal} onConfirm={api.confirmDelete} />
    </>
  );
}

function ProjectsErrorBanner({ error, onDismiss }) {
  if (!error) return null;
  return (
    <div className="projects-error-banner" role="alert">
      <span>{error}</span>
      <button type="button" className="button subtle-button" onClick={onDismiss} aria-label="Dismiss error"><Icon name="xmark" /></button>
    </div>
  );
}

function ProjectsBannerAndContent({ api }) {
  const hasOpenModal = Boolean(api.createModalOpen || api.renameTarget || api.deleteTarget);
  const isFiltered = api.filterType !== PROJECT_FILTER_ALL || api.searchQuery.trim() !== '';
  return (
    <>
      {api.offline && (
        <ProjectsOfflineBanner
          projectCount={api.projects.length}
          loading={api.loading}
          onRetry={api.loadProjects}
        />
      )}
      <ProjectsErrorBanner error={hasOpenModal ? null : api.error} onDismiss={() => api.setError(null)} />
      {api.showDeleted ? (
        <>
          {api.deletedError && (
            <ProjectsErrorBanner error={api.deletedError} onDismiss={() => api.setError(null)} />
          )}
          <ProjectsTrashContent
            loading={api.deletedLoading}
            projects={api.deletedProjects}
            total={api.deletedTotal}
            hasMore={api.deletedHasMore}
            busy={api.busy}
            onRestore={api.restoreProject}
            onLoadMore={api.loadMoreDeleted}
          />
        </>
      ) : (
        <>
          <ProjectsContent
            offline={api.offline}
            loading={api.loading}
            projects={api.projects}
            isFiltered={isFiltered}
            onOpen={api.openProject}
            onRename={api.openRenameModal}
            onDuplicate={api.duplicateProject}
            onDelete={api.openDeleteModal}
          />
          <ProjectsLoadMore
            hasMore={api.hasMore}
            loadingMore={api.loadingMore}
            projectCount={api.projects.length}
            total={api.total}
            onLoadMore={api.loadMore}
          />
        </>
      )}
    </>
  );
}

/**
 * Renders the top-level Projects workspace panel.
 * Inputs: `{ hidden, onOpenProject, onDeleteProject, onNotify, projectRepository, initialProjects, globalTerminology, actionsRef, onProjectsStateChange }`.
 * Outputs: `<div className="workspace-panel projects-workspace">` container.
 * Side effects: loads and mutates project resources via injected project repository; refreshes when shown.
 * Failure modes: displays errors inside status banner or active modal alert without crashing.
 * @param {object} [props] - Workspace props.
 * @returns {React.ReactElement} Projects workspace component.
 */
export function ProjectsWorkspace({
  hidden = false,
  onOpenProject,
  onDeleteProject,
  onNotify,
  projectRepository,
  initialProjects = [],
  globalTerminology = null,
  actionsRef = null,
  onProjectsStateChange = null,
  beforeProjectRename = null,
  onProjectRenamed = null,
  beforeProjectDelete = null,
  assessProjectMutation = null,
} = {}) {
  const api = useProjects({
    hidden,
    onOpenProject,
    onDeleteProject,
    onNotify,
    projectRepository,
    initialProjects,
    beforeProjectRename,
    onProjectRenamed,
    beforeProjectDelete,
    assessProjectMutation,
  });
  if (actionsRef) actionsRef.current = { refresh: api.loadProjects };
  useEffect(() => {
    onProjectsStateChange?.({
      projects: api.projects,
      loading: api.loading,
      loaded: api.loaded,
      error: api.error,
      total: api.total,
      hasMore: api.hasMore,
      offline: api.offline,
    });
  }, [api.projects, api.loading, api.loaded, api.error, api.total, api.hasMore, api.offline, onProjectsStateChange]);
  const services = useStudioServices();
  const [initialProjectType, setInitialProjectType] = useState('tts');
  const openNewProject = type => {
    setInitialProjectType(type);
    api.openCreateModal();
  };
  const [terminologyOpen, setTerminologyOpen] = useState(false);
  const terminologyCtrl = useTerminology({
    globalController: globalTerminology,
    terminologyRepository: services?.terminologyRepository,
    glossaryRepository: services?.glossaryRepository,
    onNotify,
    logger: services?.logger,
  });
  const canManageTerminology = Boolean(globalTerminology || services?.terminologyRepository);
  return (
    <div className="workspace-panel projects-workspace" hidden={hidden} aria-label="Projects workspace">
      <ProjectsToolbar
        onCreate={() => openNewProject('tts')}
        onOpenTerminology={canManageTerminology ? () => setTerminologyOpen(true) : null}
        termCount={terminologyCtrl.counts.approved}
        busy={api.busy}
      />
      <div className="projects-toolbar-actions" role="group" aria-label="Quick create">
        <button type="button" className="button subtle-button" disabled={api.busy}
          onClick={() => openNewProject('tts')}>Create speech project</button>
        <button type="button" className="button subtle-button" disabled={api.busy}
          onClick={() => openNewProject('subtitles')}>Create subtitle project</button>
        <button type="button" className="button subtle-button" disabled={api.busy}
          onClick={() => openNewProject('dubbing')}>Create dubbing project</button>
      </div>
      <ProjectsFilterBar
        filterType={api.filterType}
        searchQuery={api.searchQuery}
        projectCount={api.projects.length}
        total={api.total}
        hasMore={api.hasMore}
        offline={api.offline}
        sort={api.sort}
        loading={api.loading}
        showDeleted={api.showDeleted}
        onFilterChange={api.setFilterType}
        onSearchChange={api.setSearchQuery}
        onSortChange={api.setSort}
        onToggleDeleted={() => api.setShowDeleted(value => !value)}
      />
      <ProjectsBannerAndContent api={api} />
      <ProjectModals api={api} initialType={initialProjectType} />
      {canManageTerminology && (
        <TerminologyManagerModal
          open={terminologyOpen}
          terminologyCtrl={terminologyCtrl}
          canEditProject={false}
          onClose={() => setTerminologyOpen(false)}
        />
      )}
    </div>
  );
}
