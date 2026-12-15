import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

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
  const reset = [];
  return {
    loaded,
    active,
    activated,
    reset,
    ttsRef: {
      current: {
        autosave,
        loadProject: project => loaded.push(project.id),
        resetForNewProject: () => reset.push('tts'),
        hasWork: () => false,
        focusScript() {},
      },
    },
    subtitlesRef: {
      current: {
        autosave: null,
        loadProject: project => loaded.push(project.id),
        resetForNewProject: () => reset.push('subtitles'),
        hasWork: () => false,
      },
    },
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

test('project opening fetches the latest snapshot instead of trusting stale card details', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const loadedSnapshots = [];
    const refs = createProjectRefs(null);
    refs.ttsRef.current.loadProject = snapshot => loadedSnapshots.push(snapshot);
    const latest = {
      ...targetProject,
      revision: 5,
      payload: { script: 'Latest remote edits' },
    };

    const opened = await openWorkspaceProject({
      project: {
        ...targetProject,
        payload: { script: 'Stale project-card snapshot' },
      },
      repo: { getProject: async () => latest },
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
    });

    assert.equal(opened, true);
    assert.deepEqual(loadedSnapshots, [latest]);
    assert.deepEqual(refs.active, ['tts']);
    assert.deepEqual(refs.activated, [['target-project', 'tts']]);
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

test('overlapping project opens only activate the most recently requested project', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const refs = createProjectRefs({
      flush: async () => true,
      getChangeVersion: () => 0,
    });
    const gates = new Map();
    const transitionChanges = [];
    const repo = {
      getProject: id => new Promise(resolve => gates.set(id, resolve)),
    };
    const transitionRef = { current: 0 };
    const open = project => openWorkspaceProject({
      project: { id: project, type: 'tts' },
      repo,
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
      transitionRef,
      onTransitionChange: pending => transitionChanges.push(pending),
    });

    const firstOpen = open('first-project');
    const secondOpen = open('second-project');
    for (let attempt = 0; attempt < 10 && !gates.has('second-project'); attempt += 1) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.ok(gates.has('second-project'), 'the latest request should reach project loading');
    gates.get('second-project')({ id: 'second-project', type: 'tts', payload: { script: 'second' } });
    assert.equal(await secondOpen, true);
    assert.equal(await firstOpen, false);

    assert.deepEqual(refs.loaded, ['second-project']);
    assert.deepEqual(refs.active, ['tts']);
    assert.deepEqual(refs.activated, [['second-project', 'tts']]);
    assert.deepEqual(transitionChanges, [true, true, false]);
  });
});

test('project opening leaves the current editor intact if it changes while project details are loading', async () => {
  await withViteSsr(async vite => {
    const { openWorkspaceProject } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    let changeVersion = 0;
    let finishLoad;
    const refs = createProjectRefs({
      flush: async () => true,
      getChangeVersion: () => changeVersion,
    });
    const notices = [];
    const opening = openWorkspaceProject({
      project: { id: 'target-project', type: 'tts' },
      repo: { getProject: () => new Promise(resolve => { finishLoad = resolve; }) },
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      activateProject: refs.activateProject,
      onNotify: notice => notices.push(notice),
    });

    await new Promise(resolve => setImmediate(resolve));
    changeVersion += 1;
    finishLoad({ ...targetProject });

    assert.equal(await opening, false);
    assert.deepEqual(refs.loaded, []);
    assert.deepEqual(refs.active, []);
    assert.deepEqual(refs.activated, []);
    assert.match(notices[0]?.message || '', /changed|new edits/i);
  });
});

test('starting a new workspace saves and preserves media before resetting the editor', async () => {
  await withViteSsr(async vite => {
    const { startNewWorkspace } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const calls = [];
    const refs = createProjectRefs({
      isDirty: true,
      flush: async () => { calls.push('flush'); return true; },
    });
    refs.subtitlesRef.current.preserveRecoverableDraftForNewProject = async () => {
      calls.push('preserve-recoverable-draft');
      return true;
    };
    refs.subtitlesRef.current.preserveSourceMediaForNewProject = async () => {
      calls.push('preserve-source-media');
      return true;
    };
    refs.subtitlesRef.current.resetForNewProject = () => calls.push('reset');

    const started = await startNewWorkspace({
      workspace: 'subtitles',
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
    });

    assert.equal(started, true);
    assert.deepEqual(calls, ['preserve-recoverable-draft', 'preserve-source-media', 'flush', 'reset']);
    assert.deepEqual(refs.active, ['subtitles']);
  });
});

