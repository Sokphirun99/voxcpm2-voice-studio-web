"""Time-aligned dubbed MP4 export route."""

from __future__ import annotations

import asyncio
import logging
import shutil
import uuid

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from video_io import (
    DubClip,
    MediaProcessingError,
    has_audio_stream,
    has_video_stream,
    probe_media_duration,
)

from ..config import _log_json
from ..dependencies import MediaRuntime
from ..dubbing import (
    DubExecutionSpec,
    _build_bgm_source_video,
    _execute_dub_pipeline,
    _prepare_dub_subtitle_spec,
    _resolve_dub_mux_options,
    _save_validated_dub_wavs,
    _validate_dub_entries_for_mode,
    _validate_dub_overflow_bounds,
)
from ..schemas import DubFormOptions, _parse_dub_form_options
from ..services import MediaServices, _resolve_job_safe


def register_dubbing_routes(app: FastAPI, *, services: MediaServices, runtime: MediaRuntime) -> None:
    """Register `POST /dub` endpoint."""

    @app.post("/dub")
    async def dub_video(
        request: Request,
        opts: DubFormOptions = Depends(_parse_dub_form_options),
        files: list[UploadFile] = File(default=[]),
    ) -> FileResponse:
        req_id = getattr(request.state, "request_id", "-")
        job = _resolve_job_safe(services.job_store, opts.job_id)
        if not await asyncio.to_thread(has_video_stream, job.source_video):
            raise HTTPException(status_code=400, detail="Dubbed MP4 export is only supported for video files.")
        if opts.mode != "mute" and not await asyncio.to_thread(has_audio_stream, job.source_video):
            raise HTTPException(
                status_code=422,
                detail="Source video has no original audio track; select replacement dubbing ('mute' or 'replace') instead.",
            )
        source_duration = await asyncio.to_thread(probe_media_duration, job.source_video)
        entries = _validate_dub_entries_for_mode(opts, files, source_duration)
        work_dir = job.root / f"dub-{uuid.uuid4().hex[:8]}"
        work_dir.mkdir(parents=True, exist_ok=True)
        try:
            subtitle_spec = await asyncio.to_thread(_prepare_dub_subtitle_spec, opts, job.source_video, work_dir)
            saved_wavs = (
                await _save_validated_dub_wavs(files, work_dir, max_clip_bytes=runtime.max_dub_clip_bytes())
                if files
                else []
            )
            dub_clips = [
                DubClip(
                    wav_path=saved_wavs[item["fileIndex"]],
                    start_seconds=item["start"],
                    end_seconds=item["end"],
                    segment_id=item["segmentId"],
                    allow_overflow=item["allowOverflow"],
                )
                for item in entries
            ]
            if dub_clips:
                await asyncio.to_thread(_validate_dub_overflow_bounds, dub_clips, source_duration)
            mux_source = job.source_video
            if opts.original_audio_source == "bgm_stem" and opts.mode != "mute":
                mux_source = await asyncio.to_thread(_build_bgm_source_video, job, work_dir, req_id)
            effective_mode, effective_mix = _resolve_dub_mux_options(opts, job, mux_source)
            exec_spec = DubExecutionSpec(
                mode=effective_mode,
                audio_language=opts.audio_language,
                mix_config=effective_mix,
                has_custom_mix=opts.has_custom_mix or effective_mode != opts.mode,
                subtitle_spec=subtitle_spec,
            )
            out_mp4 = await asyncio.to_thread(
                _execute_dub_pipeline,
                job,
                dub_clips,
                work_dir / "dubbed.mp4",
                exec_spec,
                mux_source,
                mux_dubbed_audio_fn=runtime.mux_dubbed_audio,
            )
            cleanup = BackgroundTask(out_mp4.unlink, missing_ok=True)
            return FileResponse(path=out_mp4, media_type="video/mp4", filename=f"{job.job_id}-dubbed.mp4", background=cleanup)
        except HTTPException:
            raise
        except MediaProcessingError as exc:
            _log_json(logging.ERROR, req_id, "FFmpeg dubbing export failed", {"error": str(exc)})
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            _log_json(logging.ERROR, req_id, "Unexpected dubbed export error", {"error": str(exc)})
            raise HTTPException(status_code=500, detail="Dubbed video export failed unexpectedly.") from exc
        finally:
            shutil.rmtree(work_dir, ignore_errors=True)
