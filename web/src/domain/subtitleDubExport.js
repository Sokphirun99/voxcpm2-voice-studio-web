/** @fileoverview Pure dubbing request validation and narration scope construction. */

import { assertNoUnresolvedDurationMismatches, detectDurationMismatches } from './durationMismatch.js';
import { ValidationError } from './errors.js';
import {
  EXPORT_PRESET_IDS,
  VIDEO_AUDIO_MODES,
  VIDEO_SUBTITLE_MODES,
  assertVideoAudioMode,
  assertVideoSubtitleMode,
  formatPresetFilename,
  validateDubMixSettings,
} from './exportPresets.js';
import { isSegmentTranslationStale, pickSegmentText } from './subtitles.js';
import { buildDubDownloadFilename, buildDubExportClips, resolveSubtitleDubNarrationScope } from './subtitleTts.js';

export function resolveDubFilenameForModes(videoFile, audioMode, subtitleMode) {
  if (audioMode !== VIDEO_AUDIO_MODES.ORIGINAL && subtitleMode === VIDEO_SUBTITLE_MODES.NONE) {
    return buildDubDownloadFilename(videoFile);
  }
  const suffix = audioMode === VIDEO_AUDIO_MODES.ORIGINAL
    ? (subtitleMode === VIDEO_SUBTITLE_MODES.BURNED ? '-subtitled.mp4' : (subtitleMode === VIDEO_SUBTITLE_MODES.SOFT ? '-captioned.mp4' : '-original.mp4'))
    : (subtitleMode === VIDEO_SUBTITLE_MODES.BURNED ? '-dubbed-subtitled.mp4' : '-dubbed-captioned.mp4');
  return formatPresetFilename(EXPORT_PRESET_IDS.VIDEO_DUBBED_MP4, {
    videoFileName: videoFile?.name || '',
    suffixOverride: suffix,
  });
}

function buildValidatedDubSubtitlesPayload({ subtitleMode, segments, subtitleContext, overrides, burnInSupported }) {
  if (subtitleMode === VIDEO_SUBTITLE_MODES.NONE) return null;
  if (subtitleMode === VIDEO_SUBTITLE_MODES.BURNED && burnInSupported === false) {
    throw new ValidationError('Installed FFmpeg lacks libass support for burning captions.', 'subtitleMode', 'BURNIN_UNSUPPORTED');
  }
  const subCtx = { ...(subtitleContext || {}), ...(overrides?.subtitleOptions || {}) };
  const useTrans = Boolean(subCtx.useTranslation);
  const biling = Boolean(subCtx.bilingual);
  if (useTrans || biling) {
    const dialogue = (segments || []).filter(segment => Boolean(pickSegmentText(segment, false, false)));
    const missing = dialogue.filter(segment => !String(segment?.translatedText || '').trim());
    const stale = dialogue.filter(segment => Boolean(String(segment?.translatedText || '').trim()) && isSegmentTranslationStale(segment));
    if (missing.length || stale.length) {
      throw new ValidationError(
        `Translated subtitles are incomplete: ${missing.length} missing and ${stale.length} stale cue${missing.length + stale.length === 1 ? '' : 's'}. Refresh every dialogue translation before export.`,
        'subtitles',
        'INCOMPLETE_SUBTITLE_TRANSLATION'
      );
    }
  }
  const renderedCues = (segments || []).filter(seg => Boolean(pickSegmentText(seg, useTrans, biling)));
  if (!renderedCues.length) {
    throw new ValidationError('Add or transcribe at least one subtitle cue before exporting video subtitles.', 'segments', 'EMPTY_SUBTITLES');
  }
  if (renderedCues.some(seg => !(Number(seg?.end) > Number(seg?.start)) || Number(seg?.start) < 0)) {
    throw new ValidationError('Subtitle cues must have positive duration (0 <= start < end) before exporting video subtitles.', 'segments', 'INVALID_SUBTITLE_TIMING');
  }
  return {
    segments,
    speakerNames: subCtx.speakerNames || {},
    includeSpeaker: Boolean(subCtx.includeSpeaker),
    useTranslation: useTrans,
    bilingual: biling,
    ...(subCtx.subtitleStyle ? { subtitleStyle: subCtx.subtitleStyle } : {}),
    ...(subCtx.videoSize ? { videoSize: subCtx.videoSize } : {}),
    ...(subCtx.subtitleLanguage ? { subtitleLanguage: String(subCtx.subtitleLanguage) } : {}),
  };
}