test('starting a new workspace never resets the editor when autosave or media preservation fails', async () => {
  await withViteSsr(async vite => {
    const { startNewWorkspace } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const refs = createProjectRefs({
      isDirty: true,
      flush: async () => false,
      hasUnsavedChanges: () => true,
    });
    const notices = [];
    let resetCount = 0;
    refs.ttsRef.current.resetForNewProject = () => { resetCount += 1; };

    const failedSave = await startNewWorkspace({
      workspace: 'tts',
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      onNotify: notice => notices.push(notice),
    });

    assert.equal(failedSave, false);
    assert.equal(resetCount, 0);
    assert.deepEqual(refs.active, []);
    assert.match(notices[0]?.message || '', /save/i);

    refs.ttsRef.current.autosave.flush = async () => true;
    refs.subtitlesRef.current.preserveSourceMediaForNewProject = async () => {
      throw new Error('Source media upload failed.');
    };
    const failedMedia = await startNewWorkspace({
      workspace: 'subtitles',
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
      onNotify: notice => notices.push(notice),
    });
    assert.equal(failedMedia, false);
    assert.equal(resetCount, 0);
    assert.deepEqual(refs.active, []);
    assert.match(notices.at(-1)?.message || '', /Source media upload failed/);
  });
});

test('a blank editor with only non-persistable option changes can start a new project', async () => {
  await withViteSsr(async vite => {
    const { startNewWorkspace } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    let flushCalls = 0;
    const refs = createProjectRefs({
      isDirty: true,
      hasUnsavedChanges: () => true,
      flush: async () => { flushCalls += 1; return false; },
    });
    refs.ttsRef.current.hasWork = () => false;
    refs.ttsRef.current.hasPersistableWork = () => false;

    const started = await startNewWorkspace({
      workspace: 'tts',
      ttsRef: refs.ttsRef,
      subtitlesRef: refs.subtitlesRef,
      setActiveWorkspace: refs.setActiveWorkspace,
    });

    assert.equal(started, true);
    assert.equal(flushCalls, 0);
    assert.deepEqual(refs.reset, ['tts']);
    assert.deepEqual(refs.active, ['tts']);
  });
});

test('new project confirmation is required for saved, unsaved, or recoverable work', async () => {
  await withViteSsr(async vite => {
    const { shouldConfirmNewWorkspace } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const ttsRef = { current: { hasWork: () => false } };
    const subtitlesRef = { current: { hasWork: () => true } };
    assert.equal(shouldConfirmNewWorkspace('tts', ttsRef, subtitlesRef), false);
    assert.equal(shouldConfirmNewWorkspace('subtitles', ttsRef, subtitlesRef), true);
    ttsRef.current.hasWork = () => true;
    assert.equal(shouldConfirmNewWorkspace('tts', ttsRef, subtitlesRef), true);
  });
});

