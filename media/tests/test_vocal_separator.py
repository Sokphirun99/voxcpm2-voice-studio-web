"""Unit and integration tests for optional Demucs vocal/BGM separation (no network/model download)."""

from __future__ import annotations

import io
import os
import sys
import types
import wave
from pathlib import Path
from types import SimpleNamespace

import pytest

import server
import vocal_separator
from jobs import MediaJobStore, MediaJobPaths
from video_io import DubAudioMixConfig
from server import MediaServices, create_app


def _write_wav_bytes(path: Path, duration_sec: float = 0.5, sample_rate: int = 16000) -> bytes:
    """Write a tiny valid 16 kHz mono 16-bit PCM WAV file and return its bytes."""
    frames = int(duration_sec * sample_rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * frames)
    data = buf.getvalue()
    path.write_bytes(data)
    return data


def _make_job(tmp_path: Path) -> MediaJobPaths:
    """Create a job with a 16 kHz WAV source audio file ready for separation tests."""
    job = MediaJobStore(tmp_path / "jobs").create_job("clip.wav")
    _write_wav_bytes(job.audio_wav)
    return job


def test_readiness_false_when_demucs_missing_or_checkpoint_absent(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Readiness requires both importable demucs and a cached htdemucs checkpoint file."""
    checkpoint = tmp_path / vocal_separator.DEMUCS_CHECKPOINT_REL
    checkpoint.parent.mkdir(parents=True, exist_ok=True)
    checkpoint.write_bytes(b"x" * 64)

    monkeypatch.setattr(vocal_separator, "_demucs_importable", lambda: False)
    assert vocal_separator.is_vocal_separator_ready(tmp_path) is False

    monkeypatch.setattr(vocal_separator, "_demucs_importable", lambda: True)
    assert vocal_separator.is_vocal_separator_ready(tmp_path) is True
    assert vocal_separator.is_vocal_separator_ready(tmp_path / "missing") is False
    checkpoint.write_bytes(b"")
    assert vocal_separator.is_vocal_separator_ready(tmp_path) is False


def test_lazy_import_keeps_service_startable_without_demucs() -> None:
    """Importing vocal_separator never imports the optional demucs package."""
    media_dir = Path(__file__).resolve().parents[1]
    env = {**os.environ, "PYTHONPATH": str(media_dir)}
    import subprocess

    code = "import sys, vocal_separator; assert 'demucs' not in sys.modules; print('ok')"
    proc = subprocess.run([sys.executable, "-c", code], cwd=media_dir, env=env, capture_output=True, text=True, timeout=30)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout.strip() == "ok"


class _FakeDemucsModel:
    """Minimal Demucs model double exposing four stems and native sample rate."""

    sources = ["drums", "bass", "other", "vocals"]
    samplerate = 44100
    audio_channels = 2

    def eval(self) -> "_FakeDemucsModel":
        return self

    def to(self, device: str) -> "_FakeDemucsModel":
        return self


def _install_fake_demucs(
    monkeypatch: pytest.MonkeyPatch,
    calls: dict[str, object],
    *,
    fail_devices: set[str] | None = None,
) -> None:
    """Install fake demucs modules that record devices/model reads and write dummy stems."""
    import torch

    fail_devices = fail_devices or set()

    class _FakeAudioFile:
        def __init__(self, path: str) -> None:
            calls["audio_path"] = path

        def read(self, streams: int = 0, samplerate: int = 44100, channels: int = 2) -> torch.Tensor:
            calls.setdefault("read_kwargs", []).append((streams, samplerate, channels))
            return torch.zeros(channels, 200)

    def _get_model(name: str) -> _FakeDemucsModel:
        calls.setdefault("model_names", []).append(name)
        return _FakeDemucsModel()

    def _apply_model(model: object, batch: torch.Tensor, **kwargs: object) -> torch.Tensor:
        device = str(kwargs.get("device"))
        calls.setdefault("devices", []).append(device)
        if device in fail_devices:
            raise RuntimeError(f"unexpected device failure on {device}")
        calls.setdefault("apply_kwargs", []).append(kwargs)
        time_len = batch.shape[-1]
        sources = torch.stack(
            [
                torch.ones(batch.shape[1], time_len) * (idx + 1)
                for idx in range(len(_FakeDemucsModel.sources))
            ]
        )
        return sources.unsqueeze(0)

    def _convert_audio(wav: torch.Tensor, from_sr: int, to_sr: int, channels: int) -> torch.Tensor:
        calls["convert_args"] = (from_sr, to_sr, channels)
        return torch.zeros(channels, 32)

    def _save_audio(wav: torch.Tensor, path: str, samplerate: int, **kwargs: object) -> None:
        calls.setdefault("saved", []).append((Path(path).name, samplerate, kwargs))
        Path(path).write_bytes(b"RIFF" + b"\0" * 80)

    audio_mod = types.ModuleType("demucs.audio")
    audio_mod.AudioFile = _FakeAudioFile
    audio_mod.convert_audio = _convert_audio
    audio_mod.save_audio = _save_audio
    pretrained_mod = types.ModuleType("demucs.pretrained")
    pretrained_mod.get_model = _get_model
    apply_mod = types.ModuleType("demucs.apply")
    apply_mod.apply_model = _apply_model
    demucs_mod = types.ModuleType("demucs")
    demucs_mod.__path__ = []
    monkeypatch.setitem(sys.modules, "demucs", demucs_mod)
    monkeypatch.setitem(sys.modules, "demucs.audio", audio_mod)
    monkeypatch.setitem(sys.modules, "demucs.pretrained", pretrained_mod)
    monkeypatch.setitem(sys.modules, "demucs.apply", apply_mod)


def _make_cached_separator(tmp_path: Path) -> vocal_separator.DemucsVocalSeparator:
    """Create a DemucsVocalSeparator pointed at a temp cache containing a dummy checkpoint."""
    cache_dir = tmp_path / "demucs-cache"
    checkpoint = cache_dir / vocal_separator.DEMUCS_CHECKPOINT_REL
    checkpoint.parent.mkdir(parents=True, exist_ok=True)
    checkpoint.write_bytes(b"weights" * 16)
    return vocal_separator.DemucsVocalSeparator(cache_dir=cache_dir)


def test_demucs_separator_writes_stems_falls_back_from_mps_and_caches(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """DemucsVocalSeparator writes both stems, retries CPU after MPS error, and reuses cached files."""
    job = _make_job(tmp_path)
    calls: dict[str, object] = {}
    _install_fake_demucs(monkeypatch, calls, fail_devices={"mps"})
    monkeypatch.setattr("torch.hub.set_dir", lambda _path: None)
    monkeypatch.setattr(vocal_separator.DemucsVocalSeparator, "_select_device", lambda _self, _torch: "mps")
    separator = _make_cached_separator(tmp_path)

    stems = separator.separate(job.audio_wav, job)

    assert stems.vocals_wav == job.vocals_wav and stems.no_vocals_wav == job.no_vocals_wav
    assert stems.vocals_wav.is_file() and stems.no_vocals_wav.is_file()
    assert calls["model_names"] == [vocal_separator.DEMUCS_MODEL_NAME]
    assert calls["devices"] == ["mps", "cpu"]
    assert calls["convert_args"] == (44100, vocal_separator.VOCAL_SAMPLE_RATE, 1)
    assert len(calls["saved"]) == 2
    assert calls["read_kwargs"] == [(0, 44100, 2)]

    second = separator.separate(job.audio_wav, job)
    assert second == stems
    assert calls["devices"] == ["mps", "cpu"]


def test_demucs_separator_raises_typed_errors_without_demucs_or_on_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Missing demucs/checkpoint raises unavailable error; total inference failure raises base error."""
    job = _make_job(tmp_path)
    monkeypatch.setattr(vocal_separator, "_demucs_importable", lambda: False)
    separator = _make_cached_separator(tmp_path)
    with pytest.raises(vocal_separator.VocalSeparationUnavailableError):
        separator.separate(job.audio_wav, job)

    calls: dict[str, object] = {}
    _install_fake_demucs(monkeypatch, calls, fail_devices={"mps", "cpu"})
    monkeypatch.setattr("torch.hub.set_dir", lambda _path: None)
    good = _make_cached_separator(tmp_path)
    with pytest.raises(vocal_separator.VocalSeparationError):
        good.separate(job.audio_wav, job)
    assert not job.vocals_wav.exists()


class _RecordingTranscriber:
    """Fake transcriber recording the audio path and daily language payload."""

    def __init__(self, seen: dict[str, list[Path]]) -> None:
        self.seen = seen

    def transcribe(self, wav_path: Path, language: str | None = None, **_kwargs: object) -> dict:
        self.seen.setdefault("transcriber", []).append(Path(wav_path))
        return {"language": "en", "segments": [{"start": 0.0, "end": 0.5, "text": "hello"}]}


class _RecordingDiarizer:
    """Fake diarizer recording the vocal stem path passed by /transcribe."""

    def __init__(self, seen: dict[str, list[Path]]) -> None:
        self.seen = seen

    def diarize(self, wav_path: Path, num_speakers: int = 0) -> list:
        self.seen.setdefault("diarizer", []).append(Path(wav_path))
        return []


class _FakeTranslator:
    def translate_lines(self, lines: list[str], source_lang: str, target_lang: str = "km") -> list[str]:
        return lines


def _make_transcribe_client(
    tmp_path: Path,
    seen: dict[str, list[Path]],
    separator: object,
) -> object:
    services = MediaServices(
        job_store=MediaJobStore(tmp_path / "jobs"),
        transcriber=_RecordingTranscriber(seen),
        diarizer=_RecordingDiarizer(seen),
        translator=_FakeTranslator(),
        vocal_separator=separator,
    )
    return create_app(services)


def _build_fake_separator(seen: dict[str, list[Path]], *, fail: bool = False) -> object:
    """Build a fake VocalSeparator writing dummy stems into the job root and recording calls."""
    class _FakeSeparator:
        def separate(self, source_wav: Path, job: MediaJobPaths) -> vocal_separator.VocalStems:
            seen.setdefault("separator", []).append(Path(source_wav))
            if fail:
                raise vocal_separator.VocalSeparationError("demucs exploded")
            job.vocals_wav.write_bytes(b"RIFF" + b"\0" * 120)
            job.no_vocals_wav.write_bytes(b"RIFF" + b"\1" * 120)
            return vocal_separator.VocalStems(job.vocals_wav, job.no_vocals_wav)
    return _FakeSeparator()


def test_transcribe_default_skips_separation_and_separate_vocals_feeds_stem(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Default separate_vocals=false is unchanged; true feeds vocals.wav to ASR/diarizer and keeps no_vocals.wav."""
    from fastapi.testclient import TestClient

    seen: dict[str, list[Path]] = {}
    separator = _build_fake_separator(seen)
    monkeypatch.setattr("server.is_vocal_separator_ready", lambda: True)
    client = TestClient(_make_transcribe_client(tmp_path, seen, separator))
    payload = _write_wav_bytes(tmp_path / "upload.wav", duration_sec=0.4)

    default_res = client.post(
        "/transcribe",
        files={"file": ("upload.wav", payload, "audio/wav")},
        data={"language": "en", "diarize": "true"},
    )
    assert default_res.status_code == 200, default_res.text
    assert "separator" not in seen
    assert seen["transcriber"][-1].name == "audio_16k.wav"
    assert seen["diarizer"][-1].name == "audio_16k.wav"
    assert client.get("/health").json()["vocalSeparatorReady"] is True

    sep_res = client.post(
        "/transcribe",
        files={"file": ("upload.wav", payload, "audio/wav")},
        data={"language": "en", "diarize": "true", "separate_vocals": "true"},
    )
    assert sep_res.status_code == 200, sep_res.text
    job_id = sep_res.json()["jobId"]
    job_dir = tmp_path / "jobs" / job_id
    assert len(seen["separator"]) == 1
    assert seen["transcriber"][-1].name == "vocals.wav"
    assert seen["diarizer"][-1].name == "vocals.wav"
    assert (job_dir / "no_vocals.wav").is_file()
    assert (job_dir / "vocals.wav").is_file()


def test_transcribe_separation_failure_and_unready_fall_back_to_original_audio(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unready separator skips work; ready separator raising falls back to original audio with HTTP 200."""
    from fastapi.testclient import TestClient

    payload = _write_wav_bytes(tmp_path / "upload.wav", duration_sec=0.4)
    seen_unready: dict[str, list[Path]] = {}
    monkeypatch.setattr("server.is_vocal_separator_ready", lambda: False)
    unready_client = TestClient(_make_transcribe_client(tmp_path, seen_unready, _build_fake_separator(seen_unready)))
    res_unready = unready_client.post(
        "/transcribe",
        files={"file": ("upload.wav", payload, "audio/wav")},
        data={"language": "en", "diarize": "true", "separate_vocals": "true"},
    )
    assert res_unready.status_code == 200, res_unready.text
    assert "separator" not in seen_unready
    assert seen_unready["transcriber"][-1].name == "audio_16k.wav"

    seen_fail: dict[str, list[Path]] = {}
    monkeypatch.setattr("server.is_vocal_separator_ready", lambda: True)
    fail_client = TestClient(_make_transcribe_client(tmp_path, seen_fail, _build_fake_separator(seen_fail, fail=True)))
    res_fail = fail_client.post(
        "/transcribe",
        files={"file": ("upload.wav", payload, "audio/wav")},
        data={"language": "en", "diarize": "true", "separate_vocals": "true"},
    )
    assert res_fail.status_code == 200, res_fail.text
    assert len(seen_fail["separator"]) == 1
    assert seen_fail["transcriber"][-1].name == "audio_16k.wav"
    assert seen_fail["diarizer"][-1].name == "audio_16k.wav"


def test_bgm_stem_source_uses_no_vocals_or_falls_back_to_full(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """BGM mux source uses no_vocals.wav when present and falls back to the original video on errors."""
    job = MediaJobStore(tmp_path / "jobs").create_job("clip.mp4")
    job.source_video.write_bytes(b"video" * 20)
    work_dir = tmp_path / "work"
    work_dir.mkdir()

    def _fail_run(*_args: object, **_kwargs: object) -> object:
        raise AssertionError("ffmpeg must not run without no_vocals.wav")

    monkeypatch.setattr(server.subprocess, "run", _fail_run)
    assert server._build_bgm_source_video(job, work_dir, "req-1") == job.source_video

    _write_wav_bytes(job.no_vocals_wav)
    monkeypatch.setattr(server.subprocess, "run", lambda *_a, **_kw: (_ for _ in ()).throw(OSError("ffmpeg missing")))
    assert server._build_bgm_source_video(job, work_dir, "req-1") == job.source_video

    monkeypatch.setattr(server.subprocess, "run", lambda *_a, **_kw: SimpleNamespace(returncode=1, stderr="boom"))
    assert server._build_bgm_source_video(job, work_dir, "req-1") == job.source_video

    commands: list[list[str]] = []

    def _fake_run(cmd: list[str], **_kwargs: object) -> SimpleNamespace:
        commands.append(cmd)
        Path(cmd[-1]).write_bytes(b"mp4" * 20)
        return SimpleNamespace(returncode=0, stderr="")

    monkeypatch.setattr(server.subprocess, "run", _fake_run)
    out = server._build_bgm_source_video(job, work_dir, "req-1")
    assert out == work_dir / server.BGM_SOURCE_FILENAME and out.is_file()
    assert str(job.no_vocals_wav) in commands[0]


def test_dub_original_audio_source_defaults_and_rejects_invalid_values(tmp_path: Path) -> None:
    """POST /dub accepts omitted originalAudioSource (default full) and rejects unsupported values with 400."""
    from fastapi.testclient import TestClient

    services = MediaServices(
        job_store=MediaJobStore(tmp_path / "jobs"),
        transcriber=_RecordingTranscriber({}),
        diarizer=_RecordingDiarizer({}),
        translator=_FakeTranslator(),
    )
    client = TestClient(create_app(services))
    invalid = client.post(
        "/dub",
        data={"jobId": "abcdef0123456789", "originalAudioSource": "loud"},
    )
    assert invalid.status_code == 400
    assert "originalAudioSource" in invalid.json()["detail"]

    missing_job = client.post("/dub", data={"jobId": "abcdef0123456789"})
    assert missing_job.status_code == 404


def test_bgm_stem_resolution_disables_ducking_only_when_stem_source_used(tmp_path: Path) -> None:
    """BGM stem switches requested duck mode to keep; fallback full source preserves duck mode."""
    job = MediaJobStore(tmp_path / "jobs").create_job("clip.mp4")
    opts = SimpleNamespace(mode="duck", mix_config=DubAudioMixConfig(mode="duck"))
    assert server._resolve_dub_mux_options(opts, job, job.source_video) == ("duck", opts.mix_config)
    bgm_path = job.root / "bgm-source.mp4"
    mode, mix = server._resolve_dub_mux_options(opts, job, bgm_path)
    assert mode == "keep" and mix.mode == "keep"
    assert mix.original_volume == opts.mix_config.original_volume
