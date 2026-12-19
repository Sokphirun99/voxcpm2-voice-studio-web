"""Health and local model readiness route."""

from __future__ import annotations

import os
from typing import Any

from fastapi import FastAPI

from asr import DEFAULT_KHMER_WHISPER_REPO, DEFAULT_WHISPER_REPO
from khmer_dictionary import get_lexicon_stats
from khmer_verifier import DEFAULT_KHMER_VERIFIER_REPO
from translator import DEFAULT_NLLB_MODEL_ID
from vad import VAD_MODEL_ID
from video_io import check_burnin_support

from ..dependencies import MediaRuntime


def register_health_routes(app: FastAPI, *, started_at: str, runtime: MediaRuntime) -> None:
    """Register `GET /health` exposing offline readiness and model cache diagnostics."""

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "ok": True,
            "pid": os.getpid(),
            "startedAt": started_at,
            "burnInSupported": check_burnin_support(),
            "diarizationReady": runtime.are_diarization_models_ready(),
            "vadReady": runtime.is_vad_model_ready(),
            "voiceVerificationReady": runtime.are_voice_verifier_models_ready(),
            "models": runtime.inspect_model_readiness(),
            "whisperModel": DEFAULT_WHISPER_REPO,
            "khmerWhisperModel": DEFAULT_KHMER_WHISPER_REPO,
            "khmerVerifierModel": DEFAULT_KHMER_VERIFIER_REPO,
            "translatorModel": DEFAULT_NLLB_MODEL_ID,
            "vadModel": VAD_MODEL_ID,
            "vocalSeparatorReady": runtime.is_vocal_separator_ready(),
            "khmerLexicon": get_lexicon_stats(),
        }
