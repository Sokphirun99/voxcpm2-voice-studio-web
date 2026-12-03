/**
 * @fileoverview Hook managing draft recovery prompts and referenced media asset integrity verification.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assessAssetIntegrity,
  collectReferencedAssets,
  relinkProjectAsset,
  shouldOfferDraftRecovery,
} from '../../domain/projectRecovery.js';
import {
  clearProjectDraft,
  getProjectDraft,
} from '../../data/projectRecoveryStorage.js';

async function checkAssetExists(assetRepository, assetId, logger) {
  try {
    const meta = await assetRepository.getAssetMeta(assetId);
    return meta ? { exists: true, confirmed: true } : { exists: false, confirmed: true };
  } catch (err) {
    const isNotFound = err?.status === 404 || err?.statusCode === 404
      || err?.code === 'ASSET_NOT_FOUND' || err?.code === 'NOT_FOUND';
    if (isNotFound) return { exists: false, confirmed: true };
    logger?.warn?.('useProjectRecovery.assetCheckTransientError', err?.message || 'Transient asset check failure', {
      assetId,
      status: err?.status ?? err?.statusCode ?? null,
    });
    return { exists: true, confirmed: false };
  }
}

async function scanMissingAssets(project, assetRepository, logger, verifiedIds = null) {
  const referenced = collectReferencedAssets(project);
  if (!assetRepository || referenced.length === 0) {
    return { isIntact: true, missingAssets: [] };
  }
  const statuses = {};
  for (const ref of referenced) {
    if (verifiedIds?.has(ref.assetId)) {
      statuses[ref.assetId] = { exists: true };
      continue;
    }
    const res = await checkAssetExists(assetRepository, ref.assetId, logger);
    if (res.exists && res.confirmed) verifiedIds?.add(ref.assetId);
    statuses[ref.assetId] = { exists: res.exists };
  }
  return assessAssetIntegrity(project, statuses);
}

async function executeUploadedRelink(ctx, file, uploaded, isCurrent) {
  const { currentProject, targetRef, projectRepository, onProjectUpdated, onNotify } = ctx;
  const updated = relinkProjectAsset(currentProject, targetRef.assetId, uploaded.asset);
  if (typeof projectRepository?.saveProject !== 'function') {
    throw new Error('Project storage is unavailable; the saved asset association was not changed.');
  }
  const saveResult = await projectRepository.saveProject(
    updated,
    currentProject.revision ? { expectedRevision: currentProject.revision } : {}
  );
  const savedProject = saveResult?.project || saveResult;
  if (!savedProject?.id || savedProject.id !== currentProject.id) {
    throw new Error('Project storage did not confirm the re-linked asset. The previous association remains active.');
  }
  if (!isCurrent?.()) return null;
  onProjectUpdated?.(savedProject);
  onNotify?.({ type: 'success', message: `Re-linked asset: ${file.name}` });
  return savedProject;
}

function clearDraftAndNotify({ projectId, workspace, conflict = false, storageOpt, logger, setBanner, onNotify, msg }) {
  clearProjectDraft({ projectId, workspace, conflict, storage: storageOpt, logger });
  setBanner(false);
  onNotify?.({ type: 'info', message: msg });
}

export async function saveRecoverableDraftCopy({ draft, projectRepository } = {}) {
  if (!draft?.snapshot) return null;
  const create = projectRepository?.createProject;
  const save = projectRepository?.saveProject;
  if (typeof create !== 'function' && typeof save !== 'function') {
    throw new Error('Project storage is unavailable; the recoverable draft was not changed.');
  }
  const baseTitle = String(draft.snapshot.title || draft.snapshot.name || 'Untitled project');
  const snapshot = {
    ...draft.snapshot,
    id: '',
    title: `Recovered draft - ${baseTitle}`.slice(0, 200),
    revision: undefined,
    createdAt: undefined,
    updatedAt: undefined,
    deletedAt: null,
  };
  const result = typeof create === 'function'
    ? await create(snapshot)
    : await save(snapshot);
  const saved = result?.project || result;
  if (!saved?.id) throw new Error('Project storage did not confirm the recovered draft. The original draft remains available.');
  return saved;
}

function useDraftState({ projectId, workspace, storageOpt, logger, onRestoreDraft, onNotify, projectRepository }) {
  const [recoveredDraft, setRecoveredDraft] = useState(null);
  const [showDraftBanner, setShowDraftBanner] = useState(false);
  const preservedDraftKeysRef = useRef(new Set());
  const checkForDraft = useCallback(confirmed => {
    const draft = getProjectDraft({ projectId, workspace, storage: storageOpt, logger });
    const shouldOffer = shouldOfferDraftRecovery({ draft, confirmedProject: confirmed });
    setRecoveredDraft(shouldOffer ? draft : null);
    setShowDraftBanner(shouldOffer);
  }, [projectId, workspace, storageOpt, logger]);
  const restoreDraft = useCallback(() => {
    if (!recoveredDraft?.snapshot) return;
    onRestoreDraft?.(recoveredDraft.snapshot);
    if (recoveredDraft.conflict) {
      setShowDraftBanner(false);
      onNotify?.({ type: 'info', message: 'Conflict edits were restored. The preserved copy remains available until you discard it.' });
      return;
    }
    clearDraftAndNotify({ projectId, workspace, storageOpt, logger, setBanner: setShowDraftBanner, onNotify, msg: 'Unsaved draft restored.' });
  }, [recoveredDraft, onRestoreDraft, projectId, workspace, storageOpt, logger, onNotify]);
  const discardDraft = useCallback(() => {
    clearDraftAndNotify({
      projectId,
      workspace,
      conflict: Boolean(recoveredDraft?.conflict),
      storageOpt,
      logger,
      setBanner: setShowDraftBanner,
      onNotify,
      msg: 'Unsaved draft discarded.',
    });
  }, [projectId, workspace, recoveredDraft, storageOpt, logger, onNotify]);
  const preserveDraftForNewProject = useCallback(async () => {
    if (!recoveredDraft?.snapshot) return true;
    const key = `${workspace}:${recoveredDraft.projectId || 'new'}:${recoveredDraft.timestamp || ''}`;
    if (preservedDraftKeysRef.current.has(key)) return true;
    const saved = await saveRecoverableDraftCopy({ draft: recoveredDraft, projectRepository });
    if (!saved) return false;
    preservedDraftKeysRef.current.add(key);
    clearProjectDraft({
      projectId: recoveredDraft.projectId || null,
      workspace: recoveredDraft.workspace || workspace,
      conflict: Boolean(recoveredDraft.conflict),
      storage: storageOpt,
      logger,
    });
    setRecoveredDraft(null);
    setShowDraftBanner(false);
    onNotify?.({
      kind: 'success',
      title: 'Recoverable draft saved',
      message: 'The recovered draft was saved as a separate project before starting a new one.',
    });
    return true;
  }, [recoveredDraft, workspace, projectRepository, storageOpt, logger, onNotify]);
  return { recoveredDraft, showDraftBanner, checkForDraft, restoreDraft, discardDraft, preserveDraftForNewProject };
}

async function executeUploadAndRelink(opts) {
  const { file, missingAssets, assetRepository, projectId, currentProject, projectRepository, onProjectUpdated, onNotify, logger, setMissingAssets, setShowBanner, isCurrent } = opts;
  const targetRef = missingAssets[0];
  try {
    const bytes = typeof Blob !== 'undefined' && file instanceof Blob
      ? file
      : new Uint8Array(await file.arrayBuffer());
    const uploaded = await assetRepository.uploadAsset({
      bytes, fileName: file.name, kind: targetRef.kind || 'other',
      mimeType: file.type || 'application/octet-stream', projectId,
    });
    if (!isCurrent?.()) return false;
    const saved = await executeUploadedRelink(
      { currentProject, targetRef, projectRepository, onProjectUpdated, onNotify },
      file,
      uploaded,
      isCurrent
    );
    if (!saved || !isCurrent?.()) return false;
    const remaining = missingAssets.slice(1);
    setMissingAssets(remaining);
    if (remaining.length === 0) setShowBanner(false);
    return true;
  } catch (err) {
    logger?.error?.('useProjectRecovery.relinkFailed', err, { fileName: file.name });
    onNotify?.({ type: 'error', message: err?.message || 'Failed to re-link asset. The original project remains unchanged.' });
    return false;
  }
}

function useAssetIntegrityState({ projectId, assetRepository, projectRepository, onProjectUpdated, onNotify, logger }) {
  const [missingAssets, setMissingAssets] = useState([]);
  const [showMissingAssetBanner, setShowMissingAssetBanner] = useState(false);
  const verifiedIdsRef = useRef(new Set());
  const lastProjectIdRef = useRef(projectId);
  const scanSeqRef = useRef(0);
  if (lastProjectIdRef.current !== projectId) {
    lastProjectIdRef.current = projectId;
    verifiedIdsRef.current.clear();
    scanSeqRef.current += 1;
  }
  const verifyAssets = useCallback(async project => {
    if (!project || !assetRepository) return;
    const seq = ++scanSeqRef.current;
    const report = await scanMissingAssets(project, assetRepository, logger, verifiedIdsRef.current);
    if (seq !== scanSeqRef.current) return;
    setMissingAssets(report.missingAssets);
    setShowMissingAssetBanner(!report.isIntact);
  }, [assetRepository, logger]);
  const relinkAssetFile = useCallback(async (file, currentProject) => {
    if (!file || missingAssets.length === 0 || !assetRepository) return;
    const oldAssetId = missingAssets[0]?.assetId;
    await executeUploadAndRelink({
      file, missingAssets, assetRepository, projectId, currentProject,
      projectRepository, onProjectUpdated: updated => {
        if (oldAssetId) verifiedIdsRef.current.delete(oldAssetId);
        const newId = updated?.sourceAssetId || updated?.sourceAsset?.id;
        if (newId) verifiedIdsRef.current.add(newId);
        onProjectUpdated?.(updated);
      }, onNotify, logger, setMissingAssets, setShowBanner: setShowMissingAssetBanner,
      isCurrent: () => lastProjectIdRef.current === projectId,
    });
  }, [missingAssets, assetRepository, projectId, projectRepository, onProjectUpdated, onNotify, logger]);
  return { missingAssets, showMissingAssetBanner, verifyAssets, relinkAssetFile, dismissMissingAssets: () => setShowMissingAssetBanner(false) };
}

function computeAssetKeys(project) {
  if (!project) return '';
  return collectReferencedAssets(project).map(r => r.assetId).sort().join(',');
}

/**
 * Coordinates project draft recovery and missing media asset verification.
 * Inputs: `{ projectId, workspace, currentProject, onRestoreDraft, onProjectUpdated, projectRepository, assetRepository, logger, onNotify }`.
 * Outputs: recovery controller exposing banners, restore, discard, relink, and dismiss functions.
 * Side effects: reads/clears Web Storage; queries asset repository for integrity.
 * Failure modes: logs errors without throwing; keeps referenced assets untouched on missing media.
 * @param {object} options - Hook options.
 * @returns {object} Recovery controller.
 */
export function useProjectRecovery(options = {}) {
  const { projectId = null, workspace = 'tts', currentProject = null, storage: storageOpt, logger, assetRepository } = options;
  const currentProjectRef = useRef(currentProject);
  currentProjectRef.current = currentProject;
  const draft = useDraftState({ ...options, storageOpt });
  const integrity = useAssetIntegrityState(options);

  useEffect(() => {
    draft.checkForDraft(currentProject);
  }, [projectId, workspace]); // eslint-disable-line react-hooks/exhaustive-deps

  const assetKey = useMemo(() => computeAssetKeys(currentProject), [currentProject]);
  useEffect(() => {
    if (currentProject && assetRepository) void integrity.verifyAssets(currentProject);
  }, [projectId, assetKey, assetRepository]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ...draft, ...integrity, relinkAssetFile: file => integrity.relinkAssetFile(file, currentProjectRef.current) };
}
