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
  getProjectDrafts,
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
  const options = draft.conflict ? { requireAuthoritative: true } : undefined;
  const result = typeof create === 'function'
    ? await create(snapshot, options)
    : await save(snapshot, options);
  const saved = result?.project || result;
  if (!saved?.id || (draft.conflict && (saved.localOnly === true
    || !Number.isSafeInteger(saved.revision) || saved.revision < 1))) {
    throw new Error('Project storage did not confirm the recovered draft. The original draft remains available.');
  }
  return saved;
}

function useDraftState({ projectId, workspace, storageOpt, logger, onRestoreDraft, onNotify, projectRepository }) {
  const scope = `${workspace}:${projectId || 'new'}`;
  const [offer, setOffer] = useState(null);
  const ordinary = offer?.scope === scope ? offer.ordinary : null;
  const conflict = offer?.scope === scope ? offer.conflict : null;
  const preservedDraftKeysRef = useRef(new Set());
  const checkForDraft = useCallback(confirmed => {
    const drafts = getProjectDrafts({ projectId, workspace, storage: storageOpt, logger });
    setOffer({
      scope,
      ordinary: shouldOfferDraftRecovery({ draft: drafts.ordinary, confirmedProject: confirmed }) ? drafts.ordinary : null,
      conflict: shouldOfferDraftRecovery({ draft: drafts.conflict, confirmedProject: confirmed }) ? drafts.conflict : null,
    });
  }, [scope, projectId, workspace, storageOpt, logger]);

  const hideDraft = useCallback((type, draft) => {
    setOffer(current => current?.scope === scope && current[type] === draft
      ? { ...current, [type]: null }
      : current);
  }, [scope]);

  const clearDraft = useCallback((type, draft) => {
    const cleared = clearProjectDraft({
      projectId: draft.projectId || null,
      workspace: draft.workspace || workspace,
      conflict: type === 'conflict',
      storage: storageOpt,
      logger,
    });
    if (cleared) hideDraft(type, draft);
    else onNotify?.({ type: 'error', message: 'The recovery copy could not be removed from storage.' });
    return cleared;
  }, [workspace, storageOpt, logger, hideDraft, onNotify]);

  const restoreDraft = useCallback((type = 'ordinary') => {
    const draft = type === 'conflict' ? conflict : ordinary;
    if (!draft?.snapshot || !onRestoreDraft) return;
    onRestoreDraft(draft.snapshot);
    if (type === 'conflict') {
      hideDraft(type, draft);
      onNotify?.({ type: 'info', message: 'Conflict edits were restored. The preserved copy remains available until you discard it.' });
    } else {
      hideDraft(type, draft);
      onNotify?.({ type: 'info', message: 'Unsaved draft restored.' });
    }
  }, [ordinary, conflict, onRestoreDraft, hideDraft, onNotify]);

  const discardDraft = useCallback((type = 'ordinary') => {
    const draft = type === 'conflict' ? conflict : ordinary;
    if (draft && clearDraft(type, draft)) {
      onNotify?.({ type: 'info', message: type === 'conflict' ? 'Preserved conflict copy discarded.' : 'Unsaved draft discarded.' });
    }
  }, [ordinary, conflict, clearDraft, onNotify]);

  const preserveDraftForNewProject = useCallback(async () => {
    for (const [type, draft] of [['ordinary', ordinary], ['conflict', conflict]]) {
      if (!draft?.snapshot) continue;
      const key = `${scope}:${type}:${draft.timestamp || ''}`;
      if (!preservedDraftKeysRef.current.has(key)) {
        const saved = await saveRecoverableDraftCopy({ draft, projectRepository });
        if (!saved) return false;
        preservedDraftKeysRef.current.add(key);
      }
      if (!clearDraft(type, draft)) return false;
      onNotify?.({
        kind: 'success',
        title: 'Recoverable draft saved',
        message: 'The recovered draft was saved as a separate project before starting a new one.',
      });
    }
    return true;
  }, [ordinary, conflict, scope, projectRepository, clearDraft, onNotify]);

  return {
    recoveredDraft: ordinary,
    recoveredConflictDraft: conflict,
    showDraftBanner: Boolean(ordinary || conflict),
    checkForDraft,
    restoreDraft,
    discardDraft,
    preserveDraftForNewProject,
  };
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
  const draft = useDraftState({ ...options, projectId, workspace, storageOpt });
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
