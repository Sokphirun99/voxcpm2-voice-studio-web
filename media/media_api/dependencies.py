"""Request-time runtime dependency bindings for readiness probes and patchable helpers."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from diarizer import are_diarization_models_ready
from model_cache import inspect_model_readiness
from vad import is_vad_model_ready
from video_io import extract_audio_16k_wav, mux_dubbed_audio
from vocal_separator import is_vocal_separator_ready
from voice_verifier import are_voice_verifier_models_ready

from .config import MAX_DUB_CLIP_BYTES, MAX_VOICE_VERIFY_BYTES


@dataclass(frozen=True)
class MediaRuntime:
    """Callable bindings resolved per request so entrypoint overrides remain effective."""

    are_voice_verifier_models_ready: Callable[[], bool]
    are_diarization_models_ready: Callable[[], bool]
    is_vad_model_ready: Callable[[], bool]
    is_vocal_separator_ready: Callable[[], bool]
    inspect_model_readiness: Callable[[], dict[str, bool]]
    extract_audio_16k_wav: Callable[..., Any]
    mux_dubbed_audio: Callable[..., Any]
    max_voice_verify_bytes: Callable[[], int]
    max_dub_clip_bytes: Callable[[], int]


def default_media_runtime() -> MediaRuntime:
    """Build runtime bindings sourced directly from the local service modules."""
    return MediaRuntime(
        are_voice_verifier_models_ready=are_voice_verifier_models_ready,
        are_diarization_models_ready=are_diarization_models_ready,
        is_vad_model_ready=is_vad_model_ready,
        is_vocal_separator_ready=is_vocal_separator_ready,
        inspect_model_readiness=inspect_model_readiness,
        extract_audio_16k_wav=extract_audio_16k_wav,
        mux_dubbed_audio=mux_dubbed_audio,
        max_voice_verify_bytes=lambda: MAX_VOICE_VERIFY_BYTES,
        max_dub_clip_bytes=lambda: MAX_DUB_CLIP_BYTES,
    )
