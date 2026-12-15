"""Unit tests for media/vad.py Silero VAD caching, turn extraction, noise rejection, and offline fallback."""

from __future__ import annotations

import io
import sys
import urllib.error
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

import asr
import vad
from subtitles import SpeakerTurn


class _FakeHttpResponse(io.BytesIO):
    """Minimal context-manager HTTP response stream for mocked model downloads."""

    def __enter__(self) -> _FakeHttpResponse:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()


class _FakeVoiceActivityDetector:
    """Deterministic fake sherpa_onnx.VoiceActivityDetector validating window feeds and flush."""

    def __init__(self, config: object, buffer_size_in_seconds: float = 60.0) -> None:
        self.config = config
        self.buffer_size_in_seconds = buffer_size_in_seconds
        self.chunks: list[np.ndarray] = []
        self.flushed = False
        self._queue: list[SimpleNamespace] = []
        self._scripted_segments: list[SimpleNamespace] = list(getattr(config, "_scripted_segments", []))

    def accept_waveform(self, samples: np.ndarray) -> None:
        self.chunks.append(np.asarray(samples, dtype=np.float32))
        if len(self.chunks) == 1 and self._scripted_segments:
            self._queue.append(self._scripted_segments.pop(0))

    def flush(self) -> None:
        self.flushed = True
        self._queue.extend(self._scripted_segments)
        self._scripted_segments.clear()

    def empty(self) -> bool:
        return len(self._queue) == 0

    @property
    def front(self) -> SimpleNamespace:
        return self._queue[0]

    def pop(self) -> None:
        self._queue.pop(0)


