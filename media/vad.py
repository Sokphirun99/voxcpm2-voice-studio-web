"""Local offline Silero VAD speech detection using sherpa-onnx with atomic model caching."""

from __future__ import annotations

import logging
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from diarizer import DiarizationError, _download_atomic
from subtitles import SpeakerTurn

logger = logging.getLogger(__name__)

VAD_MODEL_ID = "silero_vad.onnx"
VAD_MODEL_FILENAME = "silero_vad.onnx"
VAD_MODEL_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
DEFAULT_VAD_DIR = Path(
    os.environ.get("MEDIA_VAD_DIR", str(Path.home() / ".cache" / "voxcpm-media" / "vad"))
)
DEFAULT_SAMPLE_RATE = 16000
LOW_SAMPLE_RATE = 8000
SILERO_WINDOW_SIZE_16K = 512
SILERO_WINDOW_SIZE_8K = 256
DEFAULT_VAD_THRESHOLD = 0.5
DEFAULT_MIN_SPEECH_SEC = 0.25
DEFAULT_MIN_SILENCE_SEC = 0.35
DEFAULT_MAX_SPEECH_SEC = 14.0
MIN_RING_BUFFER_SEC = 60.0
RING_BUFFER_PADDING_SEC = 10.0
VAD_NUM_THREADS = 1
VAD_PROVIDER = "cpu"
DEFAULT_SPEAKER_ID = "0"
MIN_MODEL_BYTES = 1

_MODEL_DOWNLOAD_LOCK = threading.Lock()


class VadError(RuntimeError):
    """Raised when Silero VAD initialization or inference fails."""


class VadUnavailableError(VadError):
    """Raised when the Silero VAD ONNX model is unavailable offline."""


@dataclass(frozen=True)
class VadSettings:
    """Validated configuration parameters for one Silero VAD pass."""

    sample_rate: int = DEFAULT_SAMPLE_RATE
    min_speech_sec: float = DEFAULT_MIN_SPEECH_SEC
    min_silence_sec: float = DEFAULT_MIN_SILENCE_SEC
    max_speech_sec: float = DEFAULT_MAX_SPEECH_SEC
    threshold: float = DEFAULT_VAD_THRESHOLD


def _resolve_vad_dir(cache_dir: Path | None = None) -> Path:
    """Resolve the local VAD ONNX cache directory."""
    if cache_dir is not None:
        return Path(cache_dir)
    env_dir = os.environ.get("MEDIA_VAD_DIR", "").strip()
    return Path(env_dir).expanduser() if env_dir else DEFAULT_VAD_DIR


def is_vad_model_ready(cache_dir: Path | None = None) -> bool:
    """Return True when the Silero VAD ONNX model exists locally and is non-empty.

    Inputs: optional cache directory override (defaults to `MEDIA_VAD_DIR` or `~/.cache/voxcpm-media/vad`).
    Outputs: boolean indicating local ONNX file readiness.
    Side effects: none; inspects local filesystem only without network I/O.
    """
    model_path = _resolve_vad_dir(cache_dir) / VAD_MODEL_FILENAME
    return model_path.is_file() and model_path.stat().st_size >= MIN_MODEL_BYTES


def ensure_vad_model(cache_dir: Path | None = None) -> Path:
    """Ensure `silero_vad.onnx` is cached locally, downloading atomically when missing.

    Inputs: optional cache directory override.
    Outputs: resolved local path to `silero_vad.onnx`.
    Side effects: downloads `silero_vad.onnx` atomically on first use when uncached.
    Failure modes: raises `VadUnavailableError` if download fails offline or file is invalid.
    """
    root = _resolve_vad_dir(cache_dir)
    model_path = root / VAD_MODEL_FILENAME
    if is_vad_model_ready(root):
        return model_path
    with _MODEL_DOWNLOAD_LOCK:
        if is_vad_model_ready(root):
            return model_path
        try:
            _download_atomic(VAD_MODEL_URL, model_path)
        except DiarizationError as exc:
            raise VadUnavailableError(f"Silero VAD model unavailable: {exc}") from exc
    if not is_vad_model_ready(root):
        raise VadUnavailableError("Silero VAD ONNX model missing or empty after download.")
    return model_path


def _resolve_window_size(sample_rate: int) -> int:
    """Select Silero VAD frame size for `sample_rate` after validating positivity."""
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}.")
    return SILERO_WINDOW_SIZE_8K if sample_rate <= LOW_SAMPLE_RATE else SILERO_WINDOW_SIZE_16K


