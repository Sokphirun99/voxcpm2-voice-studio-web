"""Offline voice-identity matching and generated-speech audio health verification."""

from __future__ import annotations

import hashlib
import math
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from diarizer import (
    DEFAULT_DIARIZATION_DIR,
    EMB_MODEL_REL,
    EMB_MODEL_URL,
    DiarizationError,
    _download_atomic,
    load_mono_16k_float32,
)

VOICE_VERIFIER_MODEL_ID = "3dspeaker-campplus-zh-en-16k"
VOICE_VERIFICATION_SCHEMA_VERSION = 1
VOICE_VERIFICATION_POLICY_VERSION = 1
DEFAULT_REFERENCE_CACHE_SIZE = 64
FILE_HASH_CHUNK_BYTES = 65536
SAMPLE_RATE = 16000
MIN_EMBEDDING_SAMPLES = 4800
EMBEDDING_THREADS = 2
EMBEDDING_PROVIDER = "cpu"

SPEAKER_PASS_SIMILARITY = 0.65
SPEAKER_WARN_SIMILARITY = 0.50
SPEECH_CHECK_WEIGHT = 0.35
SPEAKER_CHECK_WEIGHT = 0.65
SEVERE_HEALTH_PENALTY = 0.5

MIN_AUDIO_DURATION_SEC = 0.35
SPEECH_FRAME_SEC = 0.02
SPEECH_FRAME_RMS = 0.015
MIN_SPEECH_RATIO = 0.08
MIN_RMS_DB = -42.0
RMS_FLOOR_DB = -96.0
CLIP_SAMPLE_THRESHOLD = 0.995
MAX_CLIPPING_RATIO = 0.02
MIN_DURATION_CHECK_CHARS = 8
MIN_DURATION_SEC_PER_CHAR = 0.015
MAX_DURATION_SEC_PER_CHAR = 0.45
MIN_EXPECTED_DURATION_SEC = 0.4
MAX_EXPECTED_DURATION_SEC = 8.0


class VoiceVerificationError(RuntimeError):
    """Raised when offline voice identity verification cannot be completed."""


class VoiceVerificationUnavailableError(VoiceVerificationError):
    """Raised when the CAM++ speaker embedding model is not cached locally."""


def are_voice_verifier_models_ready(cache_dir: Path = DEFAULT_DIARIZATION_DIR) -> bool:
    """Return True when the offline 3D-Speaker CAM++ embedding ONNX model exists locally."""
    return (Path(cache_dir) / EMB_MODEL_REL).is_file()


def compute_cosine_similarity(emb_a: np.ndarray, emb_b: np.ndarray) -> float:
    """Compute cosine similarity in `[-1.0, 1.0]`, returning `0.0` for unusable vectors."""
    first = np.asarray(emb_a, dtype=np.float64).ravel()
    second = np.asarray(emb_b, dtype=np.float64).ravel()
    if first.size == 0 or first.shape != second.shape:
        return 0.0
    norm_a = float(np.linalg.norm(first))
    norm_b = float(np.linalg.norm(second))
    if norm_a <= 0.0 or norm_b <= 0.0:
        return 0.0
    similarity = float(np.dot(first, second) / (norm_a * norm_b))
    if not math.isfinite(similarity):
        return 0.0
    return float(np.clip(similarity, -1.0, 1.0))


@dataclass(frozen=True)
class AudioHealthMetrics:
    """Deterministic audio-health signals for one generated TTS clip."""

    duration_sec: float
    speech_ratio: float
    peak_abs: float
    rms_db: float
    is_too_short: bool
    is_mostly_silent: bool
    is_clipped: bool
    duration_anomaly: bool
    reasons: tuple[str, ...]


def _count_non_whitespace_chars(text: str) -> int:
    """Count non-whitespace characters so Khmer text without spaces is measured fully."""
    return sum(1 for char in (text or "") if not char.isspace())


def _compute_rms_db(samples: np.ndarray) -> float:
    """Compute overall RMS level in dBFS, floored at `RMS_FLOOR_DB` for silence."""
    if samples.size == 0:
        return RMS_FLOOR_DB
    mean_square = float(np.mean(np.square(samples, dtype=np.float64)))
    if mean_square <= 0.0:
        return RMS_FLOOR_DB
    return round(max(RMS_FLOOR_DB, 20.0 * math.log10(math.sqrt(mean_square))), 4)


