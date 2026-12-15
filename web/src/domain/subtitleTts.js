/**
 * @fileoverview Pure domain helpers for per-frame and selected-batch subtitle Text-to-Speech generation, timeline alignment, and WAV stitching.
 */

import { SynthesisError } from './errors.js';
import { createSegmentTake } from './projects.js';
import { assertMatchingWaveFormats, assertPcmFormat } from './wavValidation.js';
import {
  DURATION_MISMATCH_TOLERANCE_SEC,
  assertNoUnresolvedDurationMismatches,
  detectDurationMismatches,
  isSpillApprovalValid,
} from './durationMismatch.js';
import { DEFAULT_STEPS, STYLE_MODES } from './presets.js';
import { pickSegmentText, resolveSpeakerLabel } from './subtitles.js';
import { getActiveSubtitleTakeRecord, resolveExplicitSubtitleVoiceOverride, resolveSubtitleVoiceAssignment } from './subtitleVoiceAssignment.js';
import { isSegmentTranslationStale } from './subtitleTiming.js';
import {
  applyBoundaryMicroFades,
  buildWaveHeader,
  concatenateWavBlobs,
  ensureAudioWavBlob,
  inspectWavBuffer,
  prepareCleanPcmSlice,
} from './wavCodec.js';

export const DEFAULT_SUBTITLE_TTS_GUIDANCE = 2;
export const DEFAULT_SUBTITLE_TTS_STEPS = DEFAULT_STEPS;
export const DEFAULT_ALIGNED_FADE_MS = 5;
export const DEFAULT_TIME_ALIGNED_SUFFIX = '-time-aligned-dub';
export const SUBTITLE_VOICEOVER_GAP_OPTIONS = Object.freeze([
  Object.freeze({ ms: 100, label: '0.1s' }),
  Object.freeze({ ms: 200, label: '0.2s' }),
  Object.freeze({ ms: 500, label: '0.5s' }),
  Object.freeze({ ms: 1000, label: '1.0s' }),
]);
export const SUBTITLE_VOICEOVER_PAUSE_MS = 200;
export const DUB_AUDIO_MODE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'duck', label: 'Duck (-16 dB)' }),
  Object.freeze({ id: 'mute', label: 'Mute original' }),
  Object.freeze({ id: 'keep', label: 'Keep original' }),
]);
export const DEFAULT_DUB_AUDIO_MODE = 'duck';

const VALID_SUBTITLE_VOICEOVER_GAPS = new Set(SUBTITLE_VOICEOVER_GAP_OPTIONS.map(option => option.ms));
const VALID_DUB_AUDIO_MODES = new Set(DUB_AUDIO_MODE_OPTIONS.map(option => option.id));
const KHMER_SCRIPT_PATTERN = /[\u1780-\u17FF]/;

/**
 * Validates a dubbed MP4 original-audio mix mode against `duck`, `mute`, and `keep`.
 * Inputs: candidate mode string.
 * Outputs: normalized mode string, defaulting to `DEFAULT_DUB_AUDIO_MODE` (`'duck'`).
 * Side effects: none.
 * Failure modes: returns `'duck'` for unrecognized or non-string inputs.
 * @param {unknown} rawMode - Candidate mix mode.
 * @returns {'duck'|'mute'|'keep'} Validated mix mode.
 */
export function normalizeDubAudioMode(rawMode) {
  const cleaned = typeof rawMode === 'string' ? rawMode.trim().toLowerCase() : '';
  return VALID_DUB_AUDIO_MODES.has(cleaned) ? cleaned : DEFAULT_DUB_AUDIO_MODE;
}

/**
 * Validates a subtitle voiceover pause gap against the supported selector presets (`100`, `200`, `500`, `1000` ms).
 * Inputs: candidate gap duration in milliseconds.
 * Outputs: supported preset duration in milliseconds, defaulting to `SUBTITLE_VOICEOVER_PAUSE_MS` (`200`).
 * Side effects: none.
 * Failure modes: returns `200` for unrecognized, non-numeric, or empty values.
 * @param {unknown} rawMs - Candidate pause duration in milliseconds.
 * @returns {number} Validated pause gap in milliseconds.
 */
export function normalizeSubtitleVoiceoverGapMs(rawMs) {
  const numeric = Number(rawMs);
  return VALID_SUBTITLE_VOICEOVER_GAPS.has(numeric) ? numeric : SUBTITLE_VOICEOVER_PAUSE_MS;
}

/**
 * Formats a subtitle voiceover gap in milliseconds into its short human label (`0.2s`).
 * Inputs: gap duration in milliseconds.
 * Outputs: formatted seconds label.
 * Side effects: none.
 * Failure modes: falls back to the default `0.2s` label for unrecognized values.
 * @param {unknown} rawMs - Pause gap in milliseconds.
 * @returns {string} Compact label such as `0.2s` or `1.0s`.
 */
export function formatSubtitleVoiceoverGapLabel(rawMs) {
  const normalized = normalizeSubtitleVoiceoverGapMs(rawMs);
  const match = SUBTITLE_VOICEOVER_GAP_OPTIONS.find(option => option.ms === normalized);
  return match ? match.label : '0.2s';
}

/**
 * Returns true when `text` contains Khmer Unicode characters so Khmer number normalization applies automatically.
 * Inputs: candidate string.
 * Outputs: boolean indicating Khmer script presence.
 * Side effects: none.
 * Failure modes: returns false for non-string or empty inputs.
 * @param {unknown} text - Text to inspect.
 * @returns {boolean} True when Khmer characters are present.
 */
export function isKhmerScriptText(text) {
  return typeof text === 'string' && KHMER_SCRIPT_PATTERN.test(text);
}

