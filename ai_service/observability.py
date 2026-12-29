"""PHI-free Prometheus metrics and structured logging helpers for the FastAPI AI service."""

from __future__ import annotations

import json
import logging
import time
import uuid
from typing import Dict

from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Counter, Gauge, Histogram, generate_latest
from starlette.requests import Request
from starlette.responses import Response

AI_REGISTRY = CollectorRegistry()

HTTP_REQUESTS = Counter(
    "prescripto_ai_http_requests_total",
    "Total FastAPI AI HTTP requests",
    ["method", "path", "status"],
    registry=AI_REGISTRY,
)

HTTP_DURATION = Histogram(
    "prescripto_ai_http_request_duration_seconds",
    "FastAPI AI request duration in seconds",
    ["method", "path"],
    buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 15.0, 30.0, 60.0),
    registry=AI_REGISTRY,
)

QUEUE_DEPTH_GAUGE = Gauge(
    "prescripto_ai_queue_depth",
    "Current queued AI inference requests",
    registry=AI_REGISTRY,
)

QUEUE_IN_FLIGHT_GAUGE = Gauge(
    "prescripto_ai_queue_in_flight",
    "Current active GPU inference requests",
    registry=AI_REGISTRY,
)

GPU_VRAM_USED_GAUGE = Gauge(
    "prescripto_ai_gpu_vram_used_mb",
    "Current GPU VRAM used in MiB",
    registry=AI_REGISTRY,
)

GPU_VRAM_FREE_GAUGE = Gauge(
    "prescripto_ai_gpu_vram_free_mb",
    "Current GPU VRAM free in MiB",
    registry=AI_REGISTRY,
)

GPU_UTIL_GAUGE = Gauge(
    "prescripto_ai_gpu_util_percent",
    "Current GPU compute utilization percent",
    registry=AI_REGISTRY,
)

RAM_USED_GAUGE = Gauge(
    "prescripto_ai_ram_used_percent",
    "Host system RAM utilization percent",
    registry=AI_REGISTRY,
)

logger = logging.getLogger("prescripto.ai")


def normalize_path(path: str) -> str:
    if path.startswith("/api/doctors/specialty/"):
        return "/api/doctors/specialty/:specialty"
    return path


async def observability_middleware(request: Request, call_next):
    corr_id = request.headers.get("X-Correlation-Id") or str(uuid.uuid4())
    start = time.perf_counter()
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
    except Exception:
        HTTP_REQUESTS.labels(method=request.method, path=normalize_path(request.url.path), status="500").inc()
        raise
    duration = time.perf_counter() - start
    norm_path = normalize_path(request.url.path)
    if norm_path != "/metrics":
        HTTP_REQUESTS.labels(method=request.method, path=norm_path, status=str(status_code)).inc()
        HTTP_DURATION.labels(method=request.method, path=norm_path).observe(duration)
    response.headers["X-Correlation-Id"] = corr_id
    if status_code >= 500 or duration > 5.0:
        logger.info(
            json.dumps(
                {
                    "event": "ai_http_request",
                    "correlation_id": corr_id,
                    "method": request.method,
                    "path": norm_path,
                    "status": status_code,
                    "duration_ms": round(duration * 1000, 1),
                }
            )
        )
    return response


def update_runtime_gauges(queue_stats: Dict, gpu_snap: Dict) -> None:
    QUEUE_DEPTH_GAUGE.set(float(queue_stats.get("queued", 0)))
    QUEUE_IN_FLIGHT_GAUGE.set(float(queue_stats.get("in_flight", 0)))
    GPU_VRAM_USED_GAUGE.set(float(gpu_snap.get("vram_used_mb", 0)))
    GPU_VRAM_FREE_GAUGE.set(float(gpu_snap.get("vram_free_mb", 0)))
    GPU_UTIL_GAUGE.set(float(gpu_snap.get("gpu_util_percent", 0)))
    RAM_USED_GAUGE.set(float(gpu_snap.get("ram_used_percent", 0)))


def metrics_response() -> Response:
    return Response(content=generate_latest(AI_REGISTRY), media_type=CONTENT_TYPE_LATEST)
