import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { DEFAULT_WORKSPACE_ID, isMediaWorkspace, isWorkspaceId, workspaceForProject, WORKSPACES, WORKSPACE_GROUPS } from '../../src/presentation/workspaceRegistry.js';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('navigation groups contain only implemented workspaces with unique stable IDs', () => {
  assert.equal(DEFAULT_WORKSPACE_ID, 'projects');
  assert.deepEqual(WORKSPACE_GROUPS.map(group => group.id), ['create', 'library', 'system']);
  assert.deepEqual(WORKSPACES.map(workspace => workspace.id), ['tts', 'subtitles', 'projects', 'jobs', 'models']);
  assert.equal(new Set(WORKSPACES.map(workspace => workspace.id)).size, WORKSPACES.length);
  assert.ok(WORKSPACES.every(workspace => WORKSPACE_GROUPS.some(group => group.id === workspace.group)));
  assert.ok(WORKSPACES.every(workspace => isWorkspaceId(workspace.id)));
  assert.equal(isWorkspaceId('home'), false);
  assert.equal(isWorkspaceId('translation'), false);
  assert.equal(isWorkspaceId('dubbing'), false);
  assert.equal(isMediaWorkspace('subtitles'), true);
  assert.equal(isMediaWorkspace('tts'), false);
});

test('reopened TTS, subtitle and dubbing projects use the existing mounted controllers', () => {
  assert.equal(workspaceForProject({ type: 'tts' }), 'tts');
  assert.equal(workspaceForProject({ type: 'subtitles' }), 'subtitles');
  assert.equal(workspaceForProject({ type: 'dubbing' }), 'subtitles');
  assert.equal(workspaceForProject({ kind: 'subtitle' }), 'subtitles');
  assert.equal(workspaceForProject({ kind: 'tts' }), 'tts');
});

test('grouped navigation preserves active state and job count without presenting unfinished destinations', async () => {
  const vite = await createServer({
    root: WEB_ROOT,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { Sidebar } = await vite.ssrLoadModule('/src/presentation/components/Sidebar.jsx');
    const html = renderToStaticMarkup(
      React.createElement(Sidebar, { activeWorkspace: 'jobs', jobsBadgeCount: 3, onSelectWorkspace: () => {} })
    );
    for (const group of WORKSPACE_GROUPS) assert.match(html, new RegExp(`aria-label="${group.label}"`));
    for (const workspace of WORKSPACES) assert.match(html, new RegExp(`id="nav-${workspace.id}"`));
    assert.match(html, /id="nav-jobs"[^>]*aria-current="page"/);
    assert.match(html, /3 pending or interrupted/);
    assert.doesNotMatch(html, /id="nav-(home|translation|dubbing|voices)"/);
  } finally {
    await vite.close();
  }
});
