import test from 'node:test';
import assert from 'node:assert/strict';
import { createDockerVoiceAnchorRepository } from '../../src/data/httpAudioRepository.js';
import { createHttpAudioMaster } from '../../src/data/httpAudioMaster.js';
import { createHttpProjectRepository } from '../../src/data/httpProjectRepository.js';
import { createHttpSynthesisCache, pureSha256Hex } from '../../src/data/httpSynthesisCache.js';
import { createHttpVoiceRepository } from '../../src/data/httpVoiceRepository.js';
import { StorageError } from '../../src/domain/errors.js';
import { createSubtitleProjectSnapshot } from '../../src/domain/projects.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
  };
}

test('createDockerVoiceAnchorRepository migrates local anchors once, syncs audio, and propagates delete', async () => {
  const localMap = new Map([
    ['char-nisa', { characterId: 'char-nisa', label: 'Nisa', source: 'generated', fileName: 'nisa.wav', mimeType: 'audio/wav', promptText: 'សួស្តី', exactClone: true, seed: 555, blob: new Blob(['RIFFlegacy']) }],
  ]);
  const localRepo = {
    loadAllAnchors: async () => Object.fromEntries(localMap.entries()),
    saveAnchor: async (id, rec) => localMap.set(id, rec),
    deleteAnchor: async id => localMap.delete(id),
  };
  const storage = createMemoryStorage();
  const remoteAnchors = new Map([
    ['char-malis', { characterId: 'char-malis', label: 'Malis', source: 'upload', fileName: 'malis.wav', mimeType: 'audio/wav', promptText: 'Hello', exactClone: true, updated_at: '2026-11-17T00:00:00Z', audioUrl: '/api/v1/anchors/char-malis/audio' }],
  ]);
  const remoteBytes = new Map([['char-malis', new Uint8Array([0x52, 0x49, 0x46, 0x46])]]);

  const fetchImpl = async (url, init = {}) => {
    if (url.startsWith('/api/v1/anchors?') && (!init.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ data: { items: Array.from(remoteAnchors.values()) }, error: null, meta: { hasMore: false } }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/v1/anchors/char-malis/audio') {
      return new Response(remoteBytes.get('char-malis'), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    }
    if (url === '/api/v1/anchors/char-nisa' && init.method === 'PUT') {
      const meta = JSON.parse(init.body.get('metadata'));
      const audio = init.body.get('audio');
      remoteAnchors.set('char-nisa', { characterId: 'char-nisa', ...meta, audioUrl: '/api/v1/anchors/char-nisa/audio' });
      remoteBytes.set('char-nisa', new Uint8Array(await audio.arrayBuffer()));
      return new Response(JSON.stringify({ data: { anchor: remoteAnchors.get('char-nisa') }, error: null, meta: {} }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/v1/anchors/char-nisa' && init.method === 'DELETE') {
      remoteAnchors.delete('char-nisa');
      remoteBytes.delete('char-nisa');
      return new Response(JSON.stringify({ data: { deleted: true }, error: null, meta: {} }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch: ${init.method || 'GET'} ${url}`);
  };

  const repo = createDockerVoiceAnchorRepository({ localRepository: localRepo, fetchImpl, storage });
  const loaded = await repo.loadAllAnchors();
  assert.ok(loaded['char-malis'].blob instanceof Blob);
  assert.ok(loaded['char-nisa'].blob instanceof Blob);
  assert.equal(loaded['char-nisa'].seed, 555);
  assert.equal(remoteAnchors.get('char-nisa').seed, 555);
  assert.equal(remoteAnchors.has('char-nisa'), true);

  // Reset deletes both remote & local; reload after migration flag does not resurrect stale IndexedDB copy
  await repo.deleteAnchor('char-nisa');
  assert.equal(remoteAnchors.has('char-nisa'), false);
  localMap.set('char-nisa', { characterId: 'char-nisa', blob: new Blob(['RIFFstale']) });
  const reloaded = await repo.loadAllAnchors();
  assert.equal(Boolean(reloaded['char-nisa']), false);
  assert.equal(localMap.has('char-nisa'), false);
});

test('createDockerVoiceAnchorRepository falls back to IndexedDB read when backend offline and fails loudly on bad save', async () => {
  const localRepo = {
    loadAllAnchors: async () => ({ 'char-nisa': { characterId: 'char-nisa', blob: new Blob(['RIFF']) } }),
    saveAnchor: async () => {},
    deleteAnchor: async () => {},
  };
  const offlineRepo = createDockerVoiceAnchorRepository({
    localRepository: localRepo,
    fetchImpl: async () => { throw new TypeError('connect ECONNREFUSED'); },
    storage: createMemoryStorage(),
  });
  const anchors = await offlineRepo.loadAllAnchors();
  assert.ok(anchors['char-nisa']);

  const rejectingRepo = createDockerVoiceAnchorRepository({
    localRepository: localRepo,
    fetchImpl: async () => new Response(JSON.stringify({ data: null, error: { code: 'INVALID_WAV', message: 'Invalid audio file' } }), {
      status: 422, headers: { 'Content-Type': 'application/json' },
    }),
    storage: createMemoryStorage(),
  });
  await assert.rejects(() => rejectingRepo.saveAnchor('char-nisa', { blob: new Blob(['RIFF']) }), StorageError);
});

test('createHttpVoiceRepository syncs local custom characters up to backend and supports CRUD', async () => {
  const remote = new Map();
  const repo = createHttpVoiceRepository({
    fetchImpl: async (url, init = {}) => {
      if (url.startsWith('/api/v1/characters?') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ data: { items: Array.from(remote.values()) }, error: null, meta: { hasMore: false } }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/v1/characters/') && init.method === 'PUT') {
        const entry = JSON.parse(init.body);
        remote.set(entry.id, entry);
        return new Response(JSON.stringify({ data: { character: entry }, error: null, meta: {} }), {
          status: 201, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/v1/characters/') && init.method === 'DELETE') {
        remote.delete(decodeURIComponent(url.split('/').pop()));
        return new Response(JSON.stringify({ data: { deleted: true }, error: null, meta: {} }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected call: ${url}`);
    },
  });

  const merged = await repo.syncWithLocal([
    { id: 'char-local-1', name: 'Dara Video', category: 'male', description: 'Warm host voice' },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(remote.has('char-local-1'), true);
  await repo.deleteRemoteEntry('char-local-1');
  assert.equal(remote.has('char-local-1'), false);
});

test('createHttpProjectRepository forwards recoverable-project queries for complete voice reference checks', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const seenUrls = [];
  const repository = createHttpProjectRepository({
    storage: null,
    fetchImpl: async url => {
      seenUrls.push(url);
      if (url === '/api/v1/projects?limit=200&offset=0&includeDeleted=true') {
        return new Response(JSON.stringify({
          data: { items: [{ id: projectId, title: 'Recoverable project' }] },
          error: null,
          meta: { total: 1, limit: 200, offset: 0, hasMore: false },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === `/api/v1/projects/${projectId}?includeDeleted=true`) {
        return new Response(JSON.stringify({
          data: { project: { id: projectId, title: 'Recoverable project', deletedAt: '2026-12-01T00:00:00.000Z', payload: { voiceId: 'char-pisey' } } },
          error: null,
          meta: {},
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const page = await repository.listProjects({ limit: 200, offset: 0, includeDeleted: true });
  const project = await repository.getProject(projectId, { includeDeleted: true });
  assert.equal(page.items[0].id, projectId);
  assert.equal(project.payload.voiceId, 'char-pisey');
  assert.equal(project.deletedAt !== null, true);
  assert.deepEqual(seenUrls, [
    '/api/v1/projects?limit=200&offset=0&includeDeleted=true',
    `/api/v1/projects/${projectId}?includeDeleted=true`,
  ]);
});

test('strict voice-reference inventory rejects offline storage without breaking cached offline browsing', async () => {
  const offlineProject = {
    id: 'local-offline',
    title: 'Offline draft',
    kind: 'tts',
    payload: { voiceId: 'char-pisey' },
    localOnly: true,
    deletedAt: null,
  };
  const storage = createMemoryStorage();
  storage.setItem('voxcpm.projects.v1', JSON.stringify({ [offlineProject.id]: offlineProject }));
  const repository = createHttpProjectRepository({
    storage,
    fetchImpl: async () => { throw new TypeError('network offline'); },
  });

  assert.equal((await repository.listProjects()).items[0].id, offlineProject.id);
  await assert.rejects(repository.loadProjectReferenceInventory(), /Backend voice storage is unreachable/);
});

test('strict voice-reference inventory requires readable local storage and rejects incomplete local caches', async () => {
  const withoutStorage = createHttpProjectRepository({ storage: null, fetchImpl: async () => { throw new Error('should not fetch'); } });
  await assert.rejects(withoutStorage.loadProjectReferenceInventory(), /Local project storage is unavailable/);

  const corruptStorage = createMemoryStorage();
  corruptStorage.setItem('voxcpm.projects.v1', '{not-json');
  const repository = createHttpProjectRepository({
    storage: corruptStorage,
    fetchImpl: async () => { throw new Error('should not fetch'); },
  });
  await assert.rejects(repository.loadProjectReferenceInventory(), /unreadable project inventory/);
});

test('strict voice-reference inventory validates active server and local-only pagination', async () => {
  const remoteIds = Array.from({ length: 201 }, (_, index) => (
    `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
  ));
  const remoteSummaries = remoteIds.map(id => ({ id, title: `Project ${id}` }));
  const localOnly = [
    {
      id: 'local-only-active',
      title: 'Offline TTS',
      payload: { voiceId: 'char-other' },
      localOnly: true,
      deletedAt: null,
    },
    {
      id: 'local-only-deleted',
      title: 'Deleted offline subtitle',
      payload: { segments: [{ characterId: 'char-pisey' }] },
      localOnly: true,
      deletedAt: '2026-12-01T00:00:00.000Z',
    },
  ];
  const storage = createMemoryStorage();
  storage.setItem('voxcpm.projects.v1', JSON.stringify(Object.fromEntries(localOnly.map(project => [project.id, project]))));
  const pageUrls = [];
  const detailUrls = [];
  const detailIds = [];
  const repository = createHttpProjectRepository({
    storage,
    fetchImpl: async rawUrl => {
      const url = new URL(rawUrl, 'http://voice-studio.test');
      if (url.pathname === '/api/v1/projects') {
        const offset = Number(url.searchParams.get('offset'));
        pageUrls.push(url.pathname + url.search);
        const items = remoteSummaries.slice(offset, offset + 200);
        return new Response(JSON.stringify({
          data: { items },
          error: null,
          meta: { total: remoteSummaries.length, limit: 200, offset, hasMore: offset + items.length < remoteSummaries.length },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const id = decodeURIComponent(url.pathname.split('/').at(-1));
      detailIds.push(id);
      detailUrls.push(url.pathname + url.search);
      return new Response(JSON.stringify({
        data: {
          project: {
            id,
            title: `Project ${id}`,
            deletedAt: null,
            payload: { voiceId: id === remoteIds[200] ? 'char-pisey' : 'char-other' },
          },
        },
        error: null,
        meta: {},
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  const inventory = await repository.loadProjectReferenceInventory();
  assert.equal(inventory.length, 202);
  assert.deepEqual(pageUrls, [
    '/api/v1/projects?limit=200&offset=0',
    '/api/v1/projects?limit=200&offset=200',
  ]);
  assert.equal(detailIds.length, 201);
  assert.equal(inventory.some(project => project.id === 'local-only-active'), true);
  assert.equal(inventory.some(project => project.id === 'local-only-deleted'), false);
  assert.equal(inventory.find(project => project.id === remoteIds[200]).deletedAt, null);
  assert.ok(detailUrls.every(url => !url.includes('includeDeleted')));
});

test('strict voice-reference inventory keeps paired remote and local-only snapshots for verification', async () => {
  const projectId = '20000000-0000-4000-8000-000000000001';
  const localCopy = {
    id: projectId,
    title: 'Offline project copy',
    payload: { voiceId: 'char-local' },
    localOnly: true,
    deletedAt: null,
  };
  const storage = createMemoryStorage();
  storage.setItem('voxcpm.projects.v1', JSON.stringify({ [projectId]: localCopy }));
  const repository = createHttpProjectRepository({
    storage,
    fetchImpl: async rawUrl => {
      const url = new URL(rawUrl, 'http://voice-studio.test');
      if (url.pathname === '/api/v1/projects') {
        return new Response(JSON.stringify({
          data: { items: [{ id: projectId, title: 'Server project' }] },
          error: null,
          meta: { total: 1, limit: 200, offset: 0, hasMore: false },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        data: { project: { id: projectId, title: 'Server project', payload: { voiceId: 'char-remote' } } },
        error: null,
        meta: {},
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  const inventory = await repository.loadProjectReferenceInventory();
  assert.equal(inventory.length, 2);
  assert.equal(inventory.find(project => project.localOnly === false).payload.voiceId, 'char-remote');
  assert.equal(inventory.find(project => project.localOnly === true).payload.voiceId, 'char-local');
});

test('strict voice-reference inventory fails closed on misleading pagination and detail verification failures', async () => {
  const storage = createMemoryStorage();
  const paginationRepository = createHttpProjectRepository({
    storage,
    fetchImpl: async () => new Response(JSON.stringify({
      data: { items: [{ id: 'project-1' }] },
      error: null,
      meta: { total: 2, limit: 200, offset: 0, hasMore: false },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  });
  await assert.rejects(paginationRepository.loadProjectReferenceInventory(), /incomplete project page/);

  const cached = {
    id: 'project-1',
    title: 'Cached offline project',
    payload: { voiceId: 'char-pisey' },
    localOnly: false,
  };
  storage.setItem('voxcpm.projects.v1', JSON.stringify({ [cached.id]: cached }));
  const detailFailureRepository = createHttpProjectRepository({
    storage,
    fetchImpl: async rawUrl => {
      const url = new URL(rawUrl, 'http://voice-studio.test');
      if (url.pathname === '/api/v1/projects') {
        return new Response(JSON.stringify({
          data: { items: [{ id: cached.id }] },
          error: null,
          meta: { total: 1, limit: 200, offset: 0, hasMore: false },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new TypeError('network lost after listing');
    },
  });
  await assert.rejects(detailFailureRepository.loadProjectReferenceInventory(), /Backend voice storage is unreachable/);
});

test('createDockerVoiceAnchorRepository normalizes legacy octet-stream MIME and retries failed migrations', async () => {
  const localMap = new Map([
    ['char-nisa', {
      characterId: 'char-nisa',
      label: 'Nisa',
      source: 'generated',
      fileName: 'nisa.wav',
      mimeType: 'application/octet-stream',
      blob: new Blob(['RIFFlegacy'], { type: 'application/octet-stream' }),
    }],
  ]);
  const localRepo = {
    loadAllAnchors: async () => Object.fromEntries(localMap.entries()),
    saveAnchor: async () => {},
    deleteAnchor: async id => localMap.delete(id),
  };
  const storage = createMemoryStorage();
  const uploadedMimeTypes = [];
  let putCalls = 0;

  const repo = createDockerVoiceAnchorRepository({
    localRepository: localRepo,
    storage,
    logger: { error() {}, warn() {}, debug() {} },
    fetchImpl: async (url, init = {}) => {
      if (url.startsWith('/api/v1/anchors?') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ data: { items: [] }, error: null, meta: { hasMore: false } }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/anchors/char-nisa' && init.method === 'PUT') {
        putCalls += 1;
        uploadedMimeTypes.push(init.body.get('audio').type);
        if (putCalls === 1) {
          return new Response(JSON.stringify({ data: null, error: { code: 'TEMP', message: 'Temporary error' } }), {
            status: 500, headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ data: { anchor: { characterId: 'char-nisa', mimeType: 'audio/wav' } }, error: null, meta: {} }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const firstAttempt = await repo.loadAllAnchors();
  assert.equal(Boolean(firstAttempt['char-nisa']), false);
  assert.equal(storage.getItem('voxcpm.dockerAnchorsMigrated.v2'), null);
  assert.equal(localMap.has('char-nisa'), true);

  const retryAttempt = await repo.loadAllAnchors();
  assert.equal(putCalls, 2);
  assert.deepEqual(uploadedMimeTypes, ['audio/wav', 'audio/wav']);
  assert.equal(retryAttempt['char-nisa'].blob.type, 'audio/wav');
  assert.equal(storage.getItem('voxcpm.dockerAnchorsMigrated.v2'), '1');
});

test('createHttpAudioMaster masters via HTTP and degrades safely to local smoothing when offline/503', async () => {
  const input = new Blob(['RIFFinput'], { type: 'audio/wav' });
  const masteredOut = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01]);
  const onlineMaster = createHttpAudioMaster({
    fetchImpl: async url => {
      assert.equal(url, '/api/v1/audio/master');
      return new Response(masteredOut, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    },
  });
  const okRes = await onlineMaster.masterWav(input);
  assert.equal(okRes.mastered, true);
  assert.equal(okRes.blob.size, 5);

  const fallbackMaster = createHttpAudioMaster({
    fetchImpl: async () => new Response('missing', { status: 503 }),
    logger: { debug() {}, warn() {} },
  });
  const degraded = await fallbackMaster.masterWav(input);
  assert.equal(degraded.mastered, false);
  assert.equal(degraded.blob.size, 9);

  const abortedMaster = createHttpAudioMaster({
    fetchImpl: async () => { throw Object.assign(new Error('Aborted'), { name: 'AbortError' }); },
  });
  await assert.rejects(() => abortedMaster.masterWav(input), err => err.name === 'AbortError');
});

test('createHttpSynthesisCache computes unique keys and handles cache hits, misses, and offline safely', async () => {
  const wav = new Blob(['RIFFcached'], { type: 'audio/wav' });
  const stored = new Map();
  const cache = createHttpSynthesisCache({
    logger: { debug() {} },
    fetchImpl: async (url, init = {}) => {
      const key = url.split('/')[4];
      if (url.endsWith('/audio')) {
        return stored.has(key)
          ? new Response(stored.get(key).bytes, { status: 200, headers: { 'Content-Type': 'audio/wav' } })
          : new Response('miss', { status: 404 });
      }
      if (init.method === 'PUT') {
        const meta = JSON.parse(init.body.get('metadata'));
        stored.set(key, { bytes: new Uint8Array(await init.body.get('audio').arrayBuffer()), meta });
        return new Response(JSON.stringify({ data: { entry: { key, ...meta } }, error: null, meta: {} }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!stored.has(key)) {
        return new Response(JSON.stringify({ data: null, error: { code: 'CACHE_MISS', message: 'miss' } }), {
          status: 404, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: { hit: true, entry: { key, ...stored.get(key).meta, audioUrl: `/api/v1/cache/${key}/audio` } }, error: null, meta: {} }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const kA = await cache.computeKey({ text: 'សួស្តី', characterId: 'char-malis', guidance: 2, steps: 10, seed: 1, masterAudio: true });
  const kB = await cache.computeKey({ text: 'សួស្តី', characterId: 'char-malis', guidance: 2, steps: 10, seed: 2, masterAudio: true });
  assert.match(kA, /^[a-f0-9]{64}$/);
  assert.notEqual(kA, kB);

  assert.equal(await cache.getCachedAudio(kA), null);
  await cache.putCachedAudio(kA, wav, { characterId: 'char-malis', seed: 1 });
  const hit = await cache.getCachedAudio(kA);
  assert.equal(hit.seed, 1);
  assert.equal(hit.blob.size, 10);

  const offlineCache = createHttpSynthesisCache({ fetchImpl: async () => { throw new TypeError('offline'); }, logger: { debug() {} } });
  assert.equal(await offlineCache.getCachedAudio(kA), null);
  await offlineCache.putCachedAudio(kA, wav, {});

  // Verify pure-JS SHA-256 fallback (for non-HTTPS LAN IPs like phones on Wi-Fi) matches SubtleCrypto exactly
  for (const textSample of ['', 'hello', 'សួស្តីអ្នកទាំងអស់គ្នា']) {
    const bytes = new TextEncoder().encode(textSample);
    const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    assert.equal(pureSha256Hex(bytes), expected);
  }
});

test('createHttpVoiceRepository fetchStats retrieves /api/v1/stats and degrades to null when offline', async () => {
  const statsPayload = { storage: { usedBytes: 1024, cacheEntriesCount: 2, maxCacheEntries: 100 }, container: { rssBytes: 64 * 1024 * 1024 } };
  const onlineRepo = createHttpVoiceRepository({
    fetchImpl: async url => {
      assert.equal(url, '/api/v1/stats');
      return new Response(JSON.stringify({ data: statsPayload, error: null, meta: {} }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });

      test('createHttpProjectRepository persists UUID snapshots in memory/localStorage while storage is offline', async () => {
        const storage = createMemoryStorage();
        const logged = [];
        const repository = createHttpProjectRepository({
          fetchImpl: async () => { throw new TypeError('connect ECONNREFUSED'); },
          storage,
          logger: {
            warn: (...args) => logged.push(['warn', ...args]),
            error: (...args) => logged.push(['error', ...args]),
          },
        });
        const saved = await repository.saveProject(createSubtitleProjectSnapshot({
          title: 'Offline subtitles',
          videoFileName: 'clip.mp4',
          segments: [{ id: 'seg-1', text: 'Edited frame', translatedText: 'បកប្រែ' }],
          speakerNames: { speaker1: 'Host' },
        }));
        assert.match(saved.project.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
        assert.equal((await repository.getProject(saved.project.id)).payload.segments[0].text, 'Edited frame');
        assert.equal((await repository.listProjects()).items[0].id, saved.project.id);
        assert.ok(logged.some(entry => entry[0] === 'warn'));

        const recoveredRepository = createHttpProjectRepository({
          storage,
          logger: { warn() {}, error() {} },
          fetchImpl: async (url, init = {}) => {
            if (url.startsWith('/api/v1/projects?')) {
              return new Response(JSON.stringify({ data: { items: [] }, error: null, meta: { total: 0 } }), {
                status: 200, headers: { 'Content-Type': 'application/json' },
              });
            }
            if (url.endsWith(saved.project.id) && init.method === 'DELETE') {
              return new Response(JSON.stringify({ data: null, error: { code: 'PROJECT_NOT_FOUND', message: 'missing' }, meta: {} }), {
                status: 404, headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response(JSON.stringify({ data: null, error: { code: 'PROJECT_NOT_FOUND', message: 'missing' }, meta: {} }), {
              status: 404, headers: { 'Content-Type': 'application/json' },
            });
          },
        });
        assert.equal((await recoveredRepository.listProjects()).items[0].id, saved.project.id);
        assert.equal((await recoveredRepository.getProject(saved.project.id)).payload.segments[0].text, 'Edited frame');
        await recoveredRepository.deleteProject(saved.project.id);
        assert.equal((await recoveredRepository.listProjects()).total, 0);

        const noStorage = createHttpProjectRepository({
          fetchImpl: async () => { throw new TypeError('offline'); },
          storage: null,
          logger: { warn() {}, error() {} },
        });
        const memorySaved = await noStorage.saveProject(createSubtitleProjectSnapshot({ title: 'Memory fallback' }));
        assert.equal((await noStorage.getProject(memorySaved.project.id)).title, 'Memory fallback');
      });
    },
  });
  assert.deepEqual(await onlineRepo.fetchStats(), statsPayload);

  const offlineRepo = createHttpVoiceRepository({
    fetchImpl: async () => new Response('down', { status: 503 }),
    logger: { debug() {} },
  });
  assert.equal(await offlineRepo.fetchStats(), null);
});
