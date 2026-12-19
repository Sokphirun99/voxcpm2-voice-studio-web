/**
 * @fileoverview Pure domain payload builders for subtitle voiceover clip metadata, take attachments, combined scopes, and tracked job specs.
 */

import { selectOrderedSegments } from './subtitleTts.js';

/**
 * Derives a deterministic anchor identity tag from a pinned voice anchor.
 * Inputs: optional anchor record.
 * Outputs: `source:exactClone:promptText` tag, or `''` when no anchor exists.
 * Side effects: none.
 * Failure modes: falls back to `pinned` when no source identifier is present.
 * @param {{ takeId?: string, fileName?: string, source?: string, exactClone?: boolean, promptText?: string }|null} anchor - Voice anchor record.
 * @returns {string} Stable anchor tag string.
 */
export function buildAnchorTag(anchor) {
  if (!anchor) return '';
  const sourceKey = anchor.takeId || anchor.fileName || anchor.source || 'pinned';
  return `${sourceKey}:${anchor.exactClone ? '1' : '0'}:${anchor.promptText || ''}`;
}

/**
 * Sums known positive clip durations and reports whether any duration was present.
 * Inputs: clip records with optional `durationSeconds`.
 * Outputs: total seconds or `null` when no clip has a valid duration.
 * Side effects: none.
 * Failure modes: safely handles null clip arrays.
 * @param {Array<{ durationSeconds?: number }>|null|undefined} clips - Clip records.
 * @returns {number|null} Total duration in seconds or null.
 */
export function sumClipDurations(clips) {
  let total = 0;
  let hasAny = false;
  for (const clip of clips || []) {
    if (Number.isFinite(clip?.durationSeconds) && clip.durationSeconds > 0) {
      total += clip.durationSeconds;
      hasAny = true;
    }
  }
  return hasAny ? total : null;
}

/**
 * Collects scoped segments that have generated audio blobs for combined/alignment previews.
 * Inputs: segments, selected IDs, clip map, and requested scope (`all` or `selected`).
 * Outputs: `{ scope, matched }` where `matched` preserves timeline order.
 * Side effects: none.
 * Failure modes: tri-valued scope falls back to `all`.
 * @param {Array<{ id: string }>} segments - Ordered subtitle cues.
 * @param {string[]} selectedIds - Selected cue IDs.
 * @param {Record<string, { blob?: Blob }>} segmentClips - Generated clip map.
 * @param {string} [requestedScope='all'] - Requested narration scope.
 * @returns {{ scope: 'all'|'selected', matched: Array<object> }} Scoped segments with audio blobs.
 */
export function collectCombinedTargetClips(segments, selectedIds, segmentClips, requestedScope = 'all') {
  const scope = requestedScope === 'selected' ? 'selected' : 'all';
  const scoped = scope === 'selected' ? selectOrderedSegments(segments, selectedIds) : (segments || []);
  return { scope, matched: scoped.filter(segment => Boolean(segmentClips?.[segment.id]?.blob)) };
}

/**
 * Derives the combined voiceover label from distinct clip character names.
 * Inputs: clip records with `characterName`.
 * Outputs: single character name, `N voices` summary, or `''`.
 * Side effects: none.
 * Failure modes: safely handles null clip arrays.
 * @param {Array<{ characterName?: string }>|null|undefined} clips - Clip records.
 * @returns {string} Combined label.
 */
export function resolveCombinedVoiceLabel(clips) {
  const names = [...new Set((clips || []).map(clip => clip?.characterName).filter(Boolean))];
  if (names.length === 1) return names[0];
  return names.length > 1 ? `${names.length} voices` : '';
}

/**
 * Enriches synthesized voiceover plan targets with resolved character and anchor records.
 * Inputs: plan, character catalog, anchor map, and generation target context.
 * Outputs: plan copy with enriched targets.
 * Side effects: none.
 * Failure modes: returns empty targets when plan target list is missing.
 * @param {{ plan: object, characters?: Array<object>, anchors?: Record<string, object>, context?: object }} params - Target enrichment input.
 * @returns {object} Enriched voiceover plan.
 */
