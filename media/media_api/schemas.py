"""Pydantic request schemas and validated multipart form option parsers."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

from fastapi import Form, HTTPException
from pydantic import BaseModel, Field

from terminology import parse_terminology_form_field
from video_io import (
    DEFAULT_DUB_VOLUME,
    DEFAULT_ORIGINAL_VOLUME,
    DUB_AUDIO_MODES,
    DUB_DUCK_VOLUME,
    MAX_DUB_VOLUME,
    MAX_DUCK_VOLUME,
    MAX_ORIGINAL_VOLUME,
    MIN_DUB_VOLUME,
    MIN_DUCK_VOLUME,
    MIN_ORIGINAL_VOLUME,
    VIDEO_SUBTITLE_MODES,
    DubAudioMixConfig,
    canonicalize_dub_audio_mode,
)

from .config import DUB_AUDIO_SOURCES


class SegmentPayload(BaseModel):
    """Serialized subtitle cue exchanged between frontend and backend."""

    id: str = "seg-1"
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    speakerId: str = "speaker-1"
    text: str = ""
    translatedText: str = ""


class TranslateRequest(BaseModel):
    """Request payload for batch subtitle translation."""

    segments: list[SegmentPayload] = Field(default_factory=list)
    sourceLanguage: str = "en"
    targetLanguage: str = "km"
    terminology: list[dict[str, Any]] = Field(default_factory=list)


class VideoSizePayload(BaseModel):
    """Video pixel dimensions for accurate subtitle scaling."""

    width: int = Field(default=1280, ge=160)
    height: int = Field(default=720, ge=160)


class SubtitleStylePayload(BaseModel):
    """ASS rendering style preferences for burned-in subtitles."""

    position: Literal["bottom", "middle", "top"] = "bottom"
    fontScale: Literal["small", "medium", "large"] = "medium"
    backgroundStyle: Literal["box", "outline", "clean"] = "box"


class BurnRequest(BaseModel):
    """Request payload for rendering ASS subtitles permanently onto video."""

    jobId: str
    segments: list[SegmentPayload] = Field(default_factory=list)
    speakerNames: dict[str, str] = Field(default_factory=dict)
    includeSpeaker: bool = False
    useTranslation: bool = False
    bilingual: bool = False
    subtitleStyle: SubtitleStylePayload | None = None
    videoSize: VideoSizePayload | None = None
    audioLanguage: str = ""


class DubSubtitlesPayload(BaseModel):
    """Optional subtitle rendering payload submitted alongside `POST /dub` when `subtitleMode != 'none'`."""

    segments: list[SegmentPayload] = Field(default_factory=list)
    speakerNames: dict[str, str] = Field(default_factory=dict)
    includeSpeaker: bool = False
    useTranslation: bool = False
    bilingual: bool = False
    subtitleStyle: SubtitleStylePayload | None = None
    videoSize: VideoSizePayload | None = None
    subtitleLanguage: str = ""


@dataclass(frozen=True)
class DubFormOptions:
    """Validated multipart form fields for `POST /dub`."""

    job_id: str
    raw_metadata: str
    mode: str
    audio_language: str
    mix_config: DubAudioMixConfig
    has_custom_mix: bool
    subtitle_mode: str
    raw_subtitles: str
    original_audio_source: str = "full"


def _parse_optional_gain(raw_value: str, field_name: str, default_val: float, bounds: tuple[float, float]) -> tuple[float, bool]:
    """Parse an optional multipart numeric gain field within `bounds`, returning `(value, was_provided)`."""
    cleaned = (raw_value or "").strip()
    if not cleaned:
        return default_val, False
    try:
        numeric = float(cleaned)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"{field_name} must be a valid number.") from exc
    low, high = bounds
    if not math.isfinite(numeric) or numeric < low - 1e-6 or numeric > high + 1e-6:
        raise HTTPException(status_code=400, detail=f"{field_name} must be between {low:g} and {high:g}.")
    return round(numeric, 4), True


# FastAPI form parser requires one parameter per multipart form field.
def _parse_dub_form_options(
    jobId: str = Form(...),
    metadata: str = Form("[]"),
    originalAudioMode: str = Form("duck"),
    audioLanguage: str = Form(""),
    originalVolume: str = Form(""),
    dubVolume: str = Form(""),
    duckVolume: str = Form(""),
    subtitleMode: str = Form("none"),
    subtitles: str = Form(""),
    originalAudioSource: str = Form("full"),
) -> DubFormOptions:
    """Parse and validate multipart form options for `POST /dub`."""
    raw_mode = str(originalAudioMode or "").strip().lower()
    if raw_mode not in DUB_AUDIO_MODES:
        raise HTTPException(status_code=400, detail="originalAudioMode must be 'original', 'replace', 'mute', 'duck', 'keep', or 'mix'.")
    canonical_mode = canonicalize_dub_audio_mode(raw_mode)
    raw_source = str(originalAudioSource or "full").strip().lower() or "full"
    if raw_source not in DUB_AUDIO_SOURCES:
        raise HTTPException(status_code=400, detail="originalAudioSource must be 'full' or 'bgm_stem'.")
    clean_sub_mode = str(subtitleMode or "").strip().lower()
    if clean_sub_mode not in VIDEO_SUBTITLE_MODES:
        raise HTTPException(status_code=400, detail="subtitleMode must be 'none', 'burned', or 'soft'.")
    if clean_sub_mode == "none" and (subtitles or "").strip():
        raise HTTPException(status_code=400, detail="Subtitle payload is not allowed when subtitleMode is 'none'.")
    orig_vol, has_orig = _parse_optional_gain(originalVolume, "originalVolume", DEFAULT_ORIGINAL_VOLUME, (MIN_ORIGINAL_VOLUME, MAX_ORIGINAL_VOLUME))
    dub_vol, has_dub = _parse_optional_gain(dubVolume, "dubVolume", DEFAULT_DUB_VOLUME, (MIN_DUB_VOLUME, MAX_DUB_VOLUME))
    duck_vol, has_duck = _parse_optional_gain(duckVolume, "duckVolume", DUB_DUCK_VOLUME, (MIN_DUCK_VOLUME, MAX_DUCK_VOLUME))
    mix = DubAudioMixConfig(mode=canonical_mode, original_volume=orig_vol, dub_volume=dub_vol, duck_volume=duck_vol)
    return DubFormOptions(
        job_id=jobId,
        raw_metadata=metadata,
        mode=canonical_mode,
        audio_language=str(audioLanguage or "").strip(),
        mix_config=mix,
        has_custom_mix=has_orig or has_dub or has_duck,
        subtitle_mode=clean_sub_mode,
        raw_subtitles=subtitles or "",
        original_audio_source=raw_source,
    )


@dataclass(frozen=True)
class TranscribeFormOptions:
    """Validated multipart form options for /transcribe."""

    language: str
    num_speakers: int
    diarize: bool
    translate_to: str
    double_check: bool = False
    terminology: list[dict[str, Any]] = field(default_factory=list)
    snap_scene_cuts: bool = True
    separate_vocals: bool = False


def _parse_transcribe_options(
    language: str = Form("auto"),
    num_speakers: int = Form(0),
    diarize: bool = Form(True),
    translate_to: str = Form(""),
    double_check: bool = Form(False),
    terminology: str = Form(""),
    snap_scene_cuts: bool = Form(True),
    separate_vocals: bool = Form(False),
) -> TranscribeFormOptions:
    """Parse multipart form fields into an immutable option object."""
    try:
        parsed_terminology = parse_terminology_form_field(terminology)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return TranscribeFormOptions(
        language=(language or "auto").strip(),
        num_speakers=max(0, min(12, int(num_speakers))),
        diarize=bool(diarize),
        translate_to=(translate_to or "").strip(),
        double_check=bool(double_check),
        terminology=parsed_terminology,
        snap_scene_cuts=bool(snap_scene_cuts),
        separate_vocals=bool(separate_vocals),
    )
