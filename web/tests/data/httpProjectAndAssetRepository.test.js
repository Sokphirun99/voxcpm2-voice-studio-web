/**
 * @fileoverview Unit and integration tests for httpProjectRepository and httpAssetRepository.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpProjectRepository } from '../../src/data/httpProjectRepository.js';
import { createHttpAssetRepository } from '../../src/data/httpAssetRepository.js';
import { createSubtitleProjectSnapshot, createTtsProjectSnapshot } from '../../src/domain/projects.js';
import { ConflictError } from '../../src/domain/errors.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
  };
}

test('createHttpProjectRepository duplicateProject clones project online and falls back offline', async () => {
  const storage = createMemoryStorage();
  const projects = new Map([
    ['11111111-1111-4111-8111-111111111111', {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Original Project',
      type: 'tts',
      kind: 'tts',
      revision: 3,
      payload: { script: 'Hello' },
    }],
  ]);

  const onlineRepo = createHttpProjectRepository({
    fetchImpl: async (url, init = {}) => {
      if (url.includes('/duplicate') && init.method === 'POST') {
        const body = JSON.parse(init.body || '{}');
        const duplicated = {
          id: '22222222-2222-4222-8222-222222222222',
          title: body.title || 'Copy of Original Project',
          type: 'tts',
          kind: 'tts',
          revision: 1,
          payload: { script: 'Hello' },
        };
        return new Response(JSON.stringify({ data: { project: duplicated }, error: null, meta: {} }), {
          status: 201, headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    storage,
  });

  const duplicated = await onlineRepo.duplicateProject('11111111-1111-4111-8111-111111111111', { title: 'My Clone' });
  assert.equal(duplicated.project.title, 'My Clone');
  assert.equal(duplicated.project.revision, 1);

  // Test offline fallback
  const offlineRepo = createHttpProjectRepository({
    fetchImpl: async () => { throw new TypeError('offline'); },
    storage,
  });
  const offlineOriginal = await offlineRepo.saveProject(createTtsProjectSnapshot({ title: 'Offline Source', script: 'Demo' }));
  const offlineDuplicated = await offlineRepo.duplicateProject(offlineOriginal.project.id);
  assert.ok(offlineDuplicated.project.id);
  assert.notEqual(offlineDuplicated.project.id, offlineOriginal.project.id);
  assert.equal(offlineDuplicated.project.title, 'Copy of Offline Source');
  assert.equal(offlineDuplicated.project.localOnly, true);
});

test('createHttpProjectRepository restoreProject revives soft-deleted project', async () => {
  const storage = createMemoryStorage();
  let isRestored = false;

  const repo = createHttpProjectRepository({
    fetchImpl: async (url, init = {}) => {
      if (url.includes('/restore') && init.method === 'POST') {
        isRestored = true;
        const project = { id: '33333333-3333-4333-8333-333333333333', title: 'Restored', deletedAt: null, revision: 2 };
        return new Response(JSON.stringify({ data: { project, restored: true }, error: null, meta: {} }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    storage,
  });

  const res = await repo.restoreProject('33333333-3333-4333-8333-333333333333');
  assert.equal(isRestored, true);
  assert.equal(res.project.title, 'Restored');
  assert.equal(res.restored, true);
});

test('createHttpProjectRepository listProjects supports type, kind, and search query parameters', async () => {
  let requestedUrl = '';
  const repo = createHttpProjectRepository({
    fetchImpl: async url => {
      requestedUrl = url;
      return new Response(JSON.stringify({ data: { items: [] }, error: null, meta: { total: 0 } }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    },
    storage: createMemoryStorage(),
  });

  await repo.listProjects({ type: 'tts', status: 'draft', search: 'intro' });
  assert.ok(requestedUrl.includes('type=tts'));
  assert.ok(requestedUrl.includes('status=draft'));
  assert.ok(requestedUrl.includes('search=intro'));
});

test('createHttpAssetRepository uploads, fetches meta, streams binary, and deletes assets', async () => {
  const assets = new Map();
  const binaryPayload = new Uint8Array([1, 2, 3, 4, 5]);

  const repo = createHttpAssetRepository({
    fetchImpl: async (url, init = {}) => {
      if (url === '/api/v1/assets' && init.method === 'POST') {
        const id = '44444444-4444-4444-4444-444444444444';
        const asset = { id, fileName: 'voice.wav', mimeType: 'audio/wav', kind: 'audio', sizeBytes: 5 };
        assets.set(id, asset);
        return new Response(JSON.stringify({ data: { asset }, error: null, meta: {} }), {
          status: 201, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/assets/44444444-4444-4444-4444-444444444444' && (!init.method || init.method === 'GET')) {
        const asset = assets.get('44444444-4444-4444-4444-444444444444');
        return new Response(JSON.stringify({ data: { asset }, error: null, meta: {} }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/assets/44444444-4444-4444-4444-444444444444/binary' && (!init.method || init.method === 'GET')) {
        return new Response(binaryPayload, {
          status: 200, headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url.startsWith('/api/v1/assets') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ data: { items: Array.from(assets.values()) }, error: null, meta: { total: assets.size } }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/44444444-4444-4444-4444-444444444444') && init.method === 'DELETE') {
        assets.delete('44444444-4444-4444-4444-444444444444');
        return new Response(JSON.stringify({ data: { deleted: true, id: '44444444-4444-4444-4444-444444444444' }, error: null, meta: {} }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: null, error: { code: 'NOT_FOUND' }, meta: {} }), { status: 404 });
    },
  });

  const uploadResult = await repo.uploadAsset({
    bytes: binaryPayload,
    fileName: 'voice.wav',
    kind: 'audio',
    mimeType: 'audio/wav',
  });
  assert.equal(uploadResult.asset.id, '44444444-4444-4444-4444-444444444444');
  assert.equal(uploadResult.asset.fileName, 'voice.wav');

  const meta = await repo.getAssetMeta('44444444-4444-4444-4444-444444444444');
  assert.equal(meta.id, '44444444-4444-4444-4444-444444444444');

  const binary = await repo.getAssetBinary('44444444-4444-4444-4444-444444444444');
  assert.deepEqual(binary.bytes, binaryPayload);
  assert.equal(binary.mimeType, 'audio/wav');
  assert.ok(binary.meta);
  assert.equal(binary.meta.mimeType, 'audio/wav');

  const list = await repo.listAssets();
  assert.equal(list.items.length, 1);

  const del = await repo.deleteAsset('44444444-4444-4444-4444-444444444444');
  assert.equal(del.deleted, true);

  const missingMeta = await repo.getAssetMeta('non-existent');
  assert.equal(missingMeta, null);
});

test('createHttpProjectRepository preserves subtitle source asset references during save and reopen', async () => {
  const assetId = '77777777-7777-4777-8777-777777777777';
  const sourceAsset = {
    id: assetId,
    fileName: 'scene.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 1234,
    kind: 'video',
  };
  let persistedProject = null;
  const repo = createHttpProjectRepository({
    fetchImpl: async (url, init = {}) => {
      if (url.includes('/projects/') && init.method === 'PUT') {
        persistedProject = { ...JSON.parse(init.body), revision: 1 };
        return new Response(JSON.stringify({
          data: { project: persistedProject },
          error: null,
          meta: {},
        }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/projects/') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({
          data: { project: persistedProject },
          error: null,
          meta: {},
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected call: ${url}`);
    },
    storage: createMemoryStorage(),
  });

  const saved = await repo.saveProject(createSubtitleProjectSnapshot({
    title: 'Synthetic subtitles',
    videoFileName: sourceAsset.fileName,
    sourceAssetId: assetId,
    sourceAsset,
  }));
  const reopened = await repo.getProject(saved.project.id);

  assert.equal(persistedProject.sourceAssetId, assetId);
  assert.equal(saved.project.sourceAssetId, assetId);
  assert.equal(reopened.sourceAssetId, assetId);
});

test('getProject can require an authoritative response and rejects an offline cached snapshot', async () => {
  const id = '99999999-9999-4999-8999-999999999999';
  const storage = createMemoryStorage();
  const onlineRepo = createHttpProjectRepository({
    fetchImpl: async () => new Response(JSON.stringify({
      data: { project: { id, revision: 7, kind: 'tts', payload: { script: 'Remote latest' } } },
      error: null,
      meta: {},
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    storage,
  });
  const cached = await onlineRepo.getProject(id);
  assert.equal(cached.revision, 7);

  const offlineRepo = createHttpProjectRepository({
    fetchImpl: async () => { throw new TypeError('offline'); },
    storage,
  });
  assert.equal((await offlineRepo.getProject(id)).payload.script, 'Remote latest');
  await assert.rejects(
    () => offlineRepo.getProject(id, { requireAuthoritative: true }),
    /offline|unavailable|storage/i
  );
});

test('authoritative project writes reject offline fallback and missing server confirmation', async () => {
  const project = { kind: 'tts', title: 'Conflict copy', payload: { script: 'Local edits' } };
  const options = { requireAuthoritative: true };
  const storage = createMemoryStorage(new Map());
  const offline = createHttpProjectRepository({
    storage,
    fetchImpl: async () => { throw new TypeError('offline'); },
  });
  await assert.rejects(() => offline.createProject(project, options), /offline|unavailable/i);
  await assert.rejects(() => offline.saveProject(project, options), /offline|unavailable/i);
  const unconfirmed = createHttpProjectRepository({
    storage,
    fetchImpl: async () => Response.json({ data: {}, error: null, meta: {} }, { status: 201 }),
  });
  await assert.rejects(() => unconfirmed.createProject(project, options), /did not confirm/i);
  const confirmed = createHttpProjectRepository({
    storage,
    fetchImpl: async (_url, request) => Response.json({
      data: { project: { ...JSON.parse(request.body), revision: 1 } }, error: null, meta: {},
    }, { status: 201 }),
  });
  assert.equal((await confirmed.createProject(project, options)).project.revision, 1);
});

test('createHttpProjectRepository createProject uses POST /projects and enforces conflict handling', async () => {
  let postCalled = false;
  let postedBody = null;
  const storage = createMemoryStorage();

  const repo = createHttpProjectRepository({
    fetchImpl: async (url, init = {}) => {
      if (url.endsWith('/projects') && init.method === 'POST') {
        postCalled = true;
        postedBody = JSON.parse(init.body);
        return new Response(JSON.stringify({
          data: { project: { ...postedBody, id: '55555555-5555-4555-8555-555555555555', revision: 1 } },
          error: null,
          meta: {},
        }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected call: ${url}`);
    },
    storage,
  });

  const created = await repo.createProject({ type: 'tts', title: 'Brand New Script' });
  assert.equal(postCalled, true);
  assert.equal(created.project.id, '55555555-5555-4555-8555-555555555555');
  assert.equal(created.project.title, 'Brand New Script');
  assert.equal(created.isCreated, true);

  // Offline conflict check
  const offlineRepo = createHttpProjectRepository({
    fetchImpl: async () => { throw new TypeError('offline'); },
    storage,
  });
  await assert.rejects(
    async () => offlineRepo.createProject({ id: '55555555-5555-4555-8555-555555555555', type: 'tts', title: 'Colliding ID' }),
    error => error instanceof ConflictError
  );
});

test('createHttpProjectRepository saveProject and restoreProject offline enforce expectedRevision conflict', async () => {
  const storage = createMemoryStorage();
  const offlineRepo = createHttpProjectRepository({
    fetchImpl: async () => { throw new TypeError('offline'); },
    storage,
  });

  const initial = await offlineRepo.saveProject(createTtsProjectSnapshot({ title: 'Revision Controlled' }));
  assert.equal(initial.project.revision, 1);

  await assert.rejects(
    async () => offlineRepo.saveProject({ ...initial.project, title: 'Conflicting Update' }, { expectedRevision: 99 }),
    error => error instanceof ConflictError
  );

  await offlineRepo.deleteProject(initial.project.id);
  await assert.rejects(
    async () => offlineRepo.restoreProject(initial.project.id, { expectedRevision: 99 }),
    error => error instanceof ConflictError
  );
});

test('httpProjectRepository forwards sort and reports authoritative pagination metadata', async () => {
  let requestedUrl = '';
  const repo = createHttpProjectRepository({
    fetchImpl: async url => {
      requestedUrl = url;
      return new Response(JSON.stringify({
        data: { items: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Alpha' }] },
        error: null,
        meta: { total: 3 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
    storage: createMemoryStorage(),
  });

  const page = await repo.listProjects({ sort: 'title', limit: 1, offset: 1 });
  assert.ok(requestedUrl.includes('sort=title'));
  assert.equal(page.total, 3);
  assert.equal(page.hasMore, true);
  assert.equal(page.offline, false);
  assert.equal(page.authoritative, true);
});

test('httpProjectRepository marks offline cache results as incomplete and sorts deterministically', async () => {
  const storage = createMemoryStorage();
  const projects = {
    '22222222-2222-4222-8222-222222222222': {
      id: '22222222-2222-4222-8222-222222222222', title: 'Zebra', type: 'tts', updatedAt: '2026-12-01T12:00:00.000Z',
    },
    '11111111-1111-4111-8111-111111111111': {
      id: '11111111-1111-4111-8111-111111111111', title: 'Alpha', type: 'tts', updatedAt: '2026-12-01T12:00:00.000Z',
    },
    '33333333-3333-4333-8333-333333333333': {
      id: '33333333-3333-4333-8333-333333333333', title: 'Mango', type: 'tts', updatedAt: '2026-12-01T12:00:00.000Z',
    },
  };
  storage.setItem('voxcpm.projects.v1', JSON.stringify(projects));
  const repo = createHttpProjectRepository({
    fetchImpl: async () => { throw new TypeError('offline'); },
    storage,
  });

  const firstPage = await repo.listProjects({ sort: 'title', limit: 2, offset: 0 });
  assert.deepEqual(firstPage.items.map(project => project.title), ['Alpha', 'Mango']);
  assert.equal(firstPage.total, 3);
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.offline, true);
  assert.equal(firstPage.authoritative, false);

  const secondPage = await repo.listProjects({ sort: 'title', limit: 2, offset: 2 });
  assert.deepEqual(secondPage.items.map(project => project.title), ['Zebra']);
  assert.equal(secondPage.hasMore, false);
  assert.equal(secondPage.offline, true);
});

test('offline project repository rejects deleted writes, restores records, and keeps duplicated projects independent', async () => {
  const storage = createMemoryStorage();
  const repo = createHttpProjectRepository({
    fetchImpl: async () => { throw new TypeError('offline'); },
    storage,
  });

  const original = await repo.saveProject(createTtsProjectSnapshot({ title: 'Offline Original', script: 'សួស្តីដើម' }));
  assert.ok(original.project.id);
  assert.equal(original.project.localOnly, true);

  const duplicate = await repo.duplicateProject(original.project.id);
  assert.notEqual(duplicate.project.id, original.project.id);
  assert.equal(duplicate.project.revision, 1);
  assert.equal(duplicate.project.title, 'Copy of Offline Original');
  assert.equal(duplicate.project.workerSessionId, undefined);

  const { revision: _copyRevision, ...copySnapshot } = duplicate.project;
  const editedCopy = await repo.saveProject(
    { ...copySnapshot, title: 'Offline Copy Edited', payload: { ...copySnapshot.payload, script: 'Copy only' } },
    { expectedRevision: 1 }
  );
  assert.equal(editedCopy.project.revision, 2);

  const originalAfterCopyEdit = await repo.getProject(original.project.id);
  assert.equal(originalAfterCopyEdit.title, 'Offline Original');
  assert.equal(originalAfterCopyEdit.payload.script, 'សួស្តីដើម');

  assert.equal((await repo.deleteProject(duplicate.project.id, { expectedRevision: 2 })).deleted, true);
  const { revision: _deletedRevision, ...deletedSnapshot } = editedCopy.project;
  await assert.rejects(
    async () => repo.saveProject(
      { ...deletedSnapshot, title: 'Zombie Copy', payload: { ...deletedSnapshot.payload, script: 'resurrect' } },
      { expectedRevision: 2 }
    ),
    error => error instanceof ConflictError && error.code === 'PROJECT_DELETED'
  );

  const restored = await repo.restoreProject(duplicate.project.id);
  assert.equal(restored.project.deletedAt, null);
  assert.equal(restored.project.revision, 3);

  const savedAfterRestore = await repo.saveProject(
    { ...deletedSnapshot, title: 'Copy After Restore', payload: { ...deletedSnapshot.payload, script: 'restored' } },
    { expectedRevision: 3 }
  );
  assert.equal(savedAfterRestore.project.revision, 4);
  assert.equal((await repo.getProject(original.project.id)).title, 'Offline Original');
});