export function buildVoiceoverTargets({ plan, characters = [], anchors = {}, context }) {
  const targets = (plan?.targets || []).map(target => {
    const character = (characters || []).find(item => item?.id === target.voiceId) || null;
    const anchor = target.voiceId ? anchors?.[target.voiceId] || null : null;
    return {
      ...target,
      segmentId: target.seg.id,
      character,
      anchor,
      context,
    };
  });
  return { ...plan, targets };
}

/**
 * Builds clip metadata with a caller-supplied blob URL while computing effective duration.
 * Inputs: recording metadata, text, character, signature, explicit duration fallback, and URL.
 * Outputs: clip record object ready for playback/storage.
 * Side effects: none.
 * Failure modes: yields `null` duration when neither explicit nor recording duration is valid.
 * @param {{ recording?: object, text?: string, character?: { id: string, name: string }, signature?: string, durationSeconds?: number|null, url?: string }} params - Clip record fields.
 * @returns {object} Clip record.
 */
export function buildClipRecordData({
  recording,
  text,
  character,
  signature,
  durationSeconds = null,
  url = '',
}) {
  const effectiveDur = Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : (Number.isFinite(recording?.audioDurationSeconds) && recording.audioDurationSeconds > 0 ? recording.audioDurationSeconds : null);
  return {
    blob: recording?.blob,
    url,
    text,
    characterId: character.id,
    characterName: character.name,
    durationSeconds: effectiveDur,
    signature,
    seed: recording?.seed ?? null,
    takeId: recording?.id || null,
    preTrimClip: null,
  };
}

/**
 * Builds the standard segment take attachment payload emitted after synthesis or hydration.
 * Inputs: attachment fields.
 * Outputs: payload object matching `onAttachSegmentTake`'s standard shape.
 * Side effects: none.
 * Failure modes: preserves null/undefined values as provided.
 * @param {{ takeId?: string|null, audioAssetId: string, text: string, characterId: string, characterName: string, signature: string, durationSeconds: number|null, seed?: number|string|null }} params - Attachment fields.
 * @returns {object} Standard take attachment payload.
 */
export function buildSegmentTakeAttachment({
  takeId = null,
  audioAssetId,
  text,
  characterId,
  characterName,
  signature,
  durationSeconds,
  seed = null,
}) {
  return {
    takeId,
    audioAssetId,
    text,
    characterId,
    characterName,
    signature,
    durationSeconds,
    seed,
  };
}

/**
 * Builds the attachment payload emitted when a clip is trimmed to fit its cue.
 * Inputs: active clip metadata, new asset identity/duration, and the pre-trim snapshot.
 * Outputs: payload including pre-trim restore metadata and no `takeId` field.
 * Side effects: none.
 * Failure modes: preserves null pre-trim metadata.
 * @param {{ clip: object, audioAssetId?: string|null, durationSeconds: number, preTrimClip: object }} params - Trim attachment context.
 * @returns {object} Trim take attachment payload.
 */
export function buildTrimTakeAttachment({ clip, audioAssetId, durationSeconds, preTrimClip }) {
  return {
    audioAssetId,
    text: clip.text,
    characterId: clip.characterId,
    characterName: clip.characterName,
    signature: clip.signature,
    durationSeconds,
    seed: clip.seed ?? null,
    preTrimAssetId: preTrimClip.audioAssetId || null,
    preTrimDuration: preTrimClip.durationSeconds ?? null,
  };
}

/**
 * Builds the attachment payload emitted when a trimmed clip is restored to its pre-trim audio.
 * Inputs: active clip metadata, restored asset ID, and restored duration.
 * Outputs: attachment payload with no `takeId` or pre-trim fields.
 * Side effects: none.
 * Failure modes: preserves null restored metadata.
 * @param {{ clip: object, audioAssetId?: string|null, durationSeconds?: number|null }} params - Restore attachment context.
 * @returns {object} Restore take attachment payload.
 */
export function buildRestoreTakeAttachment({ clip, audioAssetId, durationSeconds = clip.preTrimClip?.durationSeconds }) {
  return {
    audioAssetId,
    text: clip.text,
    characterId: clip.characterId,
    characterName: clip.characterName,
    signature: clip.signature,
    durationSeconds,
    seed: clip.seed ?? null,
  };
}