test('subtitle source media is uploaded as a durable asset before starting a new project', async () => {
  await withViteSsr(async vite => {
    const { uploadSubtitleSourceMedia } = await vite.ssrLoadModule('/src/data/subtitleSourceMedia.js');
    let uploadRequest;
    const file = {
      name: 'scene.mp4',
      type: 'video/mp4',
      size: 3,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
    const sourceAsset = await uploadSubtitleSourceMedia({
      file,
      projectId: '33333333-3333-4333-8333-333333333333',
      assetRepository: {
        uploadAsset: async input => {
          uploadRequest = input;
          return {
            asset: {
              id: '44444444-4444-4444-8444-444444444444',
              fileName: input.fileName,
              mimeType: input.mimeType,
              sizeBytes: input.bytes.length,
              kind: input.kind,
            },
          };
        },
      },
    });

    assert.deepEqual([...uploadRequest.bytes], [1, 2, 3]);
    assert.equal(uploadRequest.kind, 'video');
    assert.equal(uploadRequest.projectId, '33333333-3333-4333-8333-333333333333');
    assert.equal(sourceAsset.id, '44444444-4444-4444-8444-444444444444');
    assert.equal(sourceAsset.fileName, 'scene.mp4');
    assert.equal(sourceAsset.kind, 'video');
  });
});

test('unchanged subtitle transitions flush without marking the project dirty', async () => {
  await withViteSsr(async vite => {
    const { useSubtitleSourceMediaPersistence } = await vite.ssrLoadModule('/src/presentation/hooks/useSubtitleSourceMediaPersistence.js');
    const stateRef = { current: {
      projectId: 'saved-project',
      videoFile: null,
      videoFileName: 'scene.mp4',
      sourceAssetId: 'saved-asset',
      sourceAsset: { id: 'saved-asset' },
      segments: [],
      exportHistory: [],
    } };
    let markDirtyCalls = 0;
    let flushCalls = 0;
    const autosaveRef = { current: {
      markDirty: () => { markDirtyCalls += 1; },
      flush: async () => { flushCalls += 1; return true; },
    } };
    let persistence;
    function Harness() {
      persistence = useSubtitleSourceMediaPersistence({
        stateRef,
        setState: update => { stateRef.current = typeof update === 'function' ? update(stateRef.current) : update; },
        sourceMediaEpochRef: { current: 0 },
        autosaveRef,
        services: {},
      });
      return null;
    }
    renderToString(createElement(Harness));

    assert.equal(await persistence.prepareMediaReplacement(), true);
    assert.equal(await persistence.prepareForProjectTransition(), true);
    assert.equal(markDirtyCalls, 0, 'a clean transition must not schedule a new save or revision');
    assert.equal(flushCalls, 2, 'both safety gates still flush any independently pending edits');
  });
});

test('ordinary project opening persists subtitle source media before flushing and replacing the editor', async () => {
  await withViteSsr(async vite => {
    const { flushWorkspaceBeforeProjectSwitch } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    const events = [];
    const subtitlesRef = {
      current: {
        hasPersistableWork: () => true,
        prepareForProjectTransition: async () => {
          events.push('persist-source-and-project');
          return true;
        },
        autosave: {
          isDirty: true,
          hasUnsavedChanges: () => true,
          flush: async () => {
            events.push('flush-autosave');
            return true;
          },
        },
      },
    };

    const result = await flushWorkspaceBeforeProjectSwitch(
      { current: { hasPersistableWork: () => false } },
      subtitlesRef
    );

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(events, ['persist-source-and-project', 'flush-autosave']);
  });
});

test('failed source-media preservation blocks project opening before autosave flush', async () => {
  await withViteSsr(async vite => {
    const { flushWorkspaceBeforeProjectSwitch } = await vite.ssrLoadModule('/src/presentation/components/Studio.jsx');
    let flushCalls = 0;
    const result = await flushWorkspaceBeforeProjectSwitch(
      { current: { hasPersistableWork: () => false } },
      {
        current: {
          hasPersistableWork: () => true,
          prepareForProjectTransition: async () => false,
          autosave: {
            isDirty: true,
            hasUnsavedChanges: () => true,
            flush: async () => {
              flushCalls += 1;
              return true;
            },
          },
        },
      }
    );

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'save-failed');
    assert.equal(flushCalls, 0);
  });
});

test('recoverable drafts are copied with their linked assets before the original backup is cleared', async () => {
  await withViteSsr(async vite => {
    const { saveRecoverableDraftCopy } = await vite.ssrLoadModule('/src/presentation/hooks/useProjectRecovery.js');
    const sourceAssetId = '55555555-5555-4555-8555-555555555555';
    const takeAssetId = '66666666-6666-4666-8666-666666666666';
    const draft = {
      projectId: '77777777-7777-4777-8777-777777777777',
      workspace: 'subtitles',
      snapshot: {
        id: '77777777-7777-4777-8777-777777777777',
        kind: 'subtitle',
        title: 'Existing subtitle project',
        sourceAssetId,
        sourceAsset: { id: sourceAssetId, fileName: 'scene.mp4', kind: 'video', mimeType: 'video/mp4', sizeBytes: 3 },
        segments: [{ id: 'cue-1', start: 0, end: 1, text: 'Voice', takes: [{ id: 'take-1', audioAssetId: takeAssetId, duration: 1 }] }],
        payload: { videoFileName: 'scene.mp4' },
      },
    };
    let copiedSnapshot = null;
    const saved = await saveRecoverableDraftCopy({
      draft,
      projectRepository: {
        createProject: async snapshot => {
          copiedSnapshot = snapshot;
          return { project: { id: '88888888-8888-4888-8888-888888888888' } };
        },
      },
    });

    assert.equal(saved.id, '88888888-8888-4888-8888-888888888888');
    assert.equal(copiedSnapshot.id, '');
    assert.match(copiedSnapshot.title, /^Recovered draft - Existing subtitle project$/);
    assert.equal(copiedSnapshot.sourceAssetId, sourceAssetId);
    assert.equal(copiedSnapshot.segments[0].takes[0].audioAssetId, takeAssetId);
    assert.equal(draft.snapshot.id, '77777777-7777-4777-8777-777777777777', 'preservation must not mutate the recoverable source');
  });
});