/**
 * Resolves the exact single-language text that should be spoken for one subtitle frame.
 * Inputs: subtitle `segment` and `useTranslation` flag.
 * Outputs: trimmed speech string (empty string if blank).
 * Side effects: none.
 * Failure modes: returns `''` for null/invalid segment inputs.
 * @param {{ text?: string, translatedText?: string }|null} segment - Subtitle cue record.
 * @param {boolean} [useTranslation=false] - Whether translated text mode is active.
 * @returns {string} Trimmed text to synthesize.
 */
export function resolveSubtitleSpeechText(segment, useTranslation = false) {
  if (!segment) return '';
  if (useTranslation) return isSegmentTranslationStale(segment) ? '' : (segment.translatedText || '').trim();
  return pickSegmentText(segment, false, false);
}

/**
 * Computes a stable cache/staleness signature for a generated subtitle voice clip.
 * Inputs: `{ text, characterId, anchorTag, pronunciationTag, languageTag }`.
 * Outputs: canonical signature string.
 * Side effects: none.
 * Failure modes: coerces missing fields safely to empty strings.
 * @param {{ text?: string, characterId?: string, anchorTag?: string, pronunciationTag?: string, languageTag?: string }} [spec] - Signature inputs.
 * @returns {string} Signature string.
 */
export function buildSubtitleSpeechSignature({ text = '', characterId = '', anchorTag = '', pronunciationTag = '', languageTag = '' } = {}) {
  let signature = `${characterId}\0${anchorTag}\0${String(text).trim()}`;
  if (pronunciationTag) signature += `\0${pronunciationTag}`;
  if (languageTag) signature += `\0${languageTag}`;
  return signature;
}

/**
 * Returns the subset of `segments` whose `id` is present in `selectedIds`, preserving timeline order.
 * Inputs: ordered `segments` array and iterable `selectedIds`.
 * Outputs: filtered ordered segment array.
 * Side effects: none.
 * Failure modes: returns `[]` for invalid/empty inputs.
 * @param {Array<{ id: string }>} segments - Ordered subtitle segments.
 * @param {Iterable<string>|null|undefined} selectedIds - Selected segment IDs.
 * @returns {Array<object>} Selected segments in timeline order.
 */
export function selectOrderedSegments(segments, selectedIds) {
  if (!Array.isArray(segments) || !segments.length || !selectedIds) return [];
  const lookup = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  if (!lookup.size) return [];
  return segments.filter(seg => Boolean(seg?.id && lookup.has(seg.id)));
}

/**
 * Resolves an explicit full-dialogue or selected-cue narration scope and
 * reports missing or stale translations without silently filtering dialogue.
 */
export function resolveSubtitleDubNarrationScope({
  segments = [],
  selectedIds = [],
  useTranslation = false,
  scope = 'all',
} = {}) {
  const normalizedScope = scope === 'selected' ? 'selected' : 'all';
  const dialogueSegments = (segments || []).filter(segment => Boolean(pickSegmentText(segment, false, false)));
  const selectedSegments = selectOrderedSegments(dialogueSegments, selectedIds);
  const scopedSegments = normalizedScope === 'selected' ? selectedSegments : dialogueSegments;
  const missingTranslationIds = useTranslation
    ? scopedSegments.filter(segment => !String(segment?.translatedText || '').trim()).map(segment => segment.id)
    : [];
  const staleTranslationIds = useTranslation
    ? scopedSegments.filter(segment => Boolean(String(segment?.translatedText || '').trim()) && isSegmentTranslationStale(segment)).map(segment => segment.id)
    : [];
  const eligibleSegments = scopedSegments.filter(segment => Boolean(resolveSubtitleSpeechText(segment, useTranslation)));
  return {
    scope: normalizedScope,
    segments: scopedSegments,
    eligibleSegments,
    missingTranslationIds,
    staleTranslationIds,
    selectionRequired: normalizedScope === 'selected' && selectedSegments.length === 0,
  };
}

/**
 * Resolves the synthesis voice for one cue. An explicit cue voice that differs
 * from its active take is a per-cue override; otherwise a speaker mapping can
 * supersede the voice recorded by an older take. The selected voice is the
 * fallback for cues without either assignment.
 *
 * @param {object} segment - Subtitle cue.
 * @param {{speakerVoiceMap?: object, fallbackVoiceId?: string}} [options] - Voice assignment context.
 * @returns {string} Resolved voice profile ID, or an empty string when none is available.
 */
export function resolveSubtitleVoiceId(segment, { speakerVoiceMap = {}, fallbackVoiceId = '' } = {}) {
  return resolveSubtitleVoiceAssignment(segment, { speakerVoiceMap, fallbackVoiceId });
}

export function normalizeSpeakerVoiceMap(rawMap) {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return {};
  const result = Object.create(null);
  for (const [rawSpeakerId, rawVoiceId] of Object.entries(rawMap)) {
    const speakerId = rawSpeakerId.trim();
    const voiceId = typeof rawVoiceId === 'string' ? rawVoiceId.trim() : '';
    if (speakerId && voiceId) result[speakerId] = voiceId;
  }
  return result;
}

export function buildSubtitleSpeakerAssignments({
  segments = [],
  speakers = [],
  speakerNames = {},
  speakerVoiceMap = {},
  characters = [],
  fallbackVoiceId = '',
} = {}) {
  const availableVoiceIds = new Set((characters || []).map(character => character?.id).filter(Boolean));
  return (speakers || []).map(speakerId => {
    const cueSegments = (segments || []).filter(segment => segment?.speakerId === speakerId);
    const resolvedIds = cueSegments.map(segment => resolveSubtitleVoiceId(segment, { speakerVoiceMap, fallbackVoiceId }));
    const uniqueIds = [...new Set(resolvedIds.filter(Boolean))];
    const mapVoiceId = typeof speakerVoiceMap?.[speakerId] === 'string' ? speakerVoiceMap[speakerId] : '';
    const voiceId = mapVoiceId || (uniqueIds.length === 1 ? uniqueIds[0] : '');
    const hasExplicitAssignment = Boolean(mapVoiceId) || cueSegments.every(segment => Boolean(resolveExplicitSubtitleVoiceOverride(segment)));
    const overrideCount = cueSegments.filter(segment => Boolean(resolveExplicitSubtitleVoiceOverride(segment))).length;
    return {
      id: speakerId,
      name: speakerNames?.[speakerId]?.trim() || resolveSpeakerLabel(speakerId, speakerNames),
      cueCount: cueSegments.length,
      voiceId,
      overrideCount,
      assigned: cueSegments.length > 0 && hasExplicitAssignment && resolvedIds.every(id => availableVoiceIds.has(id)),
    };
  });
}

