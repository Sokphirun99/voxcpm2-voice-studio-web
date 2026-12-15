"""Unit tests for media/voice_verifier.py voice identity matching and audio health scoring."""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np
import pytest

import voice_verifier
from voice_verifier import (
    LocalVoiceVerifier,
    VoiceVerificationError,
    VoiceVerificationUnavailableError,
    analyze_audio_health,
    compute_cosine_similarity,
    score_voice_match,
)


def _write_pcm16_wav(path: Path, samples: np.ndarray, rate: int = 16000) -> None:
    """Write a synthetic mono PCM-16 WAV file for embedding input testing."""
    scaled = np.clip(samples * 32767.0, -32768, 32767).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(scaled.tobytes())


def _tone(duration_sec: float = 1.5, frequency: float = 220.0, amplitude: float = 0.3) -> np.ndarray:
    """Build a voiced sine-like clip at 16 kHz for deterministic health checks."""
    time_axis = np.arange(int(round(16000 * duration_sec)), dtype=np.float32) / 16000
    return (amplitude * np.sin(2.0 * np.pi * frequency * time_axis)).astype(np.float32)


def _square_wave(duration_sec: float = 1.0) -> np.ndarray:
    """Build a full-scale alternating waveform whose samples all clip."""
    indices = np.arange(int(round(16000 * duration_sec)))
    return np.where(indices % 2 == 0, 1.0, -1.0).astype(np.float32)


def test_compute_cosine_similarity_handles_identical_orthogonal_opposite_and_degenerate_vectors() -> None:
    """Cosine similarity returns expected values and safely degrades to 0.0 for unusable input."""
    assert compute_cosine_similarity(np.array([1.0, 0.0]), np.array([2.0, 0.0])) == pytest.approx(1.0)
    assert compute_cosine_similarity(np.array([1.0, 0.0]), np.array([0.0, 1.0])) == 0.0
    assert compute_cosine_similarity(np.array([1.0, 0.0]), np.array([-1.0, 0.0])) == pytest.approx(-1.0)
    assert compute_cosine_similarity(np.array([0.0, 0.0]), np.array([1.0, 0.0])) == 0.0
    assert compute_cosine_similarity(np.array([1.0, 0.0]), np.array([1.0, 0.0, 0.0])) == 0.0
    assert compute_cosine_similarity(np.array([]), np.array([])) == 0.0


def test_analyze_audio_health_passes_normal_voiced_clip() -> None:
    """Healthy voiced audio has full speech coverage, audible RMS, and no flags."""
    health = analyze_audio_health(_tone(), 16000)
    assert health.duration_sec == pytest.approx(1.5)
    assert health.peak_abs == pytest.approx(0.3, abs=0.01)
    assert -14.0 < health.rms_db < -13.0
    assert health.speech_ratio == 1.0
    assert health.is_too_short is False
    assert health.is_mostly_silent is False
    assert health.is_clipped is False
    assert health.duration_anomaly is False
    assert health.reasons == ()


def test_analyze_audio_health_flags_silence_and_too_short_clips() -> None:
    """Digital silence is mostly-silent at the RMS floor, and sub-0.35s clips are too short."""
    silent = analyze_audio_health(np.zeros(16000, dtype=np.float32), 16000)
    assert silent.rms_db == -96.0
    assert silent.speech_ratio == 0.0
    assert silent.is_mostly_silent is True
    assert silent.is_too_short is False
    assert any("silent" in reason for reason in silent.reasons)

    tiny = analyze_audio_health(_tone(0.2), 16000)
    assert tiny.is_too_short is True
    assert tiny.is_mostly_silent is False
    assert any("only 0.20s" in reason for reason in tiny.reasons)


def test_analyze_audio_health_flags_clipped_full_scale_audio() -> None:
    """Full-scale square waves exceed the clipping ratio while staying audible and speech-like."""
    health = analyze_audio_health(_square_wave(), 16000)
    assert health.peak_abs == 1.0
    assert health.speech_ratio == 1.0
    assert health.is_clipped is True
    assert health.is_mostly_silent is False
    assert health.is_too_short is False
    assert any("clips on" in reason for reason in health.reasons)


def test_analyze_audio_health_flags_duration_collapse_and_runaway_length() -> None:
    """Expected text length flags clips that are far too short or far too long."""
    collapsed = analyze_audio_health(_tone(0.5, amplitude=0.2), 16000, expected_text="a" * 40)
    assert collapsed.duration_sec == pytest.approx(0.5)
    assert collapsed.is_too_short is False
    assert collapsed.duration_anomaly is True
    assert any("too short for 40 characters" in reason for reason in collapsed.reasons)

    runaway = analyze_audio_health(_tone(10.0, amplitude=0.2), 16000, expected_text="Hello world")
    assert runaway.duration_anomaly is True
    assert any("too long for 10 characters" in reason for reason in runaway.reasons)

    short_text = analyze_audio_health(_tone(0.2), 16000, expected_text="hi")
    assert short_text.duration_anomaly is False


