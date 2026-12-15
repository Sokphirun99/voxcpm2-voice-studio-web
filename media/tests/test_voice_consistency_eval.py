"""Khmer and English voice consistency evaluation fixtures, reference-embedding reuse, and regression tests."""

from __future__ import annotations

import math
import time
import wave
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

import server as media_server
from server import MediaJobStore, MediaServices, create_app
from voice_verifier import (
    SAMPLE_RATE,
    VOICE_VERIFICATION_POLICY_VERSION,
    VOICE_VERIFICATION_SCHEMA_VERSION,
    LocalVoiceVerifier,
    analyze_audio_health,
    hash_audio_file,
    score_voice_match,
)

KHMER_EVAL_FIXTURES = (
    {
        "id": "km-news-short",
        "language": "km",
        "text": "សួស្តីអ្នកទាំងអស់គ្នា ថ្ងៃនេះយើងនឹងនិយាយអំពីគម្រោងថ្មី។",
        "duration_sec": 2.4,
    },
    {
        "id": "km-mixed-english-studio",
        "language": "km",
        "text": "សូមស្វាគមន៍មកកាន់ Voice Studio សម្រាប់ការបង្កើតសំឡេងភាសាខ្មែរ។",
        "duration_sec": 3.0,
    },
)

ENGLISH_EVAL_FIXTURES = (
    {
        "id": "en-narration-short",
        "language": "en",
        "text": "Welcome back to Voice Studio. Let us verify consistent speaker identity.",
        "duration_sec": 3.2,
    },
    {
        "id": "en-instructional",
        "language": "en",
        "text": "Lock a clear three to ten second voice clip before generating multi-part narration.",
        "duration_sec": 3.8,
    },
)


def _write_voiced_wav(path: Path, duration_sec: float, freq_hz: float = 220.0, amplitude: float = 0.25) -> Path:
    """Write a deterministic 16 kHz mono PCM16 voiced sine clip."""
    num_samples = max(1, int(round(duration_sec * SAMPLE_RATE)))
    timeline = np.arange(num_samples, dtype=np.float64) / SAMPLE_RATE
    samples = amplitude * np.sin(2.0 * math.pi * freq_hz * timeline)
    pcm = np.clip(np.round(samples * 32767.0), -32768, 32767).astype("<i2")
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SAMPLE_RATE)
        handle.writeframes(pcm.tobytes())
    return path


class _CountingFakeVerifier(LocalVoiceVerifier):
    """Subclass of LocalVoiceVerifier with deterministic synthetic embeddings and call counting."""

    def __init__(self, cache_dir: Path, max_reference_cache_entries: int = 8, embed_delay_sec: float = 0.0) -> None:
        super().__init__(cache_dir=cache_dir, auto_download=False, max_reference_cache_entries=max_reference_cache_entries)
        self.embed_calls = 0
        self._embed_delay_sec = embed_delay_sec

    def _embed_samples(self, samples: np.ndarray) -> np.ndarray:
        self.embed_calls += 1
        if self._embed_delay_sec > 0:
            time.sleep(self._embed_delay_sec)
        # Derive a deterministic unit vector from dominant frequency energy so same tone => high cosine similarity
        spectrum = np.abs(np.fft.rfft(samples[:SAMPLE_RATE]))
        peak_bin = int(np.argmax(spectrum)) if spectrum.size else 0
        angle = (peak_bin % 360) * (math.pi / 180.0)
        vec = np.array([math.cos(angle), math.sin(angle), 0.5, 0.25], dtype=np.float32)
        return (vec / np.linalg.norm(vec)).astype(np.float32)


def test_khmer_and_english_fixtures_pass_audio_health_and_same_speaker_verification(tmp_path: Path) -> None:
    """Khmer (unspaced + mixed) and English fixtures pass audio health and same-speaker checks."""
    verifier = _CountingFakeVerifier(cache_dir=tmp_path)
    ref_wav = _write_voiced_wav(tmp_path / "reference.wav", duration_sec=4.0, freq_hz=220.0)

    for fixture in (*KHMER_EVAL_FIXTURES, *ENGLISH_EVAL_FIXTURES):
        cand_wav = _write_voiced_wav(
            tmp_path / f"{fixture['id']}.wav",
            duration_sec=fixture["duration_sec"],
            freq_hz=220.0,
        )
        result = verifier.verify_pair(ref_wav, cand_wav, expected_text=fixture["text"])
        payload = result.to_dict()
        assert payload["version"] == VOICE_VERIFICATION_SCHEMA_VERSION, fixture["id"]
        assert payload["policyVersion"] == VOICE_VERIFICATION_POLICY_VERSION, fixture["id"]
        assert payload["verdict"] == "pass", fixture["id"]
        assert payload["speakerSimilarity"] >= 0.99, fixture["id"]
        assert payload["audioHealth"]["isTooShort"] is False, fixture["id"]
        assert payload["audioHealth"]["isMostlySilent"] is False, fixture["id"]
        assert payload["audioHealth"]["durationAnomaly"] is False, fixture["id"]