/**
 * Builds one deterministic, ordered plan for subtitle voiceover generation and
 * tracked-job persistence. Current clips are marked reusable only when both
 * their input signature and in-memory audio bytes match.
 *
 * @param {object} spec - Cue selection, language, voice, signatures, and clip state.
 * @returns {{targets: object[], items: object[], artifacts: object[], missingTextIds: string[]}}
 */
export function buildSubtitleVoiceoverPlan({
  segments = [],
  selectedIds = [],
  useTranslation = false,
  speakerVoiceMap = {},
  fallbackVoiceId = '',
  anchorTagsByVoiceId = {},
  pronunciationSignature = '',
  speechLanguage = '',
  existingClips = {},
} = {}) {
  const targets = [];
  const items = [];
  const artifacts = [];
  const missingTextIds = [];
  for (const seg of selectOrderedSegments(segments, selectedIds)) {
    const text = resolveSubtitleSpeechText(seg, useTranslation);
    if (!text) {
      missingTextIds.push(seg.id);
      continue;
    }
    const voiceId = resolveSubtitleVoiceId(seg, { speakerVoiceMap, fallbackVoiceId });
    const anchorTag = String(anchorTagsByVoiceId?.[voiceId] || '');
    const signature = buildSubtitleSpeechSignature({
      text,
      characterId: voiceId,
      anchorTag,
      pronunciationTag: pronunciationSignature,
      languageTag: speechLanguage,
    });
    const existing = existingClips?.[seg.id];
    const isCurrent = Boolean(existing?.signature === signature && existing?.blob);
    const assetId = isCurrent ? (existing.audioAssetId || null) : null;
    const target = { seg, text, voiceId, anchorTag, signature, isCurrent };
    targets.push(target);
    items.push({
      itemId: seg.id,
      segmentId: seg.id,
      label: `Frame #${targets.length}`,
      status: isCurrent ? 'completed' : 'pending',
      inputSignature: signature,
      outputAssetId: assetId,
      metadata: { text, voiceId, signature, speakerId: seg.speakerId || null, sourceText: seg.text },
    });
    if (isCurrent && assetId) {
      artifacts.push({
        itemId: seg.id,
        segmentId: seg.id,
        assetId,
        kind: 'audio',
        fileName: `frame-${String(targets.length).padStart(2, '0')}.wav`,
        mimeType: 'audio/wav',
        durationSeconds: existing.durationSeconds ?? null,
        signature,
      });
    }
  }
  return { targets, items, artifacts, missingTextIds };
}

/**
 * Confirms a pending narration target still describes the current cue and
 * synthesis context after an asynchronous engine or storage operation.
 */
export function isSubtitleVoiceoverTargetCurrent({
  target,
  segment,
  current = {},
} = {}) {
  if (!target || !segment || segment.id !== target.segmentId || segment.id !== target.seg?.id) return false;
  const expected = target.context || {};
  if (current.hasRevisionConflict) return false;
  if (expected.projectId !== current.projectId
    || expected.transcriptEpoch !== current.transcriptEpoch
    || expected.videoFile !== current.videoFile
    || expected.useTranslation !== current.useTranslation
    || expected.speechLanguage !== current.speechLanguage
    || expected.pronunciationSignature !== current.pronunciationSignature
    || expected.hasRevisionConflict !== current.hasRevisionConflict) return false;
  const text = resolveSubtitleSpeechText(segment, current.useTranslation);
  if (!text || text !== target.text) return false;
  const voiceId = resolveSubtitleVoiceId(segment, {
    speakerVoiceMap: current.speakerVoiceMap,
    fallbackVoiceId: current.fallbackVoiceId,
  });
  if (voiceId !== target.voiceId) return false;
  const anchorTag = String(current.anchorTagsByVoiceId?.[voiceId] || '');
  const signature = buildSubtitleSpeechSignature({
    text,
    characterId: voiceId,
    anchorTag,
    pronunciationTag: current.pronunciationSignature,
    languageTag: current.speechLanguage,
  });
  return signature === target.signature;
}

/**
 * Builds the `synthesizeSpeech.execute` command payload for a subtitle frame.
 * Inputs: `{ text, character, anchor, cachedUpload, seed, pronunciationRules, terminology, sourceLanguage }`.
 * Outputs: synthesis command object compatible with `createSynthesizeSpeechUseCase`.
 * Side effects: none.
 * Failure modes: returns a command object with safe defaults; validation occurs in `validateGenerationInput`.
 * @param {{ text: string, character: object, anchor?: object|null, cachedUpload?: object|null, seed?: number|string|null, pronunciationRules?: Array<object>, terminology?: Array<object>, sourceLanguage?: string }} params - Synthesis spec.
 * @returns {object} Synthesis command payload.
 */