def _install_fake_sherpa(
    monkeypatch: pytest.MonkeyPatch,
    scripted_segments: list[SimpleNamespace],
    captured: dict[str, object],
) -> None:
    """Install a mock `sherpa_onnx` module capturing VAD config and detector calls."""

    def _make_silero_cfg(**kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(**kwargs)

    def _make_vad_cfg(**kwargs: object) -> SimpleNamespace:
        cfg = SimpleNamespace(**kwargs, validate=lambda: True, _scripted_segments=scripted_segments)
        captured["vad_cfg"] = cfg
        return cfg

    def _make_detector(cfg: object, buffer_size_in_seconds: float = 60.0) -> _FakeVoiceActivityDetector:
        detector = _FakeVoiceActivityDetector(cfg, buffer_size_in_seconds=buffer_size_in_seconds)
        captured["detector"] = detector
        return detector

    fake_mod = SimpleNamespace(
        SileroVadModelConfig=_make_silero_cfg,
        VadModelConfig=_make_vad_cfg,
        VoiceActivityDetector=_make_detector,
    )
    monkeypatch.setitem(sys.modules, "sherpa_onnx", fake_mod)


def test_ensure_vad_model_downloads_atomically_and_reuses_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """ensure_vad_model atomically caches silero_vad.onnx once and skips network on subsequent calls."""
    vad_dir = tmp_path / "vad"
    monkeypatch.setenv("MEDIA_VAD_DIR", str(vad_dir))
    assert vad.is_vad_model_ready() is False

    download_urls: list[str] = []

    def _fake_urlopen(url: str, timeout: int = 120) -> _FakeHttpResponse:
        download_urls.append(url)
        return _FakeHttpResponse(b"fake-silero-onnx-weights")

    monkeypatch.setattr("diarizer.urllib.request.urlopen", _fake_urlopen)

    first = vad.ensure_vad_model()
    second = vad.ensure_vad_model()
    assert first == vad_dir / vad.VAD_MODEL_FILENAME
    assert second == first
    assert first.read_bytes() == b"fake-silero-onnx-weights"
    assert not (vad_dir / f"{vad.VAD_MODEL_FILENAME}.part").exists()
    assert vad.is_vad_model_ready() is True
    assert download_urls == [vad.VAD_MODEL_URL]


def test_ensure_vad_model_rejects_empty_file_and_cleans_up_offline_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Empty model files are not ready and offline download failures clean up .part files."""
    vad_dir = tmp_path / "vad"
    vad_dir.mkdir(parents=True)
    empty_file = vad_dir / vad.VAD_MODEL_FILENAME
    empty_file.write_bytes(b"")
    assert vad.is_vad_model_ready(vad_dir) is False
    empty_file.unlink()

    def _fail_urlopen(_url: str, timeout: int = 120) -> object:
        raise urllib.error.URLError("offline")

    monkeypatch.setattr("diarizer.urllib.request.urlopen", _fail_urlopen)

    with pytest.raises(vad.VadUnavailableError, match="Silero VAD model unavailable"):
        vad.ensure_vad_model(vad_dir)
    assert not (vad_dir / f"{vad.VAD_MODEL_FILENAME}.part").exists()
    assert vad.is_vad_model_ready(vad_dir) is False


def test_detect_speech_turns_input_guards_skip_model_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Empty/too-short clips return [] without model download, and invalid sample_rate raises ValueError."""
    monkeypatch.setenv("MEDIA_VAD_DIR", str(tmp_path / "empty-vad"))
    monkeypatch.setattr("vad.ensure_vad_model", lambda *_a, **_kw: pytest.fail("should not load model"))

    assert vad.detect_speech_turns(np.zeros(0, dtype=np.float32)) == []
    assert vad.detect_speech_turns(np.ones(1600, dtype=np.float32), min_speech_sec=0.25) == []
    with pytest.raises(ValueError, match="sample_rate"):
        vad.detect_speech_turns(np.ones(8000, dtype=np.float32), sample_rate=0)


def test_detect_speech_turns_windows_flushes_clamps_and_filters_short_segments(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """detect_speech_turns feeds 512-sample chunks, flushes tail, clamps to duration, and filters short blips."""
    vad_dir = tmp_path / "vad"
    vad_dir.mkdir(parents=True)
    (vad_dir / vad.VAD_MODEL_FILENAME).write_bytes(b"onnx-model")
    monkeypatch.setenv("MEDIA_VAD_DIR", str(vad_dir))

    sr = 16000
    audio = np.zeros(int(sr * 3.0) + 100, dtype=np.float32)
    segments = [
        SimpleNamespace(start=int(0.5 * sr), samples=np.zeros(int(0.8 * sr), dtype=np.float32)),
        SimpleNamespace(start=int(1.6 * sr), samples=np.zeros(int(0.1 * sr), dtype=np.float32)),  # < 0.25s, filtered
        SimpleNamespace(start=int(2.2 * sr), samples=np.zeros(int(1.2 * sr), dtype=np.float32)),  # clamped at end
    ]
    captured: dict[str, object] = {}
    _install_fake_sherpa(monkeypatch, segments, captured)

    turns = vad.detect_speech_turns(audio, sample_rate=sr, min_speech_sec=0.25, min_silence_sec=0.35, max_speech_sec=14.0)

    detector = captured["detector"]
    assert isinstance(detector, _FakeVoiceActivityDetector)
    assert detector.flushed is True
    assert all(len(chunk) == vad.SILERO_WINDOW_SIZE_16K for chunk in detector.chunks)
    total_sec = round(len(audio) / sr, 3)
    assert turns == [
        SpeakerTurn(start=0.5, end=1.3, speaker="0"),
        SpeakerTurn(start=2.2, end=total_sec, speaker="0"),
    ]


def test_detect_speech_turns_wraps_runtime_errors(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Unexpected sherpa_onnx runtime failures surface as VadError rather than silently returning []."""
    vad_dir = tmp_path / "vad"
    vad_dir.mkdir(parents=True)
    (vad_dir / vad.VAD_MODEL_FILENAME).write_bytes(b"onnx-model")
    monkeypatch.setenv("MEDIA_VAD_DIR", str(vad_dir))

    fake_mod = SimpleNamespace(
        SileroVadModelConfig=lambda **kw: SimpleNamespace(**kw),
        VadModelConfig=lambda **kw: SimpleNamespace(**kw, validate=lambda: False),
        VoiceActivityDetector=lambda *a, **kw: None,
    )
    monkeypatch.setitem(sys.modules, "sherpa_onnx", fake_mod)

    with pytest.raises(vad.VadError, match="Invalid Silero VAD configuration"):
        vad.detect_speech_turns(np.ones(16000, dtype=np.float32))


def test_asr_fallback_uses_rms_only_when_offline_and_preserves_noise_rejection(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Silero noise rejection ([]) is preserved without RMS fallback; offline failure falls back to RMS VAD."""
    sr = 16000
    t = np.linspace(0.0, 4.0, sr * 4, endpoint=False, dtype=np.float32)
    steady_music_bed = 0.08 * np.sin(2.0 * np.pi * 220.0 * t) + 0.04 * np.sin(2.0 * np.pi * 440.0 * t)

    # Confirm RMS VAD alone falsely triggers on the steady tone/music bed
    assert len(asr._detect_vad_turns(steady_music_bed)) > 0

    # When Silero VAD is ready and rejects the steady music bed ([]), _build_fallback_turns returns []
    vad_dir = tmp_path / "vad"
    vad_dir.mkdir(parents=True)
    (vad_dir / vad.VAD_MODEL_FILENAME).write_bytes(b"onnx-model")
    monkeypatch.setenv("MEDIA_VAD_DIR", str(vad_dir))
    captured: dict[str, object] = {}
    _install_fake_sherpa(monkeypatch, scripted_segments=[], captured=captured)
    assert asr._build_fallback_turns(steady_music_bed) == []

    # When offline without cache, _build_fallback_turns falls back cleanly to RMS _detect_vad_turns
    monkeypatch.setenv("MEDIA_VAD_DIR", str(tmp_path / "missing-vad"))
    monkeypatch.setattr(
        "diarizer.urllib.request.urlopen",
        lambda *_a, **_kw: (_ for _ in ()).throw(urllib.error.URLError("offline")),
    )
    speech_clip = np.zeros(sr * 5, dtype=np.float32)
    speech_clip[int(1.0 * sr) : int(2.2 * sr)] = 0.2
    fallback_turns = asr._build_fallback_turns(speech_clip)
    assert len(fallback_turns) == 1
    assert 0.8 <= fallback_turns[0].start <= 1.05
    assert 2.15 <= fallback_turns[0].end <= 2.4
