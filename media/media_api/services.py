"""Injected media services and shared upload, job, and subtitle serialization helpers."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi import HTTPException, UploadFile

from asr import LocalTranscriber
from diarizer import LocalDiarizer
from jobs import InvalidMediaInputError, JobNotFoundError, MediaJobPaths, MediaJobStore
from subtitles import SPEAKER_ASS_COLORS, SubtitleSegment, align_even_dimensions
from translator import LocalTranslator
from video_io import probe_video_dimensions
from voice_verifier import LocalVoiceVerifier
from vocal_separator import DemucsVocalSeparator

from .config import DEFAULT_JOB_DIR, MAX_UPLOAD_BYTES, MIN_WAV_BYTES, UPLOAD_CHUNK_BYTES
from .schemas import BurnRequest, DubSubtitlesPayload, SegmentPayload


@dataclass(frozen=True)
class MediaServices:
    """Injected domain adapters for the FastAPI media application."""

    job_store: MediaJobStore
    transcriber: Any
    diarizer: Any
    translator: Any
    voice_verifier: Any = None
    vocal_separator: Any = None


def build_default_services(job_dir: Path = DEFAULT_JOB_DIR) -> MediaServices:
    """Create production media services backed by local MLX, sherpa-onnx, and NLLB models."""
    return MediaServices(
        job_store=MediaJobStore(job_dir),
        transcriber=LocalTranscriber(),
        diarizer=LocalDiarizer(),
        translator=LocalTranslator(),
        voice_verifier=LocalVoiceVerifier(),
        vocal_separator=DemucsVocalSeparator(),
    )


async def _save_bounded_upload(
    upload: UploadFile,
    dest: Path,
    max_bytes: int = MAX_UPLOAD_BYTES,
    upload_label: str = "Video",
) -> int:
    """Stream multipart upload safely to disk while enforcing a strict maximum byte limit."""
    written = 0
    try:
        with open(dest, "wb") as handle:
            while chunk := await upload.read(UPLOAD_CHUNK_BYTES):
                written += len(chunk)
                if written > max_bytes:
                    raise HTTPException(status_code=413, detail=f"{upload_label} exceeds max upload limit ({max_bytes // (1024 * 1024)} MB).")
                handle.write(chunk)
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    if written == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Uploaded media file is empty.")
    return written


def _serialize_segments(segments: list[SubtitleSegment], translations: list[str] | None = None) -> tuple[list[dict], list[str]]:
    """Serialize aligned SubtitleSegment records and ordered speaker IDs for JSON response."""
    speakers: list[str] = []
    items: list[dict] = []
    for idx, seg in enumerate(segments, start=1):
        if seg.speaker_id not in speakers:
            speakers.append(seg.speaker_id)
        tr_text = translations[idx - 1] if translations and idx - 1 < len(translations) else seg.translated_text
        items.append({
            "id": f"seg-{idx}",
            "start": round(seg.start, 3),
            "end": round(seg.end, 3),
            "speakerId": seg.speaker_id,
            "text": seg.text,
            "translatedText": tr_text,
            "altText": seg.alt_text,
            "verifyReason": seg.verify_reason,
        })
    return items, speakers


def _build_ass_color_map(speakers: list[str]) -> dict[str, str]:
    """Expose deterministic ASS speaker palette mapping for UI inspection."""
    return {spk: SPEAKER_ASS_COLORS[idx % len(SPEAKER_ASS_COLORS)] for idx, spk in enumerate(speakers)}


def _is_valid_finite_number(value: Any) -> bool:
    """Return True when `value` is a finite int or float (excluding booleans)."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(float(value))
    except (OverflowError, ValueError):
        return False


def _to_domain_segments(payloads: list[SegmentPayload]) -> list[SubtitleSegment]:
    """Validate and convert JSON segment payloads into SubtitleSegment dataclasses."""
    converted: list[SubtitleSegment] = []
    for idx, item in enumerate(payloads):
        text = item.text.strip()
        tr_text = item.translatedText.strip()
        if not (text or tr_text):
            continue
        start, end = float(item.start), float(item.end)
        if not (_is_valid_finite_number(start) and _is_valid_finite_number(end)) or start < 0.0 or end <= start:
            raise HTTPException(status_code=400, detail=f"Subtitle segment #{idx + 1} must satisfy 0 <= start < end.")
        converted.append(
            SubtitleSegment(
                start=start,
                end=end,
                text=text,
                speaker_id=(item.speakerId or "speaker-1").strip() or "speaker-1",
                translated_text=tr_text,
            )
        )
    return converted


def _is_usable_wav_file(path: Path) -> bool:
    """Return True when `path` is an existing WAV file larger than the empty-header size."""
    try:
        return path.is_file() and path.stat().st_size > MIN_WAV_BYTES
    except OSError:
        return False


def _create_job_safe(job_store: MediaJobStore, filename: str | None) -> MediaJobPaths:
    """Allocate a job directory or map validation failure into HTTP 400."""
    try:
        return job_store.create_job(filename)
    except InvalidMediaInputError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _resolve_job_safe(job_store: MediaJobStore, job_id: str) -> MediaJobPaths:
    """Look up an active job directory or map invalid/missing IDs into HTTP 400/404."""
    try:
        return job_store.get_job(job_id)
    except InvalidMediaInputError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except JobNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _resolve_video_dimensions(req: BurnRequest | DubSubtitlesPayload, source_video: Path) -> tuple[int, int]:
    """Resolve even-aligned pixel resolution for ASS styling from request payload or FFprobe."""
    raw_w, raw_h = (req.videoSize.width, req.videoSize.height) if req.videoSize is not None else probe_video_dimensions(source_video)
    return align_even_dimensions(raw_w, raw_h, min_size=160)
