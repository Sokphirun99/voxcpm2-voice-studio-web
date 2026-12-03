import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { fingerprintMediaFile } from '../../src/data/mediaFingerprint.js';

test('media fingerprints cover all chunks and remain stable for identical bytes', async () => {
  const left = new Blob(['same-name media bytes']);
  const identical = new Blob(['same-name media bytes']);
  const different = new Blob(['other same-name media']);

  const leftFingerprint = await fingerprintMediaFile(left, { cryptoImpl: webcrypto, chunkSize: 4 });
  const sameFingerprint = await fingerprintMediaFile(identical, { cryptoImpl: webcrypto, chunkSize: 4 });
  const differentFingerprint = await fingerprintMediaFile(different, { cryptoImpl: webcrypto, chunkSize: 4 });

  assert.match(leftFingerprint, /^sha256-chunks-v1:[a-f0-9]{64}$/);
  assert.equal(sameFingerprint, leftFingerprint);
  assert.notEqual(differentFingerprint, leftFingerprint);
});

test('media fingerprint returns null when file or Web Crypto cannot be read', async () => {
  assert.equal(await fingerprintMediaFile(null, { cryptoImpl: webcrypto }), null);
  assert.equal(await fingerprintMediaFile(new Blob(['bytes']), { cryptoImpl: null }), null);
});