def test_score_voice_match_maps_similarity_thresholds_and_clamps_display() -> None:
    """Speaker similarity maps to pass/warn/fail and display values stay inside [0, 1]."""
    healthy = analyze_audio_health(_tone(), 16000)
    passed = score_voice_match(0.9, healthy)
    assert passed.verdict == "pass"
    assert passed.speaker_verdict == "pass"
    assert passed.speaker_similarity == 0.9
    assert passed.combined_score == 0.9

    warning = score_voice_match(0.55, healthy)
    assert warning.verdict == "warn"
    assert warning.speaker_verdict == "warn"

    failed = score_voice_match(0.3, healthy)
    assert failed.verdict == "fail"
    assert failed.speaker_verdict == "fail"

    clamped = score_voice_match(1.4, healthy)
    assert clamped.speaker_similarity == 1.0
    assert score_voice_match(-2.0, healthy).speaker_similarity == 0.0


def test_score_voice_match_health_failures_override_and_clipping_caps_verdict() -> None:
    """Silence/short/duration failures force fail with a 0.5 penalty, while clipping only caps at warn."""
    silent = analyze_audio_health(np.zeros(16000, dtype=np.float32), 16000)
    silent_result = score_voice_match(0.95, silent)
    assert silent_result.verdict == "fail"
    assert silent_result.combined_score == 0.45
    assert any("silent" in reason for reason in silent_result.reasons)

    clipped = analyze_audio_health(_square_wave(), 16000)
    clipped_result = score_voice_match(0.9, clipped)
    assert clipped_result.speaker_verdict == "pass"
    assert clipped_result.verdict == "warn"

    failed_speaker = score_voice_match(0.3, clipped)
    assert failed_speaker.verdict == "fail"


def test_score_voice_match_blends_speech_check_and_downgrades_on_word_failure() -> None:
    """Speech checks blend 65/35 into the combined score and force fail when words are wrong."""
    healthy = analyze_audio_health(_tone(), 16000)
    speech_warn = {"verdict": "warn", "similarity": 0.6}
    blended = score_voice_match(0.8, healthy, speech_warn)
    assert blended.verdict == "pass"
    assert blended.combined_score == pytest.approx(0.73)
    assert blended.speech_check is speech_warn

    speech_fail = {"verdict": "fail", "similarity": 0.1, "heardText": "wrong words"}
    downgraded = score_voice_match(0.9, healthy, speech_fail)
    assert downgraded.verdict == "fail"
    assert downgraded.combined_score == pytest.approx(0.62)
    assert any("did not match" in reason for reason in downgraded.reasons)


def test_voice_verification_result_to_dict_uses_camel_case_schema() -> None:
    """Serialized results expose the exact camelCase fields the Voice Studio frontend expects."""
    health = analyze_audio_health(_tone(), 16000)
    payload = score_voice_match(0.8, health, {"verdict": "pass", "similarity": 1.0}).to_dict()
    assert set(payload) == {
        "version",
        "policyVersion",
        "verdict",
        "speakerSimilarity",
        "speakerVerdict",
        "audioHealth",
        "speechCheck",
        "combinedScore",
        "reasons",
        "model",
        "referenceCacheHit",
        "thresholds",
    }
    assert set(payload["audioHealth"]) == {
        "durationSec",
        "speechRatio",
        "peakAbs",
        "rmsDb",
        "isTooShort",
        "isMostlySilent",
        "isClipped",
        "durationAnomaly",
    }
    assert payload["model"] == voice_verifier.VOICE_VERIFIER_MODEL_ID
    assert isinstance(payload["reasons"], list)


def test_are_voice_verifier_models_ready_reads_embedding_cache(tmp_path: Path) -> None:
    """Readiness flips only when the CAM++ embedding ONNX file exists in the cache dir."""
    assert voice_verifier.are_voice_verifier_models_ready(tmp_path) is False
    model_path = tmp_path / voice_verifier.EMB_MODEL_REL
    model_path.parent.mkdir(parents=True, exist_ok=True)
    model_path.write_bytes(b"fake-onnx")
    assert voice_verifier.are_voice_verifier_models_ready(tmp_path) is True


