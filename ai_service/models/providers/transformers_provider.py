"""Hugging Face `transformers` local GPU/CPU fallback inference provider."""

from __future__ import annotations

import asyncio
import gc
import time
from typing import Any, Dict, List, Optional

from .base_provider import BaseLLMProvider, ProviderResult, StructuredProviderResult
from .llamacpp_provider import _extract_json_object


class TransformersProvider(BaseLLMProvider):
    """Local PyTorch + Hugging Face Transformers fallback provider (zero paid APIs)."""

    provider_name = "transformers"

    def __init__(
        self,
        model_id: str = "Qwen/Qwen2.5-1.5B-Instruct",
        device: str = "cuda",
    ) -> None:
        self.model_id = model_id
        self.device = device
        self._model = None
        self._tokenizer = None
        self._load_lock = asyncio.Lock()

    def _ensure_loaded_sync(self) -> None:
        if self._model is not None and self._tokenizer is not None:
            return
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        use_cuda = self.device == "cuda" and torch.cuda.is_available()
        dtype = torch.bfloat16 if use_cuda else torch.float32
        self._tokenizer = AutoTokenizer.from_pretrained(self.model_id, local_files_only=False)
        self._model = AutoModelForCausalLM.from_pretrained(
            self.model_id,
            torch_dtype=dtype,
            device_map="cuda" if use_cuda else "cpu",
            low_cpu_mem_usage=True,
        )
        self._model.eval()

    def _generate_sync(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int,
        temperature: float,
    ) -> ProviderResult:
        import torch

        self._ensure_loaded_sync()
        t0 = time.perf_counter()

        text_messages = []
        for msg in messages:
            content = msg.get("content", "")
            if isinstance(content, list):
                content = " ".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
            text_messages.append({"role": msg.get("role", "user"), "content": str(content)})

        if hasattr(self._tokenizer, "apply_chat_template"):
            prompt_text = self._tokenizer.apply_chat_template(
                text_messages,
                tokenize=False,
                add_generation_prompt=True,
            )
        else:
            prompt_text = "\n".join(f"{m['role']}: {m['content']}" for m in text_messages) + "\nassistant:"

        inputs = self._tokenizer(prompt_text, return_tensors="pt")
        target_device = next(self._model.parameters()).device
        inputs = {k: v.to(target_device) for k, v in inputs.items()}
        prompt_tokens = int(inputs["input_ids"].shape[-1])

        do_sample = temperature > 0.0
        with torch.no_grad():
            output_ids = self._model.generate(
                **inputs,
                max_new_tokens=max_tokens,
                do_sample=do_sample,
                temperature=temperature if do_sample else None,
                pad_token_id=self._tokenizer.eos_token_id,
            )

        gen_ids = output_ids[0][prompt_tokens:]
        completion_tokens = int(gen_ids.shape[-1])
        decoded = self._tokenizer.decode(gen_ids, skip_special_tokens=True).strip()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        tps = completion_tokens / (elapsed_ms / 1000.0) if elapsed_ms > 0 and completion_tokens > 0 else 0.0

        return ProviderResult(
            text=decoded,
            model=self.model_id,
            provider=self.provider_name,
            latency_ms=round(elapsed_ms, 2),
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            tokens_per_sec=round(tps, 2),
            finish_reason="stop",
        )

    async def chat(
        self,
        messages: List[Dict[str, Any]],
        max_tokens: int = 1024,
        temperature: float = 0.25,
        timeout_sec: float = 60.0,
    ) -> ProviderResult:
        async with self._load_lock:
            return await asyncio.wait_for(
                asyncio.to_thread(self._generate_sync, messages, max_tokens, temperature),
                timeout=timeout_sec,
            )

    async def chat_structured(
        self,
        messages: List[Dict[str, Any]],
        schema: Optional[Dict[str, Any]] = None,
        max_tokens: int = 1024,
        temperature: float = 0.15,
        timeout_sec: float = 60.0,
    ) -> StructuredProviderResult:
        augmented = list(messages)
        note = "Return ONLY a valid JSON object without extra prose."
        if augmented and augmented[0].get("role") == "system":
            augmented[0] = {**augmented[0], "content": f"{augmented[0]['content']}\n\n{note}"}
        else:
            augmented.insert(0, {"role": "system", "content": note})

        res = await self.chat(augmented, max_tokens=max_tokens, temperature=temperature, timeout_sec=timeout_sec)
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
        raise NotImplementedError(
            "Transformers fallback text model does not support raw image tokens; use LlamaCppProvider with mmproj."
        )

    async def health(self) -> Dict[str, Any]:
        return {
            "provider": self.provider_name,
            "status": "ok" if self._model is not None else "standby",
            "model": self.model_id,
            "device": self.device,
            "vision_enabled": False,
        }

    def model_info(self) -> Dict[str, Any]:
        return {
            "provider": self.provider_name,
            "model": self.model_id,
            "device": self.device,
            "loaded": self._model is not None,
            "vision_enabled": False,
        }

    async def unload(self) -> None:
        self._model = None
        self._tokenizer = None
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
