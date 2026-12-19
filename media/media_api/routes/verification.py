"""Speech and voice verification routes."""

from __future__ import annotations

import asyncio
import logging
import shutil
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile

from khmer_verifier import MAX_VERIFY_TEXT_CHARS
from video_io import MediaProcessingError
from voice_verifier import VoiceVerificationError, VoiceVerificationUnavailableError

from ..config import _log_json
from ..dependencies import MediaRuntime
from ..services import MediaServices, _create_job_safe, _save_bounded_upload
from ..verification import (
    _execute_verify_speech_pipeline,
    _execute_verify_voice_pipeline,
    _resolve_voice_upload_path,
)


def register_verification_routes(app: FastAPI, *, services: MediaServices, runtime: MediaRuntime) -> None:
    """Register `/verify-speech` and `/verify-voice` endpoints."""

    @app.post("/verify-speech")
    async def verify_speech(
        request: Request,
        file: UploadFile = File(...),
        expected_text: str = Form(""),
        language: str = Form("km"),
    ) -> dict[str, Any]:
        req_id = getattr(request.state, "request_id", "-")
        clean_expected = (expected_text or "").strip()
        if not clean_expected:
            raise HTTPException(status_code=400, detail="Expected script text is required to verify speech.")
        if len(clean_expected) > MAX_VERIFY_TEXT_CHARS:
            raise HTTPException(status_code=400, detail=f"Expected script exceeds {MAX_VERIFY_TEXT_CHARS} characters.")
        clean_lang = (language or "km").strip().lower() or "km"
        job = None
        try:
            job = _create_job_safe(services.job_store, file.filename or "speech.wav")
            await _save_bounded_upload(file, job.source_video)
            return await asyncio.to_thread(
                _execute_verify_speech_pipeline,
                services,
                job,
                clean_expected,
                clean_lang,
                extract_audio=runtime.extract_audio_16k_wav,
            )
        except HTTPException:
            raise
        except MediaProcessingError as exc:
            _log_json(logging.ERROR, req_id, "Media processing failed during verify-speech", {"error": str(exc)})
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            _log_json(logging.ERROR, req_id, "Unexpected speech verification error", {"error": str(exc)})
            raise HTTPException(status_code=500, detail="Speech verification failed unexpectedly.") from exc
        finally:
            if job is not None:
                shutil.rmtree(job.root, ignore_errors=True)

    @app.post("/verify-voice")
    async def verify_voice(
        request: Request,
        reference_file: UploadFile = File(...),
        candidate_file: UploadFile = File(...),
        expected_text: str = Form(""),
        language: str = Form("km"),
        check_words: bool = Form(False),
    ) -> dict[str, Any]:
        req_id = getattr(request.state, "request_id", "-")
        clean_expected = (expected_text or "").strip()
        if len(clean_expected) > MAX_VERIFY_TEXT_CHARS:
            raise HTTPException(status_code=400, detail=f"Expected script exceeds {MAX_VERIFY_TEXT_CHARS} characters.")
        clean_lang = (language or "km").strip().lower() or "km"
        job = None
        try:
            if services.voice_verifier is None:
                raise HTTPException(status_code=503, detail="Voice verification is not available on this server.")
            job = _create_job_safe(services.job_store, reference_file.filename or "reference.wav")
            reference_upload = _resolve_voice_upload_path(job, reference_file, "reference-upload")
            candidate_upload = _resolve_voice_upload_path(job, candidate_file, "candidate-upload")
            max_voice_bytes = runtime.max_voice_verify_bytes()
            await _save_bounded_upload(
                reference_file,
                reference_upload,
                max_bytes=max_voice_bytes,
                upload_label="Reference audio",
            )
            await _save_bounded_upload(
                candidate_file,
                candidate_upload,
                max_bytes=max_voice_bytes,
                upload_label="Candidate audio",
            )
            return await asyncio.to_thread(
                _execute_verify_voice_pipeline,
                services,
                job,
                reference_upload,
                candidate_upload,
                clean_expected,
                clean_lang,
                bool(check_words),
                extract_audio=runtime.extract_audio_16k_wav,
            )
        except HTTPException:
            raise
        except VoiceVerificationUnavailableError as exc:
            _log_json(logging.WARNING, req_id, "Voice verification model unavailable", {"error": str(exc)})
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except MediaProcessingError as exc:
            _log_json(logging.ERROR, req_id, "Media processing failed during voice verification", {"error": str(exc)})
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except VoiceVerificationError as exc:
            _log_json(logging.WARNING, req_id, "Voice verification failed", {"error": str(exc)})
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            _log_json(logging.ERROR, req_id, "Unexpected voice verification error", {"error": str(exc)})
            raise HTTPException(status_code=500, detail="Voice verification failed unexpectedly.") from exc
        finally:
            if job is not None:
                shutil.rmtree(job.root, ignore_errors=True)
