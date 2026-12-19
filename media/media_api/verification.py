"""Speech and voice verification pipeline helpers."""

from __future__ import annotations

import inspect
from pathlib import Path
from typing import Any, Callable

from fastapi import HTTPException, UploadFile

from asr import DEFAULT_KHMER_WHISPER_REPO, DEFAULT_WHISPER_REPO
from jobs import InvalidMediaInputError, MediaJobPaths, resolve_video_extension
from khmer_verifier import (
    DEFAULT_KHMER_VERIFIER_REPO,
    compare_khmer_speech_texts,
)
from video_io import extract_audio_16k_wav
from voice_verifier import (
    VoiceVerificationUnavailableError,
    hash_audio_file,
)

from .services import MediaServices
from .transcription import _run_transcriber


def _run_audio_verifier(transcriber: Any, wav_path: Path, language: str) -> tuple[str, str]:
    """Decode generated speech via `verify_audio` (Whisper Khmer verifier) or fallback `transcribe`."""
    if hasattr(transcriber, "verify_audio"):
        return transcriber.verify_audio(wav_path, language=language)
    res = _run_transcriber(transcriber, wav_path, language, [])
    heard = " ".join(str(s.get("text") or "").strip() for s in (res.get("segments") or []) if str(s.get("text") or "").strip())
    return heard, DEFAULT_KHMER_VERIFIER_REPO if language == "km" else DEFAULT_WHISPER_REPO


def _build_speech_check(transcriber: Any, wav_path: Path, expected_text: str, language: str) -> dict[str, Any]:
    """Decode candidate speech via the verifier ASR and compare it against the expected script."""
    heard_text, used_model = _run_audio_verifier(transcriber, wav_path, language)
    score = compare_khmer_speech_texts(expected_text, heard_text)
    return {
        "verdict": score.verdict,
        "similarity": score.similarity,
        "cer": score.cer,
        "expectedText": expected_text,
        "heardText": heard_text,
        "model": used_model,
        "language": language,
        "missingTerms": list(score.missing_terms),
    }


def _execute_verify_speech_pipeline(
    services: MediaServices,
    job: MediaJobPaths,
    expected_text: str,
    language: str,
    *,
    extract_audio: Callable[..., Any] = extract_audio_16k_wav,
) -> dict[str, Any]:
    """Extract 16 kHz mono WAV, run Whisper verification ASR, and score similarity against `expected_text`."""
    extract_audio(job.source_video, job.audio_wav)
    return _build_speech_check(services.transcriber, job.audio_wav, expected_text, language)


def _verify_pair_accepts_cache_key(verifier: Any) -> bool:
    """Check whether `verifier.verify_pair` accepts the optional `reference_cache_key` kwarg."""
    try:
        params = inspect.signature(verifier.verify_pair).parameters
    except (TypeError, ValueError):
        return False
    return "reference_cache_key" in params or any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values())


def _execute_verify_voice_pipeline(
    services: MediaServices,
    job: MediaJobPaths,
    reference_upload: Path,
    candidate_upload: Path,
    expected_text: str,
    language: str,
    check_words: bool,
    *,
    extract_audio: Callable[..., Any] = extract_audio_16k_wav,
) -> dict[str, Any]:
    """Extract uploads to 16 kHz WAV (reusing cached reference embeddings), run optional word QA, and score match."""
    verifier = services.voice_verifier
    if verifier is None:
        raise VoiceVerificationUnavailableError("Voice verification is not available on this server.")
    candidate_wav = job.root / "candidate_16k.wav"
    extract_audio(candidate_upload, candidate_wav)
    speech_check = (
        _build_speech_check(services.transcriber, candidate_wav, expected_text, language)
        if check_words and expected_text
        else None
    )
    ref_cache_key = hash_audio_file(reference_upload)
    cached_embedding = (
        verifier.get_cached_reference_embedding(ref_cache_key)
        if hasattr(verifier, "get_cached_reference_embedding")
        else None
    )
    if cached_embedding is not None and hasattr(verifier, "verify_with_reference_embedding"):
        return verifier.verify_with_reference_embedding(
            cached_embedding,
            candidate_wav,
            expected_text=expected_text,
            speech_check=speech_check,
            reference_cache_hit=True,
        ).to_dict()
    reference_wav = job.root / "reference_16k.wav"
    extract_audio(reference_upload, reference_wav)
    pair_kwargs: dict[str, Any] = {
        "expected_text": expected_text,
        "speech_check": speech_check,
    }
    if _verify_pair_accepts_cache_key(verifier):
        pair_kwargs["reference_cache_key"] = ref_cache_key
    return verifier.verify_pair(reference_wav, candidate_wav, **pair_kwargs).to_dict()


def _resolve_voice_upload_path(job: MediaJobPaths, upload: UploadFile, stem: str) -> Path:
    """Resolve a validated upload destination inside the temporary voice verification job."""
    try:
        extension = resolve_video_extension(upload.filename or f"{stem}.wav")
    except InvalidMediaInputError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return job.root / f"{stem}{extension}"
