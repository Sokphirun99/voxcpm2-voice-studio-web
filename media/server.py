"""FastAPI HTTP entrypoint for offline video transcription, dubbing, and subtitle export.

The implementation lives in focused `media_api` route and service modules. This module preserves
the `server` import surface (`from server import MediaServices, create_app`), Uvicorn target `app`,
and legacy module-level patch points used by tests and operations.
"""

from __future__ import annotations

import subprocess  # noqa: F401 - re-exported so legacy `server.subprocess` patch points keep working.

from fastapi import FastAPI

from diarizer import are_diarization_models_ready
from jobs import InvalidMediaInputError, JobNotFoundError, MediaJobPaths, MediaJobStore, resolve_video_extension
from media_api.app import build_app
from media_api.config import (
    BGM_SOURCE_FILENAME,
    BGM_SOURCE_TIMEOUT_SECONDS,
    DEFAULT_JOB_DIR,
    DEFAULT_PORT,
    DUB_AUDIO_SOURCES,
    DUB_TIMESTAMP_TOLERANCE_SECONDS,
    MAX_DUB_CLIP_BYTES,
    MAX_DUB_CLIPS,
    MAX_DUB_METADATA_CHARS,
    MAX_DUB_SUBTITLES_CHARS,
    MAX_DUB_TOTAL_BYTES,
    MAX_UPLOAD_BYTES,
    MAX_VOICE_VERIFY_BYTES,
    MIN_WAV_BYTES,
    SERVICE_NAME,
    UPLOAD_CHUNK_BYTES,
    _log_json,
    logger,
)
from media_api.dependencies import MediaRuntime
from media_api.dubbing import (
    DubExecutionSpec,
    _bgm_source_command,
    _build_bgm_source_video,
    _execute_dub_pipeline,
    _has_wav_magic_bytes,
    _parse_dub_metadata,
    _parse_dub_metadata_entry,
    _parse_dub_subtitles_payload,
    _prepare_dub_subtitle_spec,
    _resolve_dub_mux_options,
    _save_validated_dub_wavs,
    _validate_dub_entries_for_mode,
    _validate_dub_overflow_bounds,
    _validate_original_mode_no_clips,
)
from media_api.schemas import (
    BurnRequest,
    DubFormOptions,
    DubSubtitlesPayload,
    SegmentPayload,
    SubtitleStylePayload,
    TranscribeFormOptions,
    TranslateRequest,
    VideoSizePayload,
    _parse_dub_form_options,
    _parse_optional_gain,
    _parse_transcribe_options,
)
from media_api.services import (
    MediaServices,
    _build_ass_color_map,
    _create_job_safe,
    _is_usable_wav_file,
    _is_valid_finite_number,
    _resolve_job_safe,
    _resolve_video_dimensions,
    _save_bounded_upload,
    _serialize_segments,
    _to_domain_segments,
    build_default_services,
)
from media_api.transcription import (
    _build_silent_video_transcribe_result,
    _execute_transcribe_pipeline,
    _maybe_translate_aligned,
    _run_diarization_safe,
    _run_transcriber,
    _separate_vocals_for_job,
    _transcriber_call_kwargs,
    _validated_vocal_path,
)
from media_api.verification import (
    _build_speech_check,
    _execute_verify_speech_pipeline,
    _execute_verify_voice_pipeline,
    _resolve_voice_upload_path,
    _run_audio_verifier,
    _verify_pair_accepts_cache_key,
)
from model_cache import inspect_model_readiness
from vad import is_vad_model_ready
from video_io import extract_audio_16k_wav, mux_dubbed_audio
from vocal_separator import is_vocal_separator_ready
from voice_verifier import are_voice_verifier_models_ready


def _runtime_from_entrypoint() -> MediaRuntime:
    """Resolve runtime dependencies from this module per request so legacy overrides remain effective."""
    return MediaRuntime(
        are_voice_verifier_models_ready=lambda: are_voice_verifier_models_ready(),
        are_diarization_models_ready=lambda: are_diarization_models_ready(),
        is_vad_model_ready=lambda: is_vad_model_ready(),
        is_vocal_separator_ready=lambda: is_vocal_separator_ready(),
        inspect_model_readiness=lambda: inspect_model_readiness(),
        extract_audio_16k_wav=lambda *args, **kwargs: extract_audio_16k_wav(*args, **kwargs),
        mux_dubbed_audio=lambda *args, **kwargs: mux_dubbed_audio(*args, **kwargs),
        max_voice_verify_bytes=lambda: MAX_VOICE_VERIFY_BYTES,
        max_dub_clip_bytes=lambda: MAX_DUB_CLIP_BYTES,
    )


def create_app(services: MediaServices | None = None) -> FastAPI:
    """Build configured FastAPI application with injected or default local AI services."""
    return build_app(services, runtime=_runtime_from_entrypoint())


app = create_app()