export function buildSubtitleSynthesisCommand({ text, character, anchor = null, cachedUpload = null, seed = '', pronunciationRules, terminology, sourceLanguage }) {
  const cleanText = String(text || '').trim();
  const effectiveSeed = seed != null && seed !== ''
    ? seed
    : (anchor?.seed != null ? anchor.seed : (!anchor && character?.defaultSeed != null ? character.defaultSeed : ''));
  const command = {
    script: cleanText,
    character,
    anchor,
    cachedUpload,
    guidance: DEFAULT_SUBTITLE_TTS_GUIDANCE,
    steps: DEFAULT_SUBTITLE_TTS_STEPS,
    seed: effectiveSeed,
    autoFormatKhmer: isKhmerScriptText(cleanText),
    styleMode: STYLE_MODES.AUTO,
    customStyle: '',
    denoiseReference: false,
    masterAudio: true,
  };
  if (Array.isArray(pronunciationRules)) command.pronunciationRules = pronunciationRules;
  if (Array.isArray(terminology)) command.terminology = terminology;
  if (sourceLanguage) command.sourceLanguage = sourceLanguage;
  return command;
}

/**
 * Combines one or more generated subtitle WAV clips into a single continuous WAV Blob.
 * Inputs: ordered array of `Blob` clips and optional pause duration in ms (`pauseMs`).
 * Outputs: single `audio/wav` `Blob` (returns null if no blobs provided).
 * Side effects: reads binary buffers from input blobs when stitching 2+ clips.
 * Failure modes: throws SynthesisError if multi-clip PCM headers are invalid or mismatched.
 * @param {Blob[]} blobs - Ordered WAV audio blobs.
 * @param {number} [pauseMs=SUBTITLE_VOICEOVER_PAUSE_MS] - Silence gap between subtitle frames.
 * @returns {Promise<Blob|null>} Combined WAV Blob or null when empty.
 */
export async function buildCombinedVoiceoverBlob(blobs, pauseMs = SUBTITLE_VOICEOVER_PAUSE_MS) {
  if (!Array.isArray(blobs) || blobs.length === 0) return null;
  if (blobs.length === 1) return ensureAudioWavBlob(blobs[0]);
  return concatenateWavBlobs(blobs, pauseMs);
}

/**
 * Derives a clean `.wav` export filename from the active video filename and suffix.
 * Inputs: optional `videoFile` and filename `suffix`.
 * Outputs: sanitized `.wav` filename string.
 * Side effects: none.
 * Failure modes: falls back to `subtitle` stem when file name is unavailable.
 * @param {{ name?: string }|null|undefined} videoFile - Source media file.
 * @param {string} [suffix='-voiceover'] - Descriptive suffix appended before `.wav`.
 * @returns {string} Export filename ending in `.wav`.
 */
export function buildVoiceoverDownloadFilename(videoFile, suffix = '-voiceover') {
  const stem = String(videoFile?.name || 'subtitle').replace(/\.[^.]+$/, '') || 'subtitle';
  return `${stem}${suffix}.wav`;
}

function resolveDubSpillConfig(spillOrOptions) {
  if (!spillOrOptions || typeof spillOrOptions !== 'object') return { spillApprovals: {}, mediaDuration: 0 };
  if ('spillApprovals' in spillOrOptions || 'mediaDuration' in spillOrOptions) {
    return {
      spillApprovals: spillOrOptions.spillApprovals || {},
      mediaDuration: Number(spillOrOptions.mediaDuration) || 0,
    };
  }
  return { spillApprovals: spillOrOptions, mediaDuration: 0 };
}

/**
 * Collects time-aligned WAV clips for dubbed MP4 export, respecting selected frames when any selected frame has audio.
 * Inputs: ordered `segments`, `selectedIds`, `segmentClips` map, and optional `spillOrOptions` (`spillApprovals` or `{ spillApprovals, mediaDuration }`).
 * Outputs: ordered array of `{ segmentId, start, end, blob, allowOverflow? }`.
 * Side effects: none.
 * Failure modes: returns `[]` when no matching segments have generated audio blobs.
 * @param {Array<{ id: string, start?: number, end?: number }>} segments - Timeline subtitle segments.
 * @param {Iterable<string>|null|undefined} selectedIds - Active selection IDs.
 * @param {Record<string, { blob?: Blob }>} segmentClips - Generated clip records keyed by segment ID.
 * @param {Record<string, object>|{ spillApprovals?: Record<string, object>, mediaDuration?: number }} [spillOrOptions] - Spill approvals or options.
 * @returns {Array<{ segmentId: string, start: number, end: number, blob: Blob, allowOverflow?: boolean }>} Ordered dub clips.
 */
export function buildDubExportClips(segments, selectedIds, segmentClips, spillOrOptions = {}) {
  if (!Array.isArray(segments) || !segments.length || !segmentClips) return [];
  const { spillApprovals, mediaDuration } = resolveDubSpillConfig(spillOrOptions);
  const selected = selectOrderedSegments(segments, selectedIds).filter(seg => Boolean(segmentClips[seg.id]?.blob));
  const matched = selected.length > 0 ? selected : segments.filter(seg => Boolean(segmentClips[seg.id]?.blob));
  const indexById = new Map(segments.map((seg, i) => [seg.id, i]));
  return matched.map(seg => {
    const start = Number.isFinite(Number(seg.start)) ? Math.max(0, Number(seg.start)) : 0;
    const rawEnd = Number.isFinite(Number(seg.end)) ? Number(seg.end) : start;
    const idx = indexById.get(seg.id) ?? -1;
    const nextSeg = idx >= 0 && idx < segments.length - 1 ? segments[idx + 1] : null;
    const allowOverflow = isSpillApprovalValid(spillApprovals?.[seg.id], {
      segment: seg, clip: segmentClips[seg.id], nextSegment: nextSeg, mediaDuration,
    });
    return { segmentId: seg.id, start, end: Math.max(start, rawEnd), blob: segmentClips[seg.id].blob, ...(allowOverflow ? { allowOverflow: true } : {}) };
  });
}

