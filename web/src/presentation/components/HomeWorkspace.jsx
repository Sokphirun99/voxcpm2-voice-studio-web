/**
 * @fileoverview Home landing workspace for the two supported creation workflows and recent projects.
 */

import React, { useState } from 'react';
import { SCRIPT_SAMPLES } from '../../domain/scriptSamples.js';
import {
  PROJECT_TYPE_LABELS,
  formatProjectTimestamp,
  resolveProjectTitle,
  resolveProjectType,
  selectRecentProjects,
} from '../hooks/useProjects.js';
import { Icon } from './Icon.jsx';

function CreationCard({ id, icon, title, description, onClick }) {
  return (
    <button type="button" id={id} className="home-create-card" onClick={onClick}>
      <span className="home-create-icon" aria-hidden="true"><Icon name={icon} /></span>
      <span className="home-create-copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </span>
      <Icon name="chevron_down" className="home-create-arrow" />
    </button>
  );
}

function RecentProjectButton({ project, onOpenProject }) {
  const title = resolveProjectTitle(project);
  const type = resolveProjectType(project);
  const typeLabel = PROJECT_TYPE_LABELS[type] || 'Project';
  const icon = type === 'tts' ? 'square_pencil' : type === 'dubbing' ? 'waveform' : 'subtitles';
  return (
    <button
      type="button"
      className="home-recent-project"
      id={`home-open-project-${project.id}`}
      aria-label={`Open ${title}`}
      onClick={() => onOpenProject?.(project)}
    >
      <span className="home-recent-icon" aria-hidden="true"><Icon name={icon} /></span>
      <span className="home-recent-copy">
        <strong>{title}</strong>
        <span>{typeLabel} · {formatProjectTimestamp(project.updatedAt)}</span>
      </span>
      <span className="home-recent-open">Open</span>
    </button>
  );
}

function ReadinessCard({ readiness, onSelectModels }) {
  if (!readiness) return null;
  const isReady = readiness.status === 'offline_ready';
  return (
    <section className="home-support-card home-readiness-card" aria-labelledby="home-readiness-title">
      <div className="home-support-heading">
        <Icon name={isReady ? 'check_circle' : 'alert_circle'} />
        <h2 id="home-readiness-title">Local setup</h2>
      </div>
      <p className="home-readiness-label" role="status" aria-live="polite">{readiness.label || 'Checking local services'}</p>
      <p>{readiness.description || 'Check local models and services before generating.'}</p>
      <button type="button" className="button subtle-button" id="home-open-setup" onClick={onSelectModels}>
        Check setup
      </button>
    </section>
  );
}

/**
 * Presents the two top-level creation workflows, project resume paths, and optional onboarding.
 * Inputs: project list state, readiness, navigation callbacks, and guarded sample insertion.
 * Side effects: invokes callbacks only; does not create or mutate projects itself.
 */
