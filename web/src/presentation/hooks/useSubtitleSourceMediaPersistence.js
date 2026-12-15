/**
 * @fileoverview Coordinates durable source-media persistence with subtitle project saves and transitions.
 */

import { useCallback, useRef } from 'react';
import { uploadSubtitleSourceMedia } from '../../data/subtitleSourceMedia.js';

/**
 * Provides one source-media persistence lifecycle for autosave, replacement and project transitions.
 *
 * @param {object} options - Current workspace refs, state setter, and injected services.
 * @returns {object} Persistence operations and pending-upload invalidation.
 */
export function useSubtitleSourceMediaPersistence({
  stateRef,
  setState,
  sourceMediaEpochRef,
  autosaveRef,
  services,
} = {}) {
  const sourceUploadRef = useRef(null);

  const invalidatePendingUpload = useCallback(() => {
    sourceUploadRef.current = null;
  }, []);

  const ensureSourceMediaPersisted = useCallback(async ({
    markDirty = true,
    requireAvailable = false,
  } = {}) => {
    const current = stateRef.current;
    if (current.sourceAssetId) {
      if (current.videoFile && current.sourceMediaStatus?.state !== 'ready') {
        const sourceName = current.sourceAsset?.fileName || current.videoFileName || current.videoFile.name || 'source media';
        const sourceMediaStatus = {
          state: 'ready',
          message: `Source media is durably stored: ${sourceName}.`,
        };
        const updated = { ...current, sourceMediaStatus };
        stateRef.current = updated;
        setState(prev => (
          prev.sourceAssetId === current.sourceAssetId && prev.videoFile === current.videoFile
            ? { ...prev, sourceMediaStatus }
            : prev
        ));
      }
      return true;
    }
    if (!current.videoFile) {
      if (requireAvailable && current.videoFileName && !current.sourceAssetId && !current.videoFile) {
        const message = 'The saved source file is unavailable and has no durable asset. Re-link it before replacing or resetting this project.';
        setState(prev => ({
          ...prev,
          sourceMediaStatus: { state: 'missing', message },
          status: { message, error: true },
        }));
        throw new Error(message);
      }
      return true;
    }

    const file = current.videoFile;
    const projectId = current.projectId || null;
    const epoch = sourceMediaEpochRef.current;
    const inFlight = sourceUploadRef.current;
    let uploadPromise;
    if (inFlight?.file === file && inFlight.projectId === projectId && inFlight.epoch === epoch) {
      uploadPromise = inFlight.promise;
    } else {
      const upload = uploadSubtitleSourceMedia({
        file,
        assetRepository: services?.assetRepository,
        projectId,
      }).then(sourceAsset => {
        const latest = stateRef.current;
        if (
          sourceMediaEpochRef.current !== epoch
          || latest.projectId !== (projectId || '')
          || latest.videoFile !== file
        ) {
          return false;
        }
        const updated = {
          ...latest,
          sourceAssetId: sourceAsset.id,
          sourceAsset,
          sourceMediaStatus: {
            state: 'ready',
            message: `Source media saved to project storage: ${sourceAsset.fileName}.`,
          },
          status: { message: `Source media saved: ${sourceAsset.fileName}.`, error: false },
        };
        stateRef.current = updated;
        setState(prev => (
          prev.projectId === (projectId || '') && prev.videoFile === file
            ? {
              ...prev,
              sourceAssetId: sourceAsset.id,
              sourceAsset,
              sourceMediaStatus: updated.sourceMediaStatus,
              status: updated.status,
            }
            : prev
        ));
        return true;
      }).catch(error => {
        const latest = stateRef.current;
        if (
          sourceMediaEpochRef.current === epoch
          && latest.projectId === (projectId || '')
          && latest.videoFile === file
        ) {
          const message = error?.message || 'Source media could not be saved. Retry before leaving or replacing this project.';
          const updated = {
            ...latest,
            sourceMediaStatus: { state: 'error', message },
            status: { message, error: true },
          };
          stateRef.current = updated;
          setState(prev => (
            prev.projectId === (projectId || '') && prev.videoFile === file
              ? { ...prev, sourceMediaStatus: updated.sourceMediaStatus, status: updated.status }
              : prev
          ));
        }
        throw error;
      }).finally(() => {
        if (sourceUploadRef.current?.promise === uploadPromise) sourceUploadRef.current = null;
      });
      uploadPromise = upload;
      sourceUploadRef.current = { file, projectId, epoch, promise: uploadPromise };
      const latest = {
        ...stateRef.current,
        sourceMediaStatus: { state: 'saving', message: 'Saving a durable copy of the source media…' },
      };
      stateRef.current = latest;
      setState(prev => (
        prev.projectId === (projectId || '') && prev.videoFile === file
          ? { ...prev, sourceMediaStatus: latest.sourceMediaStatus }
          : prev
      ));
    }

    const persisted = await uploadPromise;
    if (!persisted) return false;
    if (markDirty) autosaveRef.current?.markDirty?.();
    return true;
  }, [autosaveRef, services, setState, sourceMediaEpochRef, stateRef]);

  const prepareMediaReplacement = useCallback(async ({ allowMissingSource = false } = {}) => {
    const sourceAssetIdBefore = stateRef.current.sourceAssetId;
    const persisted = await ensureSourceMediaPersisted({
      markDirty: false,
      requireAvailable: !allowMissingSource,
    });
    if (!persisted) return false;
    if (stateRef.current.sourceAssetId !== sourceAssetIdBefore) {
      autosaveRef.current?.markDirty?.();
    }
    return autosaveRef.current?.flush?.() ?? true;
  }, [autosaveRef, ensureSourceMediaPersisted, stateRef]);

  const preserveSourceMediaForNewProject = useCallback(async () => {
    const persisted = await ensureSourceMediaPersisted({ markDirty: false, requireAvailable: true });
    return Boolean(persisted);
  }, [ensureSourceMediaPersisted]);

  const prepareForProjectTransition = useCallback(async () => {
    const current = stateRef.current;
    const hasWork = Boolean(
      current.projectId
      || current.videoFile
      || current.videoFileName
      || current.sourceAssetId
      || current.segments.length
      || current.exportHistory.length
    );
    if (!hasWork) return true;
    const sourceAssetIdBefore = current.sourceAssetId;
    const persisted = await ensureSourceMediaPersisted({ markDirty: false, requireAvailable: true });
    if (!persisted) return false;
    if (stateRef.current.sourceAssetId !== sourceAssetIdBefore) {
      autosaveRef.current.markDirty();
    }
    return autosaveRef.current.flush();
  }, [autosaveRef, ensureSourceMediaPersisted, stateRef]);

  const persistCurrentProject = useCallback(async () => {
    const persisted = await ensureSourceMediaPersisted({ markDirty: false });
    if (!persisted) return false;
    return autosaveRef.current.saveNow();
  }, [autosaveRef, ensureSourceMediaPersisted]);

  return {
    ensureSourceMediaPersisted,
    invalidatePendingUpload,
    prepareMediaReplacement,
    preserveSourceMediaForNewProject,
    prepareForProjectTransition,
    persistCurrentProject,
  };
}
