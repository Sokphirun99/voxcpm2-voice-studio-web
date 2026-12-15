/**
 * @fileoverview Pure commit-time preconditions for background production jobs.
 *
 * A background job can finish long after the user edited the project that
 * requested it. These rules answer one question before any generated output is
 * written into a project record or export history: does the output still
 * describe the current project input? They return a verdict instead of
 * throwing so executors can fail closed with an actionable message and keep
 * every already-completed artifact.
 */

import { resolveSubtitleVoiceAssignment } from './subtitleVoiceAssignment.js';

export const JOB_COMMIT_ISSUE = Object.freeze({
  PROJECT_MISSING: 'PROJECT_MISSING',
  PROJECT_DELETED: 'PROJECT_DELETED',
  SEGMENT_MISSING: 'SEGMENT_MISSING',
  SOURCE_TEXT_CHANGED: 'SOURCE_TEXT_CHANGED',
  SPEECH_TEXT_CHANGED: 'SPEECH_TEXT_CHANGED',
  TRANSLATION_CHANGED: 'TRANSLATION_CHANGED',
  VOICE_CHANGED: 'VOICE_CHANGED',
  LANGUAGE_CHANGED: 'LANGUAGE_CHANGED',
  SOURCE_MEDIA_CHANGED: 'SOURCE_MEDIA_CHANGED',
  TRANSCRIPT_CHANGED: 'TRANSCRIPT_CHANGED',
});

const ACCEPT = Object.freeze({ ok: true, issue: null, message: '' });