def _compute_speech_ratio(samples: np.ndarray, sample_rate: int) -> float:
    """Return the fraction of 20 ms frames whose RMS reaches the speech threshold."""
    frame_length = max(1, int(round(sample_rate * SPEECH_FRAME_SEC)))
    usable = (samples.size // frame_length) * frame_length
    if usable == 0:
        return 0.0
    frames = samples[:usable].astype(np.float64).reshape(-1, frame_length)
    frame_rms = np.sqrt(np.mean(np.square(frames), axis=1))
    return round(float(np.mean(frame_rms >= SPEECH_FRAME_RMS)), 4)


def _compute_clipping_ratio(samples: np.ndarray) -> float:
    """Return the fraction of samples sitting at or beyond the clipping threshold."""
    if samples.size == 0:
        return 0.0
    return round(float(np.mean(np.abs(samples) >= CLIP_SAMPLE_THRESHOLD)), 4)


def _expected_duration_bounds(expected_text: str) -> tuple[float, float] | None:
    """Return plausible min/max speech duration for a script, or None when too short to judge."""
    char_count = _count_non_whitespace_chars(expected_text)
    if char_count < MIN_DURATION_CHECK_CHARS:
        return None
    return (
        max(MIN_EXPECTED_DURATION_SEC, char_count * MIN_DURATION_SEC_PER_CHAR),
        max(MAX_EXPECTED_DURATION_SEC, char_count * MAX_DURATION_SEC_PER_CHAR),
    )


def _has_duration_anomaly(duration_sec: float, expected_text: str) -> bool:
    """Flag speech that is far too short or far too long for the expected script length."""
    bounds = _expected_duration_bounds(expected_text)
    if bounds is None:
        return False
    return duration_sec < bounds[0] or duration_sec > bounds[1]


def _describe_duration_anomaly(duration_sec: float, expected_text: str) -> str:
    """Explain how far the clip's duration drifts from the expected script length."""
    bounds = _expected_duration_bounds(expected_text)
    if bounds is None:
        return f"Audio duration {duration_sec:.2f}s does not match the expected script."
    min_duration, max_duration = bounds
    char_count = _count_non_whitespace_chars(expected_text)
    if duration_sec < min_duration:
        return f"Audio is too short for {char_count} characters ({duration_sec:.2f}s < {min_duration:.2f}s)."
    return f"Audio runs far too long for {char_count} characters ({duration_sec:.2f}s > {max_duration:.2f}s)."


def _build_health_reasons(
    duration_sec: float,
    speech_ratio: float,
    rms_db: float,
    clipping_ratio: float,
    flags: tuple[bool, bool, bool, bool],
    expected_text: str,
) -> tuple[str, ...]:
    """Build concise human-readable explanations for every triggered health flag."""
    is_too_short, is_mostly_silent, is_clipped, duration_anomaly = flags
    reasons: list[str] = []
    if is_too_short:
        reasons.append(f"Audio is only {duration_sec:.2f}s long (minimum {MIN_AUDIO_DURATION_SEC:.2f}s).")
    if is_mostly_silent:
        reasons.append(f"Audio is mostly silent (RMS {rms_db:.1f} dB, speech ratio {speech_ratio:.2f}).")
    if is_clipped:
        reasons.append(f"Audio clips on {clipping_ratio:.1%} of samples.")
    if duration_anomaly:
        reasons.append(_describe_duration_anomaly(duration_sec, expected_text))
    return tuple(reasons)


def analyze_audio_health(
    samples: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    expected_text: str = "",
) -> AudioHealthMetrics:
    """Measure duration, loudness, speech coverage, and clipping for one generated clip."""
    mono = np.asarray(samples, dtype=np.float64).ravel()
    duration_sec = round(mono.size / sample_rate, 4) if sample_rate > 0 else 0.0
    rms_db = _compute_rms_db(mono)
    speech_ratio = _compute_speech_ratio(mono, sample_rate)
    clipping_ratio = _compute_clipping_ratio(mono)
    peak_abs = round(float(np.max(np.abs(mono))) if mono.size else 0.0, 4)
    is_too_short = duration_sec < MIN_AUDIO_DURATION_SEC
    is_mostly_silent = rms_db < MIN_RMS_DB or speech_ratio < MIN_SPEECH_RATIO
    is_clipped = clipping_ratio > MAX_CLIPPING_RATIO
    duration_anomaly = _has_duration_anomaly(duration_sec, expected_text)
    flags = (is_too_short, is_mostly_silent, is_clipped, duration_anomaly)
    return AudioHealthMetrics(
        duration_sec=duration_sec,
        speech_ratio=speech_ratio,
        peak_abs=peak_abs,
        rms_db=rms_db,
        is_too_short=is_too_short,
        is_mostly_silent=is_mostly_silent,
        is_clipped=is_clipped,
        duration_anomaly=duration_anomaly,
        reasons=_build_health_reasons(duration_sec, speech_ratio, rms_db, clipping_ratio, flags, expected_text),
    )


@dataclass(frozen=True)
class VoiceVerificationResult:
    """Combined speaker-identity, audio-health, and optional word-accuracy verdict."""

    verdict: str
    speaker_similarity: float
    speaker_verdict: str
    audio_health: AudioHealthMetrics
    speech_check: dict[str, Any] | None
    combined_score: float
    reasons: tuple[str, ...]
    model: str = VOICE_VERIFIER_MODEL_ID
    schema_version: int = VOICE_VERIFICATION_SCHEMA_VERSION
    policy_version: int = VOICE_VERIFICATION_POLICY_VERSION
    reference_cache_hit: bool = False

    def to_dict(self) -> dict[str, Any]:
        """Serialize the result using frontend camelCase JSON keys."""
        return {
            "version": self.schema_version,
            "policyVersion": self.policy_version,
            "verdict": self.verdict,
            "speakerSimilarity": self.speaker_similarity,
            "speakerVerdict": self.speaker_verdict,
            "audioHealth": {
                "durationSec": self.audio_health.duration_sec,
                "speechRatio": self.audio_health.speech_ratio,
                "peakAbs": self.audio_health.peak_abs,
                "rmsDb": self.audio_health.rms_db,
                "isTooShort": self.audio_health.is_too_short,
                "isMostlySilent": self.audio_health.is_mostly_silent,
                "isClipped": self.audio_health.is_clipped,
                "durationAnomaly": self.audio_health.duration_anomaly,
            },
            "speechCheck": self.speech_check,
            "combinedScore": self.combined_score,
            "reasons": list(self.reasons),
            "model": self.model,
            "referenceCacheHit": self.reference_cache_hit,
            "thresholds": {
                "passSimilarity": SPEAKER_PASS_SIMILARITY,
                "warnSimilarity": SPEAKER_WARN_SIMILARITY,
            },
        }


def _clamp_similarity(value: float) -> float:
    """Clamp an arbitrary similarity into `[0.0, 1.0]`, treating non-finite input as zero."""
    if not math.isfinite(value):
        return 0.0
    return round(min(1.0, max(0.0, float(value))), 4)


def _resolve_speaker_verdict(similarity: float) -> str:
    """Map clamped speaker similarity into `'pass'`, `'warn'`, or `'fail'`."""
    if similarity >= SPEAKER_PASS_SIMILARITY:
        return "pass"
    if similarity >= SPEAKER_WARN_SIMILARITY:
        return "warn"
    return "fail"


def _has_severe_health_failure(health: AudioHealthMetrics) -> bool:
    """Return True when a health flag must force an overall `'fail'` verdict."""
    return health.is_too_short or health.is_mostly_silent or health.duration_anomaly


def _speech_similarity_of(speech_check: dict[str, Any]) -> float:
    """Read and clamp the word-accuracy similarity from a speech check payload."""
    raw_value = speech_check.get("similarity", 0.0)
    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
        return 0.0
    return _clamp_similarity(float(raw_value))


def score_voice_match(
    similarity: float,
    health: AudioHealthMetrics,
    speech_check: dict[str, Any] | None = None,
    reference_cache_hit: bool = False,
) -> VoiceVerificationResult:
    """Combine speaker similarity, audio health, and optional word accuracy into one verdict."""
    speaker_similarity = _clamp_similarity(similarity)
    speaker_verdict = _resolve_speaker_verdict(speaker_similarity)
    verdict = speaker_verdict
    if _has_severe_health_failure(health):
        verdict = "fail"
    elif health.is_clipped and verdict == "pass":
        verdict = "warn"
    if speech_check is not None and speech_check.get("verdict") == "fail":
        verdict = "fail"
    base_score = (
        SPEAKER_CHECK_WEIGHT * speaker_similarity + SPEECH_CHECK_WEIGHT * _speech_similarity_of(speech_check)
        if speech_check is not None
        else speaker_similarity
    )
    penalty = SEVERE_HEALTH_PENALTY if _has_severe_health_failure(health) else 0.0
    combined_score = round(max(0.0, base_score - penalty), 4)
    reasons = health.reasons
    if speech_check is not None and speech_check.get("verdict") == "fail":
        reasons = reasons + ("Spoken words did not match the expected script.",)
    return VoiceVerificationResult(
        verdict=verdict,
        speaker_similarity=speaker_similarity,
        speaker_verdict=speaker_verdict,
        audio_health=health,
        speech_check=speech_check,
        combined_score=combined_score,
        reasons=reasons,
        reference_cache_hit=reference_cache_hit,
    )


def hash_audio_file(path: Path) -> str:
    """Compute a deterministic SHA-256 hex digest over an audio file's raw bytes."""
    digest = hashlib.sha256()
    with open(Path(path), "rb") as handle:
        while chunk := handle.read(FILE_HASH_CHUNK_BYTES):
            digest.update(chunk)
    return digest.hexdigest()


def hash_audio_samples(samples: np.ndarray) -> str:
    """Compute a deterministic SHA-256 hex digest over normalized float32 waveform samples."""
    contiguous = np.ascontiguousarray(samples, dtype=np.float32)
    return hashlib.sha256(contiguous.tobytes()).hexdigest()


def _load_wav_samples(wav_path: Path) -> np.ndarray:
    """Load 16 kHz mono float32 samples, mapping decode failures into voice errors."""
    try:
        return load_mono_16k_float32(wav_path)
    except DiarizationError as exc:
        raise VoiceVerificationError(f"Could not read WAV audio '{wav_path.name}': {exc}") from exc


class LocalVoiceVerifier:
    """Thread-safe lazy sherpa-onnx CAM++ speaker embedding extractor for locked voices."""

    def __init__(
        self,
        cache_dir: Path = DEFAULT_DIARIZATION_DIR,
        auto_download: bool = False,
        max_reference_cache_entries: int = DEFAULT_REFERENCE_CACHE_SIZE,
    ) -> None:
        self._cache_dir = Path(cache_dir)
        self._auto_download = bool(auto_download)
        self._lock = threading.Lock()
        self._extractor: Any = None
        self._max_reference_cache_entries = max(1, int(max_reference_cache_entries))
        self._reference_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._reference_cache_hits = 0
        self._reference_cache_misses = 0

    def get_cached_reference_embedding(self, cache_key: str) -> np.ndarray | None:
        """Return a cached L2-normalized reference embedding by key, updating LRU recency."""
        if not cache_key:
            return None
        with self._lock:
            cached = self._reference_cache.get(cache_key)
            if cached is None:
                return None
            self._reference_cache.move_to_end(cache_key)
            self._reference_cache_hits += 1
            return cached

    def cache_reference_embedding(self, cache_key: str, embedding: np.ndarray) -> None:
        """Store a normalized reference embedding in the bounded thread-safe LRU cache."""
        if not cache_key:
            return
        with self._lock:
            self._reference_cache[cache_key] = embedding
            self._reference_cache.move_to_end(cache_key)
            while len(self._reference_cache) > self._max_reference_cache_entries:
                self._reference_cache.popitem(last=False)

    def reference_cache_stats(self) -> dict[str, int]:
        """Return reference embedding cache hit/miss counts and occupancy."""
        with self._lock:
            return {
                "hits": self._reference_cache_hits,
                "misses": self._reference_cache_misses,
                "size": len(self._reference_cache),
                "maxSize": self._max_reference_cache_entries,
            }

    def clear_reference_cache(self) -> None:
        """Evict all cached reference embeddings and reset cache counters."""
        with self._lock:
            self._reference_cache.clear()
            self._reference_cache_hits = 0
            self._reference_cache_misses = 0

    def is_ready(self) -> bool:
        """Return True when the CAM++ embedding ONNX model is cached locally."""
        return are_voice_verifier_models_ready(self._cache_dir)

    def _ensure_model(self) -> Path:
        """Return the cached embedding model path without downloading unless explicitly enabled."""
        emb_path = self._cache_dir / EMB_MODEL_REL
        if emb_path.is_file():
            return emb_path
        if not self._auto_download:
            raise VoiceVerificationUnavailableError("Speaker verification model is not cached locally yet.")
        try:
            _download_atomic(EMB_MODEL_URL, emb_path)
        except DiarizationError as exc:
            raise VoiceVerificationUnavailableError("Speaker verification model download failed.") from exc
        if not emb_path.is_file():
            raise VoiceVerificationUnavailableError("Speaker verification model is not cached locally yet.")
        return emb_path

    def _get_extractor_locked(self) -> Any:
        """Lazily construct the shared extractor; callers must hold `self._lock`."""
        if self._extractor is None:
            import sherpa_onnx

            emb_path = self._ensure_model()
            config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
                model=str(emb_path),
                num_threads=EMBEDDING_THREADS,
                provider=EMBEDDING_PROVIDER,
            )
            self._extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
        return self._extractor

    def _embed_samples(self, samples: np.ndarray) -> np.ndarray:
        """Compute an L2-normalized CAM++ embedding for 16 kHz mono float32 samples."""
        if samples.size < MIN_EMBEDDING_SAMPLES:
            raise VoiceVerificationError(f"Audio clip is too short for voice matching ({samples.size} samples).")
        with self._lock:
            extractor = self._get_extractor_locked()
            stream = extractor.create_stream()
            stream.accept_waveform(SAMPLE_RATE, samples.astype(np.float32))
            stream.input_finished()
            if not extractor.is_ready(stream):
                raise VoiceVerificationError("Speaker embedding extractor received incomplete audio.")
            embedding = np.asarray(extractor.compute(stream), dtype=np.float32).ravel()
        norm = float(np.linalg.norm(embedding))
        if embedding.size == 0 or norm <= 0.0:
            raise VoiceVerificationError("Speaker embedding is empty or zero-norm.")
        return (embedding / norm).astype(np.float32)

    def extract_embedding(self, wav_path: Path) -> np.ndarray:
        """Load a PCM WAV clip and return its L2-normalized CAM++ voice embedding."""
        return self._embed_samples(_load_wav_samples(Path(wav_path)))

    def verify_with_reference_embedding(
        self,
        reference_embedding: np.ndarray,
        candidate_wav: Path,
        expected_text: str = "",
        speech_check: dict[str, Any] | None = None,
        reference_cache_hit: bool = True,
    ) -> VoiceVerificationResult:
        """Score a candidate clip against a precomputed reference embedding without re-embedding reference."""
        candidate_samples = _load_wav_samples(Path(candidate_wav))
        health = analyze_audio_health(candidate_samples, SAMPLE_RATE, expected_text)
        if candidate_samples.size < MIN_EMBEDDING_SAMPLES:
            return score_voice_match(0.0, health, speech_check, reference_cache_hit=reference_cache_hit)
        similarity = compute_cosine_similarity(reference_embedding, self._embed_samples(candidate_samples))
        return score_voice_match(similarity, health, speech_check, reference_cache_hit=reference_cache_hit)

    def _resolve_reference_embedding(
        self,
        reference_wav: Path,
        reference_cache_key: str | None = None,
    ) -> tuple[np.ndarray, bool]:
        """Load or reuse the L2-normalized reference embedding for `reference_wav`."""
        if reference_cache_key:
            cached = self.get_cached_reference_embedding(reference_cache_key)
            if cached is not None:
                return cached, True
        reference_samples = _load_wav_samples(Path(reference_wav))
        sample_key = reference_cache_key or hash_audio_samples(reference_samples)
        if not reference_cache_key:
            cached = self.get_cached_reference_embedding(sample_key)
            if cached is not None:
                return cached, True
        with self._lock:
            self._reference_cache_misses += 1
        embedding = self._embed_samples(reference_samples)
        self.cache_reference_embedding(sample_key, embedding)
        return embedding, False

    def verify_pair(
        self,
        reference_wav: Path,
        candidate_wav: Path,
        expected_text: str = "",
        speech_check: dict[str, Any] | None = None,
        reference_cache_key: str | None = None,
    ) -> VoiceVerificationResult:
        """Compare a candidate TTS clip against a locked reference voice and audio-health rules."""
        ref_embedding, cache_hit = self._resolve_reference_embedding(reference_wav, reference_cache_key)
        return self.verify_with_reference_embedding(
            ref_embedding,
            candidate_wav,
            expected_text=expected_text,
            speech_check=speech_check,
            reference_cache_hit=cache_hit,
        )