export function prepareValidatedDubExportRequest(ctx, overrides = null) {
  if (ctx.hasRevisionConflict) {
    throw new ValidationError('Resolve the project revision conflict before exporting this dub.', 'project', 'PROJECT_REVISION_CONFLICT');
  }
  const mode = assertVideoAudioMode(overrides?.originalAudioMode ?? ctx.dubAudioMode);
  const subMode = assertVideoSubtitleMode(overrides?.subtitleMode ?? ctx.dubSubtitleMode);
  const mix = validateDubMixSettings(overrides?.mixSettings ?? ctx.dubMixSettings);
  if (mode !== VIDEO_AUDIO_MODES.REPLACE && ctx.hasAudioStream === false) {
    throw new ValidationError(
      'Source video has no original audio track; select Replacement dubbing (mute original) instead.',
      'audioMode',
      'MISSING_ORIGINAL_AUDIO'
    );
  }
  const subtitles = buildValidatedDubSubtitlesPayload({
    subtitleMode: subMode,
    segments: ctx.segments,
    subtitleContext: ctx.subtitleContext,
    overrides,
    burnInSupported: ctx.burnInSupported,
  });
  if (mode === VIDEO_AUDIO_MODES.ORIGINAL) {
    const rawSrcLang = String(overrides?.sourceAudioLanguage ?? overrides?.audioLanguage ?? ctx.sourceLanguage ?? '').trim();
    return { mode, subMode, mix, subtitles, clips: [], scope: 'all', cleanLang: rawSrcLang && rawSrcLang !== 'auto' ? rawSrcLang : '' };
  }
  const narrationScope = resolveSubtitleDubNarrationScope({
    segments: ctx.segments,
    selectedIds: ctx.selectedIds,
    useTranslation: ctx.speechUseTranslation,
    scope: overrides?.narrationScope ?? ctx.narrationScope,
  });
  if (narrationScope.selectionRequired) {
    throw new ValidationError('Select one or more dialogue cues before exporting selected-cue narration.', 'narrationScope', 'NARRATION_SCOPE_SELECTION_REQUIRED');
  }
  if (!narrationScope.segments.length) {
    throw new ValidationError('The narration scope contains no dialogue cues.', 'narrationScope', 'EMPTY_NARRATION_SCOPE');
  }
  if (narrationScope.missingTranslationIds.length || narrationScope.staleTranslationIds.length) {
    throw new ValidationError(
      `Translated narration is incomplete: ${narrationScope.missingTranslationIds.length} missing and ${narrationScope.staleTranslationIds.length} stale cue${narrationScope.missingTranslationIds.length + narrationScope.staleTranslationIds.length === 1 ? '' : 's'}. Translate or refresh every cue in the ${narrationScope.scope} scope.`,
      'narrationScope',
      'INCOMPLETE_NARRATION_TRANSLATION'
    );
  }
  const scopedSegments = narrationScope.segments;
  const missingSegments = scopedSegments.filter(segment => (
    !ctx.segmentClips?.[segment.id]?.blob || ctx.isClipStale?.(segment)
  ));
  if (missingSegments.length) {
    throw new ValidationError(
      `Generate current narration for all ${missingSegments.length} remaining cue${missingSegments.length === 1 ? '' : 's'} in the ${narrationScope.scope} export scope.`,
      'clips',
      'MISSING_FULL_VIDEO_NARRATION'
    );
  }
  const scopedIds = new Set(scopedSegments.map(segment => segment.id));
  const scopedMismatchReport = detectDurationMismatches({
    segments: ctx.segments,
    segmentClips: ctx.segmentClips,
    mediaDuration: ctx.mediaDuration,
    spillApprovals: ctx.spillApprovals,
    isClipStale: ctx.isClipStale,
    selectedIds: scopedIds,
    targetOnly: true,
  });
  if (scopedMismatchReport.hasUnresolved) assertNoUnresolvedDurationMismatches(scopedMismatchReport);
  const clips = buildDubExportClips(ctx.segments, scopedIds, ctx.segmentClips, {
    spillApprovals: ctx.spillApprovals,
    mediaDuration: ctx.mediaDuration,
  });
  if (!clips.length || clips.length !== scopedSegments.length) {
    throw new ValidationError('Every cue in the selected narration scope needs a current voice clip before video export.', 'clips', 'NO_DUB_CLIPS');
  }
  const rawLang = String(overrides?.audioLanguage ?? ctx.audioLanguage ?? '').trim();
  return {
    mode,
    subMode,
    mix,
    subtitles,
    clips,
    scope: narrationScope.scope,
    cleanLang: rawLang && rawLang !== 'auto' ? rawLang : '',
  };
}
