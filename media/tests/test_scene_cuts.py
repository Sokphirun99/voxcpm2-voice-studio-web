"""Unit and integration tests for FFmpeg scene-cut detection and cue snapping."""

from __future__ import annotations

import math
import shutil
import subprocess
import wave
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from jobs import MediaJobStore
from server import MediaServices, create_app
from subtitles import SCENE_CUT_END_PAD_SEC, SubtitleSegment, snap_segments_to_scene_cuts
from video_io import _parse_scene_cut_timestamps, detect_scene_cuts, resolve_ffmpeg_bin


def _make_multi_scene_mp4(path: Path) -> None:
    """Create a 3-second MP4 with clear shot cuts at 1.0s and 2.0s plus AAC audio."""
    ffmpeg = resolve_ffmpeg_bin()
    cmd = [
        ffmpeg,
        "-y",
        "-f", "lavfi", "-i", "color=c=black:s=320x180:d=1.0:r=25",
        "-f", "lavfi", "-i", "color=c=white:s=320x180:d=1.0:r=25",
        "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=1.0:r=25",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=3.0",
        "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
        "-map", "[v]", "-map", "3:a",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
        str(path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    assert proc.returncode == 0, proc.stderr


def _write_silence_wav(path: Path, duration_sec: float = 1.5) -> None:
    """Write a minimal 16 kHz mono WAV file for audio-only endpoint testing."""
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x00\x00" * int(16000 * duration_sec))


class _SceneTestTranscriber:
    """Deterministic transcriber yielding cues that straddle the 1.0s and 2.0s cuts."""

    def transcribe(self, wav_path: Path, language: str | None = None) -> dict:
        return {
            "language": "en" if language in (None, "", "auto") else language,
            "segments": [
                {"start": 0.1, "end": 1.1, "text": "Opening shot line."},
                {"start": 1.12, "end": 1.85, "text": "Second shot line."},
                {"start": 2.08, "end": 2.9, "text": "Third shot line."},
            ],
        }


class _NoOpDiarizer:
    def diarize(self, wav_path: Path, num_speakers: int = 0) -> list:
        return []


class _NoOpTranslator:
    def translate_lines(self, lines: list[str], source_lang: str, target_lang: str = "km") -> list[str]:
        return list(lines)


def _make_scene_client(tmp_path: Path) -> TestClient:
    services = MediaServices(
        job_store=MediaJobStore(tmp_path / "jobs"),
        transcriber=_SceneTestTranscriber(),
        diarizer=_NoOpDiarizer(),
        translator=_NoOpTranslator(),
    )
    return TestClient(create_app(services))


def test_detect_scene_cuts_real_ffmpeg_and_audio_fallback(tmp_path: Path) -> None:
    """Real FFmpeg detects synthetic shot cuts while audio-only files return an empty list."""
    ffmpeg_bin = resolve_ffmpeg_bin()
    if not Path(ffmpeg_bin).exists() and not shutil.which(ffmpeg_bin):
        pytest.skip("ffmpeg not installed")
    video_mp4 = tmp_path / "cuts.mp4"
    _make_multi_scene_mp4(video_mp4)

    cuts = detect_scene_cuts(video_mp4, threshold=0.35, ffmpeg_bin=ffmpeg_bin)
    assert len(cuts) == 2
    assert abs(cuts[0] - 1.0) <= 0.1
    assert abs(cuts[1] - 2.0) <= 0.1

    wav_path = tmp_path / "audio.wav"
    _write_silence_wav(wav_path)
    assert detect_scene_cuts(wav_path, ffmpeg_bin=ffmpeg_bin) == []
    assert detect_scene_cuts(tmp_path / "missing.mp4", ffmpeg_bin=ffmpeg_bin) == []


def test_detect_scene_cuts_nonfatal_on_timeout_oserror_and_stderr_parsing(tmp_path: Path, monkeypatch) -> None:
    """Timeouts, missing binaries, and non-zero FFmpeg exits return [] cleanly; stderr parsing deduplicates."""
    parsed = _parse_scene_cut_timestamps(
        "[Parsed_showinfo_1 @ 0x1] pts_time:0 duration_time:0.04\n"
        "[Parsed_showinfo_1 @ 0x1] pts_time:2.5004 duration_time:0.04\n"
        "[Parsed_showinfo_1 @ 0x1] pts_time:1.25 duration_time:0.04\n"
        "[Parsed_showinfo_1 @ 0x1] pts_time:1.2501 duration_time:0.04\n"
    )
    assert parsed == [1.25, 2.5]
    assert _parse_scene_cut_timestamps("[Parsed_scdet_0 @ 0x1] lavfi.scd.time: 3.75\n") == [3.75]

    dummy_mp4 = tmp_path / "dummy.mp4"
    dummy_mp4.write_bytes(b"fake")

    def _raise_timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=45)

    monkeypatch.setattr(subprocess, "run", _raise_timeout)
    assert detect_scene_cuts(dummy_mp4, threshold=math.nan, ffmpeg_bin="ffmpeg") == []

    def _raise_oserror(*args, **kwargs):
        raise OSError("missing binary")

    monkeypatch.setattr(subprocess, "run", _raise_oserror)
    assert detect_scene_cuts(dummy_mp4, ffmpeg_bin="nonexistent-ffmpeg") == []

    fake_fail = tmp_path / "fail_ffmpeg"
    fake_fail.write_text("#!/bin/sh\nexit 1\n", encoding="utf-8")
    fake_fail.chmod(0o755)
    monkeypatch.undo()
    assert detect_scene_cuts(dummy_mp4, ffmpeg_bin=str(fake_fail)) == []


def test_snap_segments_pulls_ends_snaps_starts_and_preserves_metadata() -> None:
    """Cues bleeding across cuts pull back by 80ms pad and next cues snap onto the cut cleanly."""
    segments = [
        SubtitleSegment(start=0.1, end=1.1, text="First", speaker_id="speaker-1", translated_text="ទី១", alt_text="alt", verify_reason="ok"),
        SubtitleSegment(start=1.12, end=1.82, text="Second", speaker_id="speaker-2"),
        SubtitleSegment(start=2.08, end=2.9, text="Third", speaker_id="speaker-1"),
    ]
    snapped = snap_segments_to_scene_cuts(segments, [2.0, 1.0, 1.0, -0.5, math.nan])

    assert len(snapped) == 3
    assert snapped[0].start == 0.1
    assert snapped[0].end == round(1.0 - SCENE_CUT_END_PAD_SEC, 3)
    assert snapped[0].translated_text == "ទី១"
    assert snapped[0].alt_text == "alt"
    assert snapped[1].start == 1.0
    assert snapped[1].end == round(2.0 - SCENE_CUT_END_PAD_SEC, 3)
    assert snapped[2].start == 2.0
    assert snapped[2].end == 2.9
    assert segments[0].end == 1.1


def test_snap_segments_never_produces_negative_inverted_short_or_overlapping_cues() -> None:
    """Short cues, adjacent tight cuts, and pre-existing overlaps remain strictly monotonic and non-overlapping."""
    edge_segments = [
        SubtitleSegment(start=-0.3, end=0.9, text="Negative start"),
        SubtitleSegment(start=0.85, end=1.15, text="Pre-overlap short"),
        SubtitleSegment(start=1.18, end=1.40, text="Too short to shrink"),
        SubtitleSegment(start=1.45, end=2.45, text="Safe long cue"),
        SubtitleSegment(start=2.50, end=2.85, text="Tight next cue"),
    ]
    snapped = snap_segments_to_scene_cuts(edge_segments, [1.0, 1.3, 2.55], snap_window_sec=0.25, min_cue_sec=0.5)

    assert len(snapped) == len(edge_segments)
    for idx, seg in enumerate(snapped):
        assert seg.start >= 0.0
        assert seg.end >= seg.start
        if idx > 0:
            assert seg.start >= snapped[idx - 1].end

    assert snapped[2].end - snapped[2].start >= 0.2
    assert snapped[3].end <= snapped[4].start
    assert snap_segments_to_scene_cuts([], [1.0]) == []
    assert snap_segments_to_scene_cuts(edge_segments, [], snap_window_sec=0.25) == edge_segments


def test_transcribe_endpoint_snaps_scene_cuts_and_respects_opt_out(tmp_path: Path) -> None:
    """POST /transcribe returns sceneCuts and snaps cues by default, while snap_scene_cuts=false opts out."""
    ffmpeg_bin = resolve_ffmpeg_bin()
    if not Path(ffmpeg_bin).exists() and not shutil.which(ffmpeg_bin):
        pytest.skip("ffmpeg not installed")

    video_mp4 = tmp_path / "scene_news.mp4"
    _make_multi_scene_mp4(video_mp4)
    client = _make_scene_client(tmp_path)

    with open(video_mp4, "rb") as fh:
        res_default = client.post(
            "/transcribe",
            files={"file": ("scene_news.mp4", fh, "video/mp4")},
            data={"language": "en", "diarize": "false"},
        )
    assert res_default.status_code == 200
    body_default = res_default.json()
    assert len(body_default["sceneCuts"]) == 2
    assert body_default["segments"][0]["end"] == pytest.approx(body_default["sceneCuts"][0] - SCENE_CUT_END_PAD_SEC, abs=0.01)
    assert body_default["segments"][1]["start"] == pytest.approx(body_default["sceneCuts"][0], abs=0.01)

    with open(video_mp4, "rb") as fh:
        res_opt_out = client.post(
            "/transcribe",
            files={"file": ("scene_news.mp4", fh, "video/mp4")},
            data={"language": "en", "diarize": "false", "snap_scene_cuts": "false"},
        )
    assert res_opt_out.status_code == 200
    body_opt_out = res_opt_out.json()
    assert body_opt_out["sceneCuts"] == []
    assert body_opt_out["segments"][0]["end"] == 1.1
    assert body_opt_out["segments"][1]["start"] == 1.12

    wav_path = tmp_path / "only.wav"
    _write_silence_wav(wav_path)
    with open(wav_path, "rb") as fh:
        res_audio = client.post(
            "/transcribe",
            files={"file": ("only.wav", fh, "audio/wav")},
            data={"language": "en", "diarize": "false"},
        )
    assert res_audio.status_code == 200
    assert res_audio.json()["isAudioOnly"] is True
    assert res_audio.json()["sceneCuts"] == []
