"""Optional offline Demucs v4 vocal / BGM stem separation with lazy imports and per-job caching."""

from __future__ import annotations

import importlib
import importlib.util
import logging
import os
import sys
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from jobs import MediaJobPaths

logger = logging.getLogger(__name__)

DEMUCS_MODEL_NAME = "htdemucs"
HTDEMUCS_CHECKPOINT_FILENAME = "955717e8-8726e21a.th"
DEMUCS_CHECKPOINT_REL = Path("hub") / "checkpoints" / HTDEMUCS_CHECKPOINT_FILENAME
DEFAULT_DEMUCS_DIR = Path(
    os.environ.get("MEDIA_DEMUCS_DIR", str(Path.home() / ".cache" / "voxcpm-media" / "demucs"))
)
VOCALS_STEM = "vocals"
VOCALS_FILENAME = "vocals.wav"
NO_VOCALS_FILENAME = "no_vocals.wav"
VOCAL_SAMPLE_RATE = 16000
VOCAL_CHANNELS = 1
MIN_STEM_BYTES = 44
MPS_DEVICE = "mps"
CPU_DEVICE = "cpu"
APPLY_SHIFTS = 1
APPLY_OVERLAP = 0.25
NORM_EPSILON = 1e-8


class VocalSeparationError(RuntimeError):
    """Raised when optional vocal/BGM stem separation fails."""


class VocalSeparationUnavailableError(VocalSeparationError):
    """Raised when Demucs or its cached model weights are unavailable offline."""


@dataclass(frozen=True)
class VocalStems:
    """Paths to separated vocals and background/no-vocals WAV stems for one job."""

    vocals_wav: Path
    no_vocals_wav: Path


@runtime_checkable
class VocalSeparator(Protocol):
    """Port for vocal/background separation adapters used by the media service."""

    def separate(self, source_wav: Path, job: MediaJobPaths) -> VocalStems:
        """Separate `source_wav` into vocal and no-vocal stems stored under `job.root`."""
        ...


def _resolve_demucs_dir(cache_dir: Path | None = None) -> Path:
    """Resolve the local Demucs model cache directory from argument or `MEDIA_DEMUCS_DIR`."""
    if cache_dir is not None:
        return Path(cache_dir)
    env_dir = os.environ.get("MEDIA_DEMUCS_DIR", "").strip()
    return Path(env_dir).expanduser() if env_dir else DEFAULT_DEMUCS_DIR


def _demucs_importable() -> bool:
    """Return True when the optional `demucs` package can be imported without loading it."""
    if "demucs" in sys.modules:
        return sys.modules["demucs"] is not None
    try:
        return importlib.util.find_spec("demucs") is not None
    except (ImportError, ValueError):
        return False


def _is_nonempty_file(path: Path) -> bool:
    """Return True when `path` exists as a regular file with non-trivial content."""
    try:
        return path.is_file() and path.stat().st_size > MIN_STEM_BYTES
    except OSError:
        return False


def is_vocal_separator_ready(cache_dir: Path | None = None) -> bool:
    """Return True when Demucs is installed and its htdemucs checkpoint is cached locally.

    Inputs: optional Demucs cache directory override (defaults to `MEDIA_DEMUCS_DIR`).
    Outputs: boolean readiness flag without importing Demucs or touching the network.
    Side effects: none; inspects local module availability and checkpoint file only.
    """
    if not _demucs_importable():
        return False
    checkpoint = _resolve_demucs_dir(cache_dir) / DEMUCS_CHECKPOINT_REL
    return _is_nonempty_file(checkpoint)


def _cached_stems(stems: VocalStems) -> VocalStems | None:
    """Return existing job stems when both WAV files are already complete, else None."""
    if _is_nonempty_file(stems.vocals_wav) and _is_nonempty_file(stems.no_vocals_wav):
        return stems
    return None


def _part_path(dest: Path) -> Path:
    """Build an atomic `.wav` temporary path beside `dest` so demucs encodes the same format."""
    return dest.with_name(f".{dest.name}.part.wav")


def _load_waveform(source_wav: Path, model: Any) -> tuple[Any, tuple[Any, Any]]:
    """Decode `source_wav` and standardize it with reference mean/std for Demucs."""
    from demucs.audio import AudioFile

    wav = AudioFile(str(source_wav)).read(streams=0, samplerate=model.samplerate, channels=model.audio_channels)
    ref = wav.mean(dim=0)
    mean = ref.mean()
    scale = ref.std() + NORM_EPSILON
    return (wav - mean) / scale, (mean, scale)


def _restore_scale(stem: Any, stats: tuple[Any, Any]) -> Any:
    """Restore a Demucs output stem to original waveform amplitude."""
    mean, scale = stats
    return stem * scale + mean


def _split_two_stems(estimated: Any, model: Any) -> tuple[Any, Any]:
    """Derive `(vocals, no_vocals)` channel/time tensors from a Demucs four-stem estimate."""
    sources = list(getattr(model, "sources", []))
    if VOCALS_STEM not in sources:
        raise VocalSeparationError(f"Demucs model does not expose a '{VOCALS_STEM}' stem.")
    vocals_idx = sources.index(VOCALS_STEM)
    other_idxs = [idx for idx in range(len(sources)) if idx != vocals_idx]
    if not other_idxs:
        raise VocalSeparationError("Demucs model exposes no non-vocal stems.")
    return estimated[vocals_idx], estimated[other_idxs].sum(dim=0)


