/**
 * @fileoverview Bounded-memory content fingerprints for browser media files.
 */

const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
const FINGERPRINT_PREFIX = 'sha256-chunks-v1:';

function bytesToHex(bytes) {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

/**
 * Fingerprints every byte in a file using bounded-memory Web Crypto digests.
 * The versioned manifest includes size, chunk size, and each ordered chunk digest.
 *
 * @param {Blob|null|undefined} file - File or Blob to fingerprint.
 * @param {{ cryptoImpl?: Crypto|null, chunkSize?: number }} [options] - Testable crypto and chunk settings.
 * @returns {Promise<string|null>} Stable content fingerprint, or null when hashing is unavailable.
 */
export async function fingerprintMediaFile(
  file,
  { cryptoImpl = globalThis.crypto, chunkSize = DEFAULT_CHUNK_SIZE } = {}
) {
  const size = Number(file?.size);
  const subtle = cryptoImpl?.subtle;
  if (
    !file
    || !Number.isSafeInteger(size)
    || size < 0
    || typeof file.slice !== 'function'
    || typeof subtle?.digest !== 'function'
    || !Number.isSafeInteger(chunkSize)
    || chunkSize < 1
  ) {
    return null;
  }

  try {
    const chunkDigests = [];
    for (let offset = 0; offset < size; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, size);
      const bytes = await file.slice(offset, end).arrayBuffer();
      if (bytes.byteLength !== end - offset) return null;
      const digest = await subtle.digest('SHA-256', bytes);
      chunkDigests.push(bytesToHex(new Uint8Array(digest)));
    }

    const manifest = `voice-studio-media-v1\0${size}\0${chunkSize}\0${chunkDigests.join('')}`;
    const finalDigest = await subtle.digest('SHA-256', new TextEncoder().encode(manifest));
    return `${FINGERPRINT_PREFIX}${bytesToHex(new Uint8Array(finalDigest))}`;
  } catch {
    return null;
  }
}
