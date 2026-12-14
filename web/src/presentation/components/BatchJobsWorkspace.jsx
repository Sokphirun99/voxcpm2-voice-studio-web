/**
 * @fileoverview Accessible Batch Jobs workspace showing queued, running, interrupted, failed, completed, and cancelled production jobs.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PRUNABLE_HISTORY_STATUSES } from '../../domain/productionJobs.js';
import {
  JOB_FILTER_OPTIONS,
  useProductionJobs,
} from '../hooks/useProductionJobs.js';
import { JobsListContent } from './BatchJobsCards.jsx';
import { Icon } from './Icon.jsx';

function resolveSummaryLine(summary) {
  const parts = [];
  if (summary.running > 0) parts.push(`${summary.running} running`);
  if (summary.queued > 0) parts.push(`${summary.queued} queued`);
  if (summary.interrupted > 0) parts.push(`${summary.interrupted} interrupted`);
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  return parts.length > 0 ? parts.join(' · ') : 'Queue idle';
}

function countClearableJobs(jobs) {
  return (Array.isArray(jobs) ? jobs : []).filter(job => PRUNABLE_HISTORY_STATUSES.has(job.status)).length;
}

function BatchJobsToolbar({ summary, loading, busy, hasClearableHistory, onRefresh, onClearHistory }) {
  return (
    <header className="studio-toolbar">
      <div className="toolbar-title-group">
        <h1>Batch Jobs</h1>
        <span className="toolbar-subtitle" id="jobs-summary-subtitle">{resolveSummaryLine(summary)}</span>
      </div>
      <div className="toolbar-actions">
        <button type="button" id="refresh-jobs-btn" className="button subtle-button" disabled={loading} onClick={onRefresh}>
          <Icon name="refresh" className={loading ? 'spinning' : ''} />
          <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
        </button>
        <button type="button" id="clear-job-history-btn" className="button subtle-button"
          disabled={busy || !hasClearableHistory} onClick={onClearHistory}>
          <Icon name="trash" />
          <span>Clear history</span>
        </button>
      </div>
    </header>
  );
}

function handleJobChipArrowNav(event, index, onSelectFilter) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  event.preventDefault();
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  const total = JOB_FILTER_OPTIONS.length;
  const nextOption = JOB_FILTER_OPTIONS[(index + delta + total) % total];
  if (!nextOption) return;
  onSelectFilter(nextOption.id);
  document.getElementById(`filter-job-${nextOption.id}`)?.focus();
}

function JobsFilterChips({ filterStatus, summary, onSelectFilter }) {
  return (
    <div className="projects-filter-chips" role="radiogroup" aria-label="Filter jobs by status">
      {JOB_FILTER_OPTIONS.map((option, index) => {
        const isActive = filterStatus === option.id;
        const count = option.id === 'all' ? summary.total : (option.id === 'active' ? summary.active : summary[option.id] || 0);
        return (
          <button
            key={option.id}
            type="button"
            id={`filter-job-${option.id}`}
            className={`button subtle-button filter-chip ${isActive ? 'is-active' : ''}`}
            role="radio"
            aria-checked={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onSelectFilter(option.id)}
            onKeyDown={event => handleJobChipArrowNav(event, index, onSelectFilter)}
          >
            <span>{option.label}{count > 0 ? ` (${count})` : ''}</span>
          </button>
        );
      })}
    </div>
  );
}

function JobsFilterBar({ filterStatus, summary, filteredCount, onSelectFilter }) {
  const countLabel = `${filteredCount} ${filteredCount === 1 ? 'job' : 'jobs'}`;
  return (
    <nav className="projects-filter-bar jobs-filter-bar" aria-label="Batch job filters">
      <JobsFilterChips filterStatus={filterStatus} summary={summary} onSelectFilter={onSelectFilter} />
      <span id="jobs-status-count" className="projects-count" role="status">{countLabel}</span>
    </nav>
  );
}

function InterruptedRecoveryBanner({ interruptedCount, retryableCount, busy, onRetryAll }) {
  if (!interruptedCount) return null;
  const effectiveRetryable = retryableCount ?? interruptedCount;
  const jobWord = interruptedCount === 1 ? 'job was' : 'jobs were';
  const copy = effectiveRetryable > 0
    ? 'Completed outputs were preserved safely. Retry to resume only remaining items without duplicating work.'
    : 'Completed outputs were preserved safely, but retry attempts are exhausted. Remove or create a new job to continue.';
  return (
    <section className="jobs-recovery-banner" id="jobs-interrupted-banner" role="alert">
      <Icon name="alert_circle" className="jobs-recovery-icon" />
      <div className="jobs-recovery-copy">
        <strong>{interruptedCount} {jobWord} interrupted by a restart or reload</strong>
        <span>{copy}</span>
      </div>
      <button
        type="button"
        id="retry-all-interrupted-btn"
        className="button button-primary"
        disabled={busy || effectiveRetryable === 0}
        title={effectiveRetryable === 0 ? 'All interrupted jobs have reached their maximum retry attempts' : 'Retry all interrupted jobs'}
        onClick={onRetryAll}
      >
        <Icon name="refresh" />
        <span>Retry interrupted</span>
      </button>
    </section>
  );
}


function ClearJobHistoryDialog({ open, clearableCount, busy, onClose, onConfirm }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      dialog.close?.();
    } else if (!open) {
      dialog.removeAttribute('open');
    }
  }, [open]);
  const noun = clearableCount === 1 ? 'job record' : 'job records';
  return (
    <dialog
      ref={dialogRef}
      className="project-modal clear-history-modal"
      id="clear-job-history-modal"
      aria-labelledby="clear-job-history-title"
      onClose={onClose}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
    >
      <div className="project-modal-header">
        <h2 id="clear-job-history-title">Clear finished job history?</h2>
        <button type="button" className="button subtle-button close-btn" onClick={onClose} aria-label="Close dialog">
          <Icon name="xmark" />
        </button>
      </div>
      <div className="project-modal-body">
        <p>
          This permanently removes <strong>{clearableCount} finished {noun}</strong> from Batch Jobs history.
        </p>
        <p className="delete-warning">
          Active and interrupted jobs stay in the queue. Project content, source media, generated takes and
          preserved output files are not deleted.
        </p>
      </div>
      <div className="project-modal-actions">
        <button type="button" id="clear-job-history-cancel-btn" className="button subtle-button" autoFocus onClick={onClose} disabled={busy}>
          Keep history
        </button>
        <button type="button" id="clear-job-history-confirm-btn" className="button button-danger" onClick={onConfirm} disabled={busy || clearableCount === 0}>
          {busy ? 'Clearing…' : `Clear ${clearableCount} finished ${noun}`}
        </button>
      </div>
    </dialog>
  );
}

/**
 * Top-level Batch Jobs workspace displaying active queue, progress, cancellation, retry, and preserved artifacts.
 * Inputs: `{ hidden, controller, initialJobs, jobRepository, onOpenProjectById, onNotify }`.
 * Outputs: `<div className="workspace-panel jobs-workspace">` element.
 * Side effects: loads/polls jobs via `controller` or internal `useProductionJobs`.
 * Failure modes: surfaces storage/execution errors inside inline alert banner without losing completed artifacts.
 * @param {object} [props={}] - Workspace props.
 * @returns {React.ReactElement} Batch Jobs workspace.
 */
