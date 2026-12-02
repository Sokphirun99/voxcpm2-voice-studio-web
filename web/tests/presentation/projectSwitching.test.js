import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function withViteSsr(run) {
  const vite = await createServer({
    root: WEB_ROOT,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    return await run(vite);
  } finally {
    await vite.close();
  }
}

function createProjectRefs(autosave) {
  const loaded = [];
  const active = [];
  const activated = [];
  return {
    loaded,
    active,
    activated,
    ttsRef: { current: { autosave, loadProject: project => loaded.push(project.id), focusScript() {} } },
    subtitlesRef: { current: { autosave: null, loadProject: project => loaded.push(project.id) } },
    setActiveWorkspace: id => active.push(id),
    activateProject: (...args) => activated.push(args),
  };
}

const targetProject = {
  id: 'target-project',
  type: 'tts',
  revision: 3,
  payload: { script: 'The project to open' },
};

test('project switching does not load or activate a target when the current save fails', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    assert.equal(typeof openWorkspaceProject, 'function');
    const refs = createProjectRefs({
      isDirty: true,
      flush: async () => false,
      hasUnsavedChanges: () => true,
    });
    const notices = [];

    const opened = await openWorkspaceProject({
      project: targetProject,
      repo: null,
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
      onNotify: notice => notices.push(notice),
    });

    assert.equal(opened, false);
    assert.deepEqual(refs.loaded, []);
    assert.deepEqual(refs.active, []);
    assert.deepEqual(refs.activated, []);
    assert.match(notices[0]?.message || '', /save/i);
  });
});

test('project switching does not activate a partial project when loading its details fails', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const refs = createProjectRefs(null);
    const notices = [];

    const opened = await openWorkspaceProject({
      project: { id: 'unavailable-project', type: 'tts' },
      repo: { getProject: async () => { throw new Error('Storage unavailable.'); } },
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
      onNotify: notice => notices.push(notice),
    });

    assert.equal(opened, false);
    assert.deepEqual(refs.loaded, []);
    assert.deepEqual(refs.active, []);
    assert.deepEqual(refs.activated, []);
    assert.match(notices[0]?.message || '', /Storage unavailable/);
  });
});

test('project switching waits for an in-flight save before replacing the editor', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    let finishSave;
    const saveGate = new Promise(resolve => { finishSave = resolve; });
    const refs = createProjectRefs({
      isSaving: true,
      flush: () => saveGate,
      hasUnsavedChanges: () => true,
    });

    const opening = openWorkspaceProject({
      project: targetProject,
      repo: null,
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
    });
    await Promise.resolve();
    assert.deepEqual(refs.loaded, [], 'the target must not replace the editor while persistence is pending');
    assert.deepEqual(refs.active, []);

    finishSave(true);
    const opened = await opening;

    assert.equal(opened, true);
    assert.deepEqual(refs.loaded, ['target-project']);
    assert.deepEqual(refs.active, ['tts']);
    assert.deepEqual(refs.activated, [['target-project', 'tts']]);
  });
});

test('revision conflicts block project switching and keep the current editor active', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    let flushCalls = 0;
    const refs = createProjectRefs({
      isConflict: true,
      isError: true,
      flush: async () => { flushCalls += 1; return false; },
      hasUnsavedChanges: () => true,
    });
    const notices = [];

    const opened = await openWorkspaceProject({
      project: targetProject,
      repo: null,
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
      onNotify: notice => notices.push(notice),
    });

    assert.equal(opened, false);
    assert.equal(flushCalls, 0, 'do not auto-retry a conflict during project switching');
    assert.deepEqual(refs.loaded, []);
    assert.deepEqual(refs.active, []);
    assert.match(notices[0]?.message || '', /conflict/i);
  });
});