/**
 * Derives a clean `-dubbed.mp4` export filename from the active video file.
 * Inputs: optional `videoFile`.
 * Outputs: sanitized filename ending in `-dubbed.mp4`.
 * Side effects: none.
 * Failure modes: falls back to `subtitle-dubbed.mp4` when filename is unavailable.
 * @param {{ name?: string }|null|undefined} videoFile - Source video file.
 * @returns {string} Export filename ending in `-dubbed.mp4`.
 */
export function buildDubDownloadFilename(videoFile) {
  const stem = String(videoFile?.name || 'subtitle').replace(/\.[^.]+$/, '') || 'subtitle';
  return `${stem}-dubbed.mp4`;
}

/**
 * Derives a clean time-aligned dub `.wav` export filename from the active video file.
 * Inputs: optional `videoFile` and filename `suffix`.
 * Outputs: sanitized filename ending in `.wav`.
 * Side effects: none.
 * Failure modes: falls back to `subtitle` stem when filename is unavailable.
 * @param {{ name?: string }|null|undefined} videoFile - Source media file.
 * @param {string} [suffix='-time-aligned-dub'] - Descriptive suffix appended before `.wav`.
 * @returns {string} Export filename ending in `.wav`.
 */
export function buildTimeAlignedDubDownloadFilename(videoFile, suffix = DEFAULT_TIME_ALIGNED_SUFFIX) {
  return buildVoiceoverDownloadFilename(videoFile, suffix);
}

function filterAndOrderTargetClips(segments, selectedIds, segmentClips) {
  if (!Array.isArray(segments) || !segments.length || !segmentClips) return [];
  const selected = selectOrderedSegments(segments, selectedIds).filter(s => Boolean(segmentClips[s.id]?.blob));
  const pool = selected.length > 0 ? selected : segments.filter(s => Boolean(segmentClips[s.id]?.blob));
  return pool
    .map(s => {
      const start = Number.isFinite(Number(s.start)) ? Math.max(0, Number(s.start)) : 0;
      const rawEnd = Number.isFinite(Number(s.end)) ? Number(s.end) : start;
      return { id: s.id, start, end: Math.max(start, rawEnd), blob: segmentClips[s.id].blob };
    })
    .sort((a, b) => a.start - b.start);
}

async function decodeAlignmentClip(item, index, baseInfo, expectedSampleRate) {
  const buffer = await item.blob.arrayBuffer();
  const info = inspectWavBuffer(buffer);
  assertPcmFormat(info, index);
  if (expectedSampleRate && info.sampleRate !== expectedSampleRate) {
    throw new SynthesisError(
      `Segment #${index + 1} has mismatched sample rate: expected ${expectedSampleRate} Hz, received ${info.sampleRate} Hz.`,
      { code: 'WAV_FORMAT_MISMATCH' }
    );
  }
  if (baseInfo) assertMatchingWaveFormats(baseInfo, info, index);
  const pcm = prepareCleanPcmSlice(buffer, info);
  return { ...item, info, pcm };
}

async function decodeTargetClips(targets, sampleRate) {
  const decoded = [];
  for (let i = 0; i < targets.length; i++) {
    const baseInfo = i > 0 ? decoded[0].info : null;
    decoded.push(await decodeAlignmentClip(targets[i], i, baseInfo, sampleRate));
  }
  return decoded;
}

function resolveNextBoundaryFrame(index, ordered, totalDuration, sampleRate) {
  if (index < ordered.length - 1) {
    return Math.round(ordered[index + 1].start * sampleRate);
  }
  if (Number.isFinite(totalDuration) && totalDuration > 0) {
    return Math.round(totalDuration * sampleRate);
  }
  return Infinity;
}

function placeClipWithinWindow(spec) {
  const { clipPcm, targetStartFrame, boundaryFrame, baseInfo } = spec;
  const clipFrames = Math.floor(clipPcm.byteLength / baseInfo.blockAlign);
  const maxAvailableFrames = Math.max(0, boundaryFrame - targetStartFrame);
  if (clipFrames <= maxAvailableFrames) {
    return { pcm: clipPcm, placedFrames: clipFrames, clamped: false, requestedFrames: clipFrames };
  }
  const clampedBytes = new Uint8Array(clipPcm.slice(0, maxAvailableFrames * baseInfo.blockAlign));
  applyBoundaryMicroFades(clampedBytes, baseInfo, DEFAULT_ALIGNED_FADE_MS);
  return { pcm: clampedBytes, placedFrames: maxAvailableFrames, clamped: true, requestedFrames: clipFrames };
}

function createClampedWarning(item, requestedFrames, maxFrames, sampleRate) {
  const requestedSec = requestedFrames / sampleRate;
  const maxSec = maxFrames / sampleRate;
  return {
    segmentId: item.id,
    requestedDuration: requestedSec,
    maxDuration: maxSec,
    message: `Clip for cue #${item.id} (${requestedSec.toFixed(2)}s) exceeded window (${maxSec.toFixed(2)}s); clamped with micro-fade.`,
  };
}

function assembleAlignedTrackFrames(decoded, totalDuration, baseInfo) {
  const { sampleRate, blockAlign } = baseInfo;
  const parts = [];
  const warnings = [];
  let currentFrame = 0;
  for (let i = 0; i < decoded.length; i++) {
    const item = decoded[i];
    const startFrame = Math.round(item.start * sampleRate);
    if (startFrame > currentFrame) {
      parts.push(new Uint8Array((startFrame - currentFrame) * blockAlign));
      currentFrame = startFrame;
    }
    const boundary = resolveNextBoundaryFrame(i, decoded, totalDuration, sampleRate);
    const res = placeClipWithinWindow({ clipPcm: item.pcm, targetStartFrame: startFrame, boundaryFrame: boundary, baseInfo });
    const clampedSec = (res.requestedFrames - res.placedFrames) / sampleRate;
    if (res.clamped && clampedSec > DURATION_MISMATCH_TOLERANCE_SEC) {
      warnings.push(createClampedWarning(item, res.requestedFrames, res.placedFrames, sampleRate));
    }
    parts.push(res.pcm);
    currentFrame += res.placedFrames;
  }
  return { parts, currentFrame, warnings };
}