def _build_detector(model_path: Path, settings: VadSettings) -> Any:
    """Construct and validate a `sherpa_onnx.VoiceActivityDetector` instance."""
    import sherpa_onnx

    window_size = _resolve_window_size(settings.sample_rate)
    silero_cfg = sherpa_onnx.SileroVadModelConfig(
        model=str(model_path),
        threshold=float(settings.threshold),
        min_silence_duration=float(settings.min_silence_sec),
        min_speech_duration=float(settings.min_speech_sec),
        window_size=window_size,
        max_speech_duration=float(settings.max_speech_sec),
    )
    vad_cfg = sherpa_onnx.VadModelConfig(
        silero_vad=silero_cfg,
        sample_rate=int(settings.sample_rate),
        num_threads=VAD_NUM_THREADS,
        provider=VAD_PROVIDER,
    )
    if vad_cfg.validate() is False:
        raise VadError(f"Invalid Silero VAD configuration for model '{model_path}'.")
    buffer_sec = max(MIN_RING_BUFFER_SEC, float(settings.max_speech_sec) + RING_BUFFER_PADDING_SEC)
    return sherpa_onnx.VoiceActivityDetector(vad_cfg, buffer_size_in_seconds=buffer_sec)


def _drain_turns(detector: Any, settings: VadSettings, total_sec: float, turns: list[SpeakerTurn]) -> None:
    """Pop all finalized speech segments from `detector` and append valid turns."""
    while not detector.empty():
        segment = detector.front
        start_sec = max(0.0, round(segment.start / settings.sample_rate, 3))
        raw_end = (segment.start + len(segment.samples)) / settings.sample_rate
        end_sec = min(total_sec, round(raw_end, 3))
        detector.pop()
        if end_sec > start_sec and (end_sec - start_sec) >= settings.min_speech_sec:
            turns.append(SpeakerTurn(start=start_sec, end=end_sec, speaker=DEFAULT_SPEAKER_ID))


def _run_detector(detector: Any, samples: np.ndarray, settings: VadSettings) -> list[SpeakerTurn]:
    """Feed audio windows through `detector`, flush tail samples, and return speech turns."""
    window_size = _resolve_window_size(settings.sample_rate)
    total_sec = round(len(samples) / settings.sample_rate, 3)
    turns: list[SpeakerTurn] = []
    for offset in range(0, len(samples), window_size):
        chunk = samples[offset : offset + window_size]
        if len(chunk) < window_size:
            chunk = np.pad(chunk, (0, window_size - len(chunk)), mode="constant")
        detector.accept_waveform(chunk)
        _drain_turns(detector, settings, total_sec, turns)
    detector.flush()
    _drain_turns(detector, settings, total_sec, turns)
    return turns


def detect_speech_turns(
    audio: np.ndarray,
    *,
    sample_rate: int = DEFAULT_SAMPLE_RATE,
    min_speech_sec: float = DEFAULT_MIN_SPEECH_SEC,
    min_silence_sec: float = DEFAULT_MIN_SILENCE_SEC,
    max_speech_sec: float = DEFAULT_MAX_SPEECH_SEC,
) -> list[SpeakerTurn]:
    """Detect neural speech turn intervals from mono float32 audio using Silero VAD.

    Inputs: 1-D audio waveform array, sample rate (Hz), minimum speech/silence durations, max turn duration.
    Outputs: sorted list of `SpeakerTurn` intervals clamped to `[0.0, duration]`.
    Side effects: lazily downloads `silero_vad.onnx` on first use if not cached.
    Failure modes: raises `ValueError` on invalid sample rate; `VadUnavailableError` when offline without cache;
    `VadError` on sherpa-onnx initialization or runtime failure.
    """
    _resolve_window_size(sample_rate)
    samples = np.ascontiguousarray(audio, dtype=np.float32).ravel()
    if samples.size == 0 or (samples.size / sample_rate) < min_speech_sec:
        return []
    settings = VadSettings(
        sample_rate=sample_rate,
        min_speech_sec=min_speech_sec,
        min_silence_sec=min_silence_sec,
        max_speech_sec=max_speech_sec,
    )
    model_path = ensure_vad_model()
    try:
        detector = _build_detector(model_path, settings)
        return _run_detector(detector, samples, settings)
    except VadError:
        raise
    except Exception as exc:
        raise VadError(f"Silero VAD inference failed: {exc}") from exc
