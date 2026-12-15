/**
 * @fileoverview Navigation metadata for the existing, functional Voice Studio workspaces.
 * Future destinations are added only when they have a working view.
 */

export const WORKSPACE_GROUPS = Object.freeze([
  { id: 'start', label: 'Start' },
  { id: 'create', label: 'Create' },
  { id: 'library', label: 'Library' },
  { id: 'system', label: 'System' },
]);

export const WORKSPACES = Object.freeze([
  { id: 'home', label: 'Home', icon: 'home', group: 'start' },
  { id: 'tts', label: 'Text to speech', icon: 'square_pencil', group: 'create' },
  { id: 'subtitles', label: 'Video to subtitle', icon: 'subtitles', group: 'create' },
  { id: 'voices', label: 'My Voices', icon: 'person', group: 'library' },
  { id: 'projects', label: 'Projects', icon: 'folder', group: 'library' },
  { id: 'jobs', label: 'Batch Jobs', icon: 'layers', group: 'system' },
  { id: 'models', label: 'Models & Setup', icon: 'cpu', group: 'system' },
]);

export const DEFAULT_WORKSPACE_ID = 'home';

export function isWorkspaceId(id) {
  return WORKSPACES.some(workspace => workspace.id === id);
}

export function isMediaWorkspace(id) {
  return id === 'subtitles';
}

// Subtitle and dubbing projects share one mounted media editor and processing controller.
export function workspaceForProject(project) {
  const type = project?.type || (project?.kind === 'subtitle' ? 'subtitles' : 'tts');
  return type === 'tts' ? 'tts' : 'subtitles';
}
