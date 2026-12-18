/**
 * @fileoverview Data adapter for persisting last active project state and local uncommitted drafts in Web Storage.
 */

import { buildProjectDraft } from '../domain/projectRecovery.js';

export const LAST_ACTIVE_PROJECT_KEY = 'voxcpm_last_active_project';
export const PROJECT_DRAFT_KEY_PREFIX = 'voxcpm_project_draft_';
export const PROJECT_CONFLICT_DRAFT_KEY_PREFIX = `${PROJECT_DRAFT_KEY_PREFIX}conflict_`;

const fallbackMemoryStore = new Map();
const memoryAdapters = new WeakSet();

/**
 * Creates an in-memory storage adapter conforming to Storage interface.
 * Inputs: store (Map|undefined).
 * Outputs: Storage adapter with getItem, setItem, removeItem, clear.
 * Side effects: none.
 * Failure modes: none.
 * @param {Map} [store] - Underlying Map instance.
 * @returns {Storage} Storage instance.
 */
export function createMemoryStorage(store = fallbackMemoryStore) {
  const adapter = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: key => store.delete(key),
    clear: () => store.clear(),
    key: index => Array.from(store.keys())[index] ?? null,
    get length() { return store.size; },
  };
  memoryAdapters.add(adapter);
  return adapter;
}

function getBrowserRecoveryStorage(storageOption, logger) {
  try {
    return storageOption ?? globalThis.localStorage ?? null;
  } catch (error) {
    logger?.warn?.('projectRecoveryStorage.localStorageUnavailable', { error: error?.message });
    return null;
  }
}

/**
 * Clears the module-level in-memory fallback storage store.
 * Inputs: none.
 * Outputs: none.
 * Side effects: clears fallback memory map.
 * Failure modes: none.
 */
export function clearInMemoryRecoveryStorage() {
  fallbackMemoryStore.clear();
}

/**
 * Resolves available Web Storage or creates a resilient in-memory fallback.
 * Inputs: storageOption (Storage|undefined), logger (object|undefined).
 * Outputs: Storage interface with getItem, setItem, removeItem.
 * Side effects: logs warning when falling back to memory.
 * Failure modes: never throws.
 * @param {Storage} [storageOption] - Custom storage provider.
 * @param {object} [logger] - Optional logger.
 * @returns {Storage} Available storage instance.
 */
export function resolveStorage(storageOption, logger) {
  if (storageOption && typeof storageOption.getItem === 'function') return storageOption;
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      const probeKey = '__probe_storage__';
      globalThis.localStorage.setItem(probeKey, '1');
      globalThis.localStorage.removeItem(probeKey);
      return globalThis.localStorage;
    }
  } catch (error) {
    logger?.warn?.('projectRecoveryStorage.localStorageUnavailable', { error: error?.message });
  }
  return createMemoryStorage();
}

/**
 * Persists the last active project identifier and workspace.
 * Inputs: `{ projectId, workspace, storage, logger }`.
 * Outputs: saved record or null.
 * Side effects: writes to storage.
 * Failure modes: logs on storage write failure; returns null.
 * @param {object} params - Input parameters.
 * @returns {object|null} Saved record.
 */
export function saveLastActiveProject({ projectId, workspace = 'tts', storage: storageOpt, logger } = {}) {
  const store = resolveStorage(storageOpt, logger);
  const record = {
    projectId: projectId || null,
    workspace: workspace === 'subtitles' || workspace === 'subtitle' ? 'subtitles' : 'tts',
    updatedAt: new Date().toISOString(),
  };
  try {
    store.setItem(LAST_ACTIVE_PROJECT_KEY, JSON.stringify(record));
    return record;
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.saveLastActiveFailed', error, { record });
    return null;
  }
}

/**
 * Retrieves the last active project state.
 * Inputs: `{ storage, logger }`.
 * Outputs: active project record or null.
 * Side effects: none.
 * Failure modes: returns null on missing or corrupted data.
 * @param {object} [params] - Options.
 * @returns {{ projectId: string|null, workspace: string, updatedAt: string }|null} Active project record.
 */
