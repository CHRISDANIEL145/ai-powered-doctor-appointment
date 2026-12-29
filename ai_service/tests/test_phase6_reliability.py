"""Stage 6.11 Reliability, Queue Mutual Exclusion, VRAM Pressure, Live/Ready & Metrics Tests."""

from __future__ import annotations

import asyncio
import os
import sys

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ.setdefault("INTERNAL_SERVICE_TOKEN", "test_internal_ai_token")
os.environ.setdefault("HF_HUB_OFFLINE", "1")

from main import app
from inference.gpu_monitor import GPUMonitor, GPUSnapshot
from inference.inference_queue import InferenceQueue, Priority, QueueCapacityError


def test_health_live_ready_and_prometheus_metrics():
    with TestClient(app) as client:
        live = client.get("/health/live")
        assert live.status_code == 200
        assert live.json()["status"] == "live"
        assert "X-Correlation-Id" in live.headers

        ready = client.get("/health/ready")
        assert ready.status_code in (200, 503)
        body = ready.json()
        assert "rag_ready" in body and "queue" in body

        metrics = client.get("/metrics")
        assert metrics.status_code == 200
        text = metrics.text
        assert "prescripto_ai_http_requests_total" in text
        assert "prescripto_ai_queue_depth" in text
        assert "prescripto_ai_gpu_vram_used_mb" in text


def test_gpu_monitor_blocks_admission_when_vram_exceeds_ceiling():
    mon = GPUMonitor(hard_ceiling_mb=10500, reserve_mb=1500)
    mon.snapshot = lambda: GPUSnapshot(
        device_name="NVIDIA GeForce RTX 5070",
        cuda_available=True,
        vram_total_mb=12227,
        vram_used_mb=10450,
        vram_free_mb=1777,
        gpu_util_percent=95,
        temperature_c=72,
        ram_total_mb=32768,
        ram_available_mb=10000,
        ram_used_percent=69.5,
        hard_ceiling_mb=10500,
        reserve_mb=1500,
        within_budget=True,
    )
    allowed, reason = mon.can_admit(required_extra_mb=500)
    assert allowed is False
    assert "VRAM pressure high" in reason


def test_stream_slot_respects_single_gpu_mutual_exclusion_and_capacity():
    async def _run():
        q = InferenceQueue(max_depth=2, max_concurrent_gpu=1, default_timeout_sec=2.0)
        await q.start()
        try:
            async with q.acquire_stream_slot(timeout_sec=1.0):
                stats_mid = q.stats()
                assert stats_mid["active_streams"] == 1
                assert stats_mid["in_flight"] == 1

                # Fill queue to capacity while stream holds single GPU slot
                t1 = asyncio.create_task(q.enqueue(lambda: asyncio.sleep(0.01), priority=Priority.CHAT))
                t2 = asyncio.create_task(q.enqueue(lambda: asyncio.sleep(0.01), priority=Priority.CHAT))
                await asyncio.sleep(0.02)
                try:
                    async with q.acquire_stream_slot(timeout_sec=0.1):
                        assert False, "Expected QueueCapacityError when full"
                except QueueCapacityError:
                    pass
            # Stream released GPU slot -> queued tasks t1 & t2 now drain cleanly
            await asyncio.gather(t1, t2)
        finally:
            await q.stop()

    asyncio.run(_run())
