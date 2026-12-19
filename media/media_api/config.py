"""Service configuration constants and structured JSON logging."""

from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path
from typing import Any

SERVICE_NAME = "voxcpm-media-studio"
DEFAULT_PORT = 8810
DEFAULT_JOB_DIR = Path(os.environ.get("MEDIA_JOB_DIR", "/tmp/voxcpm-media-jobs"))
MAX_UPLOAD_BYTES = int(os.environ.get("MEDIA_MAX_UPLOAD_BYTES", str(500 * 1024 * 1024)))
MAX_DUB_CLIPS = 120
MAX_DUB_CLIP_BYTES = 25 * 1024 * 1024
MAX_DUB_TOTAL_BYTES = 200 * 1024 * 1024
MAX_DUB_METADATA_CHARS = 64 * 1024
MAX_DUB_SUBTITLES_CHARS = 512 * 1024
MAX_VOICE_VERIFY_BYTES = 25 * 1024 * 1024
DUB_TIMESTAMP_TOLERANCE_SECONDS = 0.05
DUB_AUDIO_SOURCES = ("full", "bgm_stem")
BGM_SOURCE_FILENAME = "bgm-source.mp4"
BGM_SOURCE_TIMEOUT_SECONDS = 120
MIN_WAV_BYTES = 44
UPLOAD_CHUNK_BYTES = 1024 * 1024

logger = logging.getLogger(SERVICE_NAME)


def _log_json(level: int, request_id: str, message: str, extra: dict[str, Any] | None = None) -> None:
    """Emit a single structured JSON log record with timestamp, severity, and request ID."""
    payload = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "severity": logging.getLevelName(level),
        "service": SERVICE_NAME,
        "requestId": request_id,
        "message": message,
    }
    if extra:
        payload.update(extra)
    logger.log(level, json.dumps(payload, ensure_ascii=False))