export function getLastActiveProject({ storage: storageOpt, logger } = {}) {
  const store = resolveStorage(storageOpt, logger);
  try {
    const raw = store.getItem(LAST_ACTIVE_PROJECT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.getLastActiveFailed', error);
    return null;
  }
}

/**
 * Clears the stored last active project pointer.
 * Inputs: `{ storage, logger }`.
 * Outputs: boolean indicating success.
 * Side effects: removes key from storage.
 * Failure modes: returns false on error.
 * @param {object} [params] - Options.
 * @returns {boolean} True if removed.
 */
export function clearLastActiveProject({ storage: storageOpt, logger } = {}) {
  const store = resolveStorage(storageOpt, logger);
  try {
    store.removeItem(LAST_ACTIVE_PROJECT_KEY);
    return true;
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.clearLastActiveFailed', error);
    return false;
  }
}

/**
 * Generates a consistent storage key for an uncommitted project draft.
 * Inputs: projectId (string|null), workspace (string).
 * Outputs: storage key string.
 * Side effects: none.
 * Failure modes: none.
 * @param {string|null} projectId - Project UUID or null.
 * @param {string} workspace - Workspace name.
 * @returns {string} Storage key.
 */
export function buildDraftStorageKey(projectId, workspace = 'tts') {
  const normWorkspace = workspace === 'subtitles' || workspace === 'subtitle' ? 'subtitles' : 'tts';
  const normId = projectId ? String(projectId).trim() : 'new';
  return `${PROJECT_DRAFT_KEY_PREFIX}${normWorkspace}_${normId}`;
}

function buildConflictDraftStorageKey(projectId, workspace = 'tts', slot = 'latest') {
  const normWorkspace = workspace === 'subtitles' || workspace === 'subtitle' ? 'subtitles' : 'tts';
  const normId = projectId ? String(projectId).trim() : 'new';
  return `${PROJECT_CONFLICT_DRAFT_KEY_PREFIX}${slot}_${normWorkspace}_${normId}`;
}

function migrateLegacyConflictDraft(store, projectId, workspace, logger) {
  const legacyKey = buildDraftStorageKey(projectId, workspace);
  let raw;
  try {
    raw = store.getItem(legacyKey);
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    if (!parsed?.conflict) return true;
    const targetKey = buildConflictDraftStorageKey(projectId, workspace, 'origin');
    const existingTarget = store.getItem(targetKey);
    if (existingTarget === null) {
      store.setItem(targetKey, raw);
      if (store.getItem(targetKey) !== raw) throw new Error('The preserved conflict copy could not be verified.');
    } else if (existingTarget !== raw) {
      throw new Error('The preserved conflict slot already contains a different draft; keeping the legacy conflict copy in place.');
    }
    store.removeItem(legacyKey);
    if (store.getItem(legacyKey) !== null) throw new Error('The legacy conflict draft could not be removed after preservation.');
    return true;
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.migrateLegacyConflictDraftFailed', error, { projectId, workspace });
    return false;
  }
}

/**
 * Saves an in-flight uncommitted draft snapshot to local storage.
 * Inputs: `{ draft, storage, logger }`.
 * Outputs: saved draft object or null.
 * Side effects: writes to storage.
 * Failure modes: logs error and returns null on failure.
 * @param {object} params - Draft save parameters.
 * @returns {object|null} Saved draft.
 */
export function saveProjectDraft({ draft, storage: storageOpt, logger, conflictSlot = 'latest', requireDurable = false } = {}) {
  if (!draft || typeof draft !== 'object') return null;
  try {
    const store = requireDurable ? getBrowserRecoveryStorage(storageOpt, logger) : resolveStorage(storageOpt, logger);
    if (!store || (requireDurable && memoryAdapters.has(store))) {
      throw new Error('Durable project draft storage is unavailable.');
    }
    const validated = buildProjectDraft(draft);
    if (!validated.conflict && !migrateLegacyConflictDraft(store, validated.projectId, validated.workspace, logger)) {
      return null;
    }
    const slot = conflictSlot === 'origin' ? 'origin' : 'latest';
    const key = validated.conflict
      ? buildConflictDraftStorageKey(validated.projectId, validated.workspace, slot)
      : buildDraftStorageKey(validated.projectId, validated.workspace);
    const serialized = JSON.stringify(validated);
    store.setItem(key, serialized);
    if (store.getItem(key) !== serialized) throw new Error('The project draft could not be verified after writing.');
    return validated;
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.saveDraftFailed', error, {
      projectId: draft?.projectId,
      workspace: draft?.workspace,
    });
    return null;
  }
}

/**
 * Retrieves the ordinary and preserved conflict drafts independently.
 * Inputs: `{ projectId, workspace, storage, logger }`.
 * Outputs: an object with ordinary and conflict draft entries, each nullable.
 * Side effects: none.
 * Failure modes: returns null on missing or corrupted data.
 * @param {object} params - Query parameters.
 * @returns {{ ordinary: object|null, conflict: object|null }} Drafts for the requested project and workspace.
 */
