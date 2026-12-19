"""Transcription, diarization, vocal-separation, and translation pipeline helpers."""

from __future__ import annotations

import inspect
import logging
from pathlib import Path
from typing import Any, Callable, Sequence

from jobs import MediaJobPaths
from languages import (
    UNSUPPORTED_WHISPER_TRANSLATION_CODES,
    is_same_translation_language,
    resolve_nllb_lang_code,
)
from subtitles import (
    SubtitleSegment,
    align_segments_with_speakers,
    snap_segments_to_scene_cuts,
)
from terminology import (
    apply_spelling_to_segments,
    translate_segments_with_terminology,
)
from video_io import (
    detect_scene_cuts,
    extract_audio_16k_wav,
    has_audio_stream,
    has_video_stream,
    probe_media_duration,
    probe_video_dimensions,
    probe_wav_duration,
)
from vocal_separator import (
    DemucsVocalSeparator,
    VocalSeparationError,
    is_vocal_separator_ready,
)

from .config import _log_json
from .schemas import TranscribeFormOptions
from .services import (
    MediaServices,
    _build_ass_color_map,
    _is_usable_wav_file,
    _serialize_segments,
)


def _run_diarization_safe(services: MediaServices, wav_path: Path, num_speakers: int, request_id: str) -> list:
    """Run offline speaker diarization and degrade safely to empty turns if diarizer fails."""
    try:
        return services.diarizer.diarize(wav_path, num_speakers=num_speakers)
    except Exception as exc:
        _log_json(logging.WARNING, request_id, "Speaker diarization skipped cleanly", {"error": str(exc)})
        return []


def _validated_vocal_path(stems: Any, job: MediaJobPaths) -> Path:
    """Validate separated vocal/no-vocal stems and return the vocals WAV path."""
    if isinstance(stems, (tuple, list)) and len(stems) == 2:
        vocals, no_vocals = Path(stems[0]), Path(stems[1])
    else:
        vocals = Path(getattr(stems, "vocals_wav", job.vocals_wav))
        no_vocals = Path(getattr(stems, "no_vocals_wav", job.no_vocals_wav))
    if not _is_usable_wav_file(vocals):
        raise VocalSeparationError("Separated vocals stem is missing or empty.")
    if not _is_usable_wav_file(no_vocals):
        raise VocalSeparationError("Separated background stem is missing or empty.")
    return vocals


def _separate_vocals_for_job(
    services: MediaServices,
    job: MediaJobPaths,
    request_id: str,
    *,
    readiness_check: Callable[[], bool] = is_vocal_separator_ready,
) -> Path:
    """Run optional vocal separation for one job, falling back to original audio on any failure."""
    if not readiness_check():
        return job.audio_wav
    separator = services.vocal_separator if services.vocal_separator is not None else DemucsVocalSeparator()
    try:
        stems = separator.separate(job.audio_wav, job)
        return _validated_vocal_path(stems, job)
    except Exception as exc:
        _log_json(logging.WARNING, request_id, "Vocal separation skipped; using original audio", {"error": str(exc)})
        return job.audio_wav


def _maybe_translate_aligned(
    services: MediaServices,
    aligned: list[SubtitleSegment],
    detected_lang: str,
    translate_to: str,
    terminology: Sequence[dict[str, Any]] | None = None,
) -> list[str] | None:
    """Translate extracted segment texts when `translate_to` target language differs from `detected_lang`."""
    target = (translate_to or "").strip()
    if not target or not aligned:
        return None
    resolve_nllb_lang_code(target, strict=True)
    if (detected_lang or "").strip().lower() in UNSUPPORTED_WHISPER_TRANSLATION_CODES:
        return None
    if is_same_translation_language(detected_lang, target):
        return None
    return translate_segments_with_terminology(
        services.translator,
        aligned,
        detected_lang,
        target,
        terminology,
    )


def _transcriber_call_kwargs(method: Any, language: str, turns: list, double_check: bool) -> dict[str, Any]:
    """Build transcriber kwargs from its declared signature without catching inference errors."""
    try:
        parameters = inspect.signature(method).parameters
    except (TypeError, ValueError):
        parameters = {}
        accepts_arbitrary_keywords = True
    else:
        accepts_arbitrary_keywords = any(
            parameter.kind is inspect.Parameter.VAR_KEYWORD
            for parameter in parameters.values()
        )
    kwargs: dict[str, Any] = {"language": language}
    for name, value in (("turns", turns), ("double_check", double_check)):
        parameter = parameters.get(name)
        if accepts_arbitrary_keywords or (
            parameter is not None
            and parameter.kind in (inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY)
        ):
            kwargs[name] = value
    return kwargs


