"""FastAPI application factory composing focused route modules and request logging."""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from .config import _log_json
from .dependencies import MediaRuntime, default_media_runtime
from .routes.burn import register_burn_routes
from .routes.dubbing import register_dubbing_routes
from .routes.health import register_health_routes
from .routes.transcription import register_transcription_routes
from .routes.translation import register_translation_routes
from .routes.verification import register_verification_routes
from .services import MediaServices, build_default_services


def build_app(services: MediaServices | None = None, *, runtime: MediaRuntime | None = None) -> FastAPI:
    """Build configured FastAPI application with injected or default local AI services."""
    active_services = services or build_default_services()
    active_runtime = runtime or default_media_runtime()
    started_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    app = FastAPI(title="VoxCPM Media Subtitle Studio", version="0.1.0")

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):
        req_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        request.state.request_id = req_id
        started = time.perf_counter()
        response = await call_next(request)
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        _log_json(logging.INFO, req_id, f"{request.method} {request.url.path}", {"status": response.status_code, "ms": elapsed_ms})
        response.headers["X-Request-Id"] = req_id
        return response

    register_health_routes(app, started_at=started_at, runtime=active_runtime)
    register_transcription_routes(app, services=active_services, runtime=active_runtime)
    register_verification_routes(app, services=active_services, runtime=active_runtime)
    register_translation_routes(app, services=active_services)
    register_burn_routes(app, services=active_services)
    register_dubbing_routes(app, services=active_services, runtime=active_runtime)

    @app.exception_handler(HTTPException)
    async def structured_http_error(request: Request, exc: HTTPException) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})

    return app
