"""Dubbing metadata validation, subtitle preparation, and FFmpeg mux pipeline helpers."""

from __future__ import annotations

import json
import logging
import os
import subprocess
import uuid
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Callable

from fastapi import HTTPException, UploadFile
from pydantic import ValidationError

from jobs import MediaJobPaths
from subtitles import build_ass, build_srt
from video_io import (
    DubAudioMixConfig,
    DubClip,
    VideoSubtitleRenderSpec,
    mux_dubbed_audio,
    probe_wav_duration,
    resolve_ffmpeg_bin,
)

from .config import (
    BGM_SOURCE_FILENAME,
    BGM_SOURCE_TIMEOUT_SECONDS,
    DUB_TIMESTAMP_TOLERANCE_SECONDS,
    MAX_DUB_CLIP_BYTES,
    MAX_DUB_CLIPS,
    MAX_DUB_METADATA_CHARS,
    MAX_DUB_SUBTITLES_CHARS,
    MAX_DUB_TOTAL_BYTES,
    MIN_WAV_BYTES,
    _log_json,
)
from .schemas import DubFormOptions, DubSubtitlesPayload, SubtitleStylePayload
from .services import (
    _is_valid_finite_number,
    _is_usable_wav_file,
    _resolve_video_dimensions,
    _save_bounded_upload,
    _to_domain_segments,
)


def _parse_dub_metadata_entry(entry: Any, idx: int, file_count: int) -> dict[str, Any]:
    """Validate a single dubbing metadata item `{segmentId, start, end, fileIndex}`."""
    if not isinstance(entry, dict):
        raise HTTPException(status_code=400, detail=f"Dub metadata entry #{idx + 1} must be an object.")
    raw_start, raw_end, raw_index = entry.get("start"), entry.get("end"), entry.get("fileIndex")
    if not _is_valid_finite_number(raw_start) or not _is_valid_finite_number(raw_end):
        raise HTTPException(status_code=400, detail=f"Dub metadata entry #{idx + 1} has invalid start/end timestamps.")
    start, end = float(raw_start), float(raw_end)
    if start < 0.0 or end < start:
        raise HTTPException(status_code=400, detail=f"Dub metadata entry #{idx + 1} must satisfy 0 <= start <= end.")
    if not isinstance(raw_index, int) or isinstance(raw_index, bool) or raw_index < 0 or raw_index >= file_count:
        raise HTTPException(status_code=400, detail=f"Dub metadata entry #{idx + 1} has an out-of-range fileIndex.")
    seg_id = str(entry.get("segmentId") or f"seg-{idx + 1}").strip()[:64] or f"seg-{idx + 1}"
    raw_allow = entry.get("allowOverflow", False)
    if not isinstance(raw_allow, bool):
        raise HTTPException(status_code=400, detail=f"Dub metadata entry #{idx + 1} allowOverflow must be a boolean.")
    return {"segmentId": seg_id, "start": start, "end": end, "fileIndex": raw_index, "allowOverflow": raw_allow}


def _parse_dub_metadata(raw_metadata: str, file_count: int) -> list[dict[str, Any]]:
    """Parse and validate the JSON metadata array submitted to `POST /dub`."""
    if len(raw_metadata or "") > MAX_DUB_METADATA_CHARS:
        raise HTTPException(status_code=400, detail="Dub metadata exceeds the allowed size.")
    try:
        parsed = json.loads(raw_metadata or "")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Dub metadata must be valid JSON.") from exc
    if not isinstance(parsed, list) or not parsed:
        raise HTTPException(status_code=400, detail="Dub metadata must be a non-empty JSON array.")
    if len(parsed) > MAX_DUB_CLIPS:
        raise HTTPException(status_code=400, detail=f"Dub metadata exceeds maximum of {MAX_DUB_CLIPS} clips.")
    return [_parse_dub_metadata_entry(item, idx, file_count) for idx, item in enumerate(parsed)]


def _has_wav_magic_bytes(header: bytes) -> bool:
    """Verify standard RIFF/WAVE magic header bytes."""
    return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WAVE"


async def _save_validated_dub_wavs(
    files: list[UploadFile],
    work_dir: Path,
    *,
    max_clip_bytes: int = MAX_DUB_CLIP_BYTES,
) -> list[Path]:
    """Stream uploaded WAV clips to `work_dir`, enforcing per-clip/total limits and RIFF/WAVE headers."""
    saved: list[Path] = []
    total_bytes = 0
    for idx, upload in enumerate(files):
        dest = work_dir / f"clip-{idx:03d}.wav"
        remaining_total = MAX_DUB_TOTAL_BYTES - total_bytes
        if remaining_total <= 0:
            raise HTTPException(status_code=413, detail=f"Combined dub clips exceed limit ({MAX_DUB_TOTAL_BYTES // (1024 * 1024)} MB).")
        written = await _save_bounded_upload(
            upload,
            dest,
            max_bytes=min(max_clip_bytes, remaining_total),
            upload_label="Dubbed audio clip",
        )
        total_bytes += written
        with open(dest, "rb") as handle:
            header = handle.read(12)
        if written < MIN_WAV_BYTES or not _has_wav_magic_bytes(header):
            raise HTTPException(status_code=400, detail=f"Uploaded clip #{idx + 1} is not a valid WAV file.")
        saved.append(dest)
    return saved