def _run_transcriber(
    transcriber: Any,
    wav_path: Path,
    language: str,
    turns: list,
    double_check: bool = False,
) -> dict:
    """Invoke transcriber once, passing only supported optional keyword arguments."""
    method = transcriber.transcribe
    kwargs = _transcriber_call_kwargs(method, language, turns, double_check)
    return method(wav_path, **kwargs)


def _build_silent_video_transcribe_result(job: MediaJobPaths, opts: TranscribeFormOptions) -> dict[str, Any]:
    """Return a clean 0-segment job descriptor for silent videos (`hasAudioStream=False`) so burn-in and replacement dubbing work."""
    duration = probe_media_duration(job.source_video)
    width, height = probe_video_dimensions(job.source_video)
    scene_cuts = detect_scene_cuts(job.source_video) if opts.snap_scene_cuts else []
    lang = opts.language if (opts.language and opts.language != "auto") else "en"
    return {
        "jobId": job.job_id,
        "duration": round(duration, 3) if duration > 0 else 0.0,
        "language": lang,
        "translatedLanguage": "",
        "speakers": [],
        "segments": [],
        "isAudioOnly": False,
        "hasAudioStream": False,
        "videoSize": {"width": width, "height": height},
        "assColorMap": {},
        "sceneCuts": scene_cuts,
        "verificationSummary": {"checked": 0, "fallbackApplied": 0, "suggestions": 0, "model": ""},
    }


def _execute_transcribe_pipeline(
    services: MediaServices,
    job: MediaJobPaths,
    opts: TranscribeFormOptions,
    request_id: str,
    *,
    is_vocal_separator_ready_fn: Callable[[], bool] = is_vocal_separator_ready,
    extract_audio: Callable[..., Any] = extract_audio_16k_wav,
) -> dict[str, Any]:
    """Run FFmpeg extraction, speaker diarization, Whisper ASR, and optional translation."""
    has_video = has_video_stream(job.source_video)
    has_audio = has_audio_stream(job.source_video)
    if has_video and not has_audio:
        return _build_silent_video_transcribe_result(job, opts)
    extract_audio(job.source_video, job.audio_wav)
    analysis_wav = (
        _separate_vocals_for_job(services, job, request_id, readiness_check=is_vocal_separator_ready_fn)
        if opts.separate_vocals
        else job.audio_wav
    )
    duration = probe_wav_duration(job.audio_wav) or probe_media_duration(job.source_video)
    width, height = probe_video_dimensions(job.source_video) if has_video else (0, 0)
    scene_cuts = detect_scene_cuts(job.source_video) if (has_video and opts.snap_scene_cuts) else []
    turns = _run_diarization_safe(services, analysis_wav, opts.num_speakers, request_id) if opts.diarize else []
    transcript = _run_transcriber(services.transcriber, analysis_wav, opts.language, turns, opts.double_check)
    detected_lang = str(transcript.get("language") or opts.language or "en")
    aligned = align_segments_with_speakers(transcript.get("segments") or [], turns)
    if scene_cuts:
        aligned = snap_segments_to_scene_cuts(aligned, scene_cuts)
    if opts.terminology:
        aligned = apply_spelling_to_segments(aligned, opts.terminology, detected_lang)
    translations = _maybe_translate_aligned(services, aligned, detected_lang, opts.translate_to, opts.terminology)
    serialized, speakers = _serialize_segments(aligned, translations)
    summary = transcript.get("verificationSummary") or {"checked": 0, "fallbackApplied": 0, "suggestions": 0, "model": ""}
    return {
        "jobId": job.job_id,
        "duration": round(duration, 3) if duration > 0 else 0.0,
        "language": detected_lang,
        "translatedLanguage": opts.translate_to if translations is not None else "",
        "speakers": speakers,
        "segments": serialized,
        "isAudioOnly": not has_video,
        "hasAudioStream": has_audio,
        "videoSize": {"width": width, "height": height} if has_video else None,
        "assColorMap": _build_ass_color_map(speakers),
        "sceneCuts": scene_cuts,
        "verificationSummary": summary,
    }
