/**
 * @fileoverview Presentational job cards, progress, artifacts, and item checklist for the Batch Jobs workspace.
 */

import React, { useState } from 'react';
import { Blocks } from 'loading-dev';
import {
  ACTIVE_JOB_STATUSES,
  CANCELLABLE_JOB_STATUSES,
  DEFAULT_MAX_RETRIES,
  JOB_STATUS,
  RETRYABLE_JOB_STATUSES,
} from '../../domain/productionJobs.js';
import {
  JOB_STATUS_LABELS,
  JOB_TYPE_LABELS,
  formatJobDuration,
} from '../hooks/useProductionJobs.js';
import { Icon } from './Icon.jsx';

function formatTimestamp(isoString) {
  if (!isoString) return '—';
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) return '—';
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const JOB_ITEM_STATUS_LABELS = Object.freeze({
  pending: 'Pending',
  running: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
  skipped: 'Skipped',
});

function findItemArtifact(item, artifacts) {
  if (!Array.isArray(artifacts) || !item) return null;
  return artifacts.find(artifact => (
    (artifact.itemId && artifact.itemId === item.itemId)
    || (item.outputAssetId && artifact.assetId === item.outputAssetId)
  )) || null;
}

function JobProgressSection({ job }) {
  const progress = job.progress || { completed: 0, total: 0, percent: 0, currentItemLabel: null };
  const total = progress.total || 0;
  const processed = progress.completed || 0;
  const failed = progress.failed || 0;
  const skipped = progress.skipped || 0;
  const pending = progress.pending || 0;
  const running = progress.running || 0;
  const percent = total > 0 ? progress.percent : (job.status === JOB_STATUS.COMPLETED ? 100 : 0);
  const detailParts = [];
  if (running > 0) detailParts.push(`${running} in progress`);
  if (pending > 0) detailParts.push(`${pending} pending`);
  if (failed > 0) detailParts.push(`${failed} failed`);
  if (skipped > 0) detailParts.push(`${skipped} skipped`);
  const detail = detailParts.length > 0 ? ` · ${detailParts.join(', ')}` : '';
  const label = total > 0
    ? `${processed} of ${total} items processed (${percent}%)${progress.currentItemLabel ? ` · ${progress.currentItemLabel}` : ''}${detail}`
    : `${JOB_STATUS_LABELS[job.status] || job.status} · no item progress recorded`;
  return (
    <div className="job-progress-wrap">
      <div className="job-progress-meta">
        <span>{label}</span>
        {job.attempt > 1 && <span className="job-attempt-badge">Attempt {job.attempt}</span>}
      </div>
      <div
        className="job-progress-track"
        role="progressbar"
        aria-label={`Progress for ${job.title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${processed} of ${total} items processed${failed ? `, ${failed} failed` : ''}`}
      >
        <div className={`job-progress-fill status-${job.status}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function JobArtifactsList({ artifacts }) {
  const [expanded, setExpanded] = useState(false);
  if (!Array.isArray(artifacts) || artifacts.length === 0) return null;
  const visibleArtifacts = expanded ? artifacts : artifacts.slice(0, 8);
  return (
    <div className="job-artifacts-block">
      <span className="job-section-label">Preserved outputs ({artifacts.length})</span>
      <ul className="job-artifacts-list">
        {visibleArtifacts.map(art => (
          <li key={art.id || `${art.itemId}-${art.assetId}`} className="job-artifact-chip">
            <Icon name={art.kind === 'video' ? 'subtitles' : 'waveform'} />
            <span className="job-artifact-name">{art.fileName}</span>
            {art.assetId ? (
              <a className="job-artifact-download" href={`/api/v1/assets/${encodeURIComponent(art.assetId)}/download`} download={art.fileName}>
                Download
              </a>
            ) : (
              <span className="job-artifact-unavailable" role="status">File unavailable</span>
            )}
          </li>
        ))}
      </ul>
      {artifacts.length > 8 && (
        <button type="button" className="button subtle-button job-artifacts-toggle"
          aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          <Icon name={expanded ? 'chevron_up' : 'chevron_down'} />
          <span>{expanded ? 'Show fewer outputs' : `Show all ${artifacts.length} outputs`}</span>
        </button>
      )}
    </div>
  );
}

function JobItemArtifact({ item, artifacts }) {
  const artifact = findItemArtifact(item, artifacts);
  if (artifact?.assetId) {
    return (
      <a
        className="job-item-artifact"
        href={`/api/v1/assets/${encodeURIComponent(artifact.assetId)}/download`}
        download={artifact.fileName}
      >
        {artifact.fileName || 'Download output'}
      </a>
    );
  }
  if (artifact && !artifact.assetId) {
    return <span className="job-item-missing" role="status">No downloadable file recorded</span>;
  }
  if (item.status === 'completed') {
    return <span className="job-item-missing" role="status">No preserved output recorded</span>;
  }
  return null;
}

function JobItemsChecklist({ items, artifacts }) {
  const [expanded, setExpanded] = useState(false);
  if (!Array.isArray(items) || items.length === 0) return null;
  const completed = items.filter(item => item.status === 'completed').length;
  const failed = items.filter(item => item.status === 'failed').length;
  return (
    <div className="job-items-disclosure">
      <button type="button" className="button subtle-button job-items-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        <Icon name={expanded ? 'chevron_up' : 'chevron_down'} />
        <span>{expanded ? 'Hide items' : `View items (${items.length})`}</span>
        <span className="job-items-count">{completed} completed{failed > 0 ? ` · ${failed} failed` : ''}</span>
      </button>
      {expanded && (
        <ul className="job-items-list">
          {items.map(item => (
            <li key={item.itemId} className={`job-item-row status-${item.status}`}>
              <span className="job-item-label">{item.label}</span>
              <span className={`status-pill status-${item.status}`}>{JOB_ITEM_STATUS_LABELS[item.status] || item.status}</span>
              <JobItemArtifact item={item} artifacts={artifacts} />
              {item.error?.message && (
                <span className="job-item-error" role="alert">
                  {item.error.message}
                  {item.error.code ? ` (${item.error.code})` : ''}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JobCardActions({ job, busy, onCancel, onRetry, onDelete, onOpenProject }) {
  const canCancel = CANCELLABLE_JOB_STATUSES.has(job.status);
  const isCancelling = job.status === JOB_STATUS.CANCEL_REQUESTED;
  const canRetry = RETRYABLE_JOB_STATUSES.has(job.status);
  const retryExhausted = (job.retryCount || 0) >= (job.maxRetries ?? DEFAULT_MAX_RETRIES);
  const canDelete = !ACTIVE_JOB_STATUSES.has(job.status);
  return (
    <div className="job-card-actions">
      {job.projectId && onOpenProject && (
        <button type="button" className="button subtle-button" onClick={() => onOpenProject(job)}>
          <Icon name="folder" /><span>Open project</span>
        </button>
      )}
      {canCancel && (
        <button type="button" id={`job-cancel-${job.id}`} className="button subtle-button cancel-button"
          disabled={busy || isCancelling} onClick={() => onCancel(job.id)}>
          <Icon name="stop_fill" /><span>{isCancelling ? 'Cancelling…' : 'Cancel'}</span>
        </button>
      )}
      {canRetry && (
        <button type="button" id={`job-retry-${job.id}`} className="button button-primary"
          disabled={busy || retryExhausted}
          title={retryExhausted ? 'Maximum retry attempts reached' : 'Retry unfinished items without duplicating completed outputs'}
          onClick={() => onRetry(job.id)}>
          <Icon name="refresh" /><span>{job.status === JOB_STATUS.INTERRUPTED ? 'Resume / Retry' : 'Retry'}</span>
        </button>
      )}
      {canDelete && (
        <button type="button" id={`job-delete-${job.id}`} className="button subtle-button project-delete-btn"
          disabled={busy} onClick={() => onDelete(job.id)}>
          <Icon name="trash" /><span>Remove</span>
        </button>
      )}
    </div>
  );
}

function JobCardHeader({ job }) {
  const typeLabel = JOB_TYPE_LABELS[job.type] || job.type;
  const statusLabel = JOB_STATUS_LABELS[job.status] || job.status;
  const durationLabel = formatJobDuration(job.startedAt, job.completedAt);
  return (
    <div className="job-card-header">
      <div className="job-card-title-group">
        <div className="job-card-meta-row">
          <span className="job-type-badge">{typeLabel}</span>
          {job.projectTitle && <span className="job-project-name">{job.projectTitle}</span>}
          <span className="job-timestamp">{formatTimestamp(job.createdAt)}</span>
          {durationLabel && <span className="job-duration">{durationLabel}</span>}
        </div>
        <h3 className="job-card-title">{job.title}</h3>
      </div>
      <span className={`status-pill status-${job.status}`} id={`job-status-${job.id}`}>{statusLabel}</span>
    </div>
  );
}

function JobCard({ job, busy, projectUnavailable = false, onCancel, onRetry, onDelete, onOpenProject }) {
  return (
    <article className={`job-card status-${job.status}`} data-job-id={job.id} role="listitem">
      <JobCardHeader job={job} />
      <JobProgressSection job={job} />
      {projectUnavailable && job.projectId && (
        <div className="job-project-unavailable" id={`job-project-unavailable-${job.id}`} role="status">
          <Icon name="alert_circle" />
          <span>
            The linked project is unavailable or deleted. This job record and any preserved outputs are kept.
            Restore the project from Projects → Trash, or open an existing project to create a new job.
          </span>
        </div>
      )}
      {job.error?.message && (
        <div className="job-error-note" role="alert">
          <Icon name="alert_circle" />
          <div className="job-error-copy">
            <span>{job.error.message}</span>
            {job.error.code && (
              <details className="job-error-details">
                <summary>Technical details</summary>
                <code>{job.error.code}{job.error.itemId ? ` · item ${job.error.itemId}` : ''}</code>
              </details>
            )}
          </div>
        </div>
      )}
      <JobArtifactsList artifacts={job.artifacts} />
      <JobItemsChecklist items={job.items} artifacts={job.artifacts} />
      <JobCardActions job={job} busy={busy} onCancel={onCancel} onRetry={onRetry} onDelete={onDelete} onOpenProject={onOpenProject} />
    </article>
  );
}

function EmptyJobsView({ filterStatus }) {
  const copy = filterStatus === 'all'
    ? 'Batch TTS segment generation, subtitle voiceover batches, extraction, translation, and MP4 exports will appear here.'
    : `No ${filterStatus} batch jobs found.`;
  return (
    <div className="projects-empty" role="status">
      <Icon name="layers" className="empty-icon" />
      <p className="empty-title">No batch jobs</p>
      <p className="empty-description">{copy}</p>
    </div>
  );
}

function JobsListContent({ loading, jobs, filterStatus, busy, unavailableProjectIds, onCancel, onRetry, onDelete, onOpenProject }) {
  if (loading && jobs.length === 0) {
    return (
      <div className="projects-loading" role="status">
        <Blocks size={24} className="generate-spinner" />
        <span>Loading batch jobs…</span>
      </div>
    );
  }
  if (jobs.length === 0) return <EmptyJobsView filterStatus={filterStatus} />;
  return (
    <div className="jobs-list" role="list" aria-label="Batch jobs queue and history">
      {jobs.map(job => (
        <JobCard
          key={job.id}
          job={job}
          busy={busy}
          projectUnavailable={Boolean(job.projectId && unavailableProjectIds?.has(job.projectId))}
          onCancel={onCancel}
          onRetry={onRetry}
          onDelete={onDelete}
          onOpenProject={onOpenProject}
        />
      ))}
    </div>
  );
}

export { JobsListContent };