def _validate_dub_overflow_bounds(clips: list[DubClip], source_duration: float) -> None:
    """Reject `allow_overflow` clips that extend past video end or collide with subsequent dubbed clips."""
    ordered = sorted(clips, key=lambda c: (c.start_seconds, c.end_seconds))
    for idx, clip in enumerate(ordered):
        if not clip.allow_overflow:
            continue
        speech_end = clip.start_seconds + probe_wav_duration(clip.wav_path)
        if source_duration > 0 and speech_end > source_duration + DUB_TIMESTAMP_TOLERANCE_SECONDS:
            raise HTTPException(status_code=400, detail=f"Approved overflow clip '{clip.segment_id}' exceeds source video duration.")
        if idx < len(ordered) - 1 and speech_end > ordered[idx + 1].start_seconds + DUB_TIMESTAMP_TOLERANCE_SECONDS:
            raise HTTPException(status_code=400, detail=f"Approved overflow clip '{clip.segment_id}' collides with the next dubbed clip.")


@dataclass(frozen=True)
class DubExecutionSpec:
    """Validated execution parameters forwarded to `mux_dubbed_audio`."""

    mode: str
    audio_language: str
    mix_config: DubAudioMixConfig
    has_custom_mix: bool
    subtitle_spec: VideoSubtitleRenderSpec


def _parse_dub_subtitles_payload(raw_subtitles: str) -> DubSubtitlesPayload:
    """Parse and validate JSON subtitle payload submitted to `POST /dub`."""
    if len(raw_subtitles or "") > MAX_DUB_SUBTITLES_CHARS:
        raise HTTPException(status_code=400, detail="Dub subtitle payload exceeds maximum allowed size.")
    if not (raw_subtitles or "").strip():
        raise HTTPException(status_code=400, detail="Subtitle payload is required when subtitleMode is 'burned' or 'soft'.")
    try:
        return DubSubtitlesPayload.model_validate_json(raw_subtitles)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail="Dub subtitle payload must be valid JSON matching the subtitle schema.") from exc


def _prepare_dub_subtitle_spec(opts: DubFormOptions, source_video: Path, work_dir: Path) -> VideoSubtitleRenderSpec:
    """Build ASS or SRT subtitle files inside `work_dir` when `opts.subtitle_mode` is `'burned'` or `'soft'`."""
    if opts.subtitle_mode == "none":
        return VideoSubtitleRenderSpec(mode="none")
    payload = _parse_dub_subtitles_payload(opts.raw_subtitles)
    domain_segs = _to_domain_segments(payload.segments)
    if not domain_segs:
        raise HTTPException(status_code=400, detail="At least one non-empty subtitle segment is required for video subtitles.")
    clean_sub_lang = (payload.subtitleLanguage or "").strip()
    if opts.subtitle_mode == "burned":
        style = payload.subtitleStyle or SubtitleStylePayload()
        video_size = _resolve_video_dimensions(payload, source_video)
        ass_content = build_ass(
            domain_segs,
            speaker_names=payload.speakerNames,
            video_size=video_size,
            include_speaker=payload.includeSpeaker,
            use_translation=payload.useTranslation,
            bilingual=payload.bilingual,
            position=style.position,
            font_scale=style.fontScale,
            background_style=style.backgroundStyle,
        )
        if "Dialogue:" not in ass_content:
            raise HTTPException(status_code=400, detail="At least one non-empty subtitle segment is required for video subtitles.")
        ass_path = work_dir / "subtitles.ass"
        ass_path.write_text(ass_content, encoding="utf-8")
        return VideoSubtitleRenderSpec(mode="burned", ass_path=ass_path, subtitle_language=clean_sub_lang)
    srt_content = build_srt(
        domain_segs,
        speaker_names=payload.speakerNames,
        include_speaker=payload.includeSpeaker,
        use_translation=payload.useTranslation,
        bilingual=payload.bilingual,
    )
    if not srt_content.strip():
        raise HTTPException(status_code=400, detail="At least one non-empty subtitle segment is required for video subtitles.")
    srt_path = work_dir / "subtitles.srt"
    srt_path.write_text(srt_content, encoding="utf-8")
    return VideoSubtitleRenderSpec(mode="soft", srt_path=srt_path, subtitle_language=clean_sub_lang)