def test_local_voice_verifier_without_cached_model_raises_unavailable(tmp_path: Path) -> None:
    """A missing embedding model fails fast without triggering a network download."""
    wav_path = tmp_path / "clip.wav"
    _write_pcm16_wav(wav_path, _tone(1.0))
    verifier = LocalVoiceVerifier(cache_dir=tmp_path / "empty-cache")
    assert verifier.is_ready() is False
    with pytest.raises(VoiceVerificationUnavailableError, match="not cached locally"):
        verifier.extract_embedding(wav_path)


def test_local_voice_verifier_rejects_too_short_audio_before_model_load(tmp_path: Path) -> None:
    """Clips under 0.3s are rejected before the extractor touches the model cache."""
    wav_path = tmp_path / "tiny.wav"
    _write_pcm16_wav(wav_path, _tone(0.2))
    verifier = LocalVoiceVerifier(cache_dir=tmp_path / "empty-cache")
    with pytest.raises(VoiceVerificationError, match="too short"):
        verifier.extract_embedding(wav_path)


def test_local_voice_verifier_normalizes_extractor_embedding(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The extractor pipeline L2-normalizes raw CAM++ embeddings before comparison."""
    cache_dir = tmp_path / "cache"
    model_path = cache_dir / voice_verifier.EMB_MODEL_REL
    model_path.parent.mkdir(parents=True, exist_ok=True)
    model_path.write_bytes(b"fake-onnx")
    wav_path = tmp_path / "clip.wav"
    _write_pcm16_wav(wav_path, _tone(1.0))

    class _FakeStream:
        def accept_waveform(self, rate: int, samples: np.ndarray) -> None:
            assert rate == 16000 and samples.size == 16000

        def input_finished(self) -> None:
            return None

    class _FakeExtractor:
        def __init__(self, config: object) -> None:
            self.config = config

        def create_stream(self) -> _FakeStream:
            return _FakeStream()

        def is_ready(self, stream: _FakeStream) -> bool:
            return True

        def compute(self, stream: _FakeStream) -> list[float]:
            return [3.0, 4.0]

    monkeypatch.setattr("sherpa_onnx.SpeakerEmbeddingExtractor", _FakeExtractor)
    monkeypatch.setattr("sherpa_onnx.SpeakerEmbeddingExtractorConfig", lambda **kwargs: kwargs)

    embedding = LocalVoiceVerifier(cache_dir=cache_dir).extract_embedding(wav_path)
    assert embedding.dtype == np.float32
    assert embedding == pytest.approx([0.6, 0.8])


def test_verify_pair_combines_voice_similarity_and_candidate_health(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """verify_pair wires embeddings, candidate health, and final scoring together."""
    reference_wav = tmp_path / "reference.wav"
    candidate_wav = tmp_path / "candidate.wav"
    _write_pcm16_wav(reference_wav, _tone(1.0))
    _write_pcm16_wav(candidate_wav, _tone(1.0))
    verifier = LocalVoiceVerifier(cache_dir=tmp_path / "cache")
    embeddings = iter([np.array([1.0, 0.0]), np.array([0.6, 0.8])])
    monkeypatch.setattr(verifier, "_embed_samples", lambda samples: next(embeddings))

    result = verifier.verify_pair(reference_wav, candidate_wav, expected_text="")
    assert result.speaker_similarity == pytest.approx(0.6)
    assert result.audio_health.duration_sec == pytest.approx(1.0)
    assert result.verdict == "warn"


def test_verify_pair_returns_fail_verdict_for_collapsed_short_candidate(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Ultra-short collapsed candidate clips return a retryable fail verdict instead of raising 422."""
    reference_wav = tmp_path / "reference.wav"
    candidate_wav = tmp_path / "tiny_candidate.wav"
    _write_pcm16_wav(reference_wav, _tone(1.0))
    _write_pcm16_wav(candidate_wav, _tone(0.1))
    verifier = LocalVoiceVerifier(cache_dir=tmp_path / "cache")
    monkeypatch.setattr(verifier, "_embed_samples", lambda samples: np.array([1.0, 0.0], dtype=np.float32))

    result = verifier.verify_pair(reference_wav, candidate_wav, expected_text="សួស្តីអ្នកទាំងអស់គ្នា")
    assert result.verdict == "fail"
    assert result.speaker_similarity == 0.0
    assert result.audio_health.is_too_short is True
    assert result.combined_score == 0.0


def test_score_voice_match_penalizes_severe_health_failure_even_with_speech_check() -> None:
    """Severe audio health failures still penalize combined_score when speech_check is present."""
    silent = analyze_audio_health(np.zeros(16000, dtype=np.float32), 16000)
    result = score_voice_match(0.9, silent, {"verdict": "pass", "similarity": 0.9})
    assert result.verdict == "fail"
    assert result.combined_score == pytest.approx(0.4)
