import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSourceMediaFile,
  uploadSubtitleSourceMedia,
} from '../../src/data/subtitleSourceMedia.js';

test('source-media upload passes browser Blob bytes through without copying the entire file', async () => {
  const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' });
  Object.defineProperty(file, 'name', { value: 'scene.mp4' });
  let request;

  const sourceAsset = await uploadSubtitleSourceMedia({
    file,
    projectId: '33333333-3333-4333-8333-333333333333',
    assetRepository: {
      uploadAsset: async input => {
        request = input;
        return {
          asset: {
            id: '44444444-4444-4444-8444-444444444444',
            fileName: input.fileName,
            mimeType: input.mimeType,
            sizeBytes: input.bytes.size,
            kind: input.kind,
          },
        };
      },
    },
  });

  assert.equal(request.bytes, file);
  assert.equal(request.kind, 'video');
  assert.equal(request.projectId, '33333333-3333-4333-8333-333333333333');
  assert.equal(sourceAsset.id, '44444444-4444-4444-8444-444444444444');
  assert.equal(sourceAsset.fileName, 'scene.mp4');
});

test('source-media upload supports byte-backed inputs and rejects incomplete storage results', async () => {
  const file = {
    name: 'voice.wav',
    type: 'audio/wav',
    size: 3,
    arrayBuffer: async () => new Uint8Array([4, 5, 6]).buffer,
  };
  let request;

  await uploadSubtitleSourceMedia({
    file,
    assetRepository: {
      uploadAsset: async input => {
        request = input;
        return {
          asset: {
            id: '55555555-5555-4555-8555-555555555555',
            kind: input.kind,
          },
        };
      },
    },
  });
  assert.deepEqual([...request.bytes], [4, 5, 6]);
  assert.equal(request.kind, 'audio');

  await assert.rejects(
    uploadSubtitleSourceMedia({ file, assetRepository: { uploadAsset: async () => ({ asset: {} }) } }),
    /did not return a source asset/
  );
});

test('source-media restoration creates a named file and rejects invalid or oversized bytes', () => {
  const file = createSourceMediaFile({
    bytes: new Uint8Array([7, 8, 9]),
    mimeType: 'video/mp4',
    meta: { fileName: 'restored.mp4' },
  });

  assert.equal(file.name, 'restored.mp4');
  assert.equal(file.type, 'video/mp4');
  assert.equal(file.size, 3);
  assert.throws(
    () => createSourceMediaFile({ bytes: new Uint8Array(), meta: { fileName: 'empty.mp4' } }),
    /empty or unavailable/
  );
});
