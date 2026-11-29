"""InterviewMind AI: FastAPI application entry point."""
from __future__ import annotations

import logging
import os
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import get_settings
from .db import init_db
from .errors import install_error_handlers
from .routers import core, demo, interviews, knowledge, questions

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("interviewmind")


@asynccontextmanager
async def lifespan(_: FastAPI):
    s = get_settings()
    init_db()
    if s.auth_secret == "dev-insecure-secret-change-me":
        log.warning("AUTH_SECRET is the insecure development default. Set a strong secret in production.")
    log.info("AI mode: %s", "gemini (live)" if s.ai_is_live else "mock (no GEMINI_API_KEY)")
    yield


def create_app() -> FastAPI:
    app = FastAPI(title="InterviewMind AI API", version="1.0.0", lifespan=lifespan)
    s = get_settings()
    origins = {s.frontend_url.rstrip("/"), "http://localhost:3000", "http://127.0.0.1:3000"}
    app.add_middleware(CORSMiddleware, allow_origins=sorted(origins), allow_methods=["*"], allow_headers=["*"],
                       expose_headers=["Content-Disposition"], allow_credentials=False)

    hits: dict[str, deque] = defaultdict(deque)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        # naive in-memory sliding-window rate limit per client IP (use a shared store behind multiple workers)
        if request.url.path != "/api/health" and request.method != "OPTIONS":
            ip = request.client.host if request.client else "unknown"
            now = time.monotonic()
            q = hits[ip]
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= get_settings().rate_limit_per_minute:
                return JSONResponse({"error": {"code": "rate_limited", "message": "Too many requests. Please slow down.", "details": None}},
                                    status_code=429, headers={"Retry-After": "30"})
            q.append(now)
        resp = await call_next(request)
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["Cache-Control"] = "no-store"
        return resp

    install_error_handlers(app)
    for r in (core.router, interviews.router, knowledge.router, questions.router, demo.router):
        app.include_router(r)
    return app


app = create_app()

if os.environ.get("VERCEL"):  # serverless cold start: lifespan may not run, so create tables eagerly
    init_db()