def test_khmer_and_english_different_speaker_and_duration_collapse_fail_consistently(tmp_path: Path) -> None:
    """Different speaker timbre or collapsed duration fails consistently across Khmer and English."""
    verifier = _CountingFakeVerifier(cache_dir=tmp_path)
    ref_wav = _write_voiced_wav(tmp_path / "ref.wav", duration_sec=4.0, freq_hz=180.0)
    different_speaker_wav = _write_voiced_wav(tmp_path / "other.wav", duration_sec=2.5, freq_hz=330.0)
    collapsed_wav = _write_voiced_wav(tmp_path / "collapsed.wav", duration_sec=0.2, freq_hz=180.0)

    for fixture in (KHMER_EVAL_FIXTURES[0], ENGLISH_EVAL_FIXTURES[0]):
        mismatch = verifier.verify_pair(ref_wav, different_speaker_wav, expected_text=fixture["text"])
        assert mismatch.verdict in {"warn", "fail"}
        assert mismatch.speaker_similarity < 0.65

        collapsed = verifier.verify_pair(ref_wav, collapsed_wav, expected_text=fixture["text"])
        assert collapsed.verdict == "fail"
        assert collapsed.audio_health.is_too_short is True


def test_reference_embedding_lru_cache_reuses_reference_and_respects_bounds(tmp_path: Path) -> None:
    """Repeated verifications against the same reference clip reuse its cached embedding and evict LRU."""
    verifier = _CountingFakeVerifier(cache_dir=tmp_path, max_reference_cache_entries=2, embed_delay_sec=0.01)
    ref_a = _write_voiced_wav(tmp_path / "ref_a.wav", duration_sec=3.0, freq_hz=200.0)
    ref_b = _write_voiced_wav(tmp_path / "ref_b.wav", duration_sec=3.0, freq_hz=260.0)
    ref_c = _write_voiced_wav(tmp_path / "ref_c.wav", duration_sec=3.0, freq_hz=320.0)
    cand = _write_voiced_wav(tmp_path / "cand.wav", duration_sec=2.0, freq_hz=200.0)

    first = verifier.verify_pair(ref_a, cand, expected_text=ENGLISH_EVAL_FIXTURES[0]["text"])
    assert first.reference_cache_hit is False
    assert verifier.embed_calls == 2  # 1 ref + 1 cand

    second = verifier.verify_pair(ref_a, cand, expected_text=ENGLISH_EVAL_FIXTURES[0]["text"])
    assert second.reference_cache_hit is True
    assert verifier.embed_calls == 3  # 0 ref (cached!) + 1 cand

    # Fill cache beyond capacity=2 so ref_a is evicted after ref_b and ref_c
    verifier.verify_pair(ref_b, cand, expected_text="Second voice sample")
    verifier.verify_pair(ref_c, cand, expected_text="Third voice sample")
    stats = verifier.reference_cache_stats()
    assert stats["size"] == 2
    assert stats["hits"] == 1
    assert stats["misses"] == 3


def test_verify_voice_endpoint_reuses_reference_embedding_and_skips_reference_ffmpeg(tmp_path: Path, monkeypatch) -> None:
    """POST /verify-voice caches reference embedding by file SHA-256 and skips reference FFmpeg on hit."""
    verifier = _CountingFakeVerifier(cache_dir=tmp_path)
    ref_wav = _write_voiced_wav(tmp_path / "ref.wav", duration_sec=3.0, freq_hz=220.0)
    cand_wav = _write_voiced_wav(tmp_path / "cand.wav", duration_sec=2.4, freq_hz=220.0)
    ref_bytes = ref_wav.read_bytes()
    cand_bytes = cand_wav.read_bytes()

    extract_calls: list[str] = []
    real_extract = media_server.extract_audio_16k_wav

    def _counting_extract(src: Path, dst: Path) -> Path:
        extract_calls.append(dst.name)
        return real_extract(src, dst)

    monkeypatch.setattr(media_server, "extract_audio_16k_wav", _counting_extract)

    app = create_app(
        MediaServices(
            job_store=MediaJobStore(tmp_path / "jobs"),
            transcriber=None,
            diarizer=None,
            translator=None,
            voice_verifier=verifier,
        )
    )
    client = TestClient(app)

    # First call: miss -> extracts both candidate & reference, embeds both
    r1 = client.post(
        "/verify-voice",
        files={
            "reference_file": ("ref.wav", ref_bytes, "audio/wav"),
            "candidate_file": ("cand.wav", cand_bytes, "audio/wav"),
        },
        data={"expected_text": KHMER_EVAL_FIXTURES[0]["text"], "language": "km", "check_words": "false"},
    )
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["referenceCacheHit"] is False
    assert body1["verdict"] == "pass"
    assert extract_calls == ["candidate_16k.wav", "reference_16k.wav"]
    assert verifier.embed_calls == 2

    # Second call with same reference bytes: hit -> skips reference FFmpeg AND reference embedding!
    extract_calls.clear()
    r2 = client.post(
        "/verify-voice",
        files={
            "reference_file": ("ref.wav", ref_bytes, "audio/wav"),
            "candidate_file": ("cand.wav", cand_bytes, "audio/wav"),
        },
        data={"expected_text": ENGLISH_EVAL_FIXTURES[0]["text"], "language": "en", "check_words": "false"},
    )
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["referenceCacheHit"] is True
    assert body2["verdict"] == "pass"
    assert extract_calls == ["candidate_16k.wav"]
    assert verifier.embed_calls == 3
    assert len(hash_audio_file(ref_wav)) == 64