export function getProjectDrafts({ projectId = null, workspace = 'tts', storage: storageOpt, logger } = {}) {
  const store = getBrowserRecoveryStorage(storageOpt, logger);
  const fallback = storageOpt == null ? createMemoryStorage() : null;
  const ordinaryKey = buildDraftStorageKey(projectId, workspace);
  const conflictKeys = [
    buildConflictDraftStorageKey(projectId, workspace, 'latest'),
    buildConflictDraftStorageKey(projectId, workspace, 'origin'),
  ];
  const read = key => {
    for (const adapter of [store, fallback]) {
      try {
        const raw = adapter?.getItem(key);
        const parsed = raw && JSON.parse(raw);
        if (parsed?.snapshot && typeof parsed.snapshot === 'object') return parsed;
      } catch (error) {
        logger?.error?.('projectRecoveryStorage.getDraftFailed', error, { key });
      }
    }
    return null;
  };
  const legacyOrOrdinary = read(ordinaryKey);
  return {
    ordinary: legacyOrOrdinary?.conflict ? null : legacyOrOrdinary,
    conflict: conflictKeys.map(read).find(Boolean) ?? (legacyOrOrdinary?.conflict ? legacyOrOrdinary : null),
  };
}

export function getProjectDraft(options) {
  const { ordinary, conflict } = getProjectDrafts(options);
  return conflict ?? ordinary;
}

function resolveEnumerableStorage(storageOpt) {
  const store = storageOpt === undefined ? globalThis.localStorage : storageOpt;
  if (!store || typeof store.getItem !== 'function' || typeof store.key !== 'function') {
    throw new Error('Project draft storage cannot be enumerated safely.');
  }
  return store;
}

/**
 * Lists every persisted recovery draft so integrity checks can include drafts not currently open.
 * Inputs: `{ storage, logger }`.
 * Outputs: all validated project draft records stored under the recovery key prefix.
 * Side effects: reads Web Storage.
 * Failure modes: throws if storage cannot be enumerated, changes during the scan, or contains a
 * malformed draft; callers must treat an unverifiable result as unsafe to delete.
 * @param {object} [params] - Storage options.
 * @returns {Array<object>} Recoverable draft records.
 */
export function listProjectDrafts({ storage: storageOpt, logger } = {}) {
  let store;
  try {
    store = resolveEnumerableStorage(storageOpt);
    const length = store.length;
    if (!Number.isSafeInteger(length) || length < 0) {
      throw new Error('Project draft storage returned an invalid entry count.');
    }
    const keys = [];
    for (let index = 0; index < length; index += 1) {
      const key = store.key(index);
      if (typeof key !== 'string') throw new Error('Project draft storage changed during enumeration.');
      keys.push(key);
    }
    const entries = [];
    for (const key of keys) {
      if (!key.startsWith(PROJECT_DRAFT_KEY_PREFIX)) continue;
      const raw = store.getItem(key);
      if (typeof raw !== 'string') throw new Error('A recoverable project draft changed during verification.');
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new Error('A recoverable project draft could not be read.', { cause: error });
      }
      try {
        entries.push({ key, raw, draft: buildProjectDraft(parsed) });
      } catch (error) {
        throw new Error('A recoverable project draft could not be validated.', { cause: error });
      }
    }
    const changed = store.length !== length
      || keys.some((key, index) => store.key(index) !== key)
      || entries.some(entry => store.getItem(entry.key) !== entry.raw);
    if (changed) throw new Error('Project draft storage changed during verification.');
    return entries.map(entry => entry.draft);
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.listDraftsFailed', error);
    throw error;
  }
}

/**
 * Removes an uncommitted project draft after confirmed save or user discard.
 * Inputs: `{ projectId, workspace, storage, logger }`.
 * Outputs: boolean.
 * Side effects: removes draft from storage.
 * Failure modes: returns false on error.
 * @param {object} params - Query parameters.
 * @returns {boolean} True if removed.
 */
export function clearProjectDraft({ projectId = null, workspace = 'tts', conflict = false, storage: storageOpt, logger } = {}) {
  const store = getBrowserRecoveryStorage(storageOpt, logger) ?? createMemoryStorage();
  const ordinaryKey = buildDraftStorageKey(projectId, workspace);
  try {
    const remove = key => {
      store.removeItem(key);
      if (store.getItem(key) !== null) throw new Error('Draft removal could not be verified.');
      if (storageOpt == null) fallbackMemoryStore.delete(key);
    };
    if (conflict) {
      remove(buildConflictDraftStorageKey(projectId, workspace, 'origin'));
      remove(buildConflictDraftStorageKey(projectId, workspace, 'latest'));
      const legacyRaw = store.getItem(ordinaryKey);
      if (legacyRaw && JSON.parse(legacyRaw)?.conflict) remove(ordinaryKey);
      else if (storageOpt == null && JSON.parse(fallbackMemoryStore.get(ordinaryKey) || 'null')?.conflict) {
        fallbackMemoryStore.delete(ordinaryKey);
      }
      return true;
    }
    if (!migrateLegacyConflictDraft(store, projectId, workspace, logger)) return false;
    remove(ordinaryKey);
    return true;
  } catch (error) {
    logger?.error?.('projectRecoveryStorage.clearDraftFailed', error, { key: ordinaryKey, conflict });
    return false;
  }
}
