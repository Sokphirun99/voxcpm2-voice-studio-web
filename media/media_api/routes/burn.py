"""Video subtitle burn-in route."""

from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

from subtitles import build_ass
from video_io import MediaProcessingError, burn_ass_subtitles, has_video_stream

from ..config import _log_json
from ..schemas import BurnRequest, SubtitleStylePayload
from ..services import (
    MediaServices,
    _resolve_job_safe,
    _resolve_video_dimensions,
    _to_domain_segments,
)


def register_burn_routes(app: FastAPI, *, services: MediaServices) -> None:
    """Register `POST /burn` endpoint."""

    @app.post("/burn")
    def burn(request: Request, payload: BurnRequest) -> FileResponse:
        req_id = getattr(request.state, "request_id", "-")
        job = _resolve_job_safe(services.job_store, payload.jobId)
        if not has_video_stream(job.source_video):
            raise HTTPException(status_code=400, detail="MP4 subtitle burn-in is only supported for video files.")
        domain_segs = _to_domain_segments(payload.segments)
        if not domain_segs:
            raise HTTPException(status_code=400, detail="At least one non-empty subtitle segment is required to burn video.")
        style = payload.subtitleStyle or SubtitleStylePayload()
        try:
            video_size = _resolve_video_dimensions(payload, job.source_video)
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
            job.ass_file.write_text(ass_content, encoding="utf-8")
            clean_burn_lang = (payload.audioLanguage or "").strip()
            burn_kwargs = {"audio_language": clean_burn_lang} if clean_burn_lang else {}
            burn_ass_subtitles(job.source_video, job.ass_file, job.burned_mp4, **burn_kwargs)
            return FileResponse(path=job.burned_mp4, media_type="video/mp4", filename=f"{job.job_id}-subtitled.mp4")
        except MediaProcessingError as exc:
            _log_json(logging.ERROR, req_id, "FFmpeg burn-in failed", {"error": str(exc)})
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            _log_json(logging.ERROR, req_id, "Unexpected burn-in error", {"error": str(exc)})
            raise HTTPException(status_code=500, detail="Video subtitle burn-in failed unexpectedly.") from exc
