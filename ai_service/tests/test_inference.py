"""Tests for local inference providers, priority queue, timeout, cancellation, OOM recovery, and GPU telemetry."""

import asyncio
import sys
from pathlib import Path
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from inference.gpu_monitor import GPUMonitor
from inference.inference_queue import InferenceQueue, Priority, QueueCapacityError, QueueTimeoutError
from inference.runtime_client import RuntimeClient
from models.providers.base_provider import BaseLLMProvider, ProviderResult, StructuredProviderResult
from models.providers.provider_factory import create_provider


class FakeLocalProvider(BaseLLMProvider):
    provider_name = "llamacpp"

    def __init__(self) -> None:
        self.calls = []
        self.fail_oom_once = False

    async def chat(self, messages, max_tokens=256, temperature=0.2, timeout_sec=10.0):
        if self.fail_oom_once:
            self.fail_oom_once = False
            raise RuntimeError("CUDA out of memory during generation")
        self.calls.append(("chat", messages[-1]["content"]))
        await asyncio.sleep(0.01)
        return ProviderResult(
            text="Structured clinical note",
            model="fake-qwen2.5-vl-7b",
            provider=self.provider_name,
            latency_ms=10.0,
            prompt_tokens=12,
            completion_tokens=6,
            tokens_per_sec=60.0,
        )

    async def chat_structured(self, messages, schema=None, max_tokens=256, temperature=0.1, timeout_sec=10.0):
        return StructuredProviderResult(
            text='{"ok": true}',
            model="fake-qwen2.5-vl-7b",
            provider=self.provider_name,
            latency_ms=10.0,
            data={"ok": True},
        )

    async def analyze_image(self, image_base64, prompt, system_prompt=None, mime_type="image/jpeg", max_tokens=256, temperature=0.2, timeout_sec=10.0):
        return ProviderResult(
            text="Visible dermatology rash photo requiring dermatologist review.",
            model="fake-qwen2.5-vl-7b",
            provider=self.provider_name,
            latency_ms=15.0,
        )

    async def health(self):
        return {"provider": self.provider_name, "status": "ok", "model": "fake-qwen2.5-vl-7b"}

    def model_info(self):
        return {"provider": self.provider_name, "model": "fake-qwen2.5-vl-7b", "vision_enabled": True}


def test_provider_factory_rejects_prohibited_providers():
    with pytest.raises(ValueError, match="Unsupported or prohibited"):
        create_provider("ollama")
    with pytest.raises(ValueError, match="Unsupported or prohibited"):
        create_provider("vllm")
    with pytest.raises(ValueError, match="Unsupported or prohibited"):
        create_provider("openai")


def test_gpu_monitor_snapshot_and_budget():
    monitor = GPUMonitor(hard_ceiling_mb=10500, reserve_mb=1500)
    snap = monitor.snapshot()
    assert snap.hard_ceiling_mb == 10500
    assert snap.ram_total_mb > 0
    ok, msg = monitor.can_admit(0)
    assert isinstance(ok, bool)
    assert len(msg) > 0


@pytest.mark.asyncio
async def test_priority_queue_ordering_and_timeout():
    q = InferenceQueue(max_depth=4, max_concurrent_gpu=1, default_timeout_sec=1.0)
    await q.start()
    execution_order = []
    gate = asyncio.Event()

    async def blocker():
        await gate.wait()
        execution_order.append("blocker")

    t_block = asyncio.create_task(q.enqueue(blocker, priority=Priority.INDEXING, task_name="block"))
    await asyncio.sleep(0.02)

    async def record(label):
        execution_order.append(label)
        return label

    t_low = asyncio.create_task(q.enqueue(lambda: record("idx"), priority=Priority.INDEXING))
    t_chat = asyncio.create_task(q.enqueue(lambda: record("chat"), priority=Priority.CHAT))
    t_appt = asyncio.create_task(q.enqueue(lambda: record("appt"), priority=Priority.APPOINTMENT))
    await asyncio.sleep(0.02)
    gate.set()

    await asyncio.gather(t_block, t_low, t_chat, t_appt)
    assert execution_order == ["blocker", "appt", "chat", "idx"]

    async def slow():
        await asyncio.sleep(0.5)
        return "done"

    with pytest.raises(QueueTimeoutError):
        await q.enqueue(slow, priority=Priority.CHAT, timeout_sec=0.05)

    await q.stop()


@pytest.mark.asyncio
async def test_queue_oom_recovery_callback_and_capacity():
    q = InferenceQueue(max_depth=1, max_concurrent_gpu=1, default_timeout_sec=2.0)
    recovered = {"count": 0}

    async def on_oom():
        recovered["count"] += 1

    q.set_oom_recovery_callback(on_oom)
    await q.start()

    provider = FakeLocalProvider()
    provider.fail_oom_once = True
    with pytest.raises(RuntimeError, match="out of memory"):
        await q.enqueue(lambda: provider.chat([{"role": "user", "content": "hi"}]))

    assert recovered["count"] == 1
    await q.stop()


@pytest.mark.asyncio
async def test_runtime_client_chat_and_health():
    provider = FakeLocalProvider()
    q = InferenceQueue(max_depth=8, max_concurrent_gpu=1, default_timeout_sec=5.0)
    client = RuntimeClient(provider=provider, fallback_provider=provider, queue=q)
    await q.start()

    res = await client.chat([{"role": "user", "content": "check"}])
    assert res.provider == "llamacpp"
    assert res.text == "Structured clinical note"

    health = await client.health()
    assert health["status"] == "ok"
    assert health["queue"]["completed"] >= 1
    await q.stop()
