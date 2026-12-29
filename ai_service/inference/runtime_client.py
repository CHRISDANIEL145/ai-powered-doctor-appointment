"""Unified runtime client orchestrating local providers, priority queue, GPU admission, and lifecycle."""

from __future__ import annotations

import gc
import logging
from typing import Any, Dict, List, Optional

from config import Settings, get_settings
from models.providers import (
    BaseLLMProvider,
    ProviderResult,
    StructuredProviderResult,
    create_provider,
)
from .gpu_monitor import GPUMonitor, get_gpu_monitor
from .inference_queue import (
    InferenceQueue,
    Priority,
    get_inference_queue,
)
from .lifecycle import LlamaServerLifecycle, get_server_lifecycle

logger = logging.getLogger(__name__)


class RuntimeClient:
    """
    Single gateway for all local LLM / VLM requests.
    Enforces VRAM safety checks, priority queueing, OOM recovery, and optional fallback provider.
    """

    def __init__(
        self,
        settings: Settings | None = None,
        provider: BaseLLMProvider | None = None,
        fallback_provider: BaseLLMProvider | None = None,
        queue: InferenceQueue | None = None,
        gpu_monitor: GPUMonitor | None = None,
        lifecycle: LlamaServerLifecycle | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.provider: BaseLLMProvider = provider or create_provider(self.settings.ai_provider, self.settings)
        self.fallback_provider: Optional[BaseLLMProvider] = fallback_provider
        self.queue = queue or get_inference_queue()
        self.gpu_monitor = gpu_monitor or get_gpu_monitor()
        self.lifecycle = lifecycle or get_server_lifecycle()
        self.queue.set_oom_recovery_callback(self.recover_from_oom)
        self._fallback_active = False

    def _get_fallback(self) -> Optional[BaseLLMProvider]:
        if self.fallback_provider is None and self.settings.ai_fallback_provider:
            if self.settings.ai_fallback_provider.lower() != self.provider.provider_name:
                try:
                    self.fallback_provider = create_provider(self.settings.ai_fallback_provider, self.settings)
                except Exception as exc:
                    logger.warning("Could not initialize fallback provider: %s", exc)
        return self.fallback_provider

    async def startup(self) -> Dict[str, Any]:
        """Start queue workers and local `llama-server` if configured."""
        await self.queue.start()
        if self.provider.provider_name == "llamacpp":
            return await self.lifecycle.ensure_running(wait_ready_sec=35.0)
        return {"status": "ok", "provider": self.provider.provider_name}

    async def shutdown(self) -> None:
        """Stop queue workers, close HTTP pools, unload weights, and stop owned child server."""
        await self.queue.stop()
        await self.provider.close()
        if self.fallback_provider is not None:
            await self.fallback_provider.unload()
            await self.fallback_provider.close()
        await self.lifecycle.stop()

    async def recover_from_oom(self) -> None:
        """Free GPU caches and restart local inference server cleanly after OOM/crash."""
        logger.warning("Triggering GPU OOM recovery sequence")
        if self.fallback_provider is not None:
            await self.fallback_provider.unload()
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
        if self.provider.provider_name == "llamacpp" and self.settings.llamacpp_auto_start:
            await self.lifecycle.restart()

    def _enforce_vram_admission(self) -> None:
        ok, reason = self.gpu_monitor.can_admit(required_extra_mb=0)
        if not ok:
            raise RuntimeError(f"GPU resource guard blocked request: {reason}")

    async def _run_with_fallback(self, method: str, **kwargs: Any) -> Any:
        try:
            if self.provider.provider_name == "llamacpp" and not await self.lifecycle.is_healthy():
                if self.settings.llamacpp_auto_start:
                    await self.lifecycle.ensure_running(wait_ready_sec=15.0)
            fn = getattr(self.provider, method)
            return await fn(**kwargs)
        except Exception as primary_exc:
            if method == "analyze_image":
                raise
            fb = self._get_fallback()
            if fb is None:
                raise primary_exc
            logger.warning("Primary provider '%s' failed (%s); trying fallback '%s'", self.provider.provider_name, primary_exc, fb.provider_name)
            self._fallback_active = True
            return await getattr(fb, method)(**kwargs)

    async def chat(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int | None = None,
        temperature: float | None = None,
        priority: Priority = Priority.CHAT,
        timeout_sec: float | None = None,
        request_id: str | None = None,
    ) -> ProviderResult:
        self._enforce_vram_admission()
        t_budget = timeout_sec or float(self.settings.ai_request_timeout_sec)
        m_tok = max_tokens or self.settings.ai_max_tokens
        temp = temperature if temperature is not None else self.settings.ai_temperature

        return await self.queue.enqueue(
            lambda: self._run_with_fallback(
                "chat",
                messages=messages,
                max_tokens=m_tok,
                temperature=temp,
                timeout_sec=t_budget,
            ),
            priority=priority,
            task_name="chat",
            timeout_sec=t_budget + 10.0,
            request_id=request_id,
        )

    async def chat_stream(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int | None = None,
        temperature: float | None = None,
        timeout_sec: float | None = None,
    ):
        """Stream incremental tokens from the local llama.cpp server when available."""
        self._enforce_vram_admission()
        t_budget = timeout_sec or float(self.settings.ai_request_timeout_sec)
        m_tok = max_tokens or self.settings.ai_max_tokens
        temp = temperature if temperature is not None else self.settings.ai_temperature

        if self.provider.provider_name == "llamacpp" and hasattr(self.provider, "chat_stream"):
            async with self.queue.acquire_stream_slot(timeout_sec=min(t_budget, 20.0)):
                if not await self.lifecycle.is_healthy() and self.settings.llamacpp_auto_start:
                    await self.lifecycle.ensure_running(wait_ready_sec=15.0)
                async for delta in self.provider.chat_stream(
                    messages=messages,
                    max_tokens=m_tok,
                    temperature=temp,
                    timeout_sec=t_budget,
                ):
                    yield delta
            return

        res = await self.chat(messages=messages, max_tokens=m_tok, temperature=temp, timeout_sec=t_budget)
        if res.text:
            yield res.text

    async def chat_structured(
        self,
        messages: List[Dict[str, Any]],
        schema: Optional[Dict[str, Any]] = None,
        max_tokens: int | None = None,
        temperature: float = 0.15,
        priority: Priority = Priority.CHAT,
        timeout_sec: float | None = None,
        request_id: str | None = None,
    ) -> StructuredProviderResult:
        self._enforce_vram_admission()
        t_budget = timeout_sec or float(self.settings.ai_request_timeout_sec)
        m_tok = max_tokens or self.settings.ai_max_tokens

        return await self.queue.enqueue(
            lambda: self._run_with_fallback(
                "chat_structured",
                messages=messages,
                schema=schema,
                max_tokens=m_tok,
                temperature=temperature,
                timeout_sec=t_budget,
            ),
            priority=priority,
            task_name="chat_structured",
            timeout_sec=t_budget + 10.0,
            request_id=request_id,
        )

    async def analyze_image(
        self,
        image_base64: str,
        prompt: str,
        system_prompt: Optional[str] = None,
        mime_type: str = "image/jpeg",
        max_tokens: int | None = None,
        temperature: float = 0.2,
        priority: Priority = Priority.DOCUMENT,
        timeout_sec: float | None = None,
        request_id: str | None = None,
    ) -> ProviderResult:
        self._enforce_vram_admission()
        t_budget = timeout_sec or float(self.settings.ai_request_timeout_sec)
        m_tok = max_tokens or self.settings.ai_max_tokens

        return await self.queue.enqueue(
            lambda: self._run_with_fallback(
                "analyze_image",
                image_base64=image_base64,
                prompt=prompt,
                system_prompt=system_prompt,
                mime_type=mime_type,
                max_tokens=m_tok,
                temperature=temperature,
                timeout_sec=t_budget,
            ),
            priority=priority,
            task_name="analyze_image",
            timeout_sec=t_budget + 15.0,
            request_id=request_id,
        )

    async def health(self) -> Dict[str, Any]:
        primary_health = await self.provider.health()
        gpu = self.gpu_monitor.snapshot().to_dict()
        return {
            "status": primary_health.get("status", "unavailable"),
            "primary_provider": primary_health,
            "fallback_active": self._fallback_active,
            "queue": self.queue.stats(),
            "gpu": gpu,
            "lifecycle": self.lifecycle.telemetry() if self.provider.provider_name == "llamacpp" else None,
        }


_runtime_client: Optional[RuntimeClient] = None


def get_runtime_client() -> RuntimeClient:
    global _runtime_client
    if _runtime_client is None:
        _runtime_client = RuntimeClient()
    return _runtime_client