export function BatchJobsWorkspace({
  hidden = false,
  controller = null,
  initialJobs = [],
  jobRepository = null,
  onOpenProjectById = null,
  onNotify = null,
}) {
  const internal = useProductionJobs({
    jobRepository,
    initialJobs,
    onNotify,
    enabled: !controller,
    autoRecover: !controller,
    autoRun: !controller,
  });
  const api = controller || internal;
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  const [unavailableProjectIds, setUnavailableProjectIds] = useState(() => new Set());
  const clearableCount = useMemo(() => countClearableJobs(api.jobs), [api.jobs]);

  const handleOpenProject = async job => {
    if (!job?.projectId || !onOpenProjectById) return;
    try {
      const outcome = await onOpenProjectById(job.projectId);
      setUnavailableProjectIds(previous => {
        const next = new Set(previous);
        if (outcome === false) next.add(job.projectId);
        else next.delete(job.projectId);
        return next;
      });
    } catch {
      setUnavailableProjectIds(previous => new Set(previous).add(job.projectId));
    }
  };

  const handleConfirmClearHistory = async () => {
    await api.clearHistory();
    setClearHistoryOpen(false);
  };

  return (
    <div className="workspace-panel jobs-workspace" id="jobs-workspace-pane" hidden={hidden} aria-label="Batch Jobs workspace">
      <BatchJobsToolbar
        summary={api.summary}
        loading={api.loading}
        busy={api.busy}
        hasClearableHistory={api.hasClearableHistory}
        onRefresh={() => void api.refreshJobs()}
        onClearHistory={() => setClearHistoryOpen(true)}
      />
      <JobsFilterBar
        filterStatus={api.filterStatus}
        summary={api.summary}
        filteredCount={api.filteredJobs.length}
        onSelectFilter={api.setFilterStatus}
      />
      <div className="jobs-workspace-content">
        {api.error && (
          <div className="projects-error-banner" role="alert">
            <span>{api.error}</span>
            <button type="button" className="button subtle-button" onClick={() => api.setError(null)} aria-label="Dismiss error">
              <Icon name="xmark" />
            </button>
          </div>
        )}
        <InterruptedRecoveryBanner
          interruptedCount={api.interruptedCount}
          retryableCount={api.retryableInterruptedCount}
          busy={api.busy}
          onRetryAll={() => void api.retryAllInterrupted()}
        />
        <JobsListContent
          loading={api.loading}
          jobs={api.filteredJobs}
          filterStatus={api.filterStatus}
          busy={api.busy}
          unavailableProjectIds={unavailableProjectIds}
          onCancel={id => void api.cancelJob(id)}
          onRetry={id => void api.retryJob(id)}
          onDelete={id => void api.deleteJob(id)}
          onOpenProject={job => void handleOpenProject(job)}
        />
      </div>
      <ClearJobHistoryDialog
        open={clearHistoryOpen}
        clearableCount={clearableCount}
        busy={api.busy}
        onClose={() => setClearHistoryOpen(false)}
        onConfirm={() => void handleConfirmClearHistory()}
      />
    </div>
  );
}