export function HomeWorkspace({
  hidden = false,
  projects = [],
  projectsLoaded = false,
  projectsLoading = false,
  projectsOffline = false,
  projectsError = null,
  lastActiveProjectId = '',
  readiness = null,
  onCreateAudio,
  onCreateSubtitles,
  onInsertSample,
  onOpenProject,
  onResumeLastProject,
  onOpenProjects,
  onSelectModels,
} = {}) {
  const [sampleFeedback, setSampleFeedback] = useState('');
  const recentProjects = selectRecentProjects(projects);
  const lastActiveIsInRecents = recentProjects.some(project => project.id === lastActiveProjectId);

  const insertSample = (language, text) => {
    const inserted = onInsertSample?.(SCRIPT_SAMPLES[text]);
    setSampleFeedback(inserted
      ? `${language} sample added to a new, empty audio draft.`
      : 'Audio samples are added only when the workspace is empty and ready. Existing or recovering work is kept.');
  };

  return (
    <section className="workspace-panel home-workspace" hidden={hidden} aria-labelledby="home-title">
      <div className="home-layout">
        <header className="home-intro">
          <p className="home-kicker">VOICE STUDIO</p>
          <h1 id="home-title">What would you like to create?</h1>
          <p>Start a new audio or subtitle project, or continue saved work from Recent projects. {!projectsOffline && !projectsError && 'Existing work is saved before you start another project.'}</p>
        </header>

        <section className="home-start-section" aria-labelledby="home-start-title">
          <h2 id="home-start-title">Start a new project</h2>
          <div className="home-create-grid" role="group" aria-label="Start a new project">
            <CreationCard
              id="home-create-audio"
              icon="square_pencil"
              title="Create audio"
              description="Open the audio editor for a new draft."
              onClick={onCreateAudio}
            />
            <CreationCard
              id="home-create-subtitles"
              icon="subtitles"
              title="Create subtitles"
              description="Open a new subtitle draft and import media."
              onClick={onCreateSubtitles}
            />
          </div>
        </section>

        <div className="home-lower-grid">
          <section className="home-support-card home-recent-card" aria-labelledby="home-recent-title">
            <header className="home-section-heading">
              <div>
                <p className="home-kicker">CONTINUE EXISTING WORK</p>
                <h2 id="home-recent-title">Recent projects</h2>
              </div>
              <button type="button" className="button subtle-button" id="home-open-projects" onClick={onOpenProjects}>
                All projects
              </button>
            </header>

            {lastActiveProjectId && !lastActiveIsInRecents && (
              <button type="button" className="home-resume-project" id="home-resume-last-project" onClick={onResumeLastProject}>
                <Icon name="refresh" />
                <span>Resume your last project</span>
              </button>
            )}

            {projectsLoading && recentProjects.length > 0 && (
              <p className="home-inline-status" role="status">Updating recent projects…</p>
            )}
            {projectsOffline && !projectsError && (
              <p className="home-inline-status" role="status">
                {recentProjects.length ? 'Showing cached projects. Open Projects to retry.' : 'No cached projects. Open Projects to retry loading saved work.'}
              </p>
            )}
            {projectsError && (
              <p className="home-inline-error" role="alert">
                Recent projects could not be loaded. You can still start either workflow or open Projects.
              </p>
            )}
            {recentProjects.length > 0 ? (
              <ul className="home-recent-list" aria-label="Recent projects">
                {recentProjects.map(project => (
                  <li key={project.id}>
                    <RecentProjectButton project={project} onOpenProject={onOpenProject} />
                  </li>
                ))}
              </ul>
            ) : projectsLoading || !projectsLoaded ? (
              <p className="home-empty-status" role="status">Loading recent projects…</p>
            ) : projectsError ? (
              <p className="home-empty-status">Open Projects to retry loading your work.</p>
            ) : projectsOffline ? null : (
              <div className="home-empty-state">
                <Icon name="folder" />
                <p>No recent projects are available. Start with audio or subtitles; saved work will appear here.</p>
              </div>
            )}
          </section>

          <div className="home-side-support">
            <ReadinessCard readiness={readiness} onSelectModels={onSelectModels} />
            <section className="home-support-card home-sample-card" aria-labelledby="home-sample-title">
              <div className="home-support-heading">
                <Icon name="text_quote" />
                <h2 id="home-sample-title">Try sample text</h2>
              </div>
              <p>Samples are optional and are never inserted over existing audio work.</p>
              <div className="home-sample-actions">
                <button type="button" className="button subtle-button" id="home-sample-khmer"
                  onClick={() => insertSample('Khmer', 'km')}>
                  Khmer sample
                </button>
                <button type="button" className="button subtle-button" id="home-sample-english"
                  onClick={() => insertSample('English', 'en')}>
                  English sample
                </button>
              </div>
              {sampleFeedback && <p className="home-sample-feedback" role="status">{sampleFeedback}</p>}
            </section>
            <details className="home-support-card home-guide">
              <summary>How to get started</summary>
              <ol>
                <li>Create audio from a written script, or create subtitles from a media file.</li>
                <li>Review your work in the editor before generating or exporting.</li>
                <li>Find saved work later in Projects.</li>
              </ol>
            </details>
          </div>
        </div>
      </div>
    </section>
  );
}