function appendTrailingSilence(parts, totalDuration, currentFrame, baseInfo) {
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) return currentFrame;
  const targetTotal = Math.round(totalDuration * baseInfo.sampleRate);
  if (targetTotal <= currentFrame) return currentFrame;
  parts.push(new Uint8Array((targetTotal - currentFrame) * baseInfo.blockAlign));
  return targetTotal;
}

function createTrackWavBlob(baseInfo, parts) {
  const dataLength = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const header = buildWaveHeader({ ...baseInfo, dataLength });
  return new Blob([header, ...parts], { type: 'audio/wav' });
}

async function applyTrackMastering(blob, audioMaster, signal, logger = null) {
  if (!audioMaster?.masterWav) return { blob, mastered: false };
  try {
    const res = await audioMaster.masterWav(blob, { signal });
    return { blob: res.blob || blob, mastered: res.mastered ?? true };
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'SynthesisCancelledError') throw err;
    logger?.warn?.('assembleTimelineAlignedVoiceover.masterWav', err?.message || 'Mastering degraded to unmastered WAV');
    return { blob, mastered: false };
  }
}

function buildDecodedClipDurations(decoded, segmentClips) {
  const map = { ...(segmentClips || {}) };
  for (const item of decoded) {
    const existing = segmentClips?.[item.id];
    const wavDuration = item.info.byteRate > 0 ? item.info.dataSize / item.info.byteRate : 0;
    const durationSeconds = Number.isFinite(existing?.durationSeconds) && existing.durationSeconds > 0
      ? existing.durationSeconds
      : wavDuration;
    map[item.id] = { ...(existing || {}), blob: item.blob, durationSeconds };
  }
  return map;
}

/**
 * Assembles generated subtitle clips into a single time-aligned PCM WAV track.
 * Inputs: `{ segments, segmentClips, totalDuration, sampleRate, audioMaster, signal, selectedIds, strictDurationCheck, spillApprovals }`.
 * Outputs: Promise resolving to `{ blob, duration, clipCount, warnings, mismatches, sampleRate, mastered }`.
 * Side effects: reads ArrayBuffer from clips, applies optional audio mastering.
 * Failure modes: returns empty descriptor on missing clips; throws SynthesisError on WAV format mismatch or ValidationError when `strictDurationCheck` detects unresolved mismatches.
 * @param {object} params - Assembly spec.
 * @returns {Promise<{ blob: Blob|null, duration: number, clipCount: number, warnings: Array<object>, mismatches: Array<object>, sampleRate: number, mastered: boolean }>} Aligned WAV result.
 */
export async function assembleTimelineAlignedVoiceover(spec = {}) {
  const {
    segments = [], segmentClips = {}, totalDuration = 0, sampleRate = null, audioMaster = null,
    signal = null, selectedIds = null, strictDurationCheck = false, spillApprovals = {}, logger = null,
  } = spec;
  const targets = filterAndOrderTargetClips(segments, selectedIds, segmentClips);
  if (!targets.length) {
    return { blob: null, duration: 0, clipCount: 0, warnings: [], mismatches: [], sampleRate: sampleRate || 0, mastered: false };
  }
  const decoded = await decodeTargetClips(targets, sampleRate);
  const baseInfo = decoded[0].info;
  const mismatchReport = detectDurationMismatches({
    segments,
    segmentClips: buildDecodedClipDurations(decoded, segmentClips),
    mediaDuration: totalDuration,
    spillApprovals,
    selectedIds,
    targetOnly: true,
  });
  if (strictDurationCheck) assertNoUnresolvedDurationMismatches(mismatchReport);
  const { parts, currentFrame, warnings } = assembleAlignedTrackFrames(decoded, totalDuration, baseInfo);
  const finalFrame = appendTrailingSilence(parts, totalDuration, currentFrame, baseInfo);
  const rawBlob = createTrackWavBlob(baseInfo, parts);
  const { blob, mastered } = await applyTrackMastering(rawBlob, audioMaster, signal, logger);
  return {
    blob, duration: finalFrame / baseInfo.sampleRate, clipCount: targets.length,
    warnings, mismatches: mismatchReport.unresolved, sampleRate: baseInfo.sampleRate, mastered,
  };
}

export const MAX_SUBTITLE_SEGMENT_TAKES = 10;

let subtitleTakeSeq = 0;

function generateSubtitleTakeId(segmentId) {
  subtitleTakeSeq += 1;
  const suffix = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID().slice(0, 8)
    : `${Date.now()}-${subtitleTakeSeq}`;
  return `take-${segmentId}-${suffix}`;
}

function buildSubtitleTakeSettings(clipSpec) {
  return Object.freeze({
    text: typeof clipSpec.text === 'string' ? clipSpec.text : '',
    voiceId: clipSpec.characterId || '',
    characterName: clipSpec.characterName || '',
    signature: typeof clipSpec.signature === 'string' ? clipSpec.signature : '',
    seed: clipSpec.seed ?? null,
    ...(clipSpec.preTrimAssetId ? { preTrimAssetId: clipSpec.preTrimAssetId } : {}),
    ...(Number.isFinite(clipSpec.preTrimDuration) && clipSpec.preTrimDuration > 0 ? { preTrimDuration: clipSpec.preTrimDuration } : {}),
  });
}

function buildSelectedSubtitleTake(segmentId, clipSpec) {
  const duration = Number.isFinite(clipSpec.durationSeconds) && clipSpec.durationSeconds > 0
    ? clipSpec.durationSeconds
    : null;
  return createSegmentTake({
    id: clipSpec.takeId || generateSubtitleTakeId(segmentId),
    audioAssetId: clipSpec.audioAssetId,
    duration,
    isSelected: true,
    settings: buildSubtitleTakeSettings(clipSpec),
  });
}

