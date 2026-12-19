"""Media preparation and transcription routes."""

from __future__ import annotations

import asyncio
import logging
import shutil
from typing import Any

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile

from languages import UnsupportedLanguageError, resolve_nllb_lang_code
from video_io import (
    MediaProcessingError,
    has_audio_stream,
    has_video_stream,
    probe_video_dimensions,
)

from ..config import _log_json
from ..dependencies import MediaRuntime
from ..schemas import TranscribeFormOptions, _parse_transcribe_options
from ..services import MediaServices, _create_job_safe, _save_bounded_upload
from ..transcription import _execute_transcribe_pipeline


def register_transcription_routes(app: FastAPI, *, services: MediaServices, runtime: MediaRuntime) -> None:
    """Register `/prepare-video` and `/transcribe` endpoints."""

    @app.post("/prepare-video")
    async def prepare_video(file: UploadFile = File(...)) -> dict[str, Any]:
        """Restore an export job from saved media without running speech recognition."""
        job = None
        completed = False
        try:
            job = _create_job_safe(services.job_store, file.filename)
            await _save_bounded_upload(file, job.source_video)
            if not await asyncio.to_thread(has_video_stream, job.source_video):
                raise HTTPException(status_code=422, detail="A video stream is required for MP4 export.")
            width, height = await asyncio.to_thread(probe_video_dimensions, job.source_video)
            has_audio = await asyncio.to_thread(has_audio_stream, job.source_video)
            completed = True
            return {
                "jobId": job.job_id,
                "videoSize": {"width": width, "height": height},
                "hasAudioStream": has_audio,
            }
        except MediaProcessingError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        finally:
            if job is not None and not completed:
                shutil.rmtree(job.root, ignore_errors=True)

    @app.post("/transcribe")
    async def transcribe(
        request: Request,
        file: UploadFile = File(...),
        opts: TranscribeFormOptions = Depends(_parse_transcribe_options),
    ) -> dict[str, Any]:
        req_id = getattr(request.state, "request_id", "-")
        try:
            if opts.translate_to:
                resolve_nllb_lang_code(opts.translate_to, strict=True)
            job = _create_job_safe(services.job_store, file.filename)
            await _save_bounded_upload(file, job.source_video)
            return await asyncio.to_thread(
                _execute_transcribe_pipeline,
                services,
                job,
                opts,
                req_id,
                is_vocal_separator_ready_fn=runtime.is_vocal_separator_ready,
                extract_audio=runtime.extract_audio_16k_wav,
            )
        except HTTPException:
            raise
        except UnsupportedLanguageError as exc:
            _log_json(logging.WARNING, req_id, "Unsupported translation language during transcribe", {"error": str(exc)})
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except MediaProcessingError as exc:
            _log_json(logging.ERROR, req_id, "Media processing failed during transcribe", {"error": str(exc)})
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            _log_json(logging.ERROR, req_id, "Unexpected transcription error", {"error": str(exc)})
            raise HTTPException(status_code=500, detail="Video subtitle extraction failed unexpectedly.") from exc
