"""llama.cpp (`llama-server`) local OpenAI-compatible HTTP inference provider."""

from __future__ import annotations

import json
import os
import re
import time
from typing import Any, Dict, List, Optional

import httpx

from .base_provider import BaseLLMProvider, ProviderResult, StructuredProviderResult


def _extract_json_object(raw_text: str) -> tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Parse JSON safely from LLM text output, stripping code fences if present."""
    if not raw_text:
        return None, "Empty response"

    cleaned = raw_text.strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    cleaned = cleaned.strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed, None
        return {"items": parsed}, None
    except json.JSONDecodeError:
        pass

    match = re.search(r"\{[\s\S]*\}", cleaned)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return parsed, None
        except json.JSONDecodeError as exc:
            return None, str(exc)

    return None, "No valid JSON object found in response"


class LlamaCppProvider(BaseLLMProvider):
    """Local inference provider talking exclusively to localhost `llama-server`."""

    provider_name = "llamacpp"

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 8080,
        model_path: str = "",
        mmproj_path: str = "",
        ctx_size: int = 4096,
        gpu_layers: int = 99,
    ) -> None:
        self.host = host
        self.port = port
        self.base_url = f"http://{host}:{port}"
        self.model_path = model_path
        self.mmproj_path = mmproj_path
        self.ctx_size = ctx_size
        self.gpu_layers = gpu_layers
        self.model_name = os.path.basename(model_path) if model_path else "local-gguf"
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=httpx.Timeout(120.0, connect=5.0))

    def supports_vision(self) -> bool:
        return bool(self.mmproj_path and os.path.exists(self.mmproj_path))

    async def _post_completion(
        self,
        payload: Dict[str, Any],
        timeout_sec: float,
    ) -> ProviderResult:
        t0 = time.perf_counter()
        response = await self._client.post(
            "/v1/chat/completions",
            json=payload,
            timeout=timeout_sec,
        )
        response.raise_for_status()
        body = response.json()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        choices = body.get("choices") or []
        message = choices[0].get("message", {}) if choices else {}
        text = message.get("content", "")
        if isinstance(text, list):
            text = " ".join(
                part.get("text", "") for part in text if isinstance(part, dict)
            ).strip()

        usage = body.get("usage") or {}
        timings = body.get("timings") or {}
        completion_tokens = int(usage.get("completion_tokens") or timings.get("predicted_n") or 0)
        prompt_tokens = int(usage.get("prompt_tokens") or timings.get("prompt_n") or 0)
        tps = float(timings.get("predicted_per_second") or 0.0)
        if tps <= 0.0 and completion_tokens > 0 and elapsed_ms > 0:
            tps = completion_tokens / (elapsed_ms / 1000.0)

        return ProviderResult(
            text=str(text).strip(),
            model=body.get("model") or self.model_name,
            provider=self.provider_name,
            latency_ms=round(elapsed_ms, 2),
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            tokens_per_sec=round(tps, 2),
            finish_reason=(choices[0].get("finish_reason") or "stop") if choices else "stop",
            raw_timings=timings,
        )

    async def chat(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int = 1024,
        temperature: float = 0.25,
        timeout_sec: float = 60.0,
    ) -> ProviderResult:
        payload: Dict[str, Any] = {
            "model": self.model_name,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": False,
        }
        return await self._post_completion(payload, timeout_sec=timeout_sec)

    async def chat_stream(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int = 1024,
        temperature: float = 0.25,
        timeout_sec: float = 60.0,
    ):
        """Yield incremental text deltas from local llama-server SSE stream."""
        payload: Dict[str, Any] = {
            "model": self.model_name,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": True,
        }
        async with self._client.stream(
            "POST",
            "/v1/chat/completions",
            json=payload,
            timeout=timeout_sec,
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line:
                    continue
                if not line.startswith("data:"):
                    continue
                data_part = line[5:].strip()
                if data_part == "[DONE]":
                    break
                try:
                    chunk = json.loads(data_part)
                    delta = ((chunk.get("choices") or [{}])[0].get("delta") or {}).get("content")
                    if delta:
                        yield str(delta)
                except Exception:
                    continue

    async def chat_structured(
        self,
        messages: List[Dict[str, Any]],
        schema: Optional[Dict[str, Any]] = None,
        max_tokens: int = 1024,
        temperature: float = 0.15,
        timeout_sec: float = 60.0,
    ) -> StructuredProviderResult:
        augmented_messages = list(messages)
        if schema:
            schema_note = (
                "Return ONLY a single valid JSON object matching this schema without markdown fences:\n"
                + json.dumps(schema, ensure_ascii=True)
            )
            if augmented_messages and augmented_messages[0].get("role") == "system":
                augmented_messages[0] = {
                    **augmented_messages[0],
                    "content": f"{augmented_messages[0]['content']}\n\n{schema_note}",
                }
            else:
                augmented_messages.insert(0, {"role": "system", "content": schema_note})

        payload: Dict[str, Any] = {
            "model": self.model_name,
            "messages": augmented_messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "response_format": {"type": "json_object"},
            "stream": False,
        }
        res = await self._post_completion(payload, timeout_sec=timeout_sec)
        data, err = _extract_json_object(res.text)
        return StructuredProviderResult(
            text=res.text,
            model=res.model,
            provider=res.provider,
            latency_ms=res.latency_ms,
            prompt_tokens=res.prompt_tokens,
            completion_tokens=res.completion_tokens,
            tokens_per_sec=res.tokens_per_sec,
            finish_reason=res.finish_reason,
            raw_timings=res.raw_timings,
            data=data,
            parse_error=err,
        )

    async def analyze_image(
        self,
        image_base64: str,
        prompt: str,
        system_prompt: Optional[str] = None,
        mime_type: str = "image/jpeg",
        max_tokens: int = 1024,
        temperature: float = 0.2,
        timeout_sec: float = 60.0,
    ) -> ProviderResult:
        messages: List[Dict[str, Any]] = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})

        clean_b64 = image_base64.split(",", 1)[-1].strip()
        messages.append(
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime_type};base64,{clean_b64}"},
                    },
                    {"type": "text", "text": prompt},
                ],
            }
        )
        payload: Dict[str, Any] = {
            "model": self.model_name,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": False,
        }
        return await self._post_completion(payload, timeout_sec=timeout_sec)

    async def health(self) -> Dict[str, Any]:
        try:
            r = await self._client.get("/health", timeout=3.0)
            data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
            ready = r.status_code == 200 and data.get("status", "ok") in ("ok", "ready")
            return {
                "provider": self.provider_name,
                "status": "ok" if ready else "loading",
                "http_status": r.status_code,
                "endpoint": self.base_url,
                "model": self.model_name,
                "vision_enabled": self.supports_vision(),
                "details": data,
            }
        except Exception as exc:
            return {
                "provider": self.provider_name,
                "status": "unavailable",
                "endpoint": self.base_url,
                "model": self.model_name,
                "vision_enabled": self.supports_vision(),
                "error": str(exc),
            }

    def model_info(self) -> Dict[str, Any]:
        size_mb = 0.0
        if self.model_path and os.path.exists(self.model_path):
            size_mb = round(os.path.getsize(self.model_path) / (1024 * 1024), 1)
        return {
            "provider": self.provider_name,
            "model": self.model_name,
            "model_path": self.model_path,
            "mmproj_path": self.mmproj_path,
            "vision_enabled": self.supports_vision(),
            "ctx_size": self.ctx_size,
            "gpu_layers": self.gpu_layers,
            "weights_size_mb": size_mb,
            "weights_present": bool(self.model_path and os.path.exists(self.model_path)),
        }

    async def close(self) -> None:
        await self._client.aclose()