function reject(issue, message) {
  return { ok: false, issue, message };
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Returns the cue list of either a full project record or an editor snapshot.
 * @param {object|null} project - Project record.
 * @returns {Array<object>} Segment array (never null).
 */
export function getProjectSegments(project) {
  if (!project || typeof project !== 'object') return [];
  if (Array.isArray(project.segments)) return project.segments;
  if (Array.isArray(project.payload?.segments)) return project.payload.segments;
  return [];
}

/**
 * Resolves the persisted source-media asset identity from either the project
 * envelope or its payload.
 * @param {object|null} project - Project record.
 * @returns {string} Asset ID or empty string.
 */
export function getProjectSourceAssetId(project) {
  const candidates = [
    project?.sourceAssetId,
    project?.payload?.sourceAssetId,
    project?.payload?.sourceAsset?.id,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

/**
 * Reads the persisted subtitle speaker-to-voice map.
 * @param {object|null} project - Project record.
 * @returns {object} Speaker voice map.
 */
export function getProjectSpeakerVoiceMap(project) {
  const map = project?.settings?.subtitleOptions?.speakerVoiceMap
    ?? project?.payload?.subtitleOptions?.speakerVoiceMap
    ?? project?.subtitleOptions?.speakerVoiceMap;
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

/**
 * Resolves the project's persisted translation target language.
 * @param {object|null} project - Project record.
 * @returns {string} Language code or empty string.
 */
export function getProjectTargetLanguage(project) {
  return normalizeText(project?.targetLanguage
    || project?.payload?.translatedLanguage
    || project?.settings?.subtitleOptions?.targetLanguage);
}

/**
 * Builds a stable signature over reviewed cue content. Order is significant.
 * @param {Array<object>} segments - Cue list.
 * @returns {string} Deterministic signature.
 */
export function buildTranscriptSignature(segments) {
  const list = Array.isArray(segments) ? segments : [];
  return JSON.stringify(list.map(seg => [
    String(seg?.id ?? ''),
    String(seg?.start ?? ''),
    String(seg?.end ?? ''),
    String(seg?.text ?? ''),
  ]));
}

function projectBaseVerdict(project) {
  if (!project || typeof project !== 'object') {
    return reject(JOB_COMMIT_ISSUE.PROJECT_MISSING, 'The project no longer exists. Reopen it and retry.');
  }
  if (project.deletedAt) {
    return reject(JOB_COMMIT_ISSUE.PROJECT_DELETED, 'The project was deleted. Restore or reopen it before retrying.');
  }
  return ACCEPT;
}

function findSegment(project, segmentId) {
  return getProjectSegments(project).find(seg => seg?.id === segmentId) || null;
}

/**
 * Validates that a subtitle voice take still matches the cue text, translation
 * and voice intent that produced it.
 * @param {object} spec - Validation inputs.
 * @param {object|null} spec.project - Authoritative project record.
 * @param {string} spec.segmentId - Target cue ID.
 * @param {string} spec.sourceText - Cue source text captured at enqueue.
 * @param {string} spec.speechText - Text that was synthesized.
 * @param {string} [spec.expectedVoiceId] - Resolved voice ID at enqueue.
 * @returns {{ok: boolean, issue: string|null, message: string}} Verdict.
 */
export function validateSubtitleVoiceCommit({ project, segmentId, sourceText, speechText, expectedVoiceId = '' }) {
  const base = projectBaseVerdict(project);
  if (!base.ok) return base;
  const segment = findSegment(project, segmentId);
  if (!segment) {
    return reject(JOB_COMMIT_ISSUE.SEGMENT_MISSING, 'The target cue was removed after this job was queued. Generated audio was kept but not attached.');
  }
  const currentSource = normalizeText(segment.text);
  const expectedSource = normalizeText(sourceText);
  if (expectedSource && currentSource !== expectedSource) {
    return reject(JOB_COMMIT_ISSUE.SOURCE_TEXT_CHANGED, 'The cue text changed after this job was queued. Review the current text and regenerate.');
  }
  const expectedSpeech = normalizeText(speechText);
  const currentSpeech = normalizeText(segment.translatedText);
  if (expectedSpeech && expectedSpeech !== expectedSource && currentSpeech !== expectedSpeech) {
    return reject(JOB_COMMIT_ISSUE.TRANSLATION_CHANGED, 'The reviewed translation changed after this job was queued. Review it and regenerate.');
  }
  if (expectedVoiceId) {
    const currentVoice = resolveSubtitleVoiceAssignment(segment, {
      speakerVoiceMap: getProjectSpeakerVoiceMap(project),
      fallbackVoiceId: expectedVoiceId,
    });
    if (currentVoice && currentVoice !== expectedVoiceId) {
      return reject(JOB_COMMIT_ISSUE.VOICE_CHANGED, 'The cue or speaker voice changed after this job was queued. Generated audio was kept but not attached.');
    }
  }
  return ACCEPT;
}

/**
 * Validates that a TTS batch take still matches the segment text and voice.
 * @param {object} spec - Validation inputs.
 * @param {object|null} spec.project - Authoritative project record.
 * @param {string} spec.segmentId - Target segment ID.
 * @param {string} spec.expectedText - Text synthesized for the item.
 * @param {string} [spec.expectedVoiceId] - Voice ID used for the item.
 * @returns {{ok: boolean, issue: string|null, message: string}} Verdict.
 */
export function validateTtsSegmentCommit({ project, segmentId, expectedText, expectedVoiceId = '' }) {
  const base = projectBaseVerdict(project);
  if (!base.ok) return base;
  const segment = findSegment(project, segmentId);
  if (!segment) {
    return reject(JOB_COMMIT_ISSUE.SEGMENT_MISSING, 'The target segment was removed after this job was queued. Generated audio was kept but not attached.');
  }
  const currentText = normalizeText(segment.text);
  const expected = normalizeText(expectedText);
  if (expected && currentText !== expected) {
    return reject(JOB_COMMIT_ISSUE.SOURCE_TEXT_CHANGED, 'The segment text changed after this job was queued. Review the current text and regenerate.');
  }
  if (expectedVoiceId) {
    const currentVoice = resolveSubtitleVoiceAssignment(segment, { fallbackVoiceId: expectedVoiceId });
    if (currentVoice && currentVoice !== expectedVoiceId) {
      return reject(JOB_COMMIT_ISSUE.VOICE_CHANGED, 'The segment voice changed after this job was queued. Generated audio was kept but not attached.');
    }
  }
  return ACCEPT;
}

/**
 * Validates that a translation result cannot overwrite a newer source text,
 * target language change or manually edited translation.
 * @param {object} spec - Validation inputs.
 * @param {object|null} spec.project - Authoritative project record.
 * @param {string} spec.segmentId - Target cue ID.
 * @param {string} spec.sourceText - Source text sent for translation.
 * @param {string} [spec.targetLanguage] - Requested target language.
 * @param {string} [spec.baseTranslatedText] - Translation present when queued.
 * @returns {{ok: boolean, issue: string|null, message: string}} Verdict.
 */
export function validateTranslationCommit({ project, segmentId, sourceText, targetLanguage = '', baseTranslatedText }) {
  const base = projectBaseVerdict(project);
  if (!base.ok) return base;
  const segment = findSegment(project, segmentId);
  if (!segment) {
    return reject(JOB_COMMIT_ISSUE.SEGMENT_MISSING, 'The target cue was removed after this translation was queued. Result discarded.');
  }
  const expectedSource = normalizeText(sourceText);
  if (expectedSource && normalizeText(segment.text) !== expectedSource) {
    return reject(JOB_COMMIT_ISSUE.SOURCE_TEXT_CHANGED, 'The cue text changed after this translation was queued. Result discarded to preserve the newer text.');
  }
  const expectedLanguage = normalizeText(targetLanguage);
  const currentLanguage = getProjectTargetLanguage(project);
  if (expectedLanguage && currentLanguage && currentLanguage !== expectedLanguage) {
    return reject(JOB_COMMIT_ISSUE.LANGUAGE_CHANGED, 'The project target language changed after this translation was queued. Result discarded.');
  }
  const currentTranslation = normalizeText(segment.translatedText);
  if (baseTranslatedText !== undefined) {
    if (currentTranslation !== normalizeText(baseTranslatedText)) {
      return reject(JOB_COMMIT_ISSUE.TRANSLATION_CHANGED, 'The translation was edited after this job was queued. Result discarded to preserve the reviewed translation.');
    }
  } else if (currentTranslation) {
    return reject(JOB_COMMIT_ISSUE.TRANSLATION_CHANGED, 'This cue already has a translation that cannot be proven older than the queued result. Review it and retry explicitly.');
  }
  return ACCEPT;
}

/**
 * Validates that background extraction cannot replace reviewed cues from a
 * different source or transcript state.
 * @param {object} spec - Validation inputs.
 * @param {object|null} spec.project - Authoritative project record.
 * @param {string} [spec.sourceAssetId] - Source asset ID captured at enqueue.
 * @param {string} [spec.baseTranscriptSignature] - Cue signature at enqueue.
 * @returns {{ok: boolean, issue: string|null, message: string}} Verdict.
 */
export function validateExtractionCommit({ project, sourceAssetId = '', baseTranscriptSignature }) {
  const base = projectBaseVerdict(project);
  if (!base.ok) return base;
  const expectedSource = normalizeText(sourceAssetId);
  const currentSource = getProjectSourceAssetId(project);
  if (expectedSource && currentSource && currentSource !== expectedSource) {
    return reject(JOB_COMMIT_ISSUE.SOURCE_MEDIA_CHANGED, 'The project source media changed after this extraction was queued. Result discarded.');
  }
  const currentSignature = buildTranscriptSignature(getProjectSegments(project));
  if (typeof baseTranscriptSignature === 'string') {
    if (currentSignature !== baseTranscriptSignature) {
      return reject(JOB_COMMIT_ISSUE.TRANSCRIPT_CHANGED, 'Reviewed cues changed after this extraction was queued. Result discarded; re-run extraction explicitly.');
    }
  } else if (getProjectSegments(project).length > 0) {
    return reject(JOB_COMMIT_ISSUE.TRANSCRIPT_CHANGED, 'This extraction has no authorized transcript baseline and the project already has cues. Re-run extraction explicitly.');
  }
  return ACCEPT;
}

/**
 * Validates that a completed video export still belongs to an existing project
 * before its history entry is recorded.
 * @param {object} spec - Validation inputs.
 * @param {object|null} spec.project - Authoritative project record.
 * @param {string} [spec.projectId] - Project ID the job belongs to.
 * @returns {{ok: boolean, issue: string|null, message: string}} Verdict.
 */
export function validateExportHistoryCommit({ project, projectId = '' }) {
  const base = projectBaseVerdict(project);
  if (!base.ok) return base;
  const expectedId = normalizeText(projectId);
  if (expectedId && String(project.id || '') !== expectedId) {
    return reject(JOB_COMMIT_ISSUE.PROJECT_MISSING, 'The export job points at a different project record. History was not recorded.');
  }
  return ACCEPT;
}