def _validate_original_mode_no_clips(raw_metadata: str, files: list[UploadFile]) -> None:
    """Ensure no dubbed clips or non-empty metadata are passed when `mode == 'original'`."""
    if files:
        raise HTTPException(status_code=400, detail="Dubbed audio clips are not allowed when originalAudioMode is 'original'.")
    trimmed = (raw_metadata or "").strip()
    if not trimmed:
        return
    try:
        parsed = json.loads(trimmed)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Dub metadata must be valid JSON.") from exc
    if not isinstance(parsed, list) or len(parsed) > 0:
        raise HTTPException(status_code=400, detail="Dub metadata must be empty when originalAudioMode is 'original'.")


def _validate_dub_entries_for_mode(opts: DubFormOptions, files: list[UploadFile], source_duration: float) -> list[dict[str, Any]]:
    """Validate uploaded clip count and metadata entries against `opts.mode` and `source_duration`."""
    if opts.mode == "original":
        _validate_original_mode_no_clips(opts.raw_metadata, files)
        return []
    if not files or len(files) > MAX_DUB_CLIPS:
        raise HTTPException(status_code=400, detail=f"Upload between 1 and {MAX_DUB_CLIPS} WAV audio clips.")
    entries = _parse_dub_metadata(opts.raw_metadata, len(files))
    if source_duration > 0 and any(
        item["start"] > source_duration + DUB_TIMESTAMP_TOLERANCE_SECONDS
        or item["end"] > source_duration + DUB_TIMESTAMP_TOLERANCE_SECONDS
        for item in entries
    ):
        raise HTTPException(status_code=400, detail="Dub timestamps must fall within the source video duration.")
    return entries


def _bgm_source_command(job: MediaJobPaths, out_path: Path) -> list[str]:
    """Build the FFmpeg command that pairs the source video stream with `no_vocals.wav`."""
    return [
        resolve_ffmpeg_bin(), "-y", "-i", str(job.source_video), "-i", str(job.no_vocals_wav),
        "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest", str(out_path),
    ]


def _build_bgm_source_video(job: MediaJobPaths, work_dir: Path, request_id: str) -> Path:
    """Create a temp video backed by `no_vocals.wav`; fall back to the original video on any failure."""
    if not _is_usable_wav_file(job.no_vocals_wav):
        return job.source_video
    out_path = work_dir / BGM_SOURCE_FILENAME
    try:
        proc = subprocess.run(_bgm_source_command(job, out_path), capture_output=True, text=True, timeout=BGM_SOURCE_TIMEOUT_SECONDS)
    except (OSError, subprocess.SubprocessError) as exc:
        _log_json(logging.WARNING, request_id, "BGM stem mux failed; falling back to original audio", {"error": str(exc)})
        return job.source_video
    if proc.returncode != 0 or not _is_usable_wav_file(out_path):
        _log_json(logging.WARNING, request_id, "BGM stem mux failed; falling back to original audio", {"error": proc.stderr[-400:]})
        return job.source_video
    return out_path


def _resolve_dub_mux_options(opts: DubFormOptions, job: MediaJobPaths, mux_source: Path) -> tuple[str, DubAudioMixConfig]:
    """Use keep mode (no ducking) when mixing dubbed clips over a clean bgm stem; otherwise keep requested mode."""
    if mux_source != job.source_video and opts.mode == "duck":
        return "keep", replace(opts.mix_config, mode="keep")
    return opts.mode, opts.mix_config


def _execute_dub_pipeline(
    job: MediaJobPaths,
    clips: list[DubClip],
    tmp_mp4: Path,
    exec_spec: DubExecutionSpec,
    source_video: Path | None = None,
    *,
    mux_dubbed_audio_fn: Callable[..., Any] = mux_dubbed_audio,
) -> Path:
    """Mux dubbed/original audio and optional subtitles onto `source_video` into an isolated MP4 path."""
    mux_source = source_video or job.source_video
    kwargs: dict[str, Any] = {"original_audio_mode": exec_spec.mode}
    if exec_spec.audio_language:
        kwargs["audio_language"] = exec_spec.audio_language
    if exec_spec.has_custom_mix:
        kwargs["mix_config"] = exec_spec.mix_config
    if exec_spec.subtitle_spec.mode != "none":
        kwargs["subtitle_spec"] = exec_spec.subtitle_spec
    mux_dubbed_audio_fn(mux_source, clips, tmp_mp4, **kwargs)
    isolated_mp4 = job.root / f"export-{uuid.uuid4().hex[:8]}.mp4"
    os.replace(tmp_mp4, isolated_mp4)
    return isolated_mp4
