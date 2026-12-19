"""Batch subtitle translation route."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import FastAPI, HTTPException, Request

from languages import UnsupportedLanguageError, resolve_nllb_lang_code
from subtitles import SubtitleSegment
from terminology import translate_segments_with_terminology

from ..config import _log_json
from ..schemas import TranslateRequest
from ..services import MediaServices


def register_translation_routes(app: FastAPI, *, services: MediaServices) -> None:
    """Register `POST /translate` endpoint."""

    @app.post("/translate")
    async def translate(request: Request, payload: TranslateRequest) -> dict[str, Any]:
        req_id = getattr(request.state, "request_id", "-")
        try:
            resolve_nllb_lang_code(payload.targetLanguage, strict=True)
            resolve_nllb_lang_code(payload.sourceLanguage)
            seg_models = [
                SubtitleSegment(
                    start=float(seg.start),
                    end=float(seg.end),
                    text=seg.text,
                    speaker_id=(seg.speakerId or "speaker-1").strip() or "speaker-1",
                )
                for seg in payload.segments
            ]
            translated = await asyncio.to_thread(
                translate_segments_with_terminology,
                services.translator,
                seg_models,
                payload.sourceLanguage,
                payload.targetLanguage,
                payload.terminology,
            )
            updated = [seg.model_copy(update={"translatedText": tr}).model_dump() for seg, tr in zip(payload.segments, translated)]
            return {"segments": updated, "targetLanguage": payload.targetLanguage}
        except UnsupportedLanguageError as exc:
            _log_json(logging.WARNING, req_id, "Unsupported translation language", {"error": str(exc)})
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            _log_json(logging.ERROR, req_id, "Translation error", {"error": str(exc)})
            raise HTTPException(status_code=500, detail="Offline subtitle translation failed.") from exc
