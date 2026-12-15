/**
 * @fileoverview Local preferences for the Character Library, separate from character definitions.
 */

export const VOICE_LIBRARY_PREFERENCES_KEY = 'voxcpm.voiceLibraryPreferences.v1';

function resolveStorage(storageOption) {
  if (storageOption) return storageOption;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Loads favorite character IDs from browser storage.
 * Inputs: optional Web Storage adapter.
 * Outputs: unique array of non-empty character IDs.
 * Side effects: reads one local preference key.
 * Failure modes: returns an empty list when storage is unavailable or malformed.
 * @param {{ storage?: Storage|null }} [options] - Storage adapter.
 * @returns {string[]} Favorite character IDs.
 */
export function loadVoiceLibraryFavorites({ storage: storageOption } = {}) {
  const storage = resolveStorage(storageOption);
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(VOICE_LIBRARY_PREFERENCES_KEY) || '{}');
    if (!Array.isArray(parsed.favoriteIds)) return [];
    return [...new Set(parsed.favoriteIds.filter(id => typeof id === 'string' && id.trim()))];
  } catch {
    return [];
  }
}

/**
 * Persists favorite character IDs without changing character records.
 * Inputs: unique or duplicate character ID list and optional storage adapter.
 * Outputs: `true` when saved, otherwise `false`.
 * Side effects: writes one local preference key.
 * Failure modes: catches unavailable or quota-limited browser storage.
 * @param {string[]} favoriteIds - Favorite character IDs.
 * @param {{ storage?: Storage|null }} [options] - Storage adapter.
 * @returns {boolean} Whether persistence succeeded.
 */
export function saveVoiceLibraryFavorites(favoriteIds, { storage: storageOption } = {}) {
  const storage = resolveStorage(storageOption);
  if (!storage) return false;
  try {
    const normalized = Array.isArray(favoriteIds)
      ? [...new Set(favoriteIds.filter(id => typeof id === 'string' && id.trim()))]
      : [];
    const current = JSON.parse(storage.getItem(VOICE_LIBRARY_PREFERENCES_KEY) || '{}');
    storage.setItem(VOICE_LIBRARY_PREFERENCES_KEY, JSON.stringify({
      ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}),
      favoriteIds: normalized,
    }));
    return true;
  } catch {
    return false;
  }
}