function buildTakeSpecFromRecord(segment, take) {
  if (!take?.audioAssetId) return null;
  const settings = take.settings || {};
  return Object.freeze({
    takeId: take.id || take.takeId || '',
    audioAssetId: take.audioAssetId,
    durationSeconds: Number.isFinite(take.duration) && take.duration > 0 ? take.duration : null,
    text: typeof settings.text === 'string' ? settings.text : '',
    characterId: settings.voiceId || segment?.voiceId || '',
    characterName: settings.characterName || '',
    signature: typeof settings.signature === 'string' ? settings.signature : '',
    seed: settings.seed ?? null,
    preTrimAssetId: settings.preTrimAssetId || null,
    preTrimDuration: Number.isFinite(settings.preTrimDuration) && settings.preTrimDuration > 0 ? settings.preTrimDuration : null,
  });
}

/**
 * Extracts a persisted audio take specification by take ID (or active take when omitted) from a subtitle segment.
 * Inputs: subtitle `segment` object and optional `takeId`.
 * Outputs: Frozen `{ takeId, audioAssetId, durationSeconds, text, characterId, characterName, signature, seed, preTrimAssetId, preTrimDuration }` or `null`.
 * Side effects: none.
 * Failure modes: returns `null` when no matching take with a durable `audioAssetId` exists.
 * @param {object|null|undefined} segment - Subtitle cue record.
 * @param {string} [takeId=''] - Target take identifier (defaults to active take).
 * @returns {Readonly<object>|null} Take metadata or null.
 */
export function extractSubtitleTakeSpec(segment, takeId = '') {
  const takes = Array.isArray(segment?.takes) ? segment.takes : [];
  if (!takes.length) return null;
  const target = takeId
    ? takes.find(item => item?.id === takeId || item?.takeId === takeId)
    : getActiveSubtitleTakeRecord(segment);
  return buildTakeSpecFromRecord(segment, target);
}

/**
 * Extracts the active persisted audio take specification from a subtitle segment.
 * Inputs: subtitle `segment` object.
 * Outputs: Frozen `{ takeId, audioAssetId, durationSeconds, text, characterId, characterName, signature, seed, preTrimAssetId, preTrimDuration }` or `null`.
 * Side effects: none.
 * Failure modes: returns `null` when no take with a durable `audioAssetId` exists.
 * @param {object|null|undefined} segment - Subtitle cue record.
 * @returns {Readonly<object>|null} Active take metadata or null.
 */
export function extractActiveSubtitleTakeSpec(segment) {
  return extractSubtitleTakeSpec(segment, '');
}

/**
 * Attaches a persisted voiceover `SegmentTake` onto a subtitle segment immutably and idempotently.
 * Inputs: `segments` array, target `segmentId`, and `clipSpec` (`{ audioAssetId, takeId, text, characterId, characterName, signature, durationSeconds, seed, preTrimAssetId, preTrimDuration }`).
 * Outputs: Updated segments array (returns original reference if idempotent or invalid).
 * Side effects: none.
 * Failure modes: returns input segments untouched when `segmentId`, `audioAssetId`, or matching cue is missing.
 * @param {Array<object>} segments - Subtitle segments array.
 * @param {string} segmentId - Target cue id.
 * @param {object} [clipSpec={}] - Persisted take metadata.
 * @returns {Array<object>} Updated segments array.
 */
export function attachSubtitleClipTake(segments, segmentId, clipSpec = {}) {
  if (!Array.isArray(segments) || !segmentId || !clipSpec?.audioAssetId) return Array.isArray(segments) ? segments : [];
  const idx = segments.findIndex(seg => seg?.id === segmentId);
  if (idx < 0) return segments;
  const target = segments[idx];
  const legacyOverride = resolveExplicitSubtitleVoiceOverride(target);
  const nextVoiceId = clipSpec.characterId || target.voiceId || null;
  const currentSpec = extractActiveSubtitleTakeSpec(target);
  const sameAsset = currentSpec?.audioAssetId === clipSpec.audioAssetId && currentSpec?.preTrimAssetId === (clipSpec.preTrimAssetId || null);
  if (sameAsset && (target.voiceId || null) === nextVoiceId) return segments;
  const existingTakes = Array.isArray(target.takes) ? target.takes : [];
  const prior = existingTakes.slice(-(MAX_SUBTITLE_SEGMENT_TAKES - 1)).map(t => Object.freeze({ ...t, isSelected: false, blob: null }));
  const nextTake = buildSelectedSubtitleTake(segmentId, clipSpec);
  const updated = Object.freeze({
    ...target,
    ...(legacyOverride && !target.voiceOverrideId ? { voiceOverrideId: legacyOverride } : {}),
    voiceId: nextVoiceId,
    status: 'ready',
    takes: Object.freeze([...prior, nextTake]),
  });
  return [...segments.slice(0, idx), updated, ...segments.slice(idx + 1)];
}

/**
 * Clears all persisted voiceover takes from a subtitle segment when its clip is removed.
 * Inputs: `segments` array and target `segmentId`.
 * Outputs: Updated segments array with empty `takes` on the target cue.
 * Side effects: none.
 * Failure modes: returns input segments unchanged if target has no takes or does not exist.
 * @param {Array<object>} segments - Subtitle segments array.
 * @param {string} segmentId - Target cue id.
 * @returns {Array<object>} Updated segments array.
 */