/**
 * Builds the clip record transition after trimming audio to fit a cue.
 * Inputs: active clip, trimmed blob/url/duration, pre-trim snapshot, and uploaded asset ID.
 * Outputs: updated clip record with `preTrimClip` and optional new `audioAssetId`.
 * Side effects: none.
 * Failure modes: omits `audioAssetId` when upload did not produce an asset ID.
 * @param {{ clip: object, blob: Blob, url: string, durationSeconds: number, preTrimClip: object, outputAssetId?: string|null }} params - Trimmed clip fields.
 * @returns {object} Updated clip record.
 */
export function buildTrimmedClipRecord({ clip, blob, url, durationSeconds, preTrimClip, outputAssetId }) {
  return {
    ...clip,
    blob,
    url,
    durationSeconds,
    preTrimClip,
    ...(outputAssetId ? { audioAssetId: outputAssetId } : {}),
  };
}

/**
 * Builds the clip record transition after restoring a pre-trim snapshot.
 * Inputs: active clip and restored blob URL.
 * Outputs: clip record with original blob/duration/asset ID and cleared pre-trim snapshot.
 * Side effects: none.
 * Failure modes: returns active clip unchanged if no pre-trim backup exists.
 * @param {{ clip: object, url: string }} params - Restore clip fields.
 * @returns {object} Restored clip record.
 */
export function buildRestoredClipRecord({ clip, url }) {
  if (!clip?.preTrimClip?.blob) return clip;
  return {
    ...clip,
    blob: clip.preTrimClip.blob,
    url,
    durationSeconds: clip.preTrimClip.durationSeconds,
    audioAssetId: clip.preTrimClip.audioAssetId || null,
    preTrimClip: null,
  };
}

/**
 * Builds the persisted production-job spec for batched subtitle voiceover generation.
 * Inputs: targets, project/media identity, character, plan items/artifacts, and synthesis settings.
 * Outputs: `subtitle_voiceover` job enqueue payload.
 * Side effects: none.
 * Failure modes: safely handles missing project/file names and seeds.
 * @param {{ targets: Array<object>, projectTitle?: string, videoFile?: { name?: string }|null, projectId?: string, activeCharacter: { id: string }, items: Array<object>, artifacts: Array<object>, lockedSeeds?: Record<string, any>, terminology?: any, speechLanguage?: string }} params - Job spec fields.
 * @returns {object} Tracked subtitle job specification.
 */
export function buildTrackedSubtitleJobSpec({
  targets = [],
  projectTitle,
  videoFile,
  projectId,
  activeCharacter,
  items,
  artifacts,
  lockedSeeds,
  terminology,
  speechLanguage,
}) {
  return {
    type: 'subtitle_voiceover',
    title: `${projectTitle || videoFile?.name || 'Subtitle Voiceover'} (${targets.length} frames)`,
    projectId: projectId || null,
    projectTitle: projectTitle || videoFile?.name || '',
    items,
    artifacts,
    metadata: {
      sourceWorkspace: 'subtitles',
      voiceId: activeCharacter.id,
      voiceIds: [...new Set(targets.map(target => target.voiceId))],
      voiceAssignments: Object.fromEntries(targets.map(target => [target.seg.id, target.voiceId])),
      seed: lockedSeeds?.[activeCharacter.id] ?? '',
      terminology,
      speechLanguage,
    },
  };
}

/**
 * Builds export-history metadata for subtitle voiceover and aligned WAV downloads.
 * Inputs: filename, duration, and resolved language display metadata.
 * Outputs: export history entry payload.
 * Side effects: none.
 * Failure modes: uses `null` duration when omitted.
 * @param {{ filename: string, durationSeconds?: number|null, langMeta: { bcp47?: string, label?: string } }} params - Export record fields.
 * @returns {{ filename: string, durationSeconds: number|null, languageCode: string, languageLabel: string }} Export record metadata.
 */
export function buildSubtitleExportRecord({ filename, durationSeconds = null, langMeta = {} }) {
  return {
    filename,
    durationSeconds: durationSeconds ?? null,
    languageCode: langMeta.bcp47,
    languageLabel: langMeta.label,
  };
}