def _write_stems(vocals: Any, no_vocals: Any, model: Any, stems: VocalStems) -> None:
    """Write 16 kHz mono vocals and native-rate stereo no_vocals stems atomically."""
    from demucs.audio import convert_audio, save_audio

    v_tmp = _part_path(stems.vocals_wav)
    n_tmp = _part_path(stems.no_vocals_wav)
    try:
        v_audio = convert_audio(vocals, model.samplerate, VOCAL_SAMPLE_RATE, VOCAL_CHANNELS)
        save_audio(v_audio, str(v_tmp), VOCAL_SAMPLE_RATE, bits_per_sample=16)
        save_audio(no_vocals, str(n_tmp), model.samplerate, bits_per_sample=16)
        if not (_is_nonempty_file(v_tmp) and _is_nonempty_file(n_tmp)):
            raise VocalSeparationError("Demucs produced empty stem files.")
        os.replace(v_tmp, stems.vocals_wav)
        os.replace(n_tmp, stems.no_vocals_wav)
    finally:
        v_tmp.unlink(missing_ok=True)
        n_tmp.unlink(missing_ok=True)


class DemucsVocalSeparator:
    """Lazy Demucs `htdemucs` two-stem separator with MPS acceleration and CPU fallback."""

    def __init__(self, cache_dir: Path | None = None, device: str | None = None) -> None:
        self._cache_dir = _resolve_demucs_dir(cache_dir)
        self._requested_device = device
        self._model: Any = None
        self._lock = threading.Lock()

    def _ensure_available(self) -> None:
        """Fail fast when Demucs or its local checkpoint is missing (never downloads implicitly)."""
        if not _demucs_importable():
            raise VocalSeparationUnavailableError(
                "Demucs is not installed. Install the optional 'separation' dependency group."
            )
        checkpoint = self._cache_dir / DEMUCS_CHECKPOINT_REL
        if not _is_nonempty_file(checkpoint):
            raise VocalSeparationUnavailableError(f"Demucs checkpoint is not cached locally at {checkpoint}.")

    def _get_model(self) -> Any:
        """Lazily import Demucs and load the `htdemucs` model from the local cache hub."""
        if self._model is not None:
            return self._model
        torch_mod = importlib.import_module("torch")
        from demucs.pretrained import get_model

        torch_mod.hub.set_dir(str(self._cache_dir / "hub"))
        model = get_model(DEMUCS_MODEL_NAME)
        model.eval()
        self._model = model
        return model

    def _select_device(self, torch_mod: Any) -> str:
        """Choose the explicit device, MPS when available on Apple Silicon, else CPU."""
        if self._requested_device:
            return self._requested_device
        mps_backend = getattr(getattr(torch_mod, "backends", None), "mps", None)
        if mps_backend is not None and mps_backend.is_available():
            return MPS_DEVICE
        return CPU_DEVICE

    def _apply_on_device(self, model: Any, wav: Any, device: str, torch_mod: Any) -> Any:
        """Run Demucs `apply_model` on `device` under no-grad and return CPU source tensor."""
        from demucs.apply import apply_model

        model.to(device)
        with torch_mod.no_grad():
            batch = wav.to(device).unsqueeze(0)
            result = apply_model(
                model,
                batch,
                device=device,
                shifts=APPLY_SHIFTS,
                overlap=APPLY_OVERLAP,
                progress=False,
            )
        return result[0].detach().cpu()

    def _apply_with_fallback(self, model: Any, wav: Any) -> Any:
        """Run inference on the preferred device, retrying on CPU if MPS raises."""
        torch_mod = importlib.import_module("torch")
        device = self._select_device(torch_mod)
        try:
            return self._apply_on_device(model, wav, device, torch_mod)
        except Exception as exc:
            if device != MPS_DEVICE:
                raise VocalSeparationError(f"Demucs inference failed on {device}: {exc}") from exc
            logger.warning("Demucs MPS inference failed; falling back to CPU: %s", exc)
            return self._apply_on_device(model, wav, CPU_DEVICE, torch_mod)

    def _run_separation(self, source: Path, stems: VocalStems) -> VocalStems:
        """Execute Demucs inference and atomically write both cached stems."""
        try:
            model = self._get_model()
            wav, stats = _load_waveform(source, model)
            estimated = self._apply_with_fallback(model, wav)
            vocals, no_vocals = _split_two_stems(estimated, model)
            _write_stems(_restore_scale(vocals, stats), _restore_scale(no_vocals, stats), model, stems)
        except VocalSeparationError:
            raise
        except Exception as exc:
            raise VocalSeparationError(f"Demucs vocal separation failed: {exc}") from exc
        return stems

    def separate(self, source_wav: Path, job: MediaJobPaths) -> VocalStems:
        """Separate `source_wav` into cached per-job `vocals.wav` and `no_vocals.wav` stems.

        Raises `VocalSeparationUnavailableError` offline/missing Demucs or `VocalSeparationError` on failure.
        """
        source = Path(source_wav)
        if not source.is_file():
            raise VocalSeparationError(f"Source audio file not found: {source}")
        stems = VocalStems(vocals_wav=job.vocals_wav, no_vocals_wav=job.no_vocals_wav)
        cached = _cached_stems(stems)
        if cached is not None:
            return cached
        self._ensure_available()
        with self._lock:
            cached = _cached_stems(stems)
            if cached is not None:
                return cached
            return self._run_separation(source, stems)