export function clearSubtitleSegmentTakes(segments, segmentId) {
  if (!Array.isArray(segments) || !segmentId) return Array.isArray(segments) ? segments : [];
  const idx = segments.findIndex(seg => seg?.id === segmentId);
  if (idx < 0) return segments;
  const target = segments[idx];
  if (!Array.isArray(target.takes) || target.takes.length === 0) return segments;
  const updated = Object.freeze({ ...target, takes: Object.freeze([]), status: 'draft' });
  return [...segments.slice(0, idx), updated, ...segments.slice(idx + 1)];
}

function matchesSubtitleTakeId(take, takeId) {
  return Boolean(take && takeId && (take.id === takeId || take.takeId === takeId));
}

/**
 * Selects a specific persisted voiceover take on a subtitle segment immutably.
 * Inputs: `segments` array, `segmentId`, and `takeId`.
 * Outputs: Updated segments array with `isSelected` and `voiceId` updated on the target cue.
 * Side effects: none.
 * Failure modes: returns input segments unchanged when segment or take is missing or already active.
 * @param {Array<object>} segments - Subtitle segments array.
 * @param {string} segmentId - Target cue id.
 * @param {string} takeId - Take id to activate.
 * @returns {Array<object>} Updated segments array.
 */
export function selectSubtitleSegmentTake(segments, segmentId, takeId) {
  if (!Array.isArray(segments) || !segmentId || !takeId) return Array.isArray(segments) ? segments : [];
  const idx = segments.findIndex(seg => seg?.id === segmentId);
  if (idx < 0) return segments;
  const target = segments[idx];
  const takes = Array.isArray(target.takes) ? target.takes : [];
  const match = takes.find(t => matchesSubtitleTakeId(t, takeId));
  if (!match || match.isSelected) return segments;
  const nextTakes = Object.freeze(takes.map(t => Object.freeze({ ...t, isSelected: matchesSubtitleTakeId(t, takeId) })));
  const legacyOverride = resolveExplicitSubtitleVoiceOverride(target);
  const nextVoiceId = match.settings?.voiceId || target.voiceId || null;
  const updated = Object.freeze({
    ...target,
    ...(legacyOverride && !target.voiceOverrideId ? { voiceOverrideId: legacyOverride } : {}),
    voiceId: nextVoiceId,
    status: 'ready',
    takes: nextTakes,
  });
  return [...segments.slice(0, idx), updated, ...segments.slice(idx + 1)];
}

/**
 * Deletes a persisted voiceover take from a subtitle segment, promoting the newest remaining take if the active take was deleted.
 * Inputs: `segments` array, `segmentId`, and `takeId`.
 * Outputs: Updated segments array.
 * Side effects: none.
 * Failure modes: returns input segments unchanged when segment or take is missing.
 * @param {Array<object>} segments - Subtitle segments array.
 * @param {string} segmentId - Target cue id.
 * @param {string} takeId - Take id to remove.
 * @returns {Array<object>} Updated segments array.
 */
export function deleteSubtitleSegmentTake(segments, segmentId, takeId) {
  if (!Array.isArray(segments) || !segmentId || !takeId) return Array.isArray(segments) ? segments : [];
  const idx = segments.findIndex(seg => seg?.id === segmentId);
  if (idx < 0) return segments;
  const target = segments[idx];
  const takes = Array.isArray(target.takes) ? target.takes : [];
  const victim = takes.find(t => matchesSubtitleTakeId(t, takeId));
  if (!victim) return segments;
  const remaining = takes.filter(t => !matchesSubtitleTakeId(t, takeId));
  if (remaining.length === 0) {
    const updated = Object.freeze({ ...target, takes: Object.freeze([]), status: 'draft' });
    return [...segments.slice(0, idx), updated, ...segments.slice(idx + 1)];
  }
  const hasSelected = remaining.some(t => t?.isSelected);
  const nextTakes = Object.freeze(remaining.map((t, i) => (
    Object.freeze({ ...t, isSelected: hasSelected ? Boolean(t.isSelected) : i === remaining.length - 1 })
  )));
  const activeTake = nextTakes.find(t => t.isSelected) || nextTakes[nextTakes.length - 1];
  const legacyOverride = resolveExplicitSubtitleVoiceOverride(target);
  const nextVoiceId = activeTake?.settings?.voiceId || target.voiceId || null;
  const updated = Object.freeze({
    ...target,
    ...(legacyOverride && !target.voiceOverrideId ? { voiceOverrideId: legacyOverride } : {}),
    voiceId: nextVoiceId,
    status: 'ready',
    takes: nextTakes,
  });
  return [...segments.slice(0, idx), updated, ...segments.slice(idx + 1)];
}

function isValidSpillApprovalEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const start = Number(entry.cueStart);
  const end = Number(entry.cueEnd);
  const clipDur = Number(entry.clipDuration);
  return typeof entry.segmentId === 'string' && Boolean(entry.segmentId)
    && Number.isFinite(start) && start >= 0
    && Number.isFinite(end) && end >= start
    && Number.isFinite(clipDur) && clipDur > 0
    && typeof entry.clipSignature === 'string';
}

/**
 * Validates and normalizes persisted R3-05 speech spill approvals into an immutable lookup map.
 * Inputs: `rawApprovals` candidate record.
 * Outputs: Frozen `Record<string, object>` containing only valid spill approval records.
 * Side effects: none.
 * Failure modes: returns empty frozen object for non-object or malformed inputs.
 * @param {unknown} rawApprovals - Raw spill approval map.
 * @returns {Readonly<Record<string, object>>} Normalized spill approvals.
 */
export function normalizeSpillApprovalsMap(rawApprovals) {
  if (!rawApprovals || typeof rawApprovals !== 'object' || Array.isArray(rawApprovals)) {
    return Object.freeze({});
  }
  const clean = {};
  for (const [segId, entry] of Object.entries(rawApprovals)) {
    if (!segId || typeof segId !== 'string' || !isValidSpillApprovalEntry(entry)) continue;
    clean[segId] = Object.freeze({ ...entry });
  }
  return Object.freeze(clean);
}
