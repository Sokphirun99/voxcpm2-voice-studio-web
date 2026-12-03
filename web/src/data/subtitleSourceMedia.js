/**
 * @fileoverview Durable subtitle source-media asset upload and restoration utilities.
 */

import { isAudioOnlyFile } from '../domain/subtitles.js';
import { createAssetReference } from '../domain/projects.js';

export const MAX_SUBTITLE_SOURCE_MEDIA_BYTES = 500 * 1024 * 1024;
const ALLOWED_SOURCE_MEDIA_EXT_PATTERN = /\.(mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|ogg|flac)$/i;

/**
 * Checks whether a source-media filename uses a supported extension.
 *
 * @param {string} fileName - Candidate name.
 * @returns {boolean} Whether the extension is supported.
 */
export function hasAllowedSubtitleSourceMediaExtension(fileName) {
  return ALLOWED_SOURCE_MEDIA_EXT_PATTERN.test(String(fileName || ''));
}

/**
 * Uploads a selected source file as a durable project asset.
 *
 * @param {{ file: Blob & { name?: string }, assetRepository: object, projectId?: string|null }} options - Source and asset adapter.
 * @returns {Promise<object>} Validated project asset reference.
 */
export async function uploadSubtitleSourceMedia({ file, assetRepository, projectId = null } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('The selected media file is not available to protect.');
  }
  if (typeof assetRepository?.uploadAsset !== 'function') {
    throw new Error('Media storage is unavailable; the selected source file was not protected.');
  }
  if (Number(file.size) > MAX_SUBTITLE_SOURCE_MEDIA_BYTES) {
    throw new Error('Media exceeds the 500 MB local processing cap; the source file was not protected.');
  }

  const kind = isAudioOnlyFile(file) ? 'audio' : 'video';
  const mimeType = file.type || (kind === 'audio' ? 'audio/wav' : 'video/mp4');
  const bytes = typeof Blob !== 'undefined' && file instanceof Blob
    ? file
    : new Uint8Array(await file.arrayBuffer());
  const uploaded = await assetRepository.uploadAsset({
    bytes,
    fileName: file.name || 'source-media',
    mimeType,
    kind,
    projectId: projectId || undefined,
  });
  const asset = uploaded?.asset;
  if (!asset?.id) throw new Error('Media storage did not return a source asset. The editor was not reset.');
  return createAssetReference({
    id: asset.id,
    fileName: asset.fileName || file.name || 'source-media',
    mimeType: asset.mimeType || mimeType,
    sizeBytes: Number.isFinite(Number(asset.sizeBytes)) ? Number(asset.sizeBytes) : Number(file.size) || 0,
    kind: asset.kind || kind,
    createdAt: asset.createdAt,
  });
}

/**
 * Reconstructs a file-like media object from an asset repository binary response.
 *
 * @param {{ bytes?: ArrayBuffer|ArrayBufferView, mimeType?: string, meta?: object }} binary - Asset binary response.
 * @param {object} snapshot - Project snapshot carrying compatible source metadata.
 * @returns {File|Blob} Supported source media.
 */
export function createSourceMediaFile(binary, snapshot) {
  const payload = snapshot?.payload || {};
  const bytes = binary?.bytes;
  const byteLength = Number(bytes?.byteLength ?? bytes?.length);
  if (!bytes || !Number.isFinite(byteLength) || byteLength <= 0) {
    throw new Error('Saved source media is empty or unavailable. Re-link the original file to preview or process it.');
  }
  if (byteLength > MAX_SUBTITLE_SOURCE_MEDIA_BYTES) {
    throw new Error('Saved source media exceeds the 500 MB local processing cap. Re-link a supported file.');
  }

  const fileName = [
    binary?.meta?.fileName,
    snapshot?.sourceAsset?.fileName,
    payload.videoFileName,
  ].find(value => typeof value === 'string' && value.trim())?.trim();
  const mimeType = String(
    binary?.mimeType
    || binary?.meta?.mimeType
    || snapshot?.sourceAsset?.mimeType
    || 'application/octet-stream'
  );
  if (!fileName || (!hasAllowedSubtitleSourceMediaExtension(fileName) && !/^(video|audio)\//i.test(mimeType))) {
    throw new Error('Saved source media has unsupported or missing file details. Re-link a supported video or audio file.');
  }

  const blob = new Blob([bytes], { type: mimeType });
  if (typeof File === 'function') return new File([blob], fileName, { type: mimeType });
  Object.defineProperty(blob, 'name', { configurable: true, value: fileName });
  Object.defineProperty(blob, 'lastModified', { configurable: true, value: Date.now() });
  return blob;
}
